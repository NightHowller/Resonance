using System.Collections.Concurrent;
using System.Net.Http.Headers;
using System.Text.Json;

partial class Catalog{
    record StreamSource(Uri Address,string Agent,DateTime Expires,string Format);
    readonly ConcurrentDictionary<(string Video,string Quality),StreamSource> streams=new();
    // InnerTube player payloads are reused across quality switches; signed URLs live for hours.
    readonly ConcurrentDictionary<string,(DateTime Expires,JsonElement Root)> players=new();
    readonly ConcurrentDictionary<string,string> streamErrors=new();
    readonly SemaphoreSlim resolveGate=new(3);
    public string? StreamError(string video)=>streamErrors.GetValueOrDefault(video);
#if SMOKE
    public Uri? TestAudio {get;set;}
    public int ResolveCount {get;private set;}
    public Func<string,CancellationToken,Task>? TestResolveWait {get;set;}
#endif
    // Serialize identical lookups without retaining a lock for every song ever played.
    sealed class StreamLookup { public readonly SemaphoreSlim Gate=new(1,1); public int Users; }
    readonly object lookupLock=new();
    readonly Dictionary<(string Video,string Quality),StreamLookup> lookups=new();
    readonly SemaphoreSlim background=new(4,4);
    public async Task Prepare(string video,string quality,CancellationToken ct){
        if(!ValidVideo(video))throw new Bad("Invalid recording");
        FormatFor(quality);
        if(!background.Wait(0))return;
        try{
            var source=await Resolve(video,quality,null,ct);
            await Warm(source,ct);
        }
        finally{background.Release();}
    }
    // Pull the first kilobyte so DNS, TLS and the connection pool are hot before playback starts.
    static async Task Warm(StreamSource source,CancellationToken ct){
        try{
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(8));
            using var req=new HttpRequestMessage(HttpMethod.Get,source.Address);
            req.Headers.TryAddWithoutValidation("User-Agent",source.Agent);
            req.Headers.Range=new(0,1023);
            using var res=await GClient.SendAsync(req,HttpCompletionOption.ResponseContentRead,timeout.Token);
            _=await res.Content.ReadAsByteArrayAsync(timeout.Token);
        }catch(Exception e)when(e is HttpRequestException or IOException or OperationCanceledException or Bad){}
    }
    async Task<StreamSource> Resolve(string video,string quality,string? format,CancellationToken ct){
        var key=(video,quality);
        StreamLookup lookup;
        lock(lookupLock){
            if(!lookups.TryGetValue(key,out lookup!))lookups.Add(key,lookup=new());
            lookup.Users++;
        }
        try{
            await lookup.Gate.WaitAsync(ct);
            try{return await ResolveCore(video,quality,format,ct);}
            finally{lookup.Gate.Release();}
        }finally{
            lock(lookupLock){
                if(--lookup.Users==0){lookups.Remove(key);lookup.Gate.Dispose();}
            }
        }
    }
    async Task<StreamSource> ResolveCore(string video,string quality,string? format,CancellationToken ct){
        var key=(video,quality);
        if(streams.TryGetValue(key,out var saved)&&saved.Expires>DateTime.UtcNow)return saved;
#if SMOKE
        if(TestAudio!=null&&(video=="testMusic01"||video.StartsWith("gateTest",StringComparison.Ordinal))){
            if(TestResolveWait!=null)await TestResolveWait(video,ct);
            if(video=="testMusic01")ResolveCount++;
            return streams[key]=new(TestAudio,GUa,DateTime.UtcNow.AddMinutes(5),"test");
        }
#endif
        StreamSource source;
        try{
            // yt-dlp hands back TVHTML5-edge URLs that answer open, offset and closed ranges,
            // so the element can buffer and seek across the whole file. InnerTube's ANDROID
            // edge only answers closed-from-zero spans, so it stays the fast fallback.
            source=await ToolResolve(video,quality,format,ct);
        }catch(Exception e)when((e is Bad or HttpRequestException or IOException or JsonException)&&!ct.IsCancellationRequested){
            source=SelectFormat(await PlayerRoot(video,ct),quality,format);
        }
        foreach(var old in streams.Where(x=>(x.Value.Expires)<DateTime.UtcNow))streams.TryRemove(old.Key,out _);
        return streams[key]=source;
    }
    // One player call answers every quality switch for the life of its signed URLs.
    async Task<JsonElement> PlayerRoot(string video,CancellationToken ct){
        if(players.TryGetValue(video,out var hit)&&hit.Expires>DateTime.UtcNow)return hit.Root;
        using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
        timeout.CancelAfter(TimeSpan.FromSeconds(12));
        var root=await InnerTube("player",new{
            videoId=video,
            contentCheckOk=true,
            racyCheckOk=true,
            context=new{client=new{clientName="ANDROID",clientVersion="20.10.38",hl="en",gl="US",osName="Android",osVersion="14",androidSdkVersion=34}}
        },timeout.Token);
        var status=Str(Prop(Prop(root,"playabilityStatus"),"status"));
        if(status is not("OK" or "PLAYABLE"))throw new Bad("YouTube reported "+(status??"an unknown state")+" for this recording.",502);
        var ttl=Expiry(Prop(Prop(root,"streamingData"),"expiresInSeconds"),300,21600);
        players[video]=(DateTime.UtcNow.AddSeconds(ttl),root);
        if(players.Count>64)foreach(var old in players.OrderBy(x=>x.Value.Expires).Select(x=>x.Key).Take(players.Count-32).ToArray())players.TryRemove(old,out _);
        return root;
    }
    static int Expiry(JsonElement seconds,int slack,int ceiling)=>seconds.ValueKind switch{
        JsonValueKind.Number when seconds.TryGetInt32(out var n)=>Math.Clamp(n-slack,600,ceiling),
        JsonValueKind.String when int.TryParse(seconds.GetString(),out var n)=>Math.Clamp(n-slack,600,ceiling),
        _=>1800};
    static StreamSource SelectFormat(JsonElement root,string quality,string? format){
        var data=Prop(root,"streamingData");
        var all=Arr(Prop(data,"adaptiveFormats")).Concat(Arr(Prop(data,"formats"))).ToArray();
        var audio=all.Where(f=>(Str(Prop(f,"mimeType"))??"").StartsWith("audio/",StringComparison.OrdinalIgnoreCase)).ToArray();
        var pool=audio.Length>0?audio:all;
        if(pool.Length==0)throw new Bad("No audio formats available.",502);
        static long Bits(JsonElement f)=>f.TryGetProperty("bitrate",out var b)&&b.ValueKind==JsonValueKind.Number?b.GetInt64()
            :f.TryGetProperty("averageBitrate",out var a)&&a.ValueKind==JsonValueKind.Number?a.GetInt64():0;
        static long Hertz(JsonElement f){
            var s=Prop(f,"audioSampleRate");
            return s.ValueKind==JsonValueKind.Number?s.GetInt64():s.ValueKind==JsonValueKind.String&&long.TryParse(s.GetString(),out var v)?v:0;
        }
        static bool M4a(JsonElement f)=>(Str(Prop(f,"mimeType"))??"").Contains("mp4",StringComparison.OrdinalIgnoreCase);
        var m4a=pool.Where(M4a).ToArray();
        var webm=pool.Where(f=>!M4a(f)).ToArray();
        var lowM4a=m4a.OrderBy(Bits).ToArray();
        var lowPool=pool.OrderBy(Bits).ToArray();
        var leanWebm=webm.Where(f=>Bits(f) is >0 and <=100_000).OrderByDescending(Bits).ToArray();
        var leanM4a=m4a.Where(f=>Bits(f) is >0 and <=100_000).OrderByDescending(Bits).ToArray();
        var richM4a=m4a.OrderByDescending(Bits).ThenByDescending(Hertz).ToArray();
        var richPool=pool.OrderByDescending(Bits).ThenByDescending(Hertz).ToArray();
        JsonElement chosen=quality switch{
            "small"=>lowM4a.Length>0?lowM4a[0]:lowPool[0],
            "balanced"=>leanWebm.Length>0?leanWebm[0]:leanM4a.Length>0?leanM4a[0]:lowM4a.Length>0?lowM4a[0]:lowPool[0],
            "best"=>richM4a.Length>0?richM4a[0]:richPool[0],
            _=>richPool[0]
        };
        // A retry hint from Listen prefers one container over the other.
        if(format!=null){
            var hinted=format.Contains("ext=m4a")?m4a:format.Contains("ext=webm")?webm:Array.Empty<JsonElement>();
            if(hinted.Length>0)chosen=hinted.OrderByDescending(Bits).First();
        }
        var url=Str(Prop(chosen,"url"));
        if(string.IsNullOrEmpty(url))throw new Bad("Selected format has no direct URL.",502);
        if(!Uri.TryCreate(url,UriKind.Absolute,out var uri)||uri.Scheme is not("http" or "https")||string.IsNullOrEmpty(uri.Host))
            throw new Bad("No direct audio stream available.",502);
        var itag=chosen.TryGetProperty("itag",out var id)&&id.ValueKind==JsonValueKind.Number?id.GetInt64().ToString():"audio";
        var ttl=Expiry(Prop(data,"expiresInSeconds"),300,7200);
        return new(uri,GUa,DateTime.UtcNow.AddSeconds(ttl),itag);
    }
    async Task<StreamSource> ToolResolve(string video,string quality,string? format,CancellationToken ct){
        string? info=null;
        await resolveGate.WaitAsync(ct);
        try{
            using var timeout=CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(28));
            var psi=Tool(video,quality,"--dump-json","--no-warnings","--extractor-retries","1","--retries","1");
            // A resumed range must always refer to the same encoding and byte offsets.
            psi.ArgumentList[psi.ArgumentList.IndexOf("-f")+1]=format??FormatFor(quality).Replace("audio[","audio[protocol=https][");
            await Execute(psi,line=>info=line,timeout.Token);
        }finally{resolveGate.Release();}
        using var doc=JsonDocument.Parse(info??"{}");
        var root=doc.RootElement;
        if(!Uri.TryCreate(Str(Prop(root,"url")),UriKind.Absolute,out var uri)||uri.Scheme!="https"||
            !uri.Host.EndsWith(".googlevideo.com",StringComparison.OrdinalIgnoreCase)||!uri.IsDefaultPort)
            throw new Bad("No direct audio stream available.",502);
        var agent=Str(Prop(Prop(root,"http_headers"),"User-Agent"))??GUa;
        var selected=Str(Prop(root,"format_id"))??throw new Bad("No audio format available.",502);
        return new(uri,agent,DateTime.UtcNow.AddMinutes(30),selected);
    }
    public async Task Listen(string video,HttpContext ctx){
        if(!ValidVideo(video))throw new Bad("Invalid recording");
        var ct=ctx.RequestAborted;
        var quality=ctx.Request.Query["quality"].ToString();
        if(quality is not ("max" or "best" or "balanced" or "small"))quality=Get("sound",Sound.Default).Quality;
        var key=(video,quality);
        streamErrors.TryRemove(video,out _);
        RangeHeaderValue? range=null;
        if(RangeHeaderValue.TryParse(ctx.Request.Headers.Range,out var requested)&&requested.Ranges.Count==1)
            range=requested;
        var from=range?.Ranges.First().From??0;
        var to=range?.Ranges.First().To;
        string? format=null;
        for(int attempt=0;attempt<3;attempt++){
            try{
                var src=await Resolve(video,quality,format,ct);
                format=src.Format;
                // Mobile googlevideo edges answer closed ranges only and cap one response near
                // 1-2 MiB; ask for the whole remaining span first, then fall back to a 1 MiB
                // window when the edge rejects it. Desktop (TVHTML5) edges accept the full span.
                long clen=ClenOf(src.Address);
                long end=to ?? (clen>0 ? clen-1 : from+(1L<<20));
                if(attempt>0)end=Math.Min(end,from+(1L<<20));
                using var req=new HttpRequestMessage(HttpMethod.Get,src.Address);
                req.Headers.TryAddWithoutValidation("User-Agent",src.Agent);
                req.Headers.Range=new RangeHeaderValue(from,end);
                using var result=await GClient.SendAsync(req,HttpCompletionOption.ResponseHeadersRead,ct);
                var headers=result.Content.Headers;
                if(!result.IsSuccessStatusCode&&(int)result.StatusCode!=416)
                    throw new Bad("Audio server returned HTTP "+(int)result.StatusCode+".",502);
                var response=ctx.Response;
                response.StatusCode=(int)result.StatusCode;
                response.ContentType=headers.ContentType?.MediaType??"audio/mp4";
                response.ContentLength=headers.ContentLength;
                response.Headers.AcceptRanges="bytes";
                if(headers.ContentRange!=null)response.Headers.ContentRange=headers.ContentRange.ToString();
                using var idle=CancellationTokenSource.CreateLinkedTokenSource(ct);
                await using var audio=await result.Content.ReadAsStreamAsync(ct);
                var buffer=new byte[65536];
                while(true){
                    idle.CancelAfter(TimeSpan.FromSeconds(18));
                    var count=await audio.ReadAsync(buffer,idle.Token);
                    if(count==0)break;
                    idle.CancelAfter(Timeout.Infinite);
                    await response.Body.WriteAsync(buffer.AsMemory(0,count),ct);
                }
                return;
            }catch(Exception e)when(!ct.IsCancellationRequested&&e is Bad or HttpRequestException or IOException or OperationCanceledException or JsonException){
                streams.TryRemove(key,out _);
                if(!ctx.Response.HasStarted){
                    ctx.Response.ContentLength=null;
                    ctx.Response.Headers.Remove("Content-Range");
                    ctx.Response.Headers.Remove("Accept-Ranges");
                }
                if(attempt<2&&!ctx.Response.HasStarted){
                    if(attempt==0)format=quality=="balanced"?"bestaudio[protocol=https][ext=m4a]/bestaudio[protocol=https]":
                        "bestaudio[protocol=https][ext=webm]/bestaudio[protocol=https]";
                    if(e is not Bad)await Task.Delay(300,ct);
                    continue;
                }
                var message=e switch{
                    OperationCanceledException=>"The audio server timed out.",
                    Bad b when b.Message.Contains("Sign in",StringComparison.OrdinalIgnoreCase)=>"YouTube requires sign-in for this recording.",
                    Bad b when b.Message.StartsWith("Audio server")=>b.Message,
                    Bad=>"YouTube did not provide a playable audio source.",
                    _=>"The audio connection was interrupted."
                };
                streamErrors[video]=message;
                if(ctx.Response.HasStarted){ctx.Abort();return;}
                throw new Bad(message,502);
            }
        }
    }
    static long ClenOf(Uri address){
        var match=System.Text.RegularExpressions.Regex.Match(address.Query,"[?&]clen=(\\d+)");
        return match.Success&&long.TryParse(match.Groups[1].Value,out var n)?n:0;
    }
}