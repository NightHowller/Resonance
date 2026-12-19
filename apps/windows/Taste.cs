using System.Text.Json;
using Windows.Media.Control;

record ListenSeed(string Artist,string Title,int Plays=1);
record TasteSettings(bool Desktop=true,bool Discovery=false);
record Taste(TasteSettings Settings,string Status,ListenSeed[] Spotify,ListenSeed[] Imported,ListenSeed[] Streams);
partial class Catalog{
    readonly SemaphoreSlim sessionLock=new(1);
    ListenSeed? lastDesktop;
    record LastPlay(ListenSeed Song,long At);
    public TasteSettings Preferences=>Get("taste:settings",new TasteSettings());
    static bool Useful(string artist,string title)=>artist.Length is >0 and <=300&&title.Length is >0 and <=500&&
        Norm(artist) is not ("" or "unknown artist" or "spotify" or "advertisement");
    public void RecordSeed(string source,ListenSeed item){
        if(!Useful(item.Artist,item.Title))return;
        lock(this){
            var prior=Get(source,Array.Empty<ListenSeed>());
            var match=prior.FirstOrDefault(x=>Norm(x.Artist)==Norm(item.Artist)&&Norm(x.Title)==Norm(item.Title));
            Set(source,prior.Where(x=>x!=match).Prepend(item with{Plays=Math.Min(10000,(match?.Plays??0)+1)}).Take(500).ToArray());
        }
    }
    public void ImportHistory(string[] files){
        var hits=new Dictionary<(string,string),ListenSeed>();
        long total=0;
        foreach(var path in files.Distinct(StringComparer.OrdinalIgnoreCase)){
            using var stream=File.OpenRead(path);
            total+=stream.Length;
            if(total>160*1024*1024||stream.Length>64*1024*1024)throw new Bad("Choose smaller history files (64 MB per file, 160 MB total).");
            using var doc=JsonDocument.Parse(stream,new(){MaxDepth=24});
            if(doc.RootElement.ValueKind!=JsonValueKind.Array)throw new Bad("Select Spotify streaming history JSON files.");
            foreach(var row in doc.RootElement.EnumerateArray()){
                if(row.ValueKind!=JsonValueKind.Object)continue;
                var artist=Text(row,"artistName","master_metadata_album_artist_name");
                var title=Text(row,"trackName","master_metadata_track_name");
                var played=Prop(row,"msPlayed");
                if(played.ValueKind!=JsonValueKind.Number)played=Prop(row,"ms_played");
                if(!Useful(artist,title)||played.ValueKind!=JsonValueKind.Number||!played.TryGetInt64(out var ms)||ms<30000)continue;
                var key=(Norm(artist),Norm(title));
                hits[key]=new(artist,title,(hits.GetValueOrDefault(key)?.Plays??0)+1);
            }
        }
        if(hits.Count==0)throw new Bad("No song plays of at least 30 seconds were found. Choose a Spotify streaming history file.");
        Set("taste:import",hits.Values.OrderByDescending(x=>x.Plays).Take(1500).ToArray());
    }
    public async Task<Taste> ReadTaste(CancellationToken ct){
        await sessionLock.WaitAsync(ct);
        try{
            var prefs=Preferences;
            var status=prefs.Desktop?"Waiting for Spotify":"Desktop listening off";
            if(prefs.Desktop){
                try{
#if SMOKE
                    ListenSeed? now=null;
                    if(Environment.GetEnvironmentVariable("RESONANCE_DESKTOP_TEST")!="1")now=new("Tester","Studio mix");
                    else now=await DesktopSong(ct);
#else
                    var now=await DesktopSong(ct);
#endif
                    if(now!=null){
                        status="Playing on Spotify";
                        if(now!=lastDesktop&&Preferences.Desktop){
                            var prior=Get<LastPlay?>("taste:last",null);
                            var time=DateTimeOffset.UtcNow.ToUnixTimeSeconds();
                            if(prior?.Song!=now||time-prior.At>=90){
                                RecordSeed("taste:desktop",now);
                                Set("taste:last",new LastPlay(now,time));
                            }
                        }
                    }
                    lastDesktop=now;
                }catch(Exception e)when(!ct.IsCancellationRequested&&e is not Microsoft.Data.Sqlite.SqliteException){
                    status="Windows media controls unavailable";
                }
            }else lastDesktop=null;
            return new(Preferences,status,Get("taste:desktop",Array.Empty<ListenSeed>()),
                Get("taste:import",Array.Empty<ListenSeed>()),Get("taste:streams",Array.Empty<ListenSeed>()));
        }finally{sessionLock.Release();}
    }
    static async Task<ListenSeed?> DesktopSong(CancellationToken ct){
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(3500);
        var manager=await GlobalSystemMediaTransportControlsSessionManager.RequestAsync().AsTask(timeout.Token);
        foreach(var session in manager.GetSessions()){
            var app=session.SourceAppUserModelId;
            if(!(app.Equals("Spotify",StringComparison.OrdinalIgnoreCase)||app.EndsWith("Spotify.exe",StringComparison.OrdinalIgnoreCase)||
                app.StartsWith("SpotifyAB.SpotifyMusic_",StringComparison.OrdinalIgnoreCase)))continue;
            if(session.GetPlaybackInfo()?.PlaybackStatus!=GlobalSystemMediaTransportControlsSessionPlaybackStatus.Playing)continue;
            var props=await session.TryGetMediaPropertiesAsync().AsTask(timeout.Token);
            var artist=props?.Artist?.Trim()??"";
            var title=props?.Title?.Trim()??"";
            if(Useful(artist,title))return new(artist,title);
        }
        return null;
    }
    public async Task ClearSpotify(){
        await sessionLock.WaitAsync();
        try{
            Set("taste:settings",Preferences with{Desktop=false});
            Set("taste:desktop",Array.Empty<ListenSeed>());
            Set<LastPlay?>("taste:last",null);
            Set("taste:import",Array.Empty<ListenSeed>());
            lastDesktop=null;
        }finally{sessionLock.Release();}
    }
}
partial class Desk{
    void TasteRoutes(WebApplication web){
        web.MapGet("/api/taste",(CancellationToken ct)=>library.ReadTaste(ct));
        web.MapPost("/api/taste",(TasteSettings settings)=>{library.Set("taste:settings",settings);return settings;});
        web.MapPost("/api/taste/clear",async()=>{await library.ClearSpotify();return Results.Ok();});
        web.MapPost("/api/taste/stream",(ListenSeed song)=>{library.RecordSeed("taste:streams",song);return Results.Ok();});
        web.MapPost("/api/taste/import",async()=>{
            var files=await Dialog(()=>{
                using var pick=new OpenFileDialog{Multiselect=true,Title="Choose Spotify streaming history",Filter="Streaming history JSON|*.json"};
                return pick.ShowDialog(this)==DialogResult.OK?pick.FileNames:Array.Empty<string>();
            });
            if(files.Length!=0)await Task.Run(()=>library.ImportHistory(files));
            return new{imported=files.Length};
        });
    }
}
