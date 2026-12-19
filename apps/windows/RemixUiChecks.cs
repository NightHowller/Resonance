#if SMOKE
using System.Text.Json;

partial class Desk{
    // Observe transport and meter updates sent to the UI by the real worklet.
    Task WaitForStage(string test)=>WaitFor("((s)=>s&&("+test+"))(document.querySelector('#remixStage')?.dataset)");
    async Task RemixClick(string selector){
        await WaitFor($"document.querySelector('{selector}:enabled')");
        await Js($"document.querySelector('{selector}').click()");
    }
    async Task ExitRemix(){
        await RemixClick("#remixExit");
        await WaitFor("!document.querySelector('#remixStage')");
    }
    async Task TestRemixDemo(){
        await RemixClick("#remixDemo");
        await WaitForStage("s.playing==='false' && +s.moves===0 && +s.level===0");
        await RemixClick("[data-sound=tick]");
        await WaitForStage("s.playing==='true' && +s.level>0 && +s.moves>0 && +s.seconds>.2");
        Check(library.Playback.Queue.Length==0,"empty library demo drives module meters without a queue");
        await RemixClick("#remixAuto");
        await WaitForStage("s.preset==='Subtle' && s.waiting==='false' && +s.moves>=2");
        await RemixClick("[data-sound=haze]");
        await WaitForStage("s.waiting==='false' && +s.moves>=3");
        await RemixClick("#remixUndo");
        await WaitForStage("s.waiting==='false' && !document.querySelector('[data-sound=haze][aria-pressed=true]')");
        await RemixClick("[data-sound=haze]");
        await WaitForStage("s.waiting==='false' && document.querySelector('[data-sound=haze][aria-pressed=true]')");
        await Js("[...document.querySelectorAll('#remixStage button')].find(b=>b.textContent.trim()==='Take over').click()");
        await WaitForStage("s.waiting==='false' && s.preset==='Manual'");
        await RemixClick("#remixDry");
        await WaitFor("document.querySelector('#remixDry[aria-pressed=true]')");
        await RemixClick("#remixWet");
        await WaitFor("document.querySelector('#remixWet[aria-pressed=true]')");
        Check(true,"Subtle, manual takeover, undo and dry/wet controls");

        await RemixClick("#remixSave");
        await WaitFor("document.querySelector('#remixStatus')?.textContent.includes('Recipe saved')");
        await RemixClick("#remixExport");
        await WaitFor("document.querySelector('#remixStatus')?.textContent.includes('Recipe exported')");
        var json=File.ReadAllText(Directory.GetFiles(Test,"remix-*.json").Single());
        var recipe=JsonSerializer.Deserialize<RemixRecipe>(json,JsonSerializerOptions.Web)!;
        Check(recipe.TrackId=="demo-v1"&&recipe.Moves.Length>=3&&recipe.Mix.Preset=="Manual"&&recipe.Mix.Slots[2].Sound=="haze"
            &&recipe.Grid.Bpm==120,"demo exports the grid, moves and edited mix");

        await RemixClick("#remixPlay");
        await WaitForStage("s.playing==='false'");
        var paused=await Js("document.querySelector('#remixStage').dataset.seconds");
        await Task.Delay(220);
        Check(paused==await Js("document.querySelector('#remixStage').dataset.seconds"),"remix pause holds position");
        await RemixClick("[aria-label=\"Mute Percussion\"]");
        await WaitForStage("s.waiting==='false' && document.querySelector('[aria-label=\"Mute Percussion\"][aria-pressed=true]')");
        await RemixClick("[aria-label=\"Solo Texture\"]");
        await WaitForStage("s.waiting==='false' && document.querySelector('[aria-label=\"Solo Texture\"][aria-pressed=true]')");
        await Js("""
            (()=>{
              const gain=document.querySelector('[aria-label="Texture level"]')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(gain,'.31')
              gain.dispatchEvent(new Event('input',{bubbles:true}))
            })()
            """);
        await WaitForStage("s.waiting==='false' && [...document.querySelectorAll('#remixStage output')].some(o=>o.textContent==='31%')");
        Check(true,"mute, solo and level editing while paused");
        await Js("""
            (()=>{
              const seek=document.querySelector('#remixSeek')
              Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(seek,'15.99')
              seek.dispatchEvent(new Event('input',{bubbles:true}))
            })()
            """);
        await WaitForStage("s.playing==='false' && Math.abs(+s.seconds-15.99)<.06");
        await RemixClick("#remixPlay");
        await WaitForStage("s.playing==='true' && +s.seconds>16.2");
        await RemixClick("#remixClub");
        await RemixClick("#remixAuto");
        await WaitForStage("s.preset==='Club' && s.waiting==='false' && +s.level>0");
        Check(true,"seek across a bar, resume and switch to Club");
        await CaptureUi(1440,900,"remix-demo-playing");
        await CaptureUi(850,620,"remix-compact");
        ClientSize=new Size(1440,900);
        await ExitRemix();

        await RemixClick("#remixDemo");
        await WaitForStage("s.playing==='false' && +s.moves===0");
        await RemixClick("#remixLoad");
        await WaitFor("document.querySelector('#remixStatus')?.textContent.includes('Recipe loaded')");
        await WaitForStage("+s.moves>=3 && document.querySelector('[data-sound=haze][aria-pressed=true]')");
        await RemixClick("#remixReplay");
        await WaitForStage("s.playing==='true' && +s.seconds>.25 && +s.level>0");
        await WaitForStage("s.preset==='Manual' && document.querySelector('[data-sound=haze][aria-pressed=true]')");
        await Js("var snapTo=document.querySelector('#remixStage select');snapTo.value='4';snapTo.dispatchEvent(new Event('change',{bubbles:true}))");
        await WaitForStage("s.seconds%2>.15 && s.seconds%2<.7");
        await RemixClick("[data-sound=pulse]");
        await WaitForStage("s.waiting==='true' && document.querySelector('.rmScope .pending')");
        await WaitFor("document.querySelector('#remixStatus')?.textContent.includes('Unlocked')");
        await WaitForStage("s.playing==='true' && +s.level>0 && !document.querySelector('#remixStatus').textContent.includes('Unlocked')");
        Check(await Js("['tick','pulse','haze'].every(x=>document.querySelector('[data-sound='+x+'][aria-pressed=true]'))")=="true",
            "bar-queued combo unlocks and returns to the arrangement");
        await Js("[...document.querySelectorAll('#remixStage button')].find(b=>b.textContent.startsWith('Edit moves')).click()");
        await RemixClick(".rmMoves button");
        await WaitForStage("s.playing==='false' && +s.seconds===0 && s.waiting==='false'");
        await RemixClick("[aria-label=\"Mute Percussion\"]");
        await WaitForStage("+s.moves===1 && document.querySelector('[aria-label=\"Mute Percussion\"][aria-pressed=true]')");
        Check(true,"cue and replace performance from the first saved move");
        await ExitRemix();
        Check(library.Playback.Queue.Length==0,"demo reopens unmodified and replays the saved moves on request");
    }

