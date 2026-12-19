import {useEffect,useState,type ReactNode} from "react"
import {Bookmark,Trash2} from "lucide-react"
import {formatDuration} from "../../web/lib/format"
import {api,type Entry,type Player,type Track} from "./core"
import {Art} from "./Art"
import type {usePlayer} from "./usePlayer"
import "./sessions.css"

type Room={id:string,name:string,count:number,seconds:number,entry:Entry}
type Props={player:ReturnType<typeof usePlayer>,by:Map<string,Track>,note:(s:string)=>void,history:ReactNode}
export function Sessions({player,by,note,history}:Props){
 const [rooms,setRooms]=useState<Room[]>(),[name,setName]=useState("")
 const [busy,setBusy]=useState(false),[error,setError]=useState(""),[retry,reload]=useState(0)
 const [pending,confirm]=useState<{id:string,action:"remove"|"restore"}>()
 const [limit,show]=useState(8)
 const {p,playing}=player
 const lookup=(e:Entry)=>e.online||by.get(e.trackId)
 useEffect(()=>{
   const controller=new AbortController()
   setError("")
   void api<Room[]>("rooms",undefined,controller.signal).then(setRooms).catch(()=>{
     if(!controller.signal.aborted)setError("Could not load saved sessions.")
   })
   return ()=>controller.abort()
 },[retry])
 async function act(action:"save"|"restore"|"remove",id?:string){
   setBusy(true)
   setError("")
   try{
     if(action==="save"){
       setRooms(await api<Room[]>("rooms",{name:name.trim(),player:{...p,seconds:player.clock.get()}}))
       setName("")
       note("Session saved")
     }else if(action==="remove"){
       setRooms(await api<Room[]>("rooms/"+id+"/remove",{}))
       note("Session removed")
     }else{
       const saved=await api<{player:Player}>("rooms/"+id)
       player.resumeSession(saved.player)
       show(8)
       note("Session restored · Press Play to continue")
     }
     confirm(undefined)
   }catch(e){setError(e instanceof Error?e.message:"Could not update sessions.")}
   finally{setBusy(false)}
 }
 const start=Math.max(0,p.index)
 return <div className="savedRooms">
   <div className="eyebrow">Sessions　 /　 Saved queues</div>
   <h1>Keep your place.</h1>
   <p>Save this queue and listening position on this PC. Sessions reopen paused.</p>
   {error&&<p role="alert">{error} {!rooms&&<button className="chip" onClick={()=>reload(n=>n+1)}>Retry</button>}</p>}
   <section className="roomShelf" aria-label="Saved sessions">
     {!rooms?!error&&<p role="status">Loading sessions…</p>:!rooms.length?<p>No sessions saved yet.</p>:rooms.map(room=>{
       const track=lookup(room.entry)
       return <article key={room.id}>
         <Art t={track}/>
         <div><b title={room.name}>{room.name}</b>
         <small title={track?.title}>{track?.ready?track.title:"Unavailable track"} · {formatDuration(room.seconds*1000)} · {room.count} {room.count===1?"track":"tracks"}</small>
         {pending?.id===room.id?<div className="roomChoices">
           <span>{pending.action==="remove"?"Delete this saved session?":"Replace current queue?"}</span>
           <button disabled={busy} onClick={()=>act(pending.action,room.id)}>{pending.action==="remove"?"Delete":"Restore"}</button>
           <button disabled={busy} onClick={()=>confirm(undefined)}>Cancel</button>
         </div>:<div className="roomChoices">
           <button disabled={busy} aria-label={"Restore "+room.name} onClick={()=>p.queue.length?confirm({id:room.id,action:"restore"}):act("restore",room.id)}>Resume ›</button>
           <button disabled={busy} title="Remove session" aria-label={"Remove "+room.name} onClick={()=>confirm({id:room.id,action:"remove"})}><Trash2/></button>
         </div>}</div>
       </article>
     })}
   </section>
   <div className="roomNext">
     <h2>Up next</h2>
     <form onSubmit={event=>{event.preventDefault();if(name.trim()&&player.item&&!busy&&rooms)void act("save")}}>
       <input aria-label="Session name" placeholder="Session name" maxLength={80} value={name} disabled={busy||!player.item} onChange={event=>setName(event.target.value)}/>
       <button className="primary" disabled={busy||!rooms||!name.trim()||!player.item}><Bookmark/>Save as new session</button>
     </form>
   </div>
   {!player.item&&<p>Add songs to the queue to save a session.</p>}
   {p.queue.slice(start,start+limit).map((entry,i)=>{
     const t=lookup(entry),current=i===0
     return <button className="roomSong" key={entry.id} disabled={!t?.ready} aria-current={current?"true":undefined}
       title={t?.title} onClick={()=>current?player.toggle():player.select(start+i)}>
       <small>{String(start+i+1).padStart(2,"0")}</small><span><b>{t?.title||"Missing file"}</b><small>{t?.artist}</small></span>
       <small>{!t?.ready?"Unavailable":current?playing?"Playing":"Paused":i===1?"Next":t.ms?formatDuration(t.ms):"Stream"}</small>
     </button>
   })}
   {p.queue.length>start+limit&&<button className="chip" onClick={()=>show(n=>n+20)}>Show more tracks</button>}
   <h2>Recently played</h2>{history}
 </div>
}
