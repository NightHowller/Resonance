import {useSyncExternalStore,useCallback,useEffect,useMemo,useRef,useState,type ReactNode} from "react"
import {ArrowUpRight,ChevronLeft,ChevronRight,Globe,Import,ListMusic,ListPlus,Pause,Play,RefreshCw,Shuffle,SlidersHorizontal} from "lucide-react"
import {api,GHit,Library,Track,albumKey} from "./core"
import {Art,GArt} from "./Art"
import {formatDuration} from "../../web/lib/format"
import "./home.css"
import type {usePlayer} from "./usePlayer"

type Seed={artist:string,title:string,plays:number}
type Settings={desktop:boolean,discovery:boolean}
type Taste={spotify:Seed[],imported:Seed[],streams:Seed[],status:string,settings:Settings}
const blank:Taste={spotify:[],imported:[],streams:[],status:"Checking Spotify",settings:{desktop:true,discovery:false}}
export function useTaste(){
 const [data,set]=useState(blank),[busy,work]=useState(false),[message,note]=useState("")
 const version=useRef(0)
 const reload=useCallback(async()=>{
   const v=++version.current
   const next=await api<Taste>("taste")
   if(v===version.current)set(old=>JSON.stringify(old)===JSON.stringify(next)?old:next)
 },[])
 useEffect(()=>{
   const poll=()=>void reload().catch(()=>note("Listening activity unavailable."))
   poll()
   const id=setInterval(poll,15000)
   window.addEventListener("streamPlayed",poll)
   return ()=>{clearInterval(id);window.removeEventListener("streamPlayed",poll)}
 },[reload])
 async function update(path:string,body:object={}){
   work(true);note("")
   try{
     const result=await api<{imported?:number}|null>("taste"+path,body)
     await reload()
     if(result?.imported)note("History imported. Your mix is ready on Home.")
   }catch(e){note(e instanceof Error?e.message:"Could not update listening activity.")}
   finally{work(false)}
 }
 return {data,busy,message,update}
}
type Profile=ReturnType<typeof useTaste>
export function TastePanel({profile}:{profile:Profile}){
 const {data,busy,update,message}=profile
 const [confirm,ask]=useState(false)
 return <section className="profile"><div className="eyebrow">Personalization</div><h1>Listening activity</h1>
 <fieldset disabled={busy}>
 <div className="setting"><div><b>Spotify on this PC</b><p>Read song and artist names from Windows media controls while both apps are open. This follows the active Spotify session on this PC, including when accounts change.</p>
 <small>{data.status} · {data.spotify.length} tracks observed</small></div>
 <input type="checkbox" role="switch" aria-label="Spotify desktop listening" checked={data.settings.desktop} onChange={e=>update("",{...data.settings,desktop:e.target.checked})}/></div>
 <div className="setting"><div><b>Spotify listening history</b><p>Select your StreamingHistory or Streaming_History_Audio JSON files together. Each import replaces the previous import. Plays under 30 seconds are skipped.</p><small>{data.imported.length} tracks imported · Stored on this PC</small></div>
 <button className="chip" onClick={()=>update("/import")}><Import/>Import history</button></div>
 <div className="setting"><div><b>Online discovery</b><p>Search YouTube Music for your favorite artists to find tracks outside your library. Only artist names are used for these searches.</p></div>
 <input type="checkbox" role="switch" aria-label="Online discovery" checked={data.settings.discovery} onChange={e=>update("",{...data.settings,discovery:e.target.checked})}/></div>
 {(data.spotify.length>0||data.imported.length>0)&&<div className="line">{confirm?<><span>Clear Spotify activity and stop tracking?</span><button className="chip" onClick={()=>{ask(false);void update("/clear")}}>Clear activity</button><button onClick={()=>ask(false)}>Cancel</button></>:<button className="text" onClick={()=>ask(true)}>Clear Spotify activity</button>}</div>}
 {message&&<p role="status">{message}</p>}
 </fieldset></section>
}
const norm=(s:string)=>s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()
const lead=(s:string)=>s.split(/, | feat\.? | ft\.? |; /i)[0].trim()
function jitter(s:string){let h=2166136261;for(const c of s)h=Math.imul(h^c.charCodeAt(0),16777619);return (h>>>0)/4294967296}
export function rank(db:Library,taste:Taste,day:string){
 const tracks=db.tracks.filter(t=>t.ready),by=new Map(tracks.map(t=>[t.id,t]))
 const artists=new Map<string,{name:string,score:number}>(),scores=new Map<string,number>()
 const key=(artist:string,title:string)=>artist+"|"+norm(title)
 function add(t:{artist:string,title:string}|undefined,weight:number){
   if(!t)return
   const name=lead(t.artist),k=norm(name)
   if(!k||k==="unknown artist")return
   artists.set(k,{name,score:(artists.get(k)?.score||0)+weight})
   const song=key(k,t.title)
   scores.set(song,(scores.get(song)||0)+weight)
 }
 db.history.slice(0,40).forEach((id,i)=>add(by.get(id),8/(1+i/6)))
 db.liked.forEach(id=>add(by.get(id),4))
 db.lists.forEach(l=>l.rows.slice(0,100).forEach(row=>add(row,.5)))
 taste.imported.forEach(t=>add(t,1.5*Math.log2(1+t.plays)))
 for(const list of [taste.spotify,taste.streams])list.slice(0,100).forEach((t,i)=>add(t,12*Math.log2(1+t.plays)/(1+i/8)))
 const top=[...artists.values()].sort((a,b)=>b.score-a.score).map(x=>x.name)
 const recent=new Set(db.history.slice(0,7))
 const ranked=tracks.map(t=>{
   const artist=norm(lead(t.artist))
   const score=Math.log2(1+(artists.get(artist)?.score||0))*3+
    Math.log2(1+(scores.get(key(artist,t.title))||0))*2+jitter(day+t.id)*4-(recent.has(t.id)?6:0)
   return {t,artist,score}
 }).sort((a,b)=>b.score-a.score)
 const mix:Track[]=[],seen=new Map<string,number>()
 for(const {t,artist} of ranked){
   const n=seen.get(artist)||0
   if(n<3){mix.push(t);seen.set(artist,n+1)}
   if(mix.length===30)break
 }
 if(mix.length<Math.min(12,ranked.length))for(const {t} of ranked){if(mix.length===12)break;if(!mix.includes(t))mix.push(t)}
 return {mix,top:top.length?top:[...new Set(mix.map(t=>lead(t.artist)).filter(s=>norm(s)!=="unknown artist"))]}
}
function Shelf({title,children}:{title:string,children:ReactNode}){
 const ref=useRef<HTMLDivElement>(null)
 const slide=(n:number)=>ref.current?.scrollBy({left:n*ref.current.clientWidth*.83,behavior:matchMedia("(prefers-reduced-motion: reduce)").matches?"instant":"smooth"})
 return <section className="shelf"><div className="line"><h2>{title}</h2><button title="Scroll left" onClick={()=>slide(-1)}><ChevronLeft/></button><button title="Scroll right" onClick={()=>slide(1)}><ChevronRight/></button></div><div className="rail" ref={ref}>{children}</div></section>
}
function Discovery({names,listen}:{names:string[],listen:(h:GHit,queue?:boolean)=>void}){
 const [results,set]=useState<GHit[]>([]),[busy,work]=useState(true),[retry,refresh]=useState(0)
 const query=JSON.stringify(names.slice(0,3))
 useEffect(()=>{
   const cancel=new AbortController()
   set([]);work(true)
   async function find(){
     const songs=new Map<string,GHit>()
     for(const artist of JSON.parse(query) as string[]){
       if(cancel.signal.aborted)return
       try{
         const r=await api<{hits:GHit[]}>("global/search?type=songs&limit=24&q="+encodeURIComponent(artist),undefined,cancel.signal)
         if(cancel.signal.aborted)return
         const found=r.hits.filter(t=>t.videoId&&!t.local&&t.artists.some(a=>norm(lead(a))===norm(artist)))
         for(const h of found.slice(0,6))songs.set(h.videoId!,h)
         set([...songs.values()])
       }catch{if(cancel.signal.aborted)return}
     }
     work(false)
   }
   void find()
   return ()=>cancel.abort()
 },[query,retry])
 if(!results.length)return <div className="line">{busy?"Finding new songs…":"No new matches available."}{!busy&&<button className="chip" onClick={()=>refresh(v=>v+1)}><RefreshCw/>Retry</button>}</div>
 return <Shelf title="Beyond your library">{results.map(h=><div key={h.videoId} data-mouse-song className="songSlot"><button className="coverTile" onClick={()=>listen(h)}><GArt url={h.thumb} seed={h.title}/><i><Play/></i><b>{h.title}</b><small>{h.artists.join(", ")}</small></button>
   <button data-mouse-queue className="queueSong" title="Add to queue" aria-label={"Add "+h.title+" to queue"} onClick={()=>listen(h,true)}><ListPlus/></button></div>)}</Shelf>
}
type Props={db:Library,player:ReturnType<typeof usePlayer>,profile:Profile,go:(page:string,id?:string)=>void,find:(name:string)=>void,listen:(h:GHit,queue?:boolean)=>void,add:ReactNode,importLists:ReactNode}
export function Home({db,player:a,profile,go,find,listen,add,importLists}:Props){
 const {data}=profile
 const seconds=useSyncExternalStore(a.clock.subscribe,a.clock.get,a.clock.get)
 const [shuffle,cycle]=useState(0)
 const today=new Date().toDateString()
 const {top,mix}=useMemo(()=>rank(db,data,today+shuffle),[db,data,today,shuffle])
 const library=useMemo(()=>{
   const by=new Map<string,Track>(),albums=new Map<string,Track>()
   for(const t of db.tracks){
     if(!t.ready)continue
     by.set(t.id,t)
     const k=albumKey(t),prior=albums.get(k)
     if(!prior||prior.added<t.added)albums.set(k,t)
   }
   const newest=[...albums.values()].sort((x,y)=>y.added-x.added).slice(0,18)
   return {by,newest,count:albums.size}
 },[db.tracks])
 const recent=useMemo(()=>[...new Set(db.history)].map(id=>library.by.get(id)).filter((t):t is Track=>!!t).slice(0,12),[db.history,library])
 const spotify=useMemo(()=>[...new Set([...data.spotify,...data.imported].map(t=>lead(t.artist)))].slice(0,8),[data])
 const fromSpotify=useMemo(()=>{
   const artists=new Set(spotify.map(norm))
   return mix.filter(t=>artists.has(norm(lead(t.artist))))
 },[mix,spotify])
 const current=a.track&&(a.item?.online||a.track.ready)?a.track:undefined
 const featured=current||recent[0]||mix[0]
 const active=!!current&&a.playing
 const play=(t:Track)=>a.track?.id===t.id?a.toggle():a.context([t])
 const tiles=(list:Track[])=>list.map(t=>{
   const playing=a.track?.id===t.id&&a.playing
   return <div className="songSlot" key={t.id}>
     <button className="coverTile" data-queue-id={t.id} aria-label={(playing?"Pause ":"Play ")+t.title+" by "+t.artist} title={t.title} onClick={()=>play(t)}>
       <Art t={t}/><i>{playing?<Pause/>:<Play/>}</i><b>{t.title}</b><small>{t.artist}</small>
     </button>
     <button className="queueSong" title="Add to queue" aria-label={"Add "+t.title+" to queue"} onClick={()=>a.add([t.id])}><ListPlus/></button>
   </div>
 })
 return <div className="home">
   <div className="homeHead">
     <div><div className="eyebrow">Collection　/　Home</div><h1>Your listening room</h1></div>
     <button className="collectionCount" onClick={()=>go("Your Library")}>Local library　/　{library.count} {library.count===1?"album":"albums"}<ArrowUpRight/></button>
   </div>
   <div className="listeningDesk">
     {featured?<section className="returnTrack" data-queue-id={a.item?.online?undefined:featured.id}>
       <button className="openSleeve" title={current?"Open Now Playing":"Open album"} onClick={()=>current?go("Now Playing"):go("Album",featured.id)}><Art t={featured}/></button>
       <div>
         <div className="eyebrow">{active?"Now playing":current||recent.length?"Pick up where you left off":"From your collection"}</div>
         <h2 title={featured.title}>{featured.title}</h2>
         <p>{featured.artist}{current&&" · "+(a.p.index+1)+" of "+a.p.queue.length+" · "+formatDuration(seconds*1000)}</p>
         <div className="line"><button className="primary" onClick={()=>play(featured)}>{active?<Pause/>:<Play/>}{active?"Pause":current&&seconds>0?"Resume":"Play track"}</button>
           <button className="chip" onClick={()=>current?go("Now Playing"):go("Album",featured.id)}>{current?"Now Playing":"View album"}</button></div>
       </div>
     </section>:<section className="startRoom"><h2>Bring in your music</h2><p>Add a music folder or import a playlist to start listening.</p><div className="line">{add}{importLists}</div></section>}
     <section className="feature">
       <div className="eyebrow">{mix.length?"From your library":"Explore"}</div>
       {mix.length>0&&<div className="mixControls">
         <h1>Your daily mix</h1>
         <button className="primary" onClick={()=>a.context(mix)}><Play/>Play mix</button>
         <button title="Add mix to queue" onClick={()=>a.add(mix.map(t=>t.id))}><ListPlus/></button>
         <button title="Refresh mix" onClick={()=>cycle(x=>x+1)}><Shuffle/></button>
       </div>}
       <button className="listeningLink" onClick={()=>go("Global")}><b>Discover</b><small>Find music for you</small><ArrowUpRight/></button>
       <button className="listeningLink" onClick={()=>go("Sessions")}><b>Sessions</b><small>Revisit your listening history</small><ArrowUpRight/></button>
       <button className="listeningLink" onClick={()=>go("Liked Songs")}><b>Liked songs</b><small>{db.liked.length} saved</small><ArrowUpRight/></button>
     </section>
   </div>
   {library.newest.length>=3&&<Shelf title="Recently added">{library.newest.map(t=><button className="albumSleeve" key={t.id} title={"Open "+t.album} onClick={()=>go("Album",t.id)}><Art t={t}/><b>{t.album}</b><small>{t.albumArtist}</small></button>)}</Shelf>}
   {fromSpotify.length>0&&<Shelf title="From your Spotify listening">{tiles(fromSpotify)}</Shelf>}
   {mix.length>fromSpotify.length&&<Shelf title="Picked for you">{tiles(mix.filter(t=>!fromSpotify.includes(t)).slice(0,16))}</Shelf>}
   {recent.length>0&&<Shelf title="Jump back in">{tiles(recent)}</Shelf>}
   {spotify.length>0&&<section className="inspired"><h2>Explore artists from Spotify</h2><div className="line">{spotify.map(name=><button key={name} className="chip" onClick={()=>find(name)}>{name}<ArrowUpRight/></button>)}</div></section>}
   {data.settings.discovery&&!!top.length&&<Discovery names={top} listen={listen}/>}
   {!data.settings.discovery&&top.length>0&&<div className="discover"><Globe/><div><b>Discover new songs</b><small>Search YouTube Music for your favorite artists on Home.</small></div><button className="chip" disabled={profile.busy} onClick={()=>profile.update("",{...data.settings,discovery:true})}>Enable discovery</button></div>}
   {!mix.length&&<div className="discover"><ListMusic/><div><b>Start with Spotify</b><small>Play music in Spotify on this PC or import your listening history.</small></div><button className="chip" onClick={()=>go("Settings")}>Listening activity</button></div>}
   <button className="activity" onClick={()=>go("Settings")} title="Listening activity"><span className={data.status==="Playing on Spotify"?"lit":""}/>{data.status}<SlidersHorizontal/></button>
 </div>
}


