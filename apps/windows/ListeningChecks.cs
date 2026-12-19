#if SMOKE
using System.Net;
partial class Desk{
    async Task TestPublicPlayback(){
        var count=library.All().Count;
        var query=System.Text.Json.JsonSerializer.Serialize(Environment.GetEnvironmentVariable("RESONANCE_TEST_QUERY")??"Runaway (feat. Pusha T)");
        await Js("document.querySelector('[title=Global]').click()");
        await WaitFor("document.querySelector('#gsearch')");
        await Js("var g=document.querySelector('#gsearch');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(g,"+query+");g.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelector('.hits .stream')");
        Log("Selected "+await Js("document.querySelector('.stream').closest('.mini').innerText"));
        await Js("document.querySelector('.stream').click()");
        for(var i=0;i<250;i++){
            await Task.Delay(200);
            if(await Js("!!document.querySelector('audio').error")=="true")throw new Exception(await Js("document.querySelector('audio').error.message"));
            if(await Js("document.querySelector('audio').currentTime>2")=="true")break;
        }
        await WaitFor("document.querySelector('audio').currentTime>2");
        Log("PASS live playback "+await Js("document.querySelector('audio').duration"));
        await Js("document.querySelector('audio').currentTime=60");
        await WaitFor("document.querySelector('audio').currentTime>61");
        Log("PASS live seek and playback");
        await Js("document.querySelector('[title=Equalizer]').click()");
        await WaitFor("parseInt(document.querySelector('.peak span')?.innerText)>0");
        await CaptureUi(1440,900,"live-eq");
        Check(true,"live audio drives the EQ");
        Check(library.All().Count==count,"live search leaves library unchanged");
    }
    async Task TestListening(){
        await Js("document.querySelector('[title=Home]').click()");
        await WaitFor("document.querySelector('.feature .primary')");
        await Js("document.querySelector('.feature .primary').click()");
        await WaitFor("document.querySelector('audio').currentTime>.2 && !document.querySelector('audio').paused");
        Check(library.Playback.Queue.Length==5,"daily mix plays through Resonance");
        await Js("document.querySelector('audio').pause()");
        var first=await library.ReadTaste(default);
        var second=await library.ReadTaste(default);
        Check(first.Spotify.Length==1&&first.Spotify.SequenceEqual(second.Spotify)&&second.Spotify.Single().Plays==1,"Spotify session deduplicated across polls");
        var history=Path.Combine(Test,"StreamingHistory.json");
        File.WriteAllText(history,"""
          [{"artistName":"Tester","trackName":"Tone 1","msPlayed":42000},
           {"master_metadata_album_artist_name":"Tester","master_metadata_track_name":"Tone 1","ms_played":71000},
           {"artistName":"Skipped","trackName":"Sample","msPlayed":500}]
          """);
        library.ImportHistory([history]);
        Check((await library.ReadTaste(default)).Imported.Single().Plays==2,"both history formats and short skips");
        await library.ClearSpotify();
        var cleared=await library.ReadTaste(default);
        Check(cleared.Spotify.Length+cleared.Imported.Length==0&&!cleared.Settings.Desktop,"forget Spotify listening");
        Check(library.Get("sound",Sound.Default).Memory?.Bands[0]==7,"EQ memory survives restart");
        Check(library.Get("sound",Sound.Default).Sensitivity==180,"beat sensitivity survives restart");
        Check(library.Get("sound",Sound.Default).Bands[0]==7,"EQ survives restart");
        var mock=WebApplication.CreateSlimBuilder();
        mock.Logging.ClearProviders();mock.WebHost.UseKestrel(o=>o.Listen(IPAddress.Loopback,0));
        await using var server=mock.Build();

        int requests=0;
        server.MapGet("/audio",()=>Interlocked.Increment(ref requests)==1?Results.StatusCode(503):Results.File(Path.Combine(AppContext.BaseDirectory,"fixture.m4a"),"audio/mp4",enableRangeProcessing:true));
        server.MapGet("/lyrics",()=>new[]{new{artistName="Tester",trackName="Blue Sky",duration=9,syncedLyrics="[00:00.00]Test line\n[00:04.00]Second line"}});
        server.MapPost("/youtubei/v1/music/get_search_suggestions",()=>Results.Json(new{contents=new[]{new{searchSuggestionsSectionRenderer=new{contents=new[]{new{searchSuggestionRenderer=new{suggestion="blue"}}}}}}}));
        var artistName=library.All().First().Track.Artist;
        server.MapPost("/youtubei/v1/search",async (HttpRequest req)=>{
            if(req.Query["continuation"]=="more")
                return Results.Json(new{continuationContents=new{musicShelfContinuation=new{contents=Enumerable.Range(1,30).Select(i=>new{title="Blue "+i,videoId="testSong"+i.ToString("000")})}}});
            using var query=await System.Text.Json.JsonDocument.ParseAsync(req.Body);
            if(query.RootElement.GetProperty("query").GetString()==artistName){
                var artist=new{title=artistName,subtitle="Artist",browseId="UCtest",thumbnail=new{musicThumbnailRenderer=new{thumbnail=new{thumbnails=new[]{new{url="test-cover"}}}}}};
                var section=new{musicShelfRenderer=new{contents=new[]{artist}}};
                var tab=new{tabRenderer=new{content=new{sectionListRenderer=new{contents=new[]{section}}}}};
                return Results.Json(new{contents=new{tabbedSearchResultsRenderer=new{tabs=new[]{tab}}}});
            }
            if(query.RootElement.GetProperty("query").GetString()=="bule")return Results.Json(new{});
            return Results.Text("""
        {"contents":{"tabbedSearchResultsRenderer":{"tabs":[{"tabRenderer":{"content":{"sectionListRenderer":{"contents":[{"musicShelfRenderer":{"continuations":[{"nextContinuationData":{"continuation":"more"}}],"contents":[{"musicResponsiveListItemRenderer":{"title":{"simpleText":"Blue Sky"},"subtitle":{"simpleText":"Song • Tester • Signal • 0:09"},"playlistItemData":{"videoId":"testMusic01"},"thumbnail":{"musicThumbnailRenderer":{"thumbnail":{"thumbnails":[{"url":"test-cover"}]}}}}}]}}]}}}}]}}}
        ""","application/json");});
        server.MapPost("/youtubei/v1/player",async (HttpRequest req)=>{
            using var query=await System.Text.Json.JsonDocument.ParseAsync(req.Body);
            var id=query.RootElement.GetProperty("videoId").GetString();
            var host="http://"+req.Headers.Host;
            return Results.Json(new{
                playabilityStatus=new{status="OK"},
                videoDetails=new{videoId=id,title="Blue Sky",author="Tester",lengthSeconds="9"},
                streamingData=new{
                    expiresInSeconds=21540,
                    formats=Array.Empty<object>(),
                    adaptiveFormats=new object[]{
                        new{itag=599,mimeType="audio/mp4; codecs=\"mp4a.40.5\"",bitrate=32250,audioSampleRate="22050",url=host+"/audio?itag=599"},
                        new{itag=140,mimeType="audio/mp4; codecs=\"mp4a.40.2\"",bitrate=129502,audioSampleRate="44100",url=host+"/audio?itag=140"},
                        new{itag=251,mimeType="audio/webm; codecs=\"opus\"",bitrate=136544,audioSampleRate="48000",url=host+"/audio?itag=251"}
                    }
                }
            });
        });
        await server.StartAsync();
        var url=server.Urls.Single();
        var prior=library.Endpoint;
        library.SetEndpoint(url);
        library.TestAudio=new Uri(url+"/audio");
        // Two IDs that would have shared the previous 128-way lock.
        const string blocked="gateTest000";
        string other=Enumerable.Range(1,999).Select(i=>"gateTest"+i.ToString("000"))
            .First(id=>(((id,"max").GetHashCode() & 127)==((blocked,"max").GetHashCode() & 127)));
        var entered=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var unblock=new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        library.TestResolveWait=(id,ct)=>{
            if(id!=blocked)return Task.CompletedTask;
            entered.TrySetResult();
            return unblock.Task.WaitAsync(ct);
        };
        requests=1;
        var slow=library.Prepare(blocked,"max",default);
        try{
            await entered.Task.WaitAsync(TimeSpan.FromSeconds(2));
            using var probe=new HttpClient{BaseAddress=new Uri(origin),Timeout=TimeSpan.FromSeconds(2)};
            probe.DefaultRequestHeaders.Add("X-Resonance",secret);
            probe.DefaultRequestHeaders.Range=new(0,1023);
            using var foreground=await probe.GetAsync("/api/listen/"+other+"?quality=max");
            Check((int)foreground.StatusCode==206&&!slow.IsCompleted,"unrelated playback starts while background resolve is blocked");
        }finally{
            unblock.TrySetResult();await slow;library.TestResolveWait=null;
            requests=0;
        }
        library.Set("onlinePhotos",true);
        var portrait=await library.Portrait(library.All().First().Track.Id,default);
        Check(portrait is Microsoft.AspNetCore.Http.HttpResults.FileContentHttpResult,"online artist portrait from matching artist");
        library.Set("onlinePhotos",false);
        var matches=await library.Search("bule","songs",50,default);
        Check(matches.Length==31&&matches[0].Title=="Blue Sky","spelling suggestion and additional search pages");
        await Js("document.querySelector('.discover button').click()");
        await WaitFor("document.querySelector('.home')?.innerText.includes('Blue Sky')");
        Check(true,"home shows new songs from a preferred artist");
        int count=library.All().Count;
        await Js("document.querySelector('[title=Global]').click()");
        await WaitFor("document.querySelector('#gsearch')");
        await Js("var g=document.querySelector('#gsearch');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(g,'blue');g.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelector('.stream')");
        await Task.Delay(700);
        await Js("document.querySelector('.quality button:last-of-type').click()");
        await WaitFor("document.querySelector('.quality button:last-of-type').getAttribute('aria-pressed')==='true'");
        var resolvedBefore=library.ResolveCount;
        await library.Prepare("testMusic01","max",CancellationToken.None);
        Check(library.ResolveCount==resolvedBefore+1,"Max preparation resolves without downloading audio");
        requests=0;
        await Js("document.querySelector('.stream').click()");
        await WaitFor("document.querySelector('#current').innerText==='Blue Sky' && document.querySelector('audio').currentTime>.3");
        Check(library.ResolveCount==resolvedBefore+2,"new stream source after transient HTTP 503");
        Check(library.All().Count==count&&library.Playback.Queue[0].Online!=null,"stream plays without saving audio");
        await Js("document.querySelector('audio').currentTime=5");
        await WaitFor("document.querySelector('audio').currentTime>5.2");
        await Js("document.querySelector('audio').pause();document.querySelector('.quality button').click()");
        await WaitFor("document.querySelector('.quality button').getAttribute('aria-pressed')==='true'");
        Check(Catalog.WatchLink("testMusic01")=="https://www.youtube.com/watch?v=testMusic01","YouTube watch link");
        await Js("document.querySelector('.hits .watch').click()");
        await WaitFor("document.querySelector('.theater iframe')?.src.includes('/embed/testMusic01')===true");
        Check(true,"video theater opens inside the app");
        await Js("document.querySelector('.theater [title=\"Close video\"]').click()");
        await WaitFor("!document.querySelector('.theater')");
        Check(true,"theater closes");
        await Js("document.querySelector('.hits [title=Download]').click()");
        await WaitFor("document.querySelector('progress')?.value===43.5");
        Check(true,"transfer progress");
        await CaptureUi(1440,900,"download");
        await WaitFor("document.querySelector('.transfer.done')");
        var job=library.JobList.Single();
        var m=library.All(job.TrackId).Single();
        Check(job.Quality=="small"&&m.Track.Title=="Blue Sky"&&m.Track.Artist=="Tester"&&m.Track.Album=="Signal"&&m.Track.Art,"quality choice and library metadata");
        using(var tags=TagLib.File.Create(m.Path))Check(tags.Tag.Title=="Blue Sky"&&tags.Tag.FirstPerformer=="Tester"&&tags.Tag.Pictures.Length>0&&tags.Tag.Lyrics.Contains("Second line"),"embedded M4A cover and lyrics");
        var refreshed=await library.Refresh(m.Track.Id,default);
        Check(refreshed.Id==m.Track.Id&&refreshed.Title=="Blue Sky","refresh keeps track identity");
        library.Scan(null);
        Check(library.All(m.Track.Id).Single().Track.Art,"rescan keeps artwork");
        await Js("document.querySelector('[title=Lyrics]').click()");
        await WaitFor("document.querySelector('.lyrics .current')?.innerText==='Second line'");
        await WaitFor("document.querySelector('.lyrics').scrollTop>20");
        await Js("document.querySelector('.lyrics').dispatchEvent(new WheelEvent('wheel',{bubbles:true}));document.querySelector('.lyrics').scrollTop=0");
        await WaitFor("document.querySelector('.lyricTools button').getAttribute('aria-pressed')==='false'");
        await Js("document.querySelector('.lyricTools button').click()");
        await WaitFor("document.querySelector('.lyrics').scrollTop>20");
        Check(true,"lyrics follow playback and resume after manual scrolling");
        await Js("document.querySelector('.lyrics button').click()");
        await WaitFor("document.querySelector('audio').currentTime<1");
        Check(true,"synced lyrics highlight and seek");
        await RemixClick("[title=\"Now Playing\"]");
        await WaitFor("document.querySelector('#remixNow:disabled') && document.querySelector('#remixDemo:enabled')");
        Check(await Js("document.querySelector('main').innerText.includes('Remix unavailable')")=="true",
            "online track explains unavailable Remix and offers the original demo");
        library.SetEndpoint(prior);
        await server.StopAsync();
        if(Environment.GetEnvironmentVariable("RESONANCE_PUBLIC_STREAM")=="1"){
            using var client=new HttpClient{BaseAddress=new Uri(origin)};
            client.DefaultRequestHeaders.Add("X-Resonance",secret);
            client.DefaultRequestHeaders.Range=new(0,1023);
            using var response=await client.GetAsync("/api/listen/ZnJeSkW8IiM",HttpCompletionOption.ResponseHeadersRead);
            Log("Stream response "+response.StatusCode+" length "+response.Content.Headers.ContentLength);
            if(!response.IsSuccessStatusCode)Log((await response.Content.ReadAsStringAsync()).Split('?')[0]);
            Check((int)response.StatusCode==206&&(await response.Content.ReadAsByteArrayAsync()).Length==1024,"YouTube audio through app proxy");
        }
    }
}
#endif

