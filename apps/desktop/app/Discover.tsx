import {useMemo, type ReactNode} from "react"
import {ArrowUpRight,ListEnd,ListStart,Play} from "lucide-react"
import {Art} from "./Art"
import {albumKey, type Library, type Track} from "./core"
import "./discover.css"

type Stream={artist:string,title:string,plays:number}
type Props={
 db:Library
 streams?:Stream[]
 play:(tracks:Track[],index:number)=>void
 queue:(track:Track,next?:boolean)=>void
 find:(artist:string)=>void
 add:ReactNode
}

const noStreams:Stream[]=[]
const lead=(name:string)=>name.split(/, | feat\.? | ft\.? |; /i)[0].trim()
const norm=(value:string)=>value.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()

// Only the ready local catalog supplies playback entries. Stream history is metadata.
function recommend(tracks:Track[],history:string[],streams:Stream[]){
 const byId=new Map(tracks.map(t=>[t.id,t]))
 const artists=new Map<string,{name:string,title:string,score:number}>()
 const albums=new Map<string,string>()
 const heard=new Set<string>()
 function seed(t:{artist:string,title:string},weight:number){
   const name=lead(t.artist),key=norm(name)
   if(!key||key==="unknown artist")return
   const previous=artists.get(key)
   artists.set(key,{name,title:previous?.title||t.title,score:(previous?.score||0)+weight})
   heard.add(key+"|"+norm(t.title))
 }
 history.slice(0,40).forEach((id,i)=>{
   const track=byId.get(id)
   if(!track)return
   seed(track,1/(1+i/5))
   const key=albumKey(track)
   if(track.album&&track.album!=="Unknown album"&&!albums.has(key))albums.set(key,track.title)
 })
 streams.slice(0,40).forEach((song,i)=>seed(song,Math.min(3,Math.log2(1+song.plays))/(1+i/5)))
 const recent=new Set(history.slice(0,7))
 const candidates=tracks.filter(t=>t.ready).map(t=>{
   const name=lead(t.artist),key=norm(name),artist=artists.get(key)
   const album=albums.get(albumKey(t))
   const replay=recent.has(t.id)||heard.has(key+"|"+norm(t.title))
   const score=(t.videoId?1:0)+(artist?3+Math.log2(1+artist.score):0)+(album?2:0)
   const reason=replay?"Play again":album||artist?"Because you played “"+(album||artist?.title)+"”"
     :t.videoId?"From your downloads":"From your library"
   return {t,key,name,reason,replay,score}
 }).sort((a,b)=>Number(a.replay)-Number(b.replay)||b.score-a.score||b.t.added-a.t.added)
 const picks:typeof candidates=[]
 const seen=new Set<string>(),represented=new Set<string>()
 // Offer different artists first, then fill shorter libraries with more from each.
 for(const diverse of [true,false]){
   for(const item of candidates){
     if(picks.length===6)break
     const id=item.t.videoId||item.t.id
     if(seen.has(id)||diverse&&represented.has(item.key))continue
     seen.add(id)
     represented.add(item.key)
     picks.push(item)
   }
 }
 const searches=new Map([...artists.entries()].sort((a,b)=>b[1].score-a[1].score).map(([k,a])=>[k,a.name]))
 for(const {key,name} of picks)if(key&&key!=="unknown artist"&&!searches.has(key))searches.set(key,name)
 return {picks,names:[...searches.values()].slice(0,6)}
}

export function Discover({db,streams=noStreams,play,queue,find,add}:Props){
 const {tracks,history}=db
 const {picks,names}=useMemo(()=>recommend(tracks,history,streams),[tracks,history,streams])
 const songs=picks.map(p=>p.t)
 const [first,...others]=picks
 const actions=(t:Track,labels=false)=><>
   <button className={labels?"chip":""} title="Add to queue" aria-label={"Add "+t.title+" to queue"} onClick={()=>queue(t)}>
     <ListEnd/>{labels&&"Queue"}
   </button>
   <button className={labels?"chip":""} title="Play next" aria-label={"Play "+t.title+" next"} onClick={()=>queue(t,true)}>
     <ListStart/>{labels&&"Play next"}
   </button>
 </>
 return <section className="localPicks" aria-label="Recommendations">
   {first?<div className="pickColumns">
     <div className="pickLead">
       <h2>Picked for you</h2>
       <div className="pickSpot" data-queue-id={first.t.id}>
         <Art t={first.t}/>
         <div>
           <small className="pickReason" title={first.reason}>{first.reason}</small>
           <h3 title={first.t.title}>{first.t.title}</h3>
           <p>{first.t.artist}{first.t.album&&first.t.album!=="Unknown album"&&" · "+first.t.album}</p>
           <div className="pickButtons">
             <button className="primary" onClick={()=>play(songs,0)}><Play/>Play</button>
             {actions(first.t,true)}
           </div>
         </div>
       </div>
     </div>
     {others.length>0&&<div className="pickList">
       <h2>More to explore</h2>
       {others.map(({t},i)=><div className="pickRow" data-queue-id={t.id} key={t.id}>
         <button className="pickPlay" title={t.title+" · "+t.artist} aria-label={"Play "+t.title+" by "+t.artist} onClick={()=>play(songs,i+1)}>
           <Art t={t}/><span><b>{t.title}</b><small>{t.artist}</small></span><Play/>
         </button>
         {actions(t)}
       </div>)}
     </div>}
   </div>:<div className="pickEmpty">
     <h2>Start your collection</h2>
     <p>{tracks.length?"Your saved tracks are unavailable. Reconnect your music folder or add another one.":"Add a folder or download a song from search to get recommendations you can play offline."}</p>
     {add}
   </div>}
   {!!names.length&&<div className="pickSearch">
     <h3>Explore artists online</h3>
     {names.map(name=><button className="chip" key={name} title={"Search for "+name} onClick={()=>find(name)}>
       <span>{name}</span><ArrowUpRight/>
     </button>)}
   </div>}
 </section>
}
