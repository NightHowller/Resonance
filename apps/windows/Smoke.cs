#if SMOKE
using System.Text.Json;
using Microsoft.Web.WebView2.Core;
partial class Desk{
    protected override bool ShowWithoutActivation=>true;
    static string Test=Environment.GetEnvironmentVariable("RESONANCE_TEST")!;
    static string Fixture=>Path.Combine(Test,"music");
    static bool again;
    static void Log(string s)=>File.AppendAllText(Path.Combine(Test,"log"),s+Environment.NewLine);
    static void Fail(Exception e){Log(e.ToString());Environment.ExitCode=1;}
    static void Smoke(){
        try{
            again=Directory.Exists(Fixture);
            if(!again){
                Directory.CreateDirectory(Fixture);
                var fixtures=new[]{(1,"Tone 1","Tester"),(2,"Tone 2","Tester"),(3,"Tone 3","Tester"),(4,"Cr\u00e8me 4","D\u00e9j\u00e0 Vu"),(5,"Tone 11","Tester")};
                foreach(var (i,title,artist) in fixtures){
                    var path=Path.Combine(Fixture,i+".wav");
                    if(i==2)File.Copy(Path.Combine(AppContext.BaseDirectory,"local-song.wav"),path);
                    else using(var w=new BinaryWriter(File.Create(path))){
                        var rate=i==3?96000:44100;
                        w.Write("RIFF"u8);w.Write(36+2*rate*9);w.Write("WAVEfmt "u8);w.Write(16);w.Write((short)1);w.Write((short)1);
                        w.Write(rate);w.Write(2*rate);w.Write((short)2);w.Write((short)16);w.Write("data"u8);w.Write(2*rate*9);
                        for(int j=0;j<rate*9;j++)w.Write((short)((i==1&&j%(rate/2)<3600?3600:300)*Math.Sin(2*Math.PI*(220+i*55)*j/rate)));
                    }
                    using var f=TagLib.File.Create(path);f.Tag.Title=title;f.Tag.Album="Signal";f.Tag.Performers=[artist];f.Tag.Track=(uint)i;f.Save();
                }
            }
            Log("Start "+again);
            Application.Run(new Desk(Path.Combine(Test,"data")));
        }catch(Exception e){Fail(e);}
    }
    async Task<string> Js(string s)=>await view.CoreWebView2.ExecuteScriptAsync(s);
    async Task WaitFor(string expr){
        for(int i=0;i<80;i++){if(await Js("Boolean("+expr+")")=="true")return;await Task.Delay(100);}
        throw new Exception(expr+" failed "+await Js("document.body?.innerText+' '+document.querySelector('audio')?.error?.message"));
    }
    async Task CaptureUi(int width,int height,string name){
        WindowState=FormWindowState.Normal; FormBorderStyle=FormBorderStyle.None; MaximumSize=new(3000,1800);
        ClientSize=new Size(width,height);
        await Task.Delay(350);
        Log("layout "+await Js("[innerWidth,innerHeight,document.querySelector('main').scrollWidth,document.querySelector('main').clientWidth,document.querySelector('footer').scrollWidth]"));
        using var output=File.Create(Path.Combine(Test,name+".png"));
        await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,output);
    }
    async Task Exercise(){
        await WaitFor("document.querySelector('#current')");
        await Task.Delay(500);
        if(Environment.GetEnvironmentVariable("RESONANCE_DESKTOP_TEST")=="1"){
            await WaitFor("document.querySelector('.activity')?.innerText!=='Checking Spotify'");
            Log("Windows session status "+await Js("document.querySelector('.activity').innerText"));
            await CaptureUi(1440,900,"personal");
            await CaptureUi(850,630,"compact");
            await Js("document.querySelector('[title=Settings]').click()");
            await WaitFor("document.querySelector('.profile')");
            await CaptureUi(1440,900,"preferences");
            Close();return;
        }
        if(Environment.GetEnvironmentVariable("RESONANCE_PUBLIC_STREAM")=="only"){
            await TestPublicPlayback();Close();return;
        }
        if(again){
            await WaitFor("document.querySelector('#current').textContent.includes('Tone 2') && document.querySelector('audio').paused && document.querySelector('audio').currentTime>0");
            Log("PASS paused reopen "+library.Playback.Seconds);
            await TestRemixNowPlaying();
            var idx0=library.Playback.Index;
            var before=await Js("document.querySelector('#current').textContent");
            await WaitFor("document.querySelector('audio').readyState>=1");
            await Js("document.querySelector('audio').currentTime=document.querySelector('audio').duration-.4;document.querySelector('audio').play()");
            await WaitFor("document.querySelector('#current').textContent!=="+before+" && document.querySelector('audio').currentTime>.2");
            await Task.Delay(250);
            Check(library.Playback.Index==idx0+1,"automatic transition after reopen");
            await TestListening();
            Close();return;
        }
        await WaitFor("document.querySelector('.inspired')?.innerText.includes('Tester')");
        await CaptureUi(1440,900,"welcome");
        await TestRemixDemo();
        await Js("document.querySelector('#add').click()");
        for(int n=0;n<40&&library.Count<5;n++)await Task.Delay(100);
        Log($"scan {library.Count} rejected {library.Rejected}");
        await WaitFor("document.querySelectorAll('.coverTile').length>=5");
        Check(await Js("document.querySelector('.shelf .coverTile small').innerText==='Tester'")=="true","Spotify artist matched to playable library tracks");
        await CaptureUi(1440,900,"home");
        Check(await Js("document.querySelector('.feature h1').innerText==='Your daily mix'")=="true","daily mix after scan");
        await Js("var box=document.querySelector('#search');box.focus(); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(box,'Tone');box.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelector('main h1')?.innerText==='Search' && document.querySelectorAll('[data-play]').length===4");
        await Js("document.querySelector('[data-play=\"Tone 1\"]').closest('.tr').querySelector('[data-album]').click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Signal' && document.querySelector('[data-play=\"Tone 1\"]')");
        await Js("document.querySelector('[data-play=\"Tone 1\"]').click()");
        await WaitFor("document.querySelector('audio').currentTime>.3");
        await TestLocalRemix();
        await Js("document.querySelector('[title=Equalizer]').click()");
        await WaitFor("parseInt(document.querySelector('.scopeStats div span')?.innerText)>260&&parseInt(document.querySelector('.scopeStats div span')?.innerText)<290");
        Check(true,"audio sphere measures 275 Hz tone");
        await Js("document.querySelector('.scopeTools button:nth-child(2)').click();document.querySelector('[title=Solar]').click()");
        await WaitFor("document.querySelectorAll('.scopeTools [aria-pressed=true]').length===2 && document.querySelector('[title=Solar]').getAttribute('aria-pressed')==='true' && document.querySelector('.scopeTools button:nth-child(2)').getAttribute('aria-pressed')==='true'");
        await Js("var presetMenu=document.querySelector('.presets select');presetMenu.value='Bass Extreme';presetMenu.dispatchEvent(new Event('change',{bubbles:true}))");
        await WaitFor("document.querySelectorAll('.band output')[1].innerText==='+9'");
        Check(await Js("presetMenu.options.length")=="15","extended EQ presets apply");
        await Js("var slider=document.querySelector('.reactivity input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(slider,'180');slider.dispatchEvent(new Event('input',{bubbles:true}))");
        await WaitFor("document.querySelector('.reactivity output')?.innerText==='180%'");
        await Js("var beats=[];var samples=setInterval(()=>beats.push(+document.querySelector('.sphere canvas').dataset.beat),20)");
        await Task.Delay(1200);
        await Js("clearInterval(samples)");
        Check(await Js("Math.max(...beats)>.65 && Math.min(...beats)<.35")=="true","beat peaks and decays on pulsed audio");
        await Js("[...document.querySelectorAll('.presets button')].find(b=>b.innerText==='Deep bass').click()");
        await Js("document.querySelector('.eqHeading button').click()");
        await WaitFor("document.querySelector('.memory')");
        await CaptureUi(1440,900,"equalizer");
        Check(library.Get("sound",Sound.Default).Memory?.Bands[0]==7,"saved custom sound");
        await Js("[...document.querySelectorAll('.presets button')].find(b=>b.innerText==='Flat').click()");
        await WaitFor("document.querySelectorAll('.band output')[1].innerText==='0'");
        await Js("document.querySelector('.memory').click()");
        await WaitFor("document.querySelectorAll('.band output')[1].innerText==='+7'");
        await Task.Delay(280);
        Check(library.Get("sound",Sound.Default).Bands[0]==7,"EQ preset saved");
        await Js("document.querySelector('[title=Back]').click()");
        await WaitFor("document.querySelector('main h1')?.innerText==='Signal'");
        await Js("document.querySelector('[title=Queue]').click()");
        await CaptureUi(1440,900,"album");
        await CaptureUi(2560,1080,"wide");
        await Js("document.querySelector('audio').currentTime=4");
        await WaitFor("document.querySelector('audio').currentTime>4.3");
        Log("PASS folder search album play seek");
        await Js("document.querySelector('#next').click()");
        await WaitFor("document.querySelector('#current').textContent.includes('Tone 2') && document.querySelector('audio').currentTime>1.8");
        await Js("document.querySelector('audio').pause()");
        await Task.Delay(400);
        Log("PASS advance "+library.Playback.Index+" "+library.Playback.Seconds);
        await Checks();
        await TestRemixPreparation();
        await RemixStorageChecks();
        Close();
    }
}
#endif
