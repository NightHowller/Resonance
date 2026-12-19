import {useEffect,useRef,useState} from "react"
import {api,entry,move,Player,Track} from "./core"
import {useSound} from "./Sound"
import {fisherYates} from "./playback"

export function prepare(id:string,quality:string){
 void api("listen/"+id+"/prepare?quality="+quality,{}).catch(()=>{})
}

// Playback ticks invalidate the time readouts only, even for very large libraries.
function makeClock(){
 let seconds=0
 const listeners=new Set<()=>void>()
 return {
   get:()=>seconds,
   subscribe(fn:()=>void){listeners.add(fn);return ()=>{listeners.delete(fn)}},
   set(value:number){
     if(value===seconds)return
     seconds=value
     listeners.forEach(fn=>fn())
   }
 }
}
export function usePlayer(tracks:Track[],notice:(s:string)=>void){
 const [p,set]=useState<Player>({queue:[],index:-1,seconds:0,volume:.65,muted:false,repeat:"off",shuffle:false,width:244})
 const [clock]=useState(makeClock)
 const [playing,playingSet]=useState(false),[buffering,bufferingSet]=useState(false)
 const [streamError,report]=useState("")
 const noted=useRef("")
 const wanted=useRef(false),saves=useRef(Promise.resolve())
 const audio=useRef<HTMLAudioElement>(null),state=useRef(p),lastSave=useRef(0),failed=useRef(new Set<string>())
 const sound=useSound(audio,notice)
 // Keep the HTML element, queue occurrence and seek position intact while
 // Remix Room owns output. OS media actions must not restart the old source.
 const room=useRef<{resume:boolean,send?:(type:string)=>void}|null>(null)
 function enterRoom(){
   const el=audio.current!
   if(!room.current)room.current={resume:!el.paused&&!el.ended}
   el.pause()
   sound.start()
 }
 function leaveRoom(){
   const resume=room.current?.resume
   room.current=null
   if(resume)play()
 }
 const item=p.queue[p.index],track=item?.online||tracks.find(x=>x.id===item?.trackId)
 const upcoming=p.queue[p.index+1]??(p.repeat==="all"?p.queue[0]:undefined)
 const nextId=upcoming?.online?.id
 useEffect(()=>{
   if(!playing||!nextId||p.repeat==="one")return
   const timer=setTimeout(()=>prepare(nextId,sound.s.quality),800)
   return ()=>clearTimeout(timer)
 },[playing,nextId,p.repeat,sound.s.quality])
 function checkpoint(next:Player){
   lastSave.current=Date.now()
   saves.current=saves.current.then(()=>api<void>("player",next)).catch(e=>notice(e.message))
 }
 function sync(next:Player){
   state.current=next;set(next);checkpoint(next)
 }
 function change(mod:Partial<Player>){
   const el=audio.current
   sync({...state.current,...mod,seconds:el?.hasAttribute("src")?el.currentTime:state.current.seconds})
 }
 function source(id:string){return "/api/listen/"+id+"?quality="+sound.s.quality}
 function play(){
   if(room.current){room.current.send?.('play');return}
   const online=state.current.queue[state.current.index]?.online
   if(online&&audio.current&&!audio.current.getAttribute("src")){
     audio.current.src=source(online.id);audio.current.currentTime=state.current.seconds
   }
   sound.start();wanted.current=true;void audio.current?.play().catch(e=>{if(e.name==="NotAllowedError")notice("Press Play to start listening.")})}
 function load(next:Player,start=true){
   const a=audio.current!,i=next.queue[next.index]
   report("");bufferingSet(!!i?.online&&start);wanted.current=start;a.pause();clock.set(next.seconds);a.volume=next.volume;a.muted=next.muted
   if(i&&(!i.online||start)){a.src=i.online?source(i.trackId):"/api/media/"+i.trackId;a.currentTime=next.seconds;if(start)play()}
   else{a.removeAttribute("src");a.load()}
 }
 function restore(next:Player){state.current=next;set(next);load(next,false)}
 function select(index:number,queue=p.queue,start=true){
   if(!queue[index])return
   const next={...p,queue,index,seconds:0};sync(next);load(next,start)
 }
 function context(ts:Track[],index=0){
   failed.current.clear()
   const q=ts.map(t=>entry(t.id))
   if(p.shuffle&&q.length){const [first]=q.splice(index,1);select(0,[first,...fisherYates(q)])}
   else select(index,q)
 }
 function resumeSession(saved:Player){
   failed.current.clear()
   const next={...saved,width:p.width,volume:p.volume,muted:p.muted}
   sync(next);load(next,false)
 }
 function listen(t:Track,queue=false,next=false){
   const e={...entry(t.id),online:t}
   if(queue){
     const entries=p.queue.slice()
     entries.splice(next?p.index+1:entries.length,0,e)
     if(p.index<0)select(0,entries,false)
     else change({queue:entries})
   }
   else {failed.current.clear();select(0,[e])}
 }
 function add(ids:string[],next=false){
   const q=p.queue.slice();q.splice(next?p.index+1:q.length,0,...ids.map(entry))
   if(p.index<0)select(0,q,false);else change({queue:q})
 }
 function step(delta:number,auto=false,error=false){
   const a=audio.current!
   if(room.current||!item)return
   if(delta<0&&a.currentTime>3&&!error){seek(0);return}
   if(auto&&p.repeat==="one"&&!error){a.currentTime=0;play();return}
   let index=p.index+delta
   if(p.repeat==="all")index=(index+p.queue.length)%p.queue.length
   if(!p.queue[index]||error&&failed.current.has(p.queue[index].id)){
     if(delta<0&&!error){seek(0);return}a.pause();if(!error){a.currentTime=0;change({seconds:0})}return
   }
   select(index)
 }
 function toggle(){if(!item)context(tracks.filter(t=>t.ready));else if(audio.current!.paused){
   if(audio.current!.error){failed.current.clear();load({...p,seconds:item.online?p.seconds:0})}else play()
 }else audio.current!.pause()}
 function reorder(i:number,j:number){
   if(j<0||j>=p.queue.length)return
   const queue=move(p.queue,i,j);change({queue,index:queue.indexOf(item)})
 }
 function remove(i:number){
   const queue=p.queue.filter((_,j)=>i!==j)
   if(i!==p.index)change({queue,index:queue.indexOf(item)})
   else if(queue.length)select(Math.min(i,queue.length-1),queue,playing)
   else{const next={...p,queue,index:-1,seconds:0};sync(next);load(next,false)}
 }
 function shuffle(){
   const queue=p.shuffle?p.queue:[...p.queue.slice(0,p.index+1),...fisherYates(p.queue.slice(p.index+1))]
   change({queue,shuffle:!p.shuffle})
 }
 function seek(t:number){const a=audio.current!;if(!item)return;const d=Number.isFinite(a.duration)&&a.duration>0?a.duration:t;a.currentTime=Math.max(0,Math.min(d,t));clock.set(a.currentTime);change({})}
 function volume(v:number,m=false){const a=audio.current!;a.volume=v;a.muted=m;change({volume:v,muted:m})}
 useEffect(()=>{
   const key=(e:KeyboardEvent)=>{
     if(room.current)return
     if(e.target instanceof HTMLElement&&e.target.closest('input,select,textarea,dialog,[contenteditable]'))return
     if(e.code==="Space"&&(!(e.target instanceof HTMLButtonElement)||!e.target.matches(":focus-visible"))){e.preventDefault();toggle()}
     if(e.key==="ArrowLeft"||e.key==="ArrowRight"){const d=e.key==="ArrowLeft"?-1:1;e.shiftKey?step(d):seek(clock.get()+d*10)}
     if(e.key==="m")volume(p.volume,!p.muted)
   }
   window.addEventListener("keydown",key)
   if(navigator.mediaSession){
     navigator.mediaSession.setActionHandler("play",play);navigator.mediaSession.setActionHandler("pause",()=>room.current?room.current.send?.("pause"):audio.current?.pause())
     navigator.mediaSession.setActionHandler("nexttrack",()=>step(1));navigator.mediaSession.setActionHandler("previoustrack",()=>step(-1))
   }
   return ()=>window.removeEventListener("keydown",key)
 })
 useEffect(()=>{if(track&&navigator.mediaSession)navigator.mediaSession.metadata=new MediaMetadata({title:track.title,artist:track.artist,album:track.album})},[track])
 function playbackError(){
   const current=state.current.queue[state.current.index]
   if(!current)return
   playingSet(false);bufferingSet(false)
   if(current.online){
     const element=audio.current!
     const reason=element.error?.code===3?"The player could not decode this stream.":"The stream could not start."
     const src=element.currentSrc
     const detail=(message:string)=>{
       if(state.current.queue[state.current.index]?.id===current.id&&element.currentSrc===src&&element.error)report(message)
     }
     detail(reason)
     void api<{message?:string}>("listen/"+current.trackId+"/status").then(r=>detail(r.message||reason)).catch(()=>{})
     return
   }
   notice("File unavailable or unsupported. Check your drive and rescan.")
   failed.current.add(current.id);if(wanted.current)step(1,true,true)
 }
 return {p,track,item,sound,room,enterRoom,leaveRoom,listen,resumeSession,streamError,clock,playing,buffering,context,restore,select,step,toggle,seek,volume,add,reorder,remove,change,shuffle,
  props:{ref:audio,preload:"auto",onWaiting:()=>bufferingSet(true),onCanPlay:()=>bufferingSet(false),onStalled:()=>bufferingSet(true),
    onPlaying:()=>{if(room.current){audio.current?.pause();return}report("");sound.start();playingSet(true);bufferingSet(false);failed.current.clear();if(item&&!item.online)void api<string[]>("history/"+item.trackId,{}).then(ids=>window.dispatchEvent(new CustomEvent("played",{detail:ids}))).catch(()=>notice("Could not save history"))},
    onPause:()=>{playingSet(false);bufferingSet(false);if(audio.current?.currentTime&&!audio.current.ended)change({})},
    onEnded:()=>step(1,true),
    onError:playbackError,
    onTimeUpdate:()=>{const a=audio.current!;if(!a.hasAttribute("src"))return;clock.set(a.currentTime);
      if(item?.online&&item.id!==noted.current&&a.currentTime>=15&&!a.paused){
        noted.current=item.id
        void api("taste/stream",{artist:item.online.artist,title:item.online.title}).then(()=>window.dispatchEvent(new Event("streamPlayed"))).catch(()=>notice("Could not save listening activity."))
      }
      if(!a.paused&&Date.now()-lastSave.current>1500)checkpoint({...state.current,seconds:a.currentTime})}}}
}
