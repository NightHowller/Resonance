using System.Text.Json;
using System.Text.RegularExpressions;
using System.Text;

record Row(string Id,string? TrackId,string Title,string Artist,string Album,string Status,string Reason,string[] Candidates);
record ListDoc(string Id,string Name,string Description,string Folder,bool Pinned,Row[] Rows);
record Edit(string Op,string? Id=null,string? Name=null,string? Description=null,string? Folder=null,
    string[]? Ids=null,string? Row=null,string? TrackId=null);
record Source(string Title,string Artist,string Album,int? Ms,string? Isrc);
partial class Catalog {
    public ListDoc[] Lists=>Get("lists",Array.Empty<ListDoc>());
    public string[] Liked=>Get("likes",Array.Empty<string>());
    public string[] History=>Get("history",Array.Empty<string>());
    public object Snapshot()=>new{tracks=All().Select(m=>m.Track.VideoId==null&&Video(m.Path) is string video?m.Track with{VideoId=video}:m.Track),folders=Roots.Length,player=Playback,lists=Lists,liked=Liked,history=History};
    public void Mark(string id,bool like){
        lock(this){
            if(All(id).Count==0)throw new Bad("Unknown recording",404);
            var ids=like?Liked:History;
            var rest=ids.Where(x=>x!=id);
            Set(like?"likes":"history",like&&ids.Contains(id)?rest.ToArray():rest.Prepend(id).Take(like?100000:100).ToArray());
        }
    }
    static string Clean(string? s,int max){
        s=s?.Trim()??"";
        if(s.Length>max||s.Contains('\0'))throw new Bad("Check the text length.");
        return s;
    }
    static string Norm(string? s)=>Regex.Replace((s??"").Normalize().ToLowerInvariant(),@"[^\p{L}\p{N}]+"," ").Trim();
    static string Base(string s)=>Norm(Regex.Split(s,@"(?i)\s+[-–—]\s+|[\(\[]|\b(?:live|remaster(?:ed)?|remix|edit|cover|version|acoustic|karaoke|instrumental)\b")[0]);
    static bool Edition(string s)=>Regex.IsMatch(s,@"(?i)\b(live|remaster(?:ed)?|remix|cover|version|acoustic|karaoke|tribute|demo|instrumental|edit|deluxe|extended|mono|stereo|session|reissue|mix)\b");
    public static Row Match(Source s,IEnumerable<Track> options){
        var pool=options.Where(t=>t.Ready).ToArray();
        var exact=pool.Where(t=>Norm(t.Title)==Norm(s.Title)&&Norm(t.Artist)==Norm(s.Artist)
            &&t.Artist!="Unknown artist"&&Norm(s.Artist)!=""&&Norm(s.Title)!=""
            &&(string.IsNullOrEmpty(s.Album)||Norm(t.Album)==Norm(s.Album))
            &&(!s.Ms.HasValue||Math.Abs((long)t.Ms-s.Ms.Value)<=2000)
            &&(string.IsNullOrWhiteSpace(s.Isrc)||Norm(t.Isrc)==Norm(s.Isrc))
            &&!Edition(t.Title+" "+t.Album+" "+t.Artist+" "+s.Title+" "+s.Album)
        ).ToArray();
        var match=exact.Length==1?exact[0]:null;
        var status=match!=null?"Exact":pool.Length==0?"Missing":"Review";
        return new(Id(),match?.Id,s.Title,s.Artist,s.Album,status,status switch{
            "Exact"=>"Local metadata agrees", "Missing"=>"No available local recording",
            _=>exact.Length>1?"Several matching files":"Check artist, edition, album, duration or ISRC"
        },pool.Take(50).Select(t=>t.Id).ToArray());
    }
    public ListDoc[] Preview(string file){
        using var fs=File.OpenRead(file);
        if(!file.EndsWith(".json",StringComparison.OrdinalIgnoreCase)||fs.Length>16*1024*1024)throw new Bad("Choose a playlist JSON file under 16 MB.");
        using var doc=JsonDocument.Parse(fs,new(){MaxDepth=24});
        var top=doc.RootElement;
        JsonElement[] lists=top.ValueKind switch{
            JsonValueKind.Array=>top.EnumerateArray().ToArray(),
            JsonValueKind.Object when top.TryGetProperty("playlists",out var p)&&p.ValueKind==JsonValueKind.Array=>p.EnumerateArray().ToArray(),
            JsonValueKind.Object=>[top],_=>throw new Bad("Expected playlist data.")};
        if(lists.Length is 0 or >500)throw new Bad("Expected 1 to 500 playlists.");
        var tracks=All().Select(m=>m.Track).Where(t=>t.Ready).ToList();
        var byTitle=tracks.ToLookup(t=>Base(t.Title));
        var byCode=tracks.Where(t=>!string.IsNullOrEmpty(t.Isrc)).ToLookup(t=>Norm(t.Isrc));
        int count=0;
        var output=new List<ListDoc>();
        foreach(var list in lists){
            if(list.ValueKind!=JsonValueKind.Object||!list.TryGetProperty("items",out var items)||items.ValueKind!=JsonValueKind.Array)
                throw new Bad("Choose a Spotify Account Data playlist file with items.");
            var rows=new List<Row>();
            foreach(var item in items.EnumerateArray()){
                if(++count>50000)throw new Bad("Import up to 50,000 entries at a time.");
                if(item.ValueKind!=JsonValueKind.Object)throw new Bad("Invalid playlist item.");
                if(!item.TryGetProperty("track",out var track)||track.ValueKind!=JsonValueKind.Object){
                    rows.Add(new(Id(),null,"Unavailable item","","","Missing","No track metadata in export",[]));continue;
                }
                var title=Text(track,"trackName","name");var artist=Text(track,"artistName","artist");var album=Text(track,"albumName","album");
                var isrc=Text(track,"isrc","ISRC");
                if(isrc==""&&track.TryGetProperty("external_ids",out var ext)&&ext.ValueKind==JsonValueKind.Object)isrc=Text(ext,"isrc");
                int? ms=null;
                foreach(var k in new[]{"durationMs","duration_ms","durationInMilliseconds"})if(track.TryGetProperty(k,out var d)){
                    if(d.ValueKind!=JsonValueKind.Number||!d.TryGetInt32(out var dur)||dur<=0)throw new Bad("Invalid duration.");ms=dur;
                }
                if(title==""){rows.Add(new(Id(),null,"Untitled item",artist,album,"Missing","Missing title",[]));continue;}
                rows.Add(Match(new(title,artist,album,ms,isrc),byTitle[Base(title)].Union(byCode[Norm(isrc)])));
            }
            var name=Text(list,"name");
            output.Add(new(Id(),name==""?"Imported playlist":name,Text(list,"description"),"",false,rows.ToArray()));
        }
        return output.ToArray();
    }
    static string Text(JsonElement e,params string[] keys){
        foreach(var k in keys)if(e.TryGetProperty(k,out var v)&&v.ValueKind==JsonValueKind.String)return Clean(v.GetString(),1000);
        return "";
    }
    public ListDoc Commit(ListDoc list){
        lock(this){
            var data=Lists.ToList();
            var i=data.FindIndex(x=>x.Id==list.Id);
            var old=i<0?null:data[i];
            if(i<0)data.Add(list);else data[i]=list;
            using var c=Connect();
            Sql(c,"BEGIN IMMEDIATE").ExecuteNonQuery();
            Sql(c,"insert or replace into state values('lists',@p0)",JsonSerializer.Serialize(data,Json)).ExecuteNonQuery();
            Sql(c,"delete from lookup where id=@p0",list.Id).ExecuteNonQuery();
            if(old!=null)foreach(var r in old.Rows)Sql(c,"delete from lookup where id=@p0",r.Id).ExecuteNonQuery();
            Sql(c,"insert into lookup values(@p0,'playlist',@p1)",list.Id,list.Name+" "+list.Folder+" "+list.Description).ExecuteNonQuery();
            foreach(var r in list.Rows)Sql(c,"insert into lookup values(@p0,'row',@p1)",r.Id,$"{r.Title} {r.Artist} {r.Album}").ExecuteNonQuery();
            Sql(c,"COMMIT").ExecuteNonQuery();
            return list;
        }
    }
    public ListDoc EditList(Edit e){
        lock(this){
            var ids=e.Ids??[];
            if(ids.Length>50000)throw new Bad("Too many entries.");
            var l=e.Op=="create"?new ListDoc(Id(),"","","",false,[]):Lists.SingleOrDefault(x=>x.Id==e.Id)??throw new Bad("Unknown playlist",404);
            var rows=l.Rows.ToDictionary(r=>r.Id);
            switch(e.Op){
                case "pin":l=l with{Pinned=!l.Pinned};break;
                case "update":case "create":
                    var name=Clean(e.Name,1000);
                    if(name=="")throw new Bad("Enter a playlist name.");
                    l=l with{Name=name,Description=Clean(e.Description,2000),Folder=Clean(e.Folder,100)};
                    if(e.Op=="create"&&ids.Length>0)goto case "add";
                    break;
                case "add":
                    var tracks=All().Select(m=>m.Track).ToDictionary(x=>x.Id);
                    l=l with{Rows=l.Rows.Concat(ids.Select(id=>tracks.TryGetValue(id,out var t)?
                        new Row(Id(),t.Id,t.Title,t.Artist,t.Album,"Local","Selected from library",[]):throw new Bad("Unknown track"))).ToArray()};
                    break;
                case "review":
                    var t=All(e.TrackId??"").SingleOrDefault()?.Track;
                    if(t==null||!t.Ready||!rows.ContainsKey(e.Row??""))throw new Bad("Choose an available recording.");
                    l=l with{Rows=l.Rows.Select(r=>r.Id==e.Row?r with{TrackId=t.Id,Status="Approved",Reason="Manually selected"}:r).ToArray()};break;
                case "order":case "remove":
                    var set=ids.ToHashSet();
                    if(set.Count!=ids.Length||!set.IsSubsetOf(rows.Keys)||e.Op=="order"&&ids.Length!=rows.Count)throw new Bad("Invalid entry order");
                    l=l with{Rows=e.Op=="order"?ids.Select(id=>rows[id]).ToArray():l.Rows.Where(r=>!set.Contains(r.Id)).ToArray()};break;
                default:throw new Bad("Unknown operation");
            }
            return Commit(l);
        }
    }
    public object Export(string id,string path){
        var l=Lists.SingleOrDefault(x=>x.Id==id)??throw new Bad("Unknown playlist",404);
        var files=All().ToDictionary(m=>m.Track.Id);
        var missed=new List<int>();var text=new StringBuilder("#EXTM3U\n");
        for(int i=0;i<l.Rows.Length;i++){
            if(files.TryGetValue(l.Rows[i].TrackId??"",out var m)){
                try{using var f=Open(m);text.AppendLine(m.Path);continue;}catch(Exception){}
            }
            missed.Add(i+1);
        }
        if(!path.EndsWith(".m3u8",StringComparison.OrdinalIgnoreCase))throw new Bad("Choose an .m3u8 filename.");
        File.WriteAllText(path,text.ToString(),new UTF8Encoding(false));
        return new{written=l.Rows.Length-missed.Count,missed};
    }
}
partial class Desk {
    ListDoc[] pending=[];
    string? Choose(bool save){
#if SMOKE
        return Path.Combine(Test,save?"dialog.m3u8":"playlist.json");
#else
        using FileDialog d=save?new SaveFileDialog{Filter="M3U8 playlist|*.m3u8",DefaultExt="m3u8",FileName="Resonance.m3u8"}:
            new OpenFileDialog{Filter="Spotify playlist JSON|*.json"};
        return d.ShowDialog(this)==DialogResult.OK?d.FileName:null;
#endif
    }
    partial void More(WebApplication app){
        app.MapPost("/api/like/{id}",(string id)=>{library.Mark(id,true);return library.Liked;});
        app.MapPost("/api/history/{id}",(string id)=>{library.Mark(id,false);return library.History;});
        app.MapGet("/api/playlists",()=>library.Lists);
        app.MapPost("/api/playlists",(Edit edit)=>library.EditList(edit));
        app.MapPost("/api/import",async()=>{
            var path=await Dialog(()=>Choose(false));
            pending=path==null?[]:library.Preview(path);
            return pending;
        });
        app.MapPost("/api/import/{id}",(string id)=>{
            var l=pending.SingleOrDefault(x=>x.Id==id)??throw new Bad("Preview the file again.");
            pending=pending.Where(x=>x.Id!=id).ToArray();return library.Commit(l);
        });
        app.MapPost("/api/export/{id}",async(string id)=>{
            var path=await Dialog(()=>Choose(true));
            return path==null?new{cancelled=true}:library.Export(id,path);
        });
    }
}
