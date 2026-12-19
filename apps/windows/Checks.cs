#if SMOKE
using System.Net;
using System.Text.Json;
using System.Text;

partial class Desk{
    static void Check(bool yes,string label){
        if(!yes)throw new Exception("FAIL "+label);
        Log("PASS "+label);
    }
    static async Task Reject(Func<Task> act,string label){
        try{await act();}catch(Exception e)when(e is Bad or OperationCanceledException or JsonException or InvalidOperationException){Check(true,label);return;}
        throw new Exception("Unexpected success "+label);
    }
    async Task Checks(){
        var ts=library.All().Select(m=>m.Track).OrderBy(t=>t.Number).ToArray();
        var one=ts[0];var two=ts[1];
        using var client=new HttpClient{BaseAddress=new Uri(origin)};
        Check((int)(await client.GetAsync("/api/library")).StatusCode==403,"session required");
        client.DefaultRequestHeaders.Add("X-Resonance",secret);
        client.DefaultRequestHeaders.Add("Origin","https://untrusted.invalid");
        Check((int)(await client.GetAsync("/api/library")).StatusCode==403,"reject other origins");
        client.DefaultRequestHeaders.Remove("Origin");
        foreach(var enabled in new[]{true,false}){
            var mode=await client.PostAsJsonAsync("/api/cover-mode",enabled);
            Check(mode.IsSuccessStatusCode&&await client.GetFromJsonAsync<bool>("/api/cover-mode")==enabled,"artwork preference "+enabled);
        }
        Check(!(await client.GetStringAsync("/api/library")).Contains("music\\\\"),"renderer has no paths");
        client.DefaultRequestHeaders.Range=new(44,143);
        var res=await client.GetAsync("/api/media/"+one.Id);
        Check((int)res.StatusCode==206&&(await res.Content.ReadAsByteArrayAsync()).Length==100,"range 206");
        client.DefaultRequestHeaders.Range=new(99999999,null);
        Check((int)(await client.GetAsync("/api/media/"+one.Id)).StatusCode==416,"range 416");
        client.DefaultRequestHeaders.Range=null;
        Check((int)(await client.GetAsync("/api/media/unknown")).StatusCode==404,"unknown media 404");
        await Reject(()=>{using var f=library.Open(library.All(one.Id).Single() with{Path=Path.Combine(Test,"log")});return Task.CompletedTask;},"outside root");
        Check(one.Hz==44100&&one.Bits==16,"verified WAV metadata");
        await Js("document.querySelectorAll('[title=\"Play next\"]')[0].click()");
        await WaitFor("document.querySelectorAll('.queueTitle').length===5");
        await Js("document.querySelectorAll('[title=\"Add to queue\"]')[1].click()");
        await WaitFor("document.querySelectorAll('.queueTitle').length===6");
        await Task.Delay(250);
        Check(library.Playback.Queue.Select(x=>x.TrackId).SequenceEqual(new[]{one.Id,two.Id,one.Id,ts[2].Id,ts[4].Id,two.Id}),"play next vs append");
        await Js("document.querySelectorAll('[title=Earlier]')[4].click()");
        await Task.Delay(300);
        Check(library.Playback.Index==1&&library.Playback.Queue[3].TrackId==ts[4].Id,"queue reorder");
        await Js("document.querySelectorAll('[title=\"Remove from queue\"]')[4].click()");
        await Task.Delay(250);
        Check(library.Playback.Queue.Length==5,"queue remove");
        var file=Path.Combine(Test,"playlist.json");
        object Item(string title,string album="Signal")=>new{track=new{trackName=title,artistName="Tester",albumName=album}};
        File.WriteAllText(file,JsonSerializer.Serialize(new{playlists=new[]{new{name="Test list",items=new[]{Item("Tone 1"),Item("Tone 2"),Item("Tone 1"),Item("Gone"),Item("Tone 3","Other")}}}}));
        var l=library.Preview(file).Single();
        Check(l.Rows.Select(x=>x.Status).SequenceEqual(new[]{"Exact","Exact","Exact","Missing","Review"}),"import exact missing conflicting");
        Check(l.Rows[0].Id!=l.Rows[2].Id&&l.Rows[0].TrackId==l.Rows[2].TrackId,"duplicate entry identity");
        Check(Catalog.Match(new(one.Title,"Tester","Signal",null,null),[one,one with{Id="second"}]).Status=="Review","ambiguous files");
        Check(Catalog.Match(new(one.Title,"Tester","Signal",15000,null),[one]).Status=="Review","duration mismatch");
        Check(Catalog.Match(new(one.Title,"Tester","Signal",null,"INV"),[one]).Status=="Review","ISRC mismatch");
        foreach(var word in new[]{"Live","Remastered","Cover"}){
            var name="Tone 1 - "+word;
            Check(Catalog.Match(new(name,"Tester","Signal",null,null),[one with{Title=name}]).Status=="Review",word+" withheld");
        }
        await Js("document.querySelector('[title=\"Import playlist\"]').click()");
        await WaitFor("document.querySelector('dialog')?.innerText.includes('ambiguous')");
        await Js("document.querySelector('dialog .primary').click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Test list'");
        l=library.Lists.Single();
        await Js("Array.from(document.querySelectorAll('main button')).find(b=>b.innerText.includes('M3U8')).click()");
        await WaitFor("document.body.innerText.includes('3 exported')");
        Check(File.ReadAllLines(Path.Combine(Test,"dialog.m3u8")).Length==4,"import preview and export UI");
        Check(library.Search("Test",0,10).Any(h=>h.Id==l.Id),"playlist index");
        var photo=Catalog.PortraitJpeg(Path.Combine(AppContext.BaseDirectory,"fixture.png"));
        var photoKey="portrait:"+library.ArtistKey(one.Id);
        library.Set(photoKey,photo);
        var returned=await client.GetByteArrayAsync("/api/portraits/"+one.Id);
        Check(photo.SequenceEqual(returned),"custom artist photo takes priority offline");
        var snapshot=JsonSerializer.SerializeToUtf8Bytes(library.Backup());
        var restored=new Catalog(Path.Combine(Test,"restore"));
        restored.RestoreBackup(JsonSerializer.Deserialize<MusicBackup>(snapshot)!);
        Check(restored.Lists.Single().Name==l.Name&&restored.Search("Test",0,10).Any(h=>h.Id==l.Id)&&restored.Get(photoKey,Array.Empty<byte>()).SequenceEqual(photo),"backup roundtrip and restored search index");
        library.Set<byte[]?>(photoKey,null);
        Check((await client.GetAsync("/api/portraits/"+one.Id)).StatusCode==HttpStatusCode.NotFound,"reset photo with online lookup disabled");
        var path=Path.Combine(Test,"offline.m3u8");
        library.Export(l.Id,path);
        Check(File.ReadAllLines(path).Skip(1).Select(Path.GetFileName).SequenceEqual(new[]{"1.wav","2.wav","1.wav"}),"M3U8 order omissions");
        var changed=library.EditList(new Edit("review",Id:l.Id,Row:l.Rows[4].Id,TrackId:ts[2].Id));
        Check(changed.Rows[4].Status=="Approved","explicit approval");
        library.Export(l.Id,path);
        Check(File.ReadAllLines(path).Length==5,"reviewed export");
        library.EditList(new Edit("order",Id:l.Id,Ids:l.Rows.Reverse().Select(x=>x.Id).ToArray()));
        var removed=library.EditList(new Edit("remove",Id:l.Id,Ids:[l.Rows[0].Id,l.Rows[3].Id]));
        Check(removed.Rows.Length==3&&removed.Rows[1].Id==l.Rows[2].Id,"move and remove independent duplicates");
        await Reject(()=>{library.EditList(new Edit("order",Id:l.Id,Ids:["wrong"]));return Task.CompletedTask;},"invalid reorder");
        await TestGlobalSearch(client,ts);
        await Js("document.querySelector('[title=\"Your Library\"]').click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Your Library'");
        await CaptureUi(900,640,"small");
        await Js("document.querySelector('#search').focus();document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))");
        await WaitFor("document.activeElement.id==='search'");
        Check(await Js("matchMedia('(prefers-reduced-motion: reduce)').matches || [...document.styleSheets].some(s=>[...s.cssRules].some(r=>r.cssText.includes('prefers-reduced-motion')))")=="true","keyboard focus and reduced motion CSS");
        Check((await Js("document.querySelector('main h1')?.innerText"))=="\"Search\"","shortcut lands on unified search");
        await Js("var b=document.querySelector('#search');var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(b,'Tone');b.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelectorAll('[data-play=\"Tone 1\"]').length>0");
        Check(true,"search results render from another view");
        var uni=library.All().Select(m=>m.Track).Single(t=>t.Title=="Cr\u00e8me 4");
        Check(library.Search("creme",0,10).Any(h=>h.Id==uni.Id)&&library.Search("Cr\u00e8me",0,10).Any(h=>h.Id==uni.Id),"diacritic-insensitive title search");
        Check(library.Search("deja",0,10).Any(h=>h.Id==uni.Id)&&library.Search("D\u00e9j\u00e0",0,10).Any(h=>h.Id==uni.Id),"diacritic-insensitive artist search");
        var t11=library.All().Select(m=>m.Track).Single(t=>t.Title=="Tone 11");
        Check(library.Search("Tnoe 1",0,10).Length>0,"local transposed spelling");
        var sim=library.Search("Tone 1",0,50);
        Check(sim.Any(h=>h.Id==one.Id)&&sim.Any(h=>h.Id==t11.Id),"similar names both found");
        var p1=await client.GetStringAsync("/api/search?q=Tone&limit=3");
        using(var d1=JsonDocument.Parse(p1))Check(d1.RootElement.GetArrayLength()==3,"limit honored");
        var p2=await client.GetStringAsync("/api/search?q=Tone&limit=3&offset=3");
        using(var d2=JsonDocument.Parse(p2))Check(d2.RootElement.GetArrayLength()==3,"offset pagination continues");
        Check(p1==await client.GetStringAsync("/api/search?q=Tone&limit=3"),"stable ranking across calls");
        var kinds=new HashSet<string>();
        foreach(var term in new[]{"Tone","Test"})
            using(var d=JsonDocument.Parse(await client.GetStringAsync("/api/search?q="+term+"&limit=100")))
                foreach(var h in d.RootElement.EnumerateArray())kinds.Add(h.GetProperty("kind").GetString()!);
        Check(kinds.Contains("track")&&kinds.Contains("playlist")&&kinds.Contains("row"),"typed hit kinds");
        Check(JsonDocument.Parse(await client.GetStringAsync("/api/search?q=%21%3F%21")).RootElement.GetArrayLength()==0,"punctuation-only query");
        Check(JsonDocument.Parse(await client.GetStringAsync("/api/search?q=&limit=5")).RootElement.GetArrayLength()==0,"empty query returns none");
        Check((int)(await client.GetAsync("/api/search?q="+new string('a',161))).StatusCode==400,"overlong query rejected");
        await Js("Array.from(document.querySelectorAll('.filters button')).find(b=>b.innerText==='Albums').click()");
        await WaitFor("document.querySelectorAll('.tile.Album').length>0&&document.querySelectorAll('.tr').length===0&&document.querySelectorAll('.tile.Artist').length===0");
        Check(true,"type filter shows albums only");
        await Js("Array.from(document.querySelectorAll('.tile')).find(b=>b.innerText.includes('Signal')).click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Signal'");
        Check((await Js("document.querySelector('#search').value")).Trim('"')=="Tone","query persists through drill-in");
        await Js("document.querySelector('[title=\"Back\"]').click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Search'");
        Check((await Js("[...document.querySelectorAll('.chip.chosen')].map(b=>b.innerText).join('|')")).Trim('"')=="Albums","type filter persists through back");
        await Js("Array.from(document.querySelectorAll('.filters button')).find(b=>b.innerText==='All').click()");
        await WaitFor("document.querySelectorAll('.tr').length>0");
        await Js("document.querySelector('[data-play=\"Tone 2\"]').click()");
        await WaitFor("document.querySelector('audio').currentTime>0.2&&document.querySelector('#current').textContent.includes('Tone 2')");
        var q0=library.Playback.Queue.Length;var i0=library.Playback.Index;
        await Js("document.querySelectorAll('[title=\"Add to queue\"]')[1].click()");
        await Task.Delay(350);
        var pl=library.Playback;
        Check(pl.Queue.Length==q0+1&&pl.Index==i0&&(await Js("Boolean(document.querySelector('audio')&&!document.querySelector('audio').paused)"))=="true","queue append preserves playback");
        await Js("var b=document.querySelector('#search');var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(b,'Tone 1');b.dispatchEvent(new Event('input',{bubbles:true}))");
        await Js("var b=document.querySelector('#search');var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(b,'Signal');b.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelector('main').innerText.includes('Crème 4')&&document.querySelectorAll('.tr:not(.head)').length===5");
        Check(true,"rapid queries show latest only");
        await Js("document.querySelector('#search').focus()");
        await Js("document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        await WaitFor("document.querySelector('#search').value===''");
        Check(true,"escape clears the query");
        await Js("document.querySelector('#search').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
        await WaitFor("document.activeElement.id!=='search'");
        Check(true,"second escape dismisses search");
        await Js("var b=document.querySelector('#search');var s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;s.call(b,'zzzqqq');b.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.body.innerText.includes('No matches')");
        Check(true,"empty state for unmatched query");
        var temp=Path.Combine(Fixture,"3.wav");
        File.Move(temp,temp+".gone");library.Scan(null);
        Check(library.All(ts[2].Id).Single().Track.Ready==false,"missing file marked");
        File.Move(temp+".gone",temp);library.Scan(null);
        Check(library.All(ts[2].Id).Single().Track.Ready,"restored file");
    }
    async Task TestGlobalSearch(HttpClient local,Track[] ts){
        var mock=WebApplication.CreateSlimBuilder();
        mock.Logging.ClearProviders();mock.WebHost.UseKestrel(o=>o.Listen(IPAddress.Loopback,0));
        await using var server=mock.Build();
        object Column(string text)=>new{musicResponsiveListItemFlexColumnRenderer=new{text=new{runs=new[]{new{text}}}}};
        object Song(string title,string id)=>new{musicResponsiveListItemRenderer=new{
            playlistItemData=new{videoId=id},flexColumns=new[]{Column(title),Column(ts[0].Artist),Column("Album")}}};
        var songs=new[]{Song(ts[0].Title,"existing"),Song("Beyond Home","new"),Song("Beyond Home","new")};
        var section=new{musicShelfRenderer=new{contents=songs}};
        var tab=new{tabRenderer=new{content=new{sectionListRenderer=new{contents=new[]{section}}}}};
        server.MapPost("/youtubei/v1/search",()=>new{contents=new{tabbedSearchResultsRenderer=new{tabs=new[]{tab}}}});
        await server.StartAsync();
        var prior=library.Endpoint;
        library.SetEndpoint(server.Urls.Single());
        try{
            var hits=JsonDocument.Parse(await local.GetStringAsync("/api/global/search?q=music&type=songs")).RootElement.GetProperty("hits");
            Check(hits.GetArrayLength()==2&&hits[0].GetProperty("local").GetBoolean()&&!hits[1].GetProperty("local").GetBoolean(),"global search deduplicates and matches local songs");
            await Js("document.querySelector('[title=Global]').click()");
            await WaitFor("document.querySelector('#gsearch')");
            await Js("var g=document.querySelector('#gsearch');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(g,'music');g.dispatchEvent(new Event('input',{bubbles:true}))");
            await WaitFor("document.querySelector('.hits')?.innerText.includes('Beyond Home')");
            Check(await Js("document.querySelectorAll('.hits .mini').length")!="1","global includes library songs");
            await Js("document.querySelector('main button[aria-pressed]').click()");
            await WaitFor("document.querySelectorAll('.hits .mini').length===1");
            await Js("document.querySelector('main button[aria-pressed]').click()");
            await WaitFor("document.querySelector('.hits [title^=Play]')");
            Check(true,"global shows local playback on request");
        }finally{library.SetEndpoint(prior);}
        Check((int)(await local.GetAsync("/api/ai")).StatusCode!=200&&(int)(await local.PostAsJsonAsync("/api/ai/chat",new{action="mix"})).StatusCode>=400,"Local AI routes are unavailable");
        await server.StopAsync();
    }
}
#endif

