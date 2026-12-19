using System.Runtime.InteropServices;
using System.Text.Json;

record SavedRoom(string Name, Player Player);
record MousePrefs(string Wheel,bool SideButtons,bool MiddleClick);
record Theme(bool Dark);
partial class Desk{
    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr window,int attribute,ref int value,int size);
    void SetCaption(bool dark){
        var paper=dark?Color.FromArgb(21,33,30):Color.FromArgb(247,241,228);
        view.DefaultBackgroundColor=BackColor=paper;
        if(SystemInformation.HighContrast)return;
        int mode=dark?1:0;
        DwmSetWindowAttribute(Handle,20,ref mode,sizeof(int));
        if(OperatingSystem.IsWindowsVersionAtLeast(10,0,22000)){
            int caption=ColorTranslator.ToWin32(paper);
            int ink=ColorTranslator.ToWin32(dark?Color.FromArgb(247,241,228):Color.FromArgb(29,54,44));
            DwmSetWindowAttribute(Handle,35,ref caption,sizeof(int));
            DwmSetWindowAttribute(Handle,36,ref ink,sizeof(int));
        }
    }

    void RoomRoutes(WebApplication app){
        app.MapGet("/api/mouse",()=>library.Get("mouse",new MousePrefs("seek",false,true)));
        app.MapPost("/api/mouse",(MousePrefs prefs)=>{
            if(prefs.Wheel is not ("seek" or "volume" or "off"))throw new Bad("Unknown mouse control.");
            library.Set("mouse",prefs);
            return prefs;
        });
        app.MapGet("/api/theme",()=>library.Get("theme",new Theme(false)));
        app.MapPost("/api/theme",async(Theme value)=>{
            library.Set("theme",value);
            await InvokeAsync(()=>SetCaption(value.Dark));
            return value;
        });
        app.MapGet("/api/liner/{id}",(string id)=>{
            var item=library.All(id).SingleOrDefault()??throw new Bad("Unknown track",404);
            using var file=library.Open(item);
            using var tags=TagLib.File.Create(item.Path,TagLib.ReadStyle.None);
            return new {tags.Tag.Year,genre=tags.Tag.FirstGenre,label=tags.Tag.Publisher};
        });
        app.MapGet("/api/rooms",()=>library.Rooms());
        app.MapPost("/api/rooms",(SavedRoom room)=>{
            if(string.IsNullOrWhiteSpace(room.Name)||room.Name.Length>80||room.Player.Queue.Length==0)throw new Bad("Give this queue a name.");
            Catalog.ValidatePlayer(room.Player);
            library.Set("room:"+Catalog.Id(),room);
            return library.Rooms();
        });
        app.MapGet("/api/rooms/{id:guid}",(Guid id)=>library.Get<SavedRoom?>("room:"+id.ToString("N"),null)??throw new Bad("Session not found",404));
        app.MapPost("/api/rooms/{id:guid}/remove",(Guid id)=>library.Rooms(id));
    }
}
partial class Catalog{
    public object[] Rooms(Guid? remove=null){
        using var c=Connect();
        if(remove.HasValue)Sql(c,"delete from state where k=@p0","room:"+remove.Value.ToString("N")).ExecuteNonQuery();
        // Only send the current entry for each session. Load the queue on restore.
        using var rows=Sql(c,"""
            select substr(k,6),json_extract(v,'$.name'),json_array_length(v,'$.player.queue'),
                json_extract(v,'$.player.seconds'),
                json_extract(v,'$.player.queue['||json_extract(v,'$.player.index')||']')
            from state where k glob 'room:*' order by rowid desc
            """).ExecuteReader();
        var result=new List<object>();
        while(rows.Read())result.Add(new {id=rows.GetString(0),name=rows.GetString(1),count=rows.GetInt32(2),
            seconds=rows.GetDouble(3),entry=JsonSerializer.Deserialize<Entry>(rows.GetString(4),Json)});
        return result.ToArray();
    }
}

