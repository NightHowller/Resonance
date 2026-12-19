import {useEffect,useMemo,useRef,useState} from "react"
import {api,GJob,Track} from "./core"
import {Art} from "./Art"

export function Quality({quality,set}:{quality:string,set:(value:string)=>void}){
 return <div className="quality" role="group" aria-label="Stream and download quality">
   <span>Audio quality</span>
   {[["small","Data saver","Lowest available AAC bitrate"],["balanced","Balanced","Target up to 100 kbps"],["best","High","Highest available AAC bitrate"],["max","Max","Highest available bitrate across AAC and WebM for new streams and downloads"]].map(([k,label,tip])=>
    <button key={k} aria-pressed={quality===k} onClick={()=>set(k)} title={tip}>{label}</button>)}
   <small>{quality==="max"?"Highest available · lossy":quality==="small"?"Lowest bitrate":quality==="balanced"?"Target ≤100 kbps":"Best available AAC"}</small>
 </div>
}
export function Transfer({job:j}:{job:GJob}){
 const pending=!["done","error"].includes(j.state)
 const percent=j.percent==null?"":Math.floor(j.percent)+"%"
 const state=j.state==="tagging"?"Saving artwork and lyrics":j.state==="done"?"Saved":j.state==="error"?"Failed":j.state==="downloading"?"Downloading":"Queued"
 return <div className={"transfer "+j.state}>
   <div><b>{j.title}</b><small>{j.quality==="max"?"Max":j.quality==="best"?"High":j.quality==="small"?"Data saver":"Balanced"} · {state} {percent} {j.speed}</small></div>
   {pending&&<progress aria-label={j.title} value={j.percent??undefined} max={100}/>}
   {j.error&&<p role="alert">{j.error}</p>}
 </div>
}
type Words={text:string,instrumental:boolean}
function timed(text:string){
 return text.split(/\r?\n/).flatMap(line=>{
   const re=/\[(\d+):(\d+)(?:[.:](\d+))?\]/g
   const words=line.replace(re,"").trim()
   return words?[...line.matchAll(re)].map(m=>({time:+m[1]*60 + Number(m[2])+Number("0."+(m[3]||0)),words})):[]
 }).sort((a,b)=>a.time-b.time)
}
export function Lyrics({track,seconds,seek}:{track:Track,seconds:number,seek:(t:number)=>void}){
 const [words,set]=useState<Words>(),[attempt,retry]=useState(0),[error,fail]=useState(false)
 const [follow,setFollow]=useState(true)
 const jump=useRef(true)
 const list=useRef<HTMLDivElement>(null)
 useEffect(()=>{
   const c=new AbortController()
   fail(false);set(undefined)
   void api<Words>("lyrics/"+track.id,attempt?{}:undefined,c.signal)
    .then(result=>{if(!c.signal.aborted)set(result)}).catch(()=>{if(!c.signal.aborted)fail(true)})
   return ()=>c.abort()
 },[track.id,attempt])
 const lines=useMemo(()=>timed(words?.text||""),[words])
 const progress=!lines.length&&track.ms>0?Math.min(1,seconds*1000/track.ms):0
 const active=lines.filter(l=>l.time<=seconds).length-1
 useEffect(()=>{
   const el=list.current
   if(!el||!follow)return
   if(!lines.length){
     el.scrollTop=progress*(el.scrollHeight-el.clientHeight)
     return
   }
   const row=el.children[Math.max(0,active)] as HTMLElement|undefined
   if(row)el.scrollTo({top:row.offsetTop+(row.offsetHeight-el.clientHeight)/2,behavior:jump.current||matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})
   jump.current=false
 },[active,lines,follow,progress])
 function pauseFollow(){
   if(list.current)list.current.scrollTo({top:list.current.scrollTop,behavior:"instant"})
   jump.current=true
   setFollow(false)
 }
 const scrolling={ref:list,onWheel:pauseFollow,onTouchMove:pauseFollow,onKeyDown:(event:React.KeyboardEvent)=>{
   if(["ArrowDown","ArrowUp","PageDown","PageUp","Home","End"].includes(event.key))pauseFollow()
 }}
 return <div className="lyricPanel"><div className="identity"><Art t={track}/><div><b>{track.title}</b><small>{track.artist}</small></div></div>
 {words?.instrumental?<p>Instrumental</p>:words?.text?<><div className="line lyricTools"><small>{lines.length?"Synced":"Plain lyrics"}</small>
 {(lines.length>0||track.ms>0)&&<button className="chip" aria-pressed={follow} onClick={()=>follow?pauseFollow():setFollow(true)}>{follow?"Auto-scroll on":"Resume auto-scroll"}</button>}</div>
 <small>{lines.length?"Select a line to seek":track.ms>0?"Estimated from track duration":"Timing unavailable"}</small>
 {lines.length?<div className="lyrics" {...scrolling}>{lines.map((l,i)=><button key={i} className={i===active?"current":""} aria-current={i===active?"true":undefined} onClick={()=>{seek(l.time);setFollow(true)}}>{l.words}</button>)}</div>:<div className="lyrics plain" tabIndex={0} {...scrolling}>{words.text}</div>}</>
 :words||error?<><p>{error?"Could not load lyrics.":attempt?"No matching lyrics found.":"No lyrics saved."}</p>
 <button className="chip" onClick={()=>retry(n=>n+1)}>Search LRCLIB</button><p>Uses the song title and artist to find lyrics online.</p></>:<p role="status">Loading lyrics…</p>}</div>
}
