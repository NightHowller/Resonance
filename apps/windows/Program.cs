using Microsoft.Web.WebView2.WinForms;
using Microsoft.Web.WebView2.Core;
using System.Net;
using System.Security.Cryptography;
using System.Text.Json;
using Microsoft.Extensions.FileProviders;
using Microsoft.AspNetCore.Hosting.Server;
using Microsoft.AspNetCore.Hosting.Server.Features;
using System.Diagnostics;

partial class Desk : Form {
    readonly WebView2 view=new(){Dock=DockStyle.Fill,DefaultBackgroundColor=Color.FromArgb(249,246,237)};
    readonly Catalog library;
    readonly string secret=Convert.ToHexString(RandomNumberGenerator.GetBytes(32));
    WebApplication? app;
    string origin="";
    [STAThread]
    static void Main(){
        ApplicationConfiguration.Initialize();
#if SMOKE
        Smoke();
#else
        using var mutex=new Mutex(true,@"Local\ResonanceNextDesktop",out bool first);
        if(!first){MessageBox.Show("Resonance is already open.");return;}
        try{Application.Run(new Desk(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"ResonanceNext","User")));}
        catch{MessageBox.Show("Could not open the library. Check that your profile is writable and this version supports the database.");}
#endif
    }
    Desk(string data){
        library=new(data);
        Text="Resonance";MinimumSize=new(760,540);Size=new(1440,900);StartPosition=FormStartPosition.CenterScreen;
#if SMOKE
        // Keep automated WebView clicks separate from the active desktop.
        StartPosition=FormStartPosition.Manual;
        Location=new Point(SystemInformation.VirtualScreen.Left-4000,0);
        ShowInTaskbar=false;
#endif
        BackColor=view.DefaultBackgroundColor;Controls.Add(view);
        Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        HandleCreated+=(_,_)=>SetCaption(library.Get("theme",new Theme(false)).Dark);
        Shown+=async (_,_)=>{
            try{
                await Start();
                var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(data,"WebView"),new CoreWebView2EnvironmentOptions("--autoplay-policy=no-user-gesture-required"));
                await view.EnsureCoreWebView2Async(env);
                var core=view.CoreWebView2;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.AreDefaultContextMenusEnabled=false;
                core.Settings.IsPasswordAutosaveEnabled=false;
                core.Settings.IsGeneralAutofillEnabled=false;
                core.Settings.AreHostObjectsAllowed=false;
                core.Settings.IsWebMessageEnabled=false;
                core.NewWindowRequested+=(_,e)=>{
                    e.Handled=true;
                    // Popup requests belong to the user's browser, not a second WebView.
                    if(Uri.TryCreate(e.Uri,UriKind.Absolute,out var u)&&(u.Scheme is "http" or "https"))
                        try{Process.Start(new ProcessStartInfo(u.ToString()){UseShellExecute=true});}catch{}
                };
                core.NavigationStarting+=(_,e)=>e.Cancel=!e.Uri.StartsWith(origin+"/",StringComparison.Ordinal);
                core.PermissionRequested+=(_,e)=>e.State=CoreWebView2PermissionState.Deny;
                core.AddWebResourceRequestedFilter("*",CoreWebView2WebResourceContext.All);
                core.WebResourceRequested+=(_,e)=>{
                    // Remote sub-resources (theater embeds, artwork) pass through untouched.
                    if(e.Request.Uri.StartsWith(origin+"/",StringComparison.Ordinal))
                        e.Request.Headers.SetHeader("X-Resonance",secret);
                };
                core.Navigate(origin+"/");
#if SMOKE
                await Exercise();
#endif
            }catch(Exception e){
#if SMOKE
                Fail(e);
#else
                MessageBox.Show("Resonance couldn't start. Check Windows WebView2 and local storage. ("+e.GetType().Name+")");
#endif
                Close();
            }
        };
        bool closing=false;
        FormClosing+=async (_,e)=>{
            if(closing||view.CoreWebView2==null||e.CloseReason!=CloseReason.UserClosing)return;
            closing=true;e.Cancel=true;
            try{
                var snapshot=await view.CoreWebView2.ExecuteScriptAsync("(()=>{const a=document.querySelector('audio');if(!a?.currentSrc||a.error)return null;a.pause();return [new URL(a.currentSrc).pathname.split('/').pop(),a.currentTime]})()").WaitAsync(TimeSpan.FromSeconds(1));
                using var data=JsonDocument.Parse(snapshot);
                var state=library.Playback;
                if(data.RootElement.ValueKind==JsonValueKind.Array&&state.Index>=0&&state.Queue[state.Index].TrackId==data.RootElement[0].GetString())
                    library.Save(state with{Seconds=data.RootElement[1].GetDouble()});
            }catch(Exception){ /* A periodic checkpoint remains if the renderer is unresponsive. */ }
            BeginInvoke(Close);
        };
        FormClosed+=(_,_)=>{view.Dispose();if(app!=null)Task.Run(()=>app.StopAsync(TimeSpan.FromSeconds(2))).Wait(2500);};
    }
    Task<T> Dialog<T>(Func<T> select)=>InvokeAsync(select);
    string? SelectFolder(){
#if SMOKE
        return Fixture;
#else
        using var dlg=new FolderBrowserDialog{Description="Add music you own or have permission to play",UseDescriptionForTitle=true};
        return dlg.ShowDialog(this)==DialogResult.OK?dlg.SelectedPath:null;
#endif
    }
    async Task Start(){
        var builder=WebApplication.CreateEmptyBuilder(new WebApplicationOptions{ContentRootPath=AppContext.BaseDirectory});
        builder.Logging.ClearProviders();
        builder.WebHost.UseKestrelCore().ConfigureKestrel(o=>{o.Listen(IPAddress.Loopback,0);o.Limits.MaxRequestBodySize=16*1024*1024;});
        builder.Services.AddRouting();
        app=builder.Build();
        app.Use(async(ctx,next)=>{
            var r=ctx.Request;
            if(r.Host.Value!=origin[7..]||r.Headers["X-Resonance"]!=secret||(r.Headers.ContainsKey("Origin")&&r.Headers.Origin!=origin)){
                ctx.Response.StatusCode=403;return;
            }
            var h=ctx.Response.Headers;
            h.CacheControl="no-store";h.XContentTypeOptions="nosniff";
            h.ContentSecurityPolicy="default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; frame-src https://www.youtube.com https://www.youtube-nocookie.com";
            try{await next();}
            catch(Exception e) when(!ctx.Response.HasStarted){
#if SMOKE
                if(r.Path.StartsWithSegments("/api/listen"))Log(e.GetType().Name+" "+e.Message.Split('?')[0]);
#endif
                var err=e switch{
                    Bad b=>b,IOException or UnauthorizedAccessException=>new Bad("File unavailable. Check your drive and rescan.",404),
                    JsonException or BadHttpRequestException or ArgumentException or NullReferenceException=>new Bad("Check the request format."),
                    _=>new Bad("Could not complete the operation.",500)};
                ctx.Response.StatusCode=err.Status;
                await ctx.Response.WriteAsJsonAsync(new{error=new{code=err.Status,message=err.Message}});
            }
        });
        var files=new PhysicalFileProvider(Path.Combine(AppContext.BaseDirectory,"ui"));
        app.UseStaticFiles(new StaticFileOptions{FileProvider=files});
        app.MapGet("/",()=>Results.File(Path.Combine(files.Root,"index.html"),"text/html"));
        app.MapGet("/api/library",()=>library.Snapshot());
        app.MapGet("/api/status",()=>new{scanning=library.Scanning,count=library.Count,rejected=library.Rejected});
        app.MapPost("/api/scan",async(bool add)=>{
            var folder=add?await Dialog(SelectFolder):null;
            if(!add||folder!=null)await Task.Run(()=>library.Scan(folder));
            return new{cancelled=add&&folder==null,library.Count,library.Rejected};
        });
        VideoRoutes(app);
        RoomRoutes(app);
        RemixRoutes(app);
        GlobalRoutes(app);
        TasteRoutes(app);
        PhotoRoutes(app);
        DriveRoutes(app);
        app.MapGet("/api/search",(string q,int offset=0,int limit=200)=>q.Length<=160&&offset>=0&&limit is >=1 and <=1000?library.Search(q,offset,limit):throw new Bad("Invalid query"));
        app.MapGet("/api/track/{id}",(string id)=>library.All(id).FirstOrDefault()?.Track??throw new Bad("Unknown track",404));
        app.MapGet("/api/album/{id}",(string id)=>Group(id,true));
        app.MapGet("/api/artist/{id}",(string id)=>Group(id,false));
        app.MapGet("/api/media/{id}",(string id)=>library.Stream(id,false));
        app.MapGet("/api/art/{id}",(string id)=>library.Stream(id,true));
        app.MapPost("/api/player",(Player p)=>{library.Save(p);return new{saved=true};});
        More(app);
        await app.StartAsync();
        origin=app.Services.GetRequiredService<IServer>().Features.Get<IServerAddressesFeature>()!.Addresses.Single();
    }
    IEnumerable<Track> Group(string id,bool album){
        var t=library.All(id).FirstOrDefault()?.Track??throw new Bad("Unknown track",404);
        return library.All().Select(m=>m.Track).Where(x=>album?x.Album==t.Album&&x.AlbumArtist==t.AlbumArtist:x.Artist==t.Artist).OrderBy(x=>x.Number);
    }
    partial void More(WebApplication app);
}



