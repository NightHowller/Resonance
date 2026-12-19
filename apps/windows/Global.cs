using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using System.Text.RegularExpressions;

record GlobalHit(string Type,string Title,string[] Artists,string? Album,string? VideoId,string? BrowseId,string? PlaylistId,string? Thumb,int? Ms,string? Meta,bool Local,string? TrackId);
record GTrack(string VideoId,string Title,string[] Artists,int? Ms,int Number,string? Thumb);
record GlobalList(string Title,string[] Artists,string? Year,string? Description,string? Thumb,GTrack[] Tracks);
record GlobalJob(string Id,string VideoId,string Title,string State,string? Error,string? TrackId,string Quality,double? Percent=null,string? Speed=null);
record GlobalDl(string VideoId,string Title,string[] Artists,string? Album=null,string? Thumb=null,string Quality="best",uint Number=0);

partial class Catalog{
    static readonly HttpClient GClient=new(new HttpClientHandler{AllowAutoRedirect=false}){Timeout=TimeSpan.FromSeconds(15),MaxResponseContentBufferSize=12*1024*1024};
    const string GKey="AIzaSyAO_FJ2SlqU8Q4STEHLGCilw_Y9_11qcW8";
    const string GUa="Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    static long lastGap;
    readonly SemaphoreSlim dlGate=new(3);
    readonly List<GlobalJob> jobLog=[];
    readonly object jobLock=new();
    readonly ConcurrentDictionary<string,(DateTime Expires,byte[] Data,string Type)> artCache=new();
    static Catalog(){GClient.DefaultRequestHeaders.TryAddWithoutValidation("User-Agent",GUa);}
    public string GlobalDir=>Path.Combine(Data,"Global");
    public string Endpoint=>Get("global:endpoint","https://music.youtube.com");
    public void SetEndpoint(string s){
        if(!Uri.TryCreate(s.Trim(),UriKind.Absolute,out var u)||u.Scheme is not("http" or "https"))throw new Bad("Use an http or https address.");
        Set("global:endpoint",u.GetLeftPart(UriPartial.Authority));
    }
    public GlobalJob[] JobList{get{lock(jobLock){var a=jobLog.ToArray();Array.Reverse(a);return a;}}}
    void Update(GlobalJob j){lock(jobLock){var i=jobLog.FindIndex(x=>x.Id==j.Id);if(i>=0)jobLog[i]=j;}}
    static object Ctx()=>new{client=new{clientName="WEB_REMIX",clientVersion="1.20251201.01.00",hl="en",gl="US"}};
    async Task<JsonElement> InnerTube(string ep,object body,CancellationToken ct,string? continuation=null){
        var url=Endpoint+"/youtubei/v1/"+ep+"?key="+GKey+"&prettyPrint=false";
        if(continuation!=null){
            var token=Uri.EscapeDataString(continuation);
            url+="&ctoken="+token+"&continuation="+token;
        }
        for(int attempt=0;;attempt++){
            var wait=Interlocked.Read(ref lastGap)+250-DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
            if(wait>0)await Task.Delay((int)Math.Min(wait,250),ct);
            Interlocked.Exchange(ref lastGap,DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            try{
                using var req=new HttpRequestMessage(HttpMethod.Post,url);
                req.Content=JsonContent.Create(body);
                using var res=await GClient.SendAsync(req,ct);
                if(!res.IsSuccessStatusCode&&(int)res.StatusCode is 429 or >=500&&attempt<3){await Task.Delay(1000*(1<<attempt),ct);continue;}
                if(!res.IsSuccessStatusCode)throw new Bad("YouTube Music returned HTTP "+(int)res.StatusCode,502);
                using var doc=JsonDocument.Parse(await res.Content.ReadAsByteArrayAsync(ct));
                return doc.RootElement.Clone();
            }catch(Exception e)when(attempt<3&&(e is HttpRequestException or IOException or TaskCanceledException)&&!ct.IsCancellationRequested){
                await Task.Delay(1000*(attempt+1),ct);
            }
        }
    }
    static JsonElement[] Arr(JsonElement e)=>e.ValueKind==JsonValueKind.Array?e.EnumerateArray().ToArray():[];
    static JsonElement Prop(JsonElement e,string k)=>e.ValueKind==JsonValueKind.Object&&e.TryGetProperty(k,out var v)?v:default;
    static string? Str(JsonElement e)=>e.ValueKind==JsonValueKind.String?e.GetString():null;
    static string Txt(JsonElement e)=>e.ValueKind switch{
        JsonValueKind.String=>e.GetString()??"",
        JsonValueKind.Array=>string.Concat(Arr(e).Select(Txt)),
        JsonValueKind.Object=>e.TryGetProperty("runs",out var r)?Txt(r):e.TryGetProperty("simpleText",out var s)?s.GetString()??"":e.TryGetProperty("text",out var t)?Txt(t):"",
        _=>""};
    static string[] Tokens(string s)=>s.Split('•').Select(t=>t.Trim()).Where(t=>t!="").ToArray();
    static string FlexCol(JsonElement item,int i){
        var cols=Arr(Prop(item,"flexColumns"));
        return i<cols.Length?Txt(Prop(Prop(cols[i],"musicResponsiveListItemFlexColumnRenderer"),"text")):"";
    }
    static string FixedCol(JsonElement item,int i){
        var cols=Arr(Prop(item,"fixedColumns"));
        return i<cols.Length?Txt(Prop(Prop(cols[i],"musicResponsiveListItemFixedColumnRenderer"),"text")):"";
    }
    static string? PickThumb(JsonElement item){
        var thumb=Prop(item,"thumbnail");
        if(thumb.ValueKind==JsonValueKind.Undefined)return null;
        foreach(var c in new[]{Prop(thumb,"musicThumbnailRenderer"),Prop(Prop(thumb,"thumbnailRenderer"),"musicThumbnailRenderer"),Prop(Prop(thumb,"thumbnailRenderer"),"thumbnailCropRenderer")}){
            var thumbs=Arr(Prop(Prop(c,"thumbnail"),"thumbnails"));
            if(thumbs.Length>0&&Str(Prop(thumbs[^1],"url")) is string u&&u!="")return u;
        }
        return null;
    }
    static readonly Regex DurRx=new(@"^(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?$");
    static int? ParseDur(string? t){
        if(string.IsNullOrWhiteSpace(t))return null;
        var m=DurRx.Match(t.Trim());
        if(!m.Success)return null;
        int a=int.Parse(m.Groups[1].Value),b=int.Parse(m.Groups[2].Value);
        return m.Groups[3].Success?a*3600000+b*60000+int.Parse(m.Groups[3].Value)*1000:a*60000+b*1000;
    }
    static readonly Dictionary<string,string> GTypes=new(StringComparer.OrdinalIgnoreCase){
        ["song"]="song",["songs"]="song",["single"]="song",["video"]="video",["videos"]="video",
        ["album"]="album",["ep"]="album",["artist"]="artist",["featured artist"]="artist",["profile"]="artist",
        ["playlist"]="playlist",["community playlist"]="playlist",["episode"]="episode",["podcast"]="episode",["show"]="episode"};
    static bool IsStat(string t)=>Regex.IsMatch(t,@"^\d{4}$")||Regex.IsMatch(t,@"^\d{1,2}:\d{2}(:\d{2})?(\.\d+)?$")
        ||Regex.IsMatch(t,@"\b(plays?|tracks?|songs?|views|audience|hours?|minutes?)\b",RegexOptions.IgnoreCase)
        ||Regex.IsMatch(t,@"^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)\s+\d{1,2}(,?\s*\d{4})?$",RegexOptions.IgnoreCase)
        ||Regex.IsMatch(t,@"^\d[\d.,]*\s*[KMB]?$");
    static GlobalHit? ParseItem(JsonElement entry){
        var item=Prop(entry,"musicResponsiveListItemRenderer");
        if(item.ValueKind==JsonValueKind.Undefined)item=entry;
        if(item.ValueKind!=JsonValueKind.Object)return null;
        var title=Txt(Prop(item,"title"));
        if(title=="")title=FlexCol(item,0);
        if(title=="")return null;
        var cols=Arr(Prop(item,"flexColumns"));
        var sub=cols.Length>1?Txt(Prop(Prop(cols[1],"musicResponsiveListItemFlexColumnRenderer"),"text")):Txt(Prop(item,"subtitle"));
        var toks=Tokens(sub);
        var first=toks.Length>0?toks[0].ToLowerInvariant():"";
        var type=GTypes.GetValueOrDefault(first,"song");
        var rest=GTypes.ContainsKey(first)?toks[1..]:toks;
        int? ms=null;string? durText=null;
        var f0=FixedCol(item,0);
        if(ParseDur(f0)!=null){durText=f0;ms=ParseDur(f0);}
        else for(int i=1;i<=3;i++){var t=FlexCol(item,i);if(t!=""&&ParseDur(t)!=null){durText=t;ms=ParseDur(t);break;}}
        if(ms==null)foreach(var t in toks)if(ParseDur(t)!=null){durText=t;ms=ParseDur(t);break;}
        string? meta=null;
        for(int i=2;i<=3;i++){var t=FlexCol(item,i);if(t!=""&&t!=durText&&ParseDur(t)==null){meta=t;break;}}
        if(meta==null)meta=toks.FirstOrDefault(t=>Regex.IsMatch(t,@"^\d{4}$"));
        var nav=Prop(item,"navigationEndpoint");
        var videoId=Str(Prop(Prop(item,"playlistItemData"),"videoId"))??Str(Prop(item,"videoId"));
        var browseId=Str(Prop(item,"browseId"))??Str(Prop(Prop(nav,"browseEndpoint"),"browseId"));
        if(browseId?.StartsWith("UC")==true&&videoId==null)type="artist";
        string? playlistId=null;
        var wpe=Prop(nav,"watchPlaylistEndpoint");
        if(wpe.ValueKind==JsonValueKind.Object&&wpe.TryGetProperty("playlistId",out var pid)&&pid.GetString() is string ps)playlistId=ps;
        if(playlistId==null)foreach(var mi in Arr(Prop(Prop(Prop(item,"menu"),"menuRenderer"),"items"))){
            if(playlistId!=null)break;
            var ep=Prop(Prop(mi,"menuNavigationItemRenderer"),"navigationEndpoint");
            var b=Prop(ep,"browseEndpoint");var w=Prop(ep,"watchPlaylistEndpoint");
            if(b.ValueKind==JsonValueKind.Object&&b.TryGetProperty("playlistId",out var p1)&&p1.GetString() is string s1)playlistId=s1;
            else if(w.ValueKind==JsonValueKind.Object&&w.TryGetProperty("playlistId",out var p2)&&p2.GetString() is string s2)playlistId=s2;
        }
        var artists=rest.Where(t=>!IsStat(t)).ToArray();
        var album=type=="song"?(artists.Length>=2?artists[^1]:meta!=null&&!IsStat(meta)?meta:null):null;
        if(album==meta)meta=null;
        var final=album!=null&&artists.Length>=2?artists[..^1]:artists;
        return new(type,title,final.Length>0?final:["Unknown Artist"],album,
            string.IsNullOrEmpty(videoId)?null:videoId,string.IsNullOrEmpty(browseId)?null:browseId,
            playlistId,PickThumb(item),ms,meta,false,null);
    }
    static GlobalHit? ParseCard(JsonElement card){
        var title=Txt(Prop(card,"title"));
        if(title=="")return null;
        var toks=Tokens(Txt(Prop(card,"subtitle")));
        var first=toks.Length>0?toks[0].ToLowerInvariant():"";
        var type=GTypes.GetValueOrDefault(first,"song");
        var rest=GTypes.ContainsKey(first)?toks[1..]:toks;
        var nav=Prop(card,"onTap");
        var browseId=Str(Prop(Prop(nav,"browseEndpoint"),"browseId"));
        if(browseId?.StartsWith("UC")==true)type="artist";
        string? playlistId=null;
        foreach(var b in Arr(Prop(card,"buttons"))){
            var cmd=Prop(Prop(b,"buttonRenderer"),"command");
            var w=Prop(cmd,"watchPlaylistEndpoint");
            if(w.ValueKind==JsonValueKind.Object&&w.TryGetProperty("playlistId",out var pid)&&pid.GetString() is string s){playlistId=s;break;}
        }
        var year=toks.FirstOrDefault(t=>Regex.IsMatch(t,@"^\d{4}$"));
        var artists=rest.Where(t=>!Regex.IsMatch(t,@"^\d{4}$")&&!Regex.IsMatch(t,@"^\d{1,2}:\d{2}(:\d{2})?(\.\d+)?$")
            &&!Regex.IsMatch(t,@"\b(plays?|tracks?|songs?|views|audience|hours?|minutes?)\b",RegexOptions.IgnoreCase)).ToArray();
        return new(type,title,type=="artist"?[]:artists.Length>0?artists:["Unknown Artist"],null,
            null,string.IsNullOrEmpty(browseId)?null:browseId,playlistId,PickThumb(card),null,year,false,null);
    }
    public async Task<GlobalHit[]> Search(string q,string type,int limit,CancellationToken ct,bool suggest=true){
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(18));
        JsonElement root;
        try{
            var filter=type switch{"songs"=>"II","videos"=>"IQ","albums"=>"IY","artists"=>"Ig","playlists"=>"Io",_=>null};
            object body=filter!=null
                ? new{query=q.Trim(),context=Ctx(),@params="EgWKAQ"+filter+"AWoMEA4QChADEAQQCRAF"}
                : new{query=q.Trim(),context=Ctx()};
            root=await InnerTube("search",body,timeout.Token);
        }catch(Exception e)when(e is HttpRequestException or TaskCanceledException or JsonException){
            throw new Bad("Could not reach YouTube Music. Check your connection and retry.",502);
        }
        var hits=new List<GlobalHit>();
        static string? Next(JsonElement shelf)=>Str(Prop(Prop(Arr(Prop(shelf,"continuations")).FirstOrDefault(),"nextContinuationData"),"continuation"));
        string? next=null;
        var tabs=Arr(Prop(Prop(Prop(root,"contents"),"tabbedSearchResultsRenderer"),"tabs"));
        var tab=tabs.Length>0?Prop(tabs[0],"tabRenderer"):default;
        foreach(var sec in Arr(Prop(Prop(Prop(tab,"content"),"sectionListRenderer"),"contents"))){
            var card=Prop(sec,"musicCardShelfRenderer");
            if(card.ValueKind==JsonValueKind.Object){
                var c=ParseCard(card);if(c!=null)hits.Add(c);
                foreach(var entry in Arr(Prop(card,"contents"))){var h=ParseItem(entry);if(h!=null)hits.Add(h);}
            }
            var holder=Prop(sec,"musicShelfRenderer");
            if(holder.ValueKind==JsonValueKind.Undefined)holder=Prop(sec,"itemSectionRenderer");
            if(holder.ValueKind==JsonValueKind.Undefined)holder=Prop(sec,"shelfRenderer");
            next??=Next(holder);
            if(holder.ValueKind==JsonValueKind.Object)
                foreach(var entry in Arr(Prop(holder,"contents"))){var h=ParseItem(entry);if(h!=null)hits.Add(h);}
        }
        var want=type.ToLowerInvariant() switch{
            "songs"=>"song","albums"=>"album","artists"=>"artist","playlists"=>"playlist","videos"=>"video",_=>"all"};
        bool Matches(GlobalHit h)=>(want=="all"||h.Type==want)&&(h.Type is not ("song" or "video")||h.VideoId!=null);
        using var extra=CancellationTokenSource.CreateLinkedTokenSource(timeout.Token);
        extra.CancelAfter(TimeSpan.FromSeconds(4));
        try{
            var seen=new HashSet<string>();
            while(type!="all"&&next!=null&&seen.Count<3&&seen.Add(next)&&hits.Count(Matches)<limit){
                var page=await InnerTube("search",new{context=Ctx()},extra.Token,next);
                var shelf=Prop(Prop(page,"continuationContents"),"musicShelfContinuation");
                foreach(var entry in Arr(Prop(shelf,"contents"))){
                    var hit=ParseItem(entry);
                    if(hit!=null)hits.Add(hit);
                }
                next=Next(shelf);
            }
            if(suggest&&!hits.Any(Matches)&&q.Trim().Length>=3){
                var guesses=await InnerTube("music/get_search_suggestions",new{input=q.Trim(),context=Ctx()},extra.Token);
                foreach(var section in Arr(Prop(guesses,"contents")))
                foreach(var item in Arr(Prop(Prop(section,"searchSuggestionsSectionRenderer"),"contents"))){
                    var candidate=Txt(Prop(Prop(item,"searchSuggestionRenderer"),"suggestion")).Trim();
                    if(candidate.Length is 0 or >160||Norm(candidate)==Norm(q))continue;
                    return await Search(candidate,type,limit,extra.Token,false);
                }
            }
        }catch(Exception e)when(!ct.IsCancellationRequested&&e is Bad or HttpRequestException or IOException or JsonException or OperationCanceledException){
            // Keep first-page results when optional requests time out.
        }
        ct.ThrowIfCancellationRequested();
        var pool=All().Where(m=>m.Track.Ready).ToArray();
        var titles=pool.ToLookup(m=>Norm(m.Track.Title));
        var videos=pool.Where(m=>m.Root==GlobalDir).ToLookup(m=>Path.GetFileNameWithoutExtension(m.Path).Split('[').Last().TrimEnd(']'));
        return hits.Where(Matches)
            .DistinctBy(h=>h.VideoId??h.BrowseId??h.PlaylistId??h.Title)
            .Take(limit).Select(h=>{
                if(h.VideoId==null)return h;
                var local=videos[h.VideoId].FirstOrDefault()??titles[Norm(h.Title)].FirstOrDefault(m=>
                    h.Artists.Any(a=>Norm(a)==Norm(m.Track.Artist)&&Norm(a)!="unknown artist")&&
                    (h.Ms==null||Math.Abs(m.Track.Ms-h.Ms.Value)<3000));
                return local!=null?h with{Local=true,TrackId=local.Track.Id}:h;
            }).ToArray();
    }
    public async Task<GlobalList> Browse(string id,CancellationToken ct){
        var root=await InnerTube("browse",new{browseId=id,context=Ctx()},ct);
        var two=Prop(Prop(root,"contents"),"twoColumnBrowseResultsRenderer");
        if(two.ValueKind==JsonValueKind.Undefined)two=Prop(Prop(root,"contents"),"singleColumnBrowseResultsRenderer");
        var tabs=Arr(Prop(two,"tabs"));
        var tab=tabs.Length>0?Prop(tabs[0],"tabRenderer"):default;
        var tabContent=Prop(tab,"content");
        var firstSec=Arr(Prop(Prop(tabContent,"sectionListRenderer"),"contents")).FirstOrDefault();
        var header=Prop(firstSec,"musicResponsiveHeaderRenderer");
        if(header.ValueKind==JsonValueKind.Undefined)header=Prop(Prop(firstSec,"header"),"musicResponsiveHeaderRenderer");
        var title=Txt(Prop(header,"title"));if(title=="")title="Unknown";
        var subToks=Tokens(Txt(Prop(header,"subtitle")));
        var year=subToks.FirstOrDefault(t=>Regex.IsMatch(t,@"^\d{4}$"));
        var strap=Tokens(Txt(Prop(header,"straplineTextOne")));
        var headerArtists=(strap.Length>0?strap:subToks).Where(t=>
            !new[]{"album","ep","single","playlist","compilation"}.Contains(t.ToLowerInvariant())
            &&!Regex.IsMatch(t,@"^\d{4}$")&&!Regex.IsMatch(t,"^(songs?|hours?|minutes?)$",RegexOptions.IgnoreCase)&&!t.Any(char.IsDigit)).ToArray();
        string? description=null;
        var descShelf=Prop(header,"description");
        var descInner=Prop(descShelf,"musicDescriptionShelfRenderer");
        if(descInner.ValueKind==JsonValueKind.Object)description=Txt(Prop(descInner,"description"));
        else if(descShelf.ValueKind!=JsonValueKind.Undefined)description=Txt(descShelf);
        var tracks=new List<GTrack>();int index=0;
        foreach(var holder in new[]{Prop(two,"secondaryContents"),tabContent}){
            if(holder.ValueKind==JsonValueKind.Undefined)continue;
            foreach(var sec in Arr(Prop(Prop(holder,"sectionListRenderer"),"contents"))){
                var shelf=Prop(sec,"musicShelfRenderer");
                if(shelf.ValueKind==JsonValueKind.Undefined)shelf=Prop(sec,"musicPlaylistShelfRenderer");
                if(shelf.ValueKind!=JsonValueKind.Object)continue;
                foreach(var entry in Arr(Prop(shelf,"contents"))){
                    var item=Prop(entry,"musicResponsiveListItemRenderer");
                    if(item.ValueKind==JsonValueKind.Undefined)item=entry;
                    var videoId=Str(Prop(Prop(item,"playlistItemData"),"videoId"))??Str(Prop(item,"videoId"));
                    if(string.IsNullOrEmpty(videoId))continue;
                    var h=ParseItem(entry);
                    tracks.Add(new(videoId,h?.Title??("Track "+(index+1)),h?.Artists??["Unknown Artist"],ParseDur(FixedCol(item,0))??h?.Ms,++index,PickThumb(item)));
                }
                if(tracks.Count>0)break;
            }
            if(tracks.Count>0)break;
        }
        if(headerArtists.Length>0)
            for(int i=0;i<tracks.Count;i++)
                if(tracks[i].Artists.Length==1&&tracks[i].Artists[0]=="Unknown Artist")
                    tracks[i]=tracks[i] with{Artists=[headerArtists[0]]};
        var artists=headerArtists.Length>0?headerArtists:tracks.Select(t=>t.Artists).SelectMany(a=>a).Distinct().Take(3).ToArray();
        return new(title,artists.Length>0?artists:["Unknown Artist"],year,string.IsNullOrWhiteSpace(description)?null:description,PickThumb(header),tracks.ToArray());
    }
    public void ClearArtCache()=>artCache.Clear();
    public async Task<IResult> Art(string url,CancellationToken ct){
        var (data,type)=await Artwork(url,ct);
        return Results.Bytes(data,type);
    }
    async Task<(byte[] Data,string Type)> Artwork(string url,CancellationToken ct){
#if SMOKE
        if(url=="test-cover")return (File.ReadAllBytes(Path.Combine(AppContext.BaseDirectory,"fixture.png")),"image/png");
#endif
        if(!Uri.TryCreate(url,UriKind.Absolute,out var u)||u.Scheme!="https"||
            !(u.Host.EndsWith(".googleusercontent.com")||u.Host.EndsWith(".ytimg.com")||u.Host.EndsWith(".ggpht.com")))throw new Bad("Invalid image address.");
        if(artCache.TryGetValue(url,out var c)&&c.Expires>DateTime.UtcNow)return (c.Data,c.Type);
        using var res=await GClient.GetAsync(url,ct);
        if(!res.IsSuccessStatusCode)throw new Bad("Artwork unavailable.",502);
        var buf=await res.Content.ReadAsByteArrayAsync(ct);
        if(buf.Length==0||buf.Length>8*1024*1024)throw new Bad("Artwork too large.",502);
        var type=res.Content.Headers.ContentType?.MediaType??(u.AbsolutePath.EndsWith(".png",StringComparison.OrdinalIgnoreCase)?"image/png":"image/jpeg");
        if(type is not ("image/jpeg" or "image/png" or "image/webp"))throw new Bad("Unsupported artwork");
        artCache[url]=(DateTime.UtcNow.AddDays(7),buf,type);
        if(artCache.Count>150)foreach(var k in artCache.OrderBy(x=>x.Value.Expires).Select(x=>x.Key).Take(50).ToArray())artCache.TryRemove(k,out _);
        return (buf,type);
    }
    public Media Index(string path,Media? prior=null){
        var root=GlobalDir;
        Directory.CreateDirectory(root);
        using var f=Checked(root,path);
        var stamp=File.GetLastWriteTimeUtc(path).Ticks;
        using var tags=TagLib.File.Create(path);
        var t=tags.Tag;var p=tags.Properties;
        if(p.AudioSampleRate<=0||p.Duration.TotalMilliseconds<1)throw new InvalidDataException();
        var artist=t.FirstPerformer??"Unknown artist";
        var track=Decorate(path,new Track(prior?.Track.Id??Id(),t.Title??Path.GetFileNameWithoutExtension(path),artist,t.Album??"Unknown album",
            t.FirstAlbumArtist??artist,checked((int)p.Duration.TotalMilliseconds),prior?.Track.Added??DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
            p.Codecs.OfType<TagLib.IAudioCodec>().FirstOrDefault()?.Description??"",p.AudioSampleRate,p.BitsPerSample,
            t.ISRC,t.Track,t.Pictures.Any(Usable)));
        using var c=Connect();
        var oldId=Sql(c,"select id from media where path=@p0",path).ExecuteScalar() as string;
        Sql(c,"BEGIN IMMEDIATE").ExecuteNonQuery();
        if(oldId!=null)Sql(c,"delete from lookup where id=@p0",oldId).ExecuteNonQuery();
        Sql(c,"insert or replace into media values(@p0,@p1,@p2,@p3)",track.Id,path,root,JsonSerializer.Serialize(new Media(track,root,path,f.Length,stamp),Json)).ExecuteNonQuery();
        Sql(c,"insert into lookup values(@p0,'track',@p1)",track.Id,$"{track.Title} {track.Artist} {track.Album}").ExecuteNonQuery();
        Sql(c,"COMMIT").ExecuteNonQuery();
        return new Media(track,root,path,f.Length,stamp);
    }
}
partial class Desk{
    void GlobalRoutes(WebApplication app){
        app.MapGet("/api/global/search",async(string q,CancellationToken ct,string type="all",int limit=24)=>{
            if(string.IsNullOrWhiteSpace(q)||q.Length>160||limit is<1 or>50)throw new Bad("Invalid query");
            return new{hits=await library.Search(q,type,limit,ct)};
        });
        app.MapGet("/api/global/album/{id}",async(string id,CancellationToken ct)=>await library.Browse(id,ct));
        app.MapGet("/api/global/playlist/{id}",async(string id,CancellationToken ct)=>await library.Browse(id,ct));
        app.MapPost("/api/global/art/clear",()=>{library.ClearArtCache();return new{cleared=true};});
        app.MapGet("/api/global/art",async(string url,CancellationToken ct)=>await library.Art(url,ct));
        app.MapPost("/api/listen/{video}/prepare",(string video,string quality,CancellationToken ct)=>library.Prepare(video,quality,ct));
        app.MapGet("/api/listen/{video}/status",(string video)=>new{message=library.StreamError(video)});
        app.MapGet("/api/listen/{video}",(string video,HttpContext context)=>library.Listen(video,context));
        app.MapGet("/api/lyrics/{id}",(string id)=>library.Lyrics(id));
        app.MapPost("/api/lyrics/{id}",(string id,CancellationToken ct)=>library.FindLyrics(id,ct));
        app.MapPost("/api/global/refresh/{id}",(string id,CancellationToken ct)=>library.Refresh(id,ct));
        app.MapGet("/api/sound",()=>library.Get("sound",Sound.Default));
        app.MapPost("/api/sound",(Sound sound)=>{
            if(sound.Sensitivity is <0 or >200||sound.Bands is not {Length:10}||sound.Bands.Any(v=>v is <-12 or >12)||sound.Trim is <-12 or >6||sound.Quality is not ("max" or "best" or "balanced" or "small"))throw new Bad("Invalid settings");
            if(sound.Memory is {} m&&(m.Bands is not {Length:10}||m.Bands.Any(v=>v is <-12 or >12)||m.Trim is <-12 or >6))throw new Bad("Invalid saved preset");
            library.Set("sound",sound);
            return sound;
        });
        app.MapGet("/api/global/jobs",()=>library.JobList);
        app.MapPost("/api/global/download",(GlobalDl d)=>library.Start(d));
    }
}
