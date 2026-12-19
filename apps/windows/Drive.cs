using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;

partial class Desk{
    record DesktopClient(string Id,string Secret);
    readonly SemaphoreSlim driveGate=new(1,1);
    static string RandomToken()=>WebEncoders.Base64UrlEncode(RandomNumberGenerator.GetBytes(32));
    static async Task<string> AuthorizeDrive(HttpClient http,DesktopClient client,CancellationToken ct){
        var state=RandomToken();
        var verifier=RandomToken();
        var challenge=WebEncoders.Base64UrlEncode(SHA256.HashData(Encoding.ASCII.GetBytes(verifier)));
        var callback=new TaskCompletionSource<string>(TaskCreationOptions.RunContinuationsAsynchronously);
        var builder=WebApplication.CreateEmptyBuilder(new WebApplicationOptions{ContentRootPath=AppContext.BaseDirectory});
        builder.Logging.ClearProviders();
        builder.WebHost.UseKestrelCore().ConfigureKestrel(o=>o.Listen(System.Net.IPAddress.Loopback,0));
        builder.Services.AddRouting();
        await using var listener=builder.Build();
        listener.MapGet("/",(HttpContext ctx)=>{
            var q=ctx.Request.Query;
            if(q["state"]!=state)return Results.BadRequest();
            var code=q["code"].ToString();
            ctx.Response.Headers.CacheControl="no-store";
            ctx.Response.OnCompleted(()=>{callback.TrySetResult(code);return Task.CompletedTask;});
            return Results.Text("Return to Resonance to check the result. You can close this tab.");
        });
        await listener.StartAsync(ct);
        var redirect=listener.Urls.Single()+"/";
        var url=QueryHelpers.AddQueryString("https://accounts.google.com/o/oauth2/v2/auth",new Dictionary<string,string?>{
            ["client_id"]=client.Id,["redirect_uri"]=redirect,["response_type"]="code",["prompt"]="select_account",
            ["scope"]="https://www.googleapis.com/auth/drive.appdata",["state"]=state,
            ["code_challenge"]=challenge,["code_challenge_method"]="S256"});
        Process.Start(new ProcessStartInfo(url){UseShellExecute=true});
        var code=await callback.Task.WaitAsync(ct);
        await listener.StopAsync(ct);
        if(code=="")throw new Bad("Google access cancelled.");
        using var response=await http.PostAsync("https://oauth2.googleapis.com/token",new FormUrlEncodedContent(new Dictionary<string,string>{
            ["code"]=code,["client_id"]=client.Id,["client_secret"]=client.Secret,["redirect_uri"]=redirect,
            ["grant_type"]="authorization_code",["code_verifier"]=verifier}),ct);
        if(!response.IsSuccessStatusCode)throw new Bad("Google sign-in failed. Check the desktop OAuth client.");
        using var doc=JsonDocument.Parse(await response.Content.ReadAsByteArrayAsync(ct));
        return doc.RootElement.GetProperty("access_token").GetString()!;
    }
    void DriveRoutes(WebApplication web){
        web.MapPost("/api/drive/setup",async()=>{
            var path=await Dialog(()=>{
                using var pick=new OpenFileDialog{Title="Choose Google Desktop OAuth client JSON",Filter="Google client JSON|*.json"};
                return pick.ShowDialog(this)==DialogResult.OK?pick.FileName:null;
            });
            if(path==null)return new{configured=false};
            if(new FileInfo(path).Length>65536)throw new Bad("Choose a desktop OAuth client file.");
            using var doc=JsonDocument.Parse(File.ReadAllBytes(path));
            if(!doc.RootElement.TryGetProperty("installed",out var config)||!config.TryGetProperty("client_id",out var id)||
                !config.TryGetProperty("client_secret",out var secret)||id.GetString()?.EndsWith(".apps.googleusercontent.com")!=true||string.IsNullOrEmpty(secret.GetString()))
                throw new Bad("Choose a Google OAuth client JSON for Desktop app.");
            var data=JsonSerializer.SerializeToUtf8Bytes(new DesktopClient(id.GetString()!,secret.GetString()!));
            library.Set("driveClient",Convert.ToBase64String(ProtectedData.Protect(data,null,DataProtectionScope.CurrentUser)));
            return new{configured=true};
        });
        web.MapPost("/api/drive/{action}",async(string action,CancellationToken ct)=>{
            if(action is not ("backup" or "restore"))throw new Bad("Unknown operation");
            if(!driveGate.Wait(0))throw new Bad("A Drive request is already running.");
            try{
                var saved=library.Get("driveClient","");
                if(saved=="")throw new Bad("Choose a Google Desktop OAuth client first.");
                var client=JsonSerializer.Deserialize<DesktopClient>(ProtectedData.Unprotect(Convert.FromBase64String(saved),null,DataProtectionScope.CurrentUser))!;
                using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeout.CancelAfter(TimeSpan.FromMinutes(3));
                using var http=new HttpClient(new HttpClientHandler{AllowAutoRedirect=false}){MaxResponseContentBufferSize=32*1024*1024};
                http.DefaultRequestHeaders.Authorization=new("Bearer",await AuthorizeDrive(http,client,timeout.Token));
                return await TransferBackup(http,action=="restore",timeout.Token);
            }catch(OperationCanceledException){throw new Bad("Google request timed out. Try again.");}
            catch(HttpRequestException){throw new Bad("Could not reach Google Drive. Check the connection and Drive API setup.");}
            finally{driveGate.Release();}
        });
    }
    async Task<object> TransferBackup(HttpClient http,bool restore,CancellationToken ct){
        const string files="https://www.googleapis.com/drive/v3/files";
        const string upload="https://www.googleapis.com/upload/drive/v3/files";
        const string name="resonance-v1.json";
        var url=QueryHelpers.AddQueryString(files,new Dictionary<string,string?>{["spaces"]="appDataFolder",["q"]=$"name='{name}' and trashed=false",["fields"]="files(id,modifiedTime)",["orderBy"]="modifiedTime desc",["pageSize"]="1"});
        var entries=await http.GetFromJsonAsync<JsonElement>(url,ct);
        var item=entries.GetProperty("files").EnumerateArray().FirstOrDefault();
        var id=item.ValueKind==JsonValueKind.Object?Uri.EscapeDataString(item.GetProperty("id").GetString()!):null;
        if(restore){
            if(id==null)throw new Bad("No backup found for this account and Google project.");
            using var res=await http.GetAsync(files+"/"+id+"?alt=media",ct);
            res.EnsureSuccessStatusCode();
            var backup=await res.Content.ReadFromJsonAsync<MusicBackup>(ct)??throw new Bad("Invalid backup");
            var date=item.GetProperty("modifiedTime").GetDateTime().ToLocalTime();
            var ok=await Dialog(()=>MessageBox.Show(this,$"Restore {backup.Lists.Length} playlists and {backup.Likes.Length} likes from {date:g}? This replaces local playlists, likes, history, EQ settings and custom photos. Scan your music first.","Restore Resonance",MessageBoxButtons.YesNo,MessageBoxIcon.Warning,MessageBoxDefaultButton.Button2)==DialogResult.Yes);
            if(!ok)return new{restored=false};
            library.RestoreBackup(backup);
            return new{restored=true};
        }
        var bytes=JsonSerializer.SerializeToUtf8Bytes(library.Backup());
        if(bytes.Length>32*1024*1024)throw new Bad("Backup exceeds 32 MB. Reduce custom photos.");
        using var body=new ByteArrayContent(bytes);
        body.Headers.ContentType=new("application/json");
        using var parts=new MultipartContent("related");
        parts.Add(new StringContent(JsonSerializer.Serialize(new{name,parents=new[]{"appDataFolder"}}),Encoding.UTF8,"application/json"));
        parts.Add(body);
        using var response=id==null?await http.PostAsync(upload+"?uploadType=multipart",parts,ct):
            await http.PatchAsync(upload+"/"+id+"?uploadType=media",body,ct);
        response.EnsureSuccessStatusCode();
        return new{saved=true};
    }
}
