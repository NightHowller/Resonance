using System.Security.Cryptography;
using System.Text;

partial class Desk{
    void VideoRoutes(WebApplication app){
        app.MapPost("/api/watch/{id}",(string id)=>{
            var link=Catalog.WatchLink(id);
            return new{opened=true,link,embed="https://www.youtube.com/embed/"+id+"?autoplay=1&rel=0&playsinline=1"};
        });
        app.MapGet("/api/covers/{id}",async(string id,bool online,CancellationToken ct)=>await library.ResolveArt(id,online,ct));
        app.MapGet("/api/cover-mode",()=>library.Get("cover-mode",false));
        app.MapPost("/api/cover-mode",([Microsoft.AspNetCore.Mvc.FromBody] bool enabled)=>{library.Set("cover-mode",enabled);return enabled;});
    }
}
partial class Catalog{
    public static string WatchLink(string id)=>ValidVideo(id)?"https://www.youtube.com/watch?v="+id:throw new Bad("Invalid video");
    readonly SemaphoreSlim artSlots=new(3);
    readonly System.Collections.Concurrent.ConcurrentDictionary<string,DateTime> misses=new();
    public async Task<IResult> ResolveArt(string id,bool online,CancellationToken ct){
        var media=All(id).SingleOrDefault()??throw new Bad("Unknown song",404);
        var t=media.Track;
        var known=!string.IsNullOrWhiteSpace(t.Album)&&t.Album!="Unknown album";
        string key=Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(known?t.AlbumArtist+"\n"+t.Album:id)));
        var folder=Path.GetDirectoryName(media.Path)!;
        if(folder!=media.Root&&Directory.Exists(folder)){
            foreach(var name in new[]{"cover","folder","front","album"})foreach(var ext in new[]{"jpg","png","jpeg","webp"}){
                var path=Path.Combine(folder,name+"."+ext);
                if(!File.Exists(path))continue;
                try{
                    using var file=Checked(media.Root,path);
                    if(file.Length is <=0 or >12000000)continue;
                    var bytes=new byte[file.Length];await file.ReadExactlyAsync(bytes,ct);
                    return Results.Bytes(bytes,ext=="jpg"?"image/jpeg":"image/"+ext);
                }catch(Exception e)when(e is IOException or UnauthorizedAccessException or Bad){}
            }
        }
        var dir=Path.Combine(Data,"AlbumArt");
        var cache=Path.Combine(dir,key+".img");
        IResult? Local(){
            if(!File.Exists(cache))return null;
            var data=File.ReadAllBytes(cache);
            return Results.Bytes(data,data[0]==137?"image/png":data[0]==82?"image/webp":"image/jpeg");
        }
        if(Local() is {} hit)return hit;
        if(!online||!Get("cover-mode",false))return Results.NotFound();
        await artSlots.WaitAsync(ct);
        try{
            if(Local() is {} ready)return ready;
            if(misses.TryGetValue(key,out var until)&&until>DateTime.UtcNow)return Results.NotFound();
            string? url=null;
            if(ValidVideo(t.VideoId))url="https://i.ytimg.com/vi/"+t.VideoId+"/hqdefault.jpg";
            else{
                var artist=known?t.AlbumArtist:t.Artist;
                var title=known?t.Album:t.Title;
                if(Norm(artist).Length==0||artist=="Unknown artist")return Results.NotFound();
                var results=await Search(artist+" "+title,known?"albums":"songs",8,ct,false);
                url=results.FirstOrDefault(x=>x.Thumb!=null&&Norm(x.Title)==Norm(title)&&x.Artists.Any(a=>Norm(a)==Norm(artist)))?.Thumb;
            }
            if(url==null){misses[key]=DateTime.UtcNow.AddMinutes(15);return Results.NotFound();}
            var image=await Artwork(url,ct);
            Directory.CreateDirectory(dir);
            var tmp=cache+"."+Id();
            try{await File.WriteAllBytesAsync(tmp,image.Data,ct);File.Move(tmp,cache,true);}
            finally{File.Delete(tmp);}
            return Results.Bytes(image.Data,image.Type);
        }finally{artSlots.Release();}
    }
}