using System.Diagnostics;
using System.Text.Json;
using System.Globalization;
using System.Text.RegularExpressions;

record EqMemory(int[] Bands,int Trim);
record Sound(int[] Bands,int Trim,bool Enabled,string Quality,int Sensitivity=125,EqMemory? Memory=null){
    public static readonly Sound Default=new(new int[10],0,true,"best");
}
record Extras(GlobalDl Song,string? CoverType,int Kbps);
record Words(string Text,bool Instrumental=false);
partial class Catalog{
    static bool ValidVideo(string? id)=>id!=null&&Regex.IsMatch(id,@"\A[A-Za-z0-9_-]{11}\z");
    string? Video(string path){
        if(!string.Equals(Path.GetDirectoryName(path),GlobalDir,StringComparison.OrdinalIgnoreCase))return null;
        var id=Regex.Match(Path.GetFileNameWithoutExtension(path),@"\[([\w-]{11})\]$").Groups[1].Value;
        return ValidVideo(id)?id:null;
    }
    string Cover(string id)=>Path.Combine(Data,"Covers",id+".img");
    Track Decorate(string path,Track t){
        if(Video(path) is not string id)return t;
        var info=Get<Extras?>("extra:"+id,null);
        if(info==null)return t with{VideoId=id};
        var s=info.Song;
        var artist=string.Join(", ",s.Artists);
        return t with{VideoId=id,Title=s.Title,Artist=artist,AlbumArtist=artist,Album=s.Album??t.Album,
            Number=s.Number>0?s.Number:t.Number,Art=t.Art||info.CoverType!=null&&File.Exists(Cover(id)),Kbps=info.Kbps};
    }
    static string FormatFor(string quality)=>quality switch{
        "small"=>"worstaudio[ext=m4a]/worstaudio[ext=webm]",
        "balanced"=>"bestaudio[ext=webm][abr<=100]/bestaudio[ext=m4a][abr<=100]/worstaudio[ext=m4a]",
        "max"=>"bestaudio[ext~='^(m4a|webm)$']",
        "best"=>"bestaudio[ext=m4a]/bestaudio[ext=webm]",
        _=>throw new Bad("Invalid quality")
    };
    static ProcessStartInfo Tool(string video,string quality,params string[] options){
        if(!ValidVideo(video))throw new Bad("Invalid video ID");
        var bin=Path.Combine(AppContext.BaseDirectory,"yt-dlp.exe");
        var js=Path.Combine(AppContext.BaseDirectory,"qjs.exe");
        var psi=new ProcessStartInfo(File.Exists(bin)?bin:"yt-dlp"){
            UseShellExecute=false,CreateNoWindow=true,RedirectStandardOutput=true,RedirectStandardError=true,
            StandardOutputEncoding=System.Text.Encoding.UTF8,StandardErrorEncoding=System.Text.Encoding.UTF8};
        foreach(var arg in new[]{"--ignore-config","--encoding","utf-8","--js-runtimes",File.Exists(js)?"quickjs:"+js:"quickjs",
            "-f",FormatFor(quality),"--no-playlist","--no-colors","--no-cache-dir","--socket-timeout","12"})
            psi.ArgumentList.Add(arg);
        if(quality=="max"){
            psi.ArgumentList.Add("--format-sort-force");
            psi.ArgumentList.Add("-S");
            psi.ArgumentList.Add("abr,asr,acodec");
        }
        foreach(var arg in options)psi.ArgumentList.Add(arg);
        psi.ArgumentList.Add("https://www.youtube.com/watch?v="+video);
        return psi;
    }
    static async Task Execute(ProcessStartInfo psi,Action<string> read,CancellationToken ct){
#if SMOKE
        if(psi.ArgumentList.Last().EndsWith("testMusic01")&&psi.WorkingDirectory!=""){
            read("transfer| 43.5%|1 MiB/s");
            await Task.Delay(1100,ct);
            File.Copy(Path.Combine(AppContext.BaseDirectory,"fixture.m4a"),Path.Combine(psi.WorkingDirectory,"Raw title [testMusic01].m4a"));
            return;
        }
#endif
        using var proc=Process.Start(psi)??throw new Bad("Downloader unavailable",503);
        using var cancel=ct.Register(()=>{try{if(!proc.HasExited)proc.Kill(true);}catch(InvalidOperationException){}});
        var errors=proc.StandardError.ReadToEndAsync(ct);
        while(await proc.StandardOutput.ReadLineAsync(ct) is string line)read(line);
        await proc.WaitForExitAsync(ct);
        var err=await errors;
        if(proc.ExitCode!=0)throw new Bad(err.Split('\n').LastOrDefault(l=>l.StartsWith("ERROR:"))??"YouTube Music could not provide this track.",502);
    }
    public GlobalJob Start(GlobalDl d){
        if(!ValidVideo(d.VideoId)||string.IsNullOrWhiteSpace(d.Title)||d.Title.Length>500||d.Artists is not {Length:>0 and <=50})throw new Bad("Invalid song");
        FormatFor(d.Quality);
        var job=new GlobalJob(Id(),d.VideoId,d.Title,"queued",null,null,d.Quality);
        lock(jobLock){
            var pending=jobLog.LastOrDefault(j=>j.VideoId==d.VideoId&&j.State is not ("done" or "error"));
            if(pending!=null)return pending;
            jobLog.Add(job);
        }
        _=Task.Run(()=>Run(job,d));
        return job;
    }
    static GlobalJob Progress(GlobalJob job,string line){
        var parts=line.Split('|');
        if(parts.Length!=3||parts[0]!="transfer")return job;
        var known=double.TryParse(parts[1].Trim().TrimEnd('%'),NumberStyles.Float,CultureInfo.InvariantCulture,out var percent);
        return job with{Percent=known&&double.IsFinite(percent)?Math.Clamp(percent,0,100):null,Speed=parts[2].Trim()};
    }
    async Task Run(GlobalJob job,GlobalDl d){
        await dlGate.WaitAsync();
        var stage=Path.Combine(Data,"Transfers",job.Id);
        try{
            var old=All().FirstOrDefault(m=>Video(m.Path)==d.VideoId);
            if(old?.Track.Ready==true&&File.Exists(old.Path)){
                Update(job with{State="done",TrackId=old.Track.Id,Percent=100});return;
            }
            Directory.CreateDirectory(stage);
            Directory.CreateDirectory(GlobalDir);
            lock(this){
                var roots=Roots;
                if(!roots.Contains(GlobalDir,StringComparer.OrdinalIgnoreCase))Set("roots",roots.Append(GlobalDir).ToArray());
            }
            job=job with{State="downloading"};Update(job);
            var psi=Tool(d.VideoId,d.Quality,"--newline","--progress","--progress-template",
                "download:transfer|%(progress._percent_str)s|%(progress._speed_str)s","--windows-filenames",
                "-o","%(title).100B ["+d.VideoId+"].%(ext)s");
            psi.WorkingDirectory=stage;
            using var timeout=new CancellationTokenSource(TimeSpan.FromMinutes(30));
            await Execute(psi,line=>{if(line.StartsWith("transfer|"))Update(Progress(job,line));},timeout.Token);
            var file=Directory.EnumerateFiles(stage).Single(f=>Types.ContainsKey(Path.GetExtension(f)));
            job=job with{State="tagging",Percent=100};Update(job);
            using(var tags=TagLib.File.Create(file)){
                var props=tags.Properties;
                if(props.AudioSampleRate<=0||props.Duration.TotalSeconds<=0)throw new Bad("Cannot read downloaded audio.");
                var (cover,words)=await Enrich(d,props.Duration.TotalSeconds,props.AudioBitrate>0?props.AudioBitrate:(int)Math.Round(new FileInfo(file).Length*.008/props.Duration.TotalSeconds),timeout.Token);
                if(Path.GetExtension(file).Equals(".m4a",StringComparison.OrdinalIgnoreCase)){
                    var t=tags.Tag;t.Title=d.Title;t.Performers=d.Artists;t.AlbumArtists=d.Artists;t.Album=d.Album;t.Track=d.Number;
                    if(words!=null)t.Lyrics=Regex.Replace(words.Text,@"\[\d+:\d+([.:]\d+)?\]","");
                    if(cover!=null)t.Pictures=[new TagLib.Picture(new TagLib.ByteVector(cover)){Type=TagLib.PictureType.FrontCover}];
                    tags.Save();
                }
            }
            var name=string.Join(" - ",string.Join(", ",d.Artists),d.Title);
            name=string.Concat(name.Select(c=>Path.GetInvalidFileNameChars().Contains(c)?'_':c));
            if(name.Length>100)name=name[..(char.IsHighSurrogate(name[99])?99:100)];
            var final=Path.Combine(GlobalDir,name.Trim()+" ["+d.VideoId+"]"+Path.GetExtension(file));
            File.Move(file,final);
            var media=Index(final,old);
            Update(job with{State="done",TrackId=media.Track.Id});
        }catch(Exception e){
            Update(job with{State="error",Error=e is OperationCanceledException?"Transfer timed out":e.Message});
        }finally{
            dlGate.Release();
            try{Directory.Delete(stage,true);}catch(IOException){}catch(UnauthorizedAccessException){}
        }
    }
    async Task<(byte[]?,Words?)> Enrich(GlobalDl d,double seconds,int kbps,CancellationToken ct){
        var id=d.VideoId;
        var lyricTask=Lookup(d.Title,d.Artists[0],seconds,id,ct);
        byte[]? image=null;
        string? mime=Get<Extras?>("extra:"+id,null)?.CoverType;
        var big=Regex.Replace(d.Thumb??"",@"=w\d+-h\d+","=w640-h640");
        foreach(var url in new[]{big,d.Thumb,"https://i.ytimg.com/vi/"+id+"/hqdefault.jpg"}.Distinct()){
            if(string.IsNullOrEmpty(url))continue;
            try{
                var result=await Artwork(url,ct);
                Directory.CreateDirectory(Path.GetDirectoryName(Cover(id))!);
                await File.WriteAllBytesAsync(Cover(id),result.Data,ct);
                (image,mime)=result;break;
            }catch(Exception e)when(e is Bad or HttpRequestException or IOException or TaskCanceledException){}
        }
        Set("extra:"+id,new Extras(d,mime,kbps));
        return (image,await lyricTask);
    }
    public async Task<Track> Refresh(string id,CancellationToken ct){
        var m=All(id).SingleOrDefault()??throw new Bad("Unknown song");
        using var f=Open(m);
        var video=Video(m.Path)??throw new Bad("Only Global downloads can be refreshed");
        var title=Regex.Replace(m.Track.Title,@"\s*\[[\w-]{11}\]$","");
        var hit=(await Search(title,"songs",50,ct)).FirstOrDefault(h=>h.VideoId==video);
        var d=hit!=null?new GlobalDl(video,hit.Title,hit.Artists,hit.Album,hit.Thumb,Number:m.Track.Number):Get<Extras?>("extra:"+video,null)?.Song;
        if(d==null){
            string? metadata=null;
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(40));
            await Execute(Tool(video,"best","--dump-json"),line=>metadata=line,timeout.Token);
            using var doc=JsonDocument.Parse(metadata??"{}");
            var root=doc.RootElement;
            string? Read(string key)=>Str(Prop(root,key));
            var artist=Read("artist")??Read("uploader")?.Replace(" - Topic","");
            if(artist==null)throw new Bad("No reliable match for this recording.");
            d=new(video,Read("track")??Read("title")??title,[artist],Read("album"),Read("thumbnail"));
        }
        await Enrich(d,m.Track.Ms/1000.0,m.Track.Kbps,ct);
        return Index(m.Path,m).Track;
    }
    public Words Lyrics(string id){
        var m=All(id).SingleOrDefault();
        if(m==null&&!ValidVideo(id))throw new Bad("Unknown recording");
        var saved=Get<Words?>("lyrics:"+(m==null?id:Video(m.Path)??id),null);
        if(saved!=null||m==null)return saved??new Words("");
        using var f=Open(m);
        using var tags=TagLib.File.Create(m.Path);
        return new Words(tags.Tag.Lyrics??"");
    }
    public async Task<Words> FindLyrics(string id,CancellationToken ct){
        var m=All(id).SingleOrDefault();
        var t=m?.Track??Playback.Queue.Select(e=>e.Online).FirstOrDefault(x=>x?.VideoId==id)??throw new Bad("Unknown song");
        return await Lookup(t.Title,t.Artist,t.Ms/1000.0,m==null?id:Video(m.Path)??id,ct)??new Words("");
    }
    async Task<Words?> Lookup(string title,string artist,double seconds,string key,CancellationToken ct){
        try{
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            var url="https://lrclib.net/api/search?track_name="+Uri.EscapeDataString(title)+"&artist_name="+Uri.EscapeDataString(artist);
#if SMOKE
            if(key=="testMusic01")url=Endpoint+"/lyrics";
#endif
            using var req=new HttpRequestMessage(HttpMethod.Get,url);
            req.Headers.UserAgent.ParseAdd("Resonance/1.3.0");
            using var response=await GClient.SendAsync(req,timeout.Token);
            if(!response.IsSuccessStatusCode)return null;
            using var doc=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(timeout.Token));
            var match=Arr(doc.RootElement).Where(x=>Norm(Str(Prop(x,"trackName")))==Norm(title)&&
                Norm(Str(Prop(x,"artistName")))==Norm(artist)&&Prop(x,"duration").ValueKind==JsonValueKind.Number&&
                (seconds<=0||Math.Abs(Prop(x,"duration").GetDouble()-seconds)<=6))
                .OrderByDescending(x=>!string.IsNullOrWhiteSpace(Str(Prop(x,"syncedLyrics"))))
                .ThenBy(x=>Math.Abs(Prop(x,"duration").GetDouble()-seconds)).FirstOrDefault();
            var synced=Str(Prop(match,"syncedLyrics"));
            var words=new Words(string.IsNullOrWhiteSpace(synced)?Str(Prop(match,"plainLyrics"))??"":synced,Prop(match,"instrumental").ValueKind==JsonValueKind.True);
            if(words.Text.Trim()==""&&!words.Instrumental)return null;
            Set("lyrics:"+key,words);return words;
        }catch(Exception e)when(e is HttpRequestException or OperationCanceledException or JsonException){return null;}
    }
}
