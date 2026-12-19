import {useEffect,useRef,useState} from "react"
import {Track,Player} from "./core"
import {loadSong,unavailable} from "./remix"

export function PrepareMixes({player,by,likes,busy}:{player:Player,by:Map<string,Track>,likes:Track[],busy:boolean}){
 const task=useRef<AbortController|null>(null)
 const [running,run]=useState(false),[status,report]=useState("")
 function cancel(){
   task.current?.abort()
   task.current=null;run(false);report("Preparation cancelled.")
 }
 useEffect(()=>()=>task.current?.abort(),[])
 useEffect(()=>{if(busy&&task.current)cancel()},[busy])
 const songs=new Set<Track>()
 for(let i=player.index+1;i<player.queue.length&&songs.size<3;i++){
   const entry=player.queue[i],t=by.get(entry.trackId)
   if(t&&!entry.online&&!unavailable(t))songs.add(t)
 }
 for(const t of likes){
   if(songs.size===3)break
   if(!unavailable(t))songs.add(t)
 }
 async function prepare(){
   const controller=new AbortController(),signal=controller.signal
   task.current=controller
   run(true)
   let done=0,index=0
   for(const t of songs){
     report("Preparing "+(++index)+" of "+songs.size+" · "+t.title)
     await new Promise<void>(resolve=>requestIdleCallback(()=>resolve()))
     if(signal.aborted)return
     try{
       await loadSong(t,new OfflineAudioContext(1,1,12000),signal,true)
       done++
     }catch{ /* Skip unavailable files and unsupported codecs. */ }
     if(signal.aborted)return
   }
   report("Prepared "+done+" of "+songs.size+" songs"+(done<songs.size?" · Some files were unavailable or unsupported.":"."))
   task.current=null;run(false)
 }
 return <section><h2>Remix Room</h2><div>
   <button id="prepareMixes" className="chip" disabled={busy||running||!songs.size} onClick={prepare}>Prepare Mixes</button>
   {running&&<button id="cancelPrepare" onClick={cancel}>Cancel</button>}
   <p id="prepareStatus" role="status">{status||(!songs.size?"Queue or like a local song to prepare mixes.":busy?"Pause playback to prepare mixes.":"Analyze up to three upcoming or liked songs while idle.")}</p>
   <small>Local suggestions only · Auto Mix stays off until you choose it.</small>
 </div></section>
}
