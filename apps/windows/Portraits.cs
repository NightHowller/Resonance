using System.Drawing.Imaging;

partial class Catalog{
    readonly SemaphoreSlim photoGate=new(2);
    public string ArtistKey(string id){
        var name=All(id).SingleOrDefault()?.Track.Artist.Trim();
        if(string.IsNullOrEmpty(name))throw new Bad("Artist unavailable");
        return name;
    }
    public static byte[] PortraitJpeg(string path){
        using var stream=File.OpenRead(path);
        if(stream.Length>12*1024*1024)throw new Bad("Choose a photo under 12 MB.");
        using var src=Image.FromStream(stream);
        if((long)src.Width*src.Height>40000000)throw new Bad("Photo resolution too large.");
        var side=Math.Min(src.Width,src.Height);
        var size=Math.Min(800,side);
        using var square=new Bitmap(size,size);
        using(var g=Graphics.FromImage(square)){
            g.InterpolationMode=System.Drawing.Drawing2D.InterpolationMode.HighQualityBicubic;
            g.DrawImage(src,new Rectangle(0,0,size,size),(src.Width-side)/2,(src.Height-side)/2,side,side,GraphicsUnit.Pixel);
        }
        using var output=new MemoryStream();
        square.Save(output,ImageFormat.Jpeg);
        return output.ToArray();
    }
    public async Task<IResult> Portrait(string id,CancellationToken ct){
        var name=ArtistKey(id);
        var photo=Get<byte[]?>("portrait:"+name,null);
        if(photo!=null)return Results.Bytes(photo,"image/jpeg");
        if(!Get("onlinePhotos",false)||Norm(name) is "" or "unknown artist")return Results.NotFound();
        await photoGate.WaitAsync(ct);
        try{
            var key="onlinePortrait:"+name;
            var cached=Get<PhotoCache?>(key,null);
            if(cached==null||cached.Expires<DateTime.UtcNow){
                var hits=await Search(name,"artists",10,ct,false);
                var url=hits.FirstOrDefault(h=>Norm(h.Title)==Norm(name)&&h.Thumb!=null)?.Thumb;
                if(url==null){
                    Set(key,new PhotoCache(null,"",DateTime.UtcNow.AddHours(12)));
                    return Results.NotFound();
                }
                var (data,type)=await Artwork(url,ct);
                cached=new(data,type,DateTime.UtcNow.AddDays(14));
                Set(key,cached);
            }
            return cached.Data==null?Results.NotFound():Results.Bytes(cached.Data,cached.Type);
        }finally{photoGate.Release();}
    }
    record PhotoCache(byte[]? Data,string Type,DateTime Expires);
}
partial class Desk{
    void PhotoRoutes(WebApplication web){
        web.MapGet("/api/portraits/{id}",(string id,CancellationToken ct)=>library.Portrait(id,ct));
        web.MapPost("/api/portraits/{id}",async(string id,bool reset)=>{
            var name=library.ArtistKey(id);
            if(reset){library.Set<byte[]?>("portrait:"+name,null);return new{changed=true};}
            var path=await Dialog(()=>{
                using var pick=new OpenFileDialog{Title="Choose an artist photo",Filter="JPEG or PNG|*.jpg;*.jpeg;*.png"};
                return pick.ShowDialog(this)==DialogResult.OK?pick.FileName:null;
            });
            if(path==null)return new{changed=false};
            library.Set("portrait:"+name,Catalog.PortraitJpeg(path));
            return new{changed=true};
        });
        web.MapGet("/api/preferences",()=>new{online=library.Get("onlinePhotos",false),configured=library.Get("driveClient","")!=""});
        web.MapPost("/api/preferences/photos",(bool online)=>{library.Set("onlinePhotos",online);return Results.Ok();});
    }
}