    async Task TestLocalRemix(){
        var before=library.Playback;
        await Js("document.querySelector('audio').pause()");
        await WaitFor("document.querySelector('audio').paused");
        var time=await Js("document.querySelector('audio').currentTime");
        var source=await Js("document.querySelector('audio').currentSrc");
        foreach(var (number,hz) in new[]{(2,48000),(3,96000),(1,44100)}){
            var media=library.All().Single(m=>m.Track.Number==number);
            var bytes=File.ReadAllBytes(media.Path);
            if(number==1){
                await Js("document.querySelector('audio').play()");
                await WaitFor("!document.querySelector('audio').paused");
            }
            await Js($"document.querySelector('[data-play=\"Tone {number}\"]').closest('.tr').querySelector('[data-remix-menu]').click()");
            await RemixClick("#remixSelected");
            await WaitForStage("s.playing==='false' && +s.moves===0");
            var frozen=await Js("document.querySelector('audio').currentTime");
            if(number==2){
                await RemixClick("#remixPlay");
                await WaitForStage("s.playing==='true' && +s.seconds>.25");
                await RemixClick("[data-sound=tick]");
                await WaitForStage("+s.moves===1 && +s.level>0");
                await RemixClick("#remixClub");
            }
            await RemixClick("#remixAuto");
            await WaitForStage("s.playing==='true' && +s.seconds>.3 && s.waiting==='false'");
            Check(media.Track.Hz==hz&&await Js("document.querySelector('audio').paused")=="true"
                &&frozen==await Js("document.querySelector('audio').currentTime"),$"local {hz} Hz remix plays alone");
            var key=library.RemixSource(media.Track.Id).Fingerprint;
            var analysis=library.Get<RemixAnalysis?>("remix:analysis:"+key,null)??throw new Exception("Missing local grid");
            if(number==2){
                await WaitForStage("s.preset==='Club' && +s.moves>=2 && +s.level>0");
                await RemixClick("[data-sound=haze]");
                await WaitForStage("s.waiting==='false' && +s.moves>=3 && document.querySelector('[data-sound=haze][aria-pressed=true]')");
                await RemixClick("#remixSave");
                await WaitFor("document.querySelector('#remixStatus')?.textContent.includes('Recipe saved')");
                var saved=library.Get<RemixRecipe?>("remix:recipe:"+key,null)??throw new Exception("Missing local recipe");
                var firstBeat=(saved.Moves[0].At-analysis.Offset)*analysis.Bpm/60;
                Check(Math.Abs(analysis.Bpm-100)<1&&Math.Abs(analysis.Offset-.145)<.03&&analysis.Confidence>=.65
                    &&Math.Abs(firstBeat-Math.Round(firstBeat))<.001&&saved.Moves[0].Mix.Slots[0].Sound=="tick",
                    "first manual layer scheduled on the detected local song grid");
                Check(saved.Mix.Slots[2].Sound=="haze"&&saved.Mix.Slots[1].Sound=="","local Auto Mix edited without adding an unknown-key bass");
                await CaptureUi(1440,900,"remix-local");
            }
            if(number==3){
                Check(analysis.Confidence<.65&&analysis.Suggestions.Values.All(m=>m.Slots[2].Sound!=""&&m.Slots.Count(s=>s.Sound!="")==1),
                    "steady tone produces texture-only suggestions");
            }
            await ExitRemix();
            if(number==1)await WaitFor("!document.querySelector('audio').paused && document.querySelector('audio').currentTime>"+frozen);
            else Check(await Js("document.querySelector('audio').paused")=="true"&&time==await Js("document.querySelector('audio').currentTime"),
                "paused queue time preserved on remix exit");
            var after=library.Playback;
            Check(before.Index==after.Index&&before.Queue.SequenceEqual(after.Queue)
                &&source==await Js("document.querySelector('audio').currentSrc")
                &&bytes.SequenceEqual(File.ReadAllBytes(media.Path)),"original queue and source bytes preserved at "+hz);
        }
    }
    async Task TestRemixNowPlaying(){
        var time=await Js("document.querySelector('audio').currentTime");
        await RemixClick("[title=\"Now Playing\"]");
        await RemixClick("#remixNow");
        await WaitForStage("s.playing==='false' && +s.moves===0");
        await RemixClick("#remixLoad");
        await WaitForStage("+s.moves>=3 && document.querySelector('[data-sound=haze][aria-pressed=true]')");
        await ExitRemix();
        Check(await Js("document.querySelector('audio').paused")=="true"&&time==await Js("document.querySelector('audio').currentTime"),
            "Now Playing reopens a saved local recipe after restart without disturbing the queue");
    }
    async Task TestRemixPreparation(){
        await Js("document.querySelector('audio').pause();document.querySelector('[title=Settings]').click()");
        await WaitFor("document.querySelector('#prepareMixes:enabled')");
        await Js("""
            (()=>{
              const button=document.querySelector('#prepareMixes')
              const observer=new MutationObserver(()=>{
                const cancel=document.querySelector('#cancelPrepare')
                if(cancel){observer.disconnect();cancel.click()}
              })
              observer.observe(button.parentElement,{childList:true})
              button.click()
            })()
            """);
        await WaitFor("document.querySelector('#prepareStatus')?.textContent.includes('cancelled')");
        Check(true,"cancel stops idle preparation");
        await RemixClick("#prepareMixes");
        await WaitFor("/Prepared [1-3] of/.test(document.querySelector('#prepareStatus')?.textContent)");
        Check(await Js("document.querySelector('audio').paused && !document.querySelector('#remixStage')")=="true",
            "opt-in preparation completes without starting playback");
    }
}
#endif
