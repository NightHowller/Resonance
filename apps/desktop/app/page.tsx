"use client"
import {useCallback,useEffect,useSyncExternalStore,useMemo,useRef,useState,type ReactNode} from "react"
import {AudioLines,Disc3,ListMusic,FolderPlus,ListEnd,ListStart,Library as Books,Heart,ListPlus,Shuffle,Repeat1,Pin,LayoutGrid,HardDrive,House,Settings2,Headphones,Upload,Search,Play,Pause,SkipBack,SkipForward,Repeat,Volume2,VolumeX,Plus,X,List,ChevronUp,ChevronDown,ArrowLeft,Clock3,Pencil,Download,Trash2,RefreshCw,FolderOpen,PanelLeftClose,Check,Globe} from "lucide-react"
import {Ellipsis,AudioWaveform} from "lucide-react"
import {RemixRoom} from "./RemixRoom"
import {PrepareMixes} from "./PrepareMixes"
import {unavailable} from "./remix"
import {useVirtualizer} from "@tanstack/react-virtual"
import {api,Track,Library,Playlist,Row,Hit,GHit,GTrack,GList,GJob,move,quality,albumKey} from "./core"
import {formatDuration as duration,formatLongDuration as longTime} from "./playback"
import {prepare,usePlayer} from "./usePlayer"
import {Home,TastePanel,useTaste} from "./Home"
import {Art,GArt,Covers} from "./Art"
import {Discover} from "./Discover"
import {Album} from "./Album"
import {Sessions} from "./Sessions"
import {WaveSeek} from "./WaveSeek"
import {useMouse} from "./Mouse"
import {Video,SlidersVertical,Mic2,Moon,Sun,Dices,Maximize,Minimize,ArrowUpRight} from "lucide-react"
import {Equalizer,Phosphor} from "./Sound"
import {Quality,Transfer,Lyrics} from "./Listening"
import {Portrait,Personal,PhotoButtons} from "./Personal"

const formatLongDuration=(ms:number)=>ms<60000?duration(ms):longTime(ms)
function Modal({title,close,children}:{title:string,close:()=>void,children:ReactNode}){
 const ref=useRef<HTMLDialogElement>(null)
 useEffect(()=>{ref.current?.showModal()},[])
 return <dialog ref={ref} onCancel={close} aria-label={title}><div className="line"><h2>{title}</h2><button title="Close" onClick={close}><X/></button></div>{children}</dialog>
}
function Rows({count,render}:{count:number,render:(i:number)=>ReactNode}){
 const parent=useRef<HTMLDivElement>(null)
 const virtual=useVirtualizer({count,getScrollElement:()=>parent.current,estimateSize:()=>64,overscan:7})
 if(count<65)return <>{Array.from({length:count},(_,i)=>render(i))}</>
 return <div tabIndex={0} ref={parent} className="long"><div style={{position:"relative",height:virtual.getTotalSize()}}>{virtual.getVirtualItems().map(x=><div key={x.key} style={{position:"absolute",width:"100%",top:x.start}}>{render(x.index)}</div>)}</div></div>
}
type RoomTheme={dark:boolean}
type Place={page:string,id?:string}
type Popup={kind:"create"|"edit"|"add"|"preview"|"review",track?:Track,row?:Row}
const empty:Library={tracks:[],folders:0,lists:[],liked:[],history:[],player:{queue:[],index:-1,seconds:0,volume:.65,muted:false,shuffle:false,repeat:"off",width:244}}
const types=["All","Tracks","Artists","Albums","Playlists"]
function Clock({player,children}:{player:ReturnType<typeof usePlayer>,children:(value:number)=>ReactNode}){
 const {clock}=player
 const seconds=useSyncExternalStore(clock.subscribe,clock.get,clock.get)
 return children(seconds)
}
export default function Page(){
 const [revision,revise]=useState(0)
 const refreshPhotos=()=>revise(n=>n+1)
 const [db,set]=useState(empty),[ready,loaded]=useState(false),[note,msg]=useState(""),[scan,scanning]=useState("")
 const [stack,nav]=useState<Place[]>([{page:"Home"}]),[drawer,panel]=useState(""),[collapsed,collapse]=useState(true)
 const [filter,tab]=useState("All"),[sort,order]=useState("Recent"),[grid,view]=useState(true)
 const [q,query]=useState(""),[results,hits]=useState<Hit[]>([]),[pending,waiting]=useState(false),[serr,setSerr]=useState(""),[retry,setRetry]=useState(0)
 const [selected,select]=useState<string[]>([]),[modal,show]=useState<Popup>(),[imports,preview]=useState<Playlist[]>([]),[pick,choose]=useState(0),[manual,find]=useState("")
 const [gq,gquery]=useState(""),[gt,gtype]=useState("Songs"),[newOnly,setNewOnly]=useState(false),[globalRetry,retryGlobal]=useState(0),[gh,ghits]=useState<GHit[]>([]),[gp,gpend]=useState(false),[ge,gerr]=useState("")
 const [gb,gcache]=useState<Record<string,GList>>({}),[gj,gjobs]=useState<GJob[]>([])
 const [refreshing,refresh]=useState(false)
 const gseen=useRef(new Set<string>())
 const search=useRef<HTMLInputElement>(null),main=useRef<HTMLElement>(null),shell=useRef<HTMLDivElement>(null)
 const profile=useTaste()
 const {page,id}=stack[stack.length-1]
 const a=usePlayer(db.tracks,msg),{p,track}=a
 const [remix,setRemix]=useState<Track|null>()
 const [menu,setMenu]=useState<Track>()
 function openRemix(song:Track|null){
   setMenu(undefined)
   a.enterRoom()
   setRemix(song)
 }
 const demo=<button id="remixDemo" className="chip" onClick={()=>openRemix(null)}><AudioWaveform/>Try Remix Room</button>
 const [onlineCovers,setCovers]=useState(false)
 const [theater,setTheater]=useState<{id:string,title:string,artist:string}>()
 const wasPlaying=useRef(false)
 const warmQuality=useRef(a.sound.s.quality)
 warmQuality.current=a.sound.s.quality
 useEffect(()=>{void api<boolean>("cover-mode").then(setCovers).catch(()=>msg("Could not read artwork preferences"))},[])
 const albums=useMemo(()=>{
   const map=new Map<string,string>()
   for(const t of db.tracks)if(t.ready&&t.art&&t.album&&t.album!=="Unknown album"&&!map.has(albumKey(t)))map.set(albumKey(t),t.id)
   return map
 },[db.tracks])
 const covers=useMemo(()=>({online:onlineCovers,albums}),[onlineCovers,albums])
 function watch(id:string,title="",artist=""){
   void run(async()=>{
     await api("watch/"+id,{})
     wasPlaying.current=a.playing
     a.props.ref.current?.pause()
     setTheater({id,title,artist})
   })
 }
 function closeTheater(){
   setTheater(undefined)
   if(wasPlaying.current)void a.props.ref.current?.play().catch(()=>{})
 }
 const closeTheaterRef=useRef(closeTheater)
 closeTheaterRef.current=closeTheater
 function videos(title:string,artist:string){
   gquery((artist+" "+title).slice(0,160));gtype("Videos");setNewOnly(false);panel("");go("Global")
 }
 const mouseControls=useMouse(a,msg)
 const [dark,setDark]=useState(false),[savingTheme,saveTheme]=useState(true)
 const [focusMode,focus]=useState(false)
 const [pickTrack,pickAnother]=useState<Track>()
 useEffect(()=>{
   void api<RoomTheme>("theme").then(v=>setDark(v.dark)).catch(()=>msg("Theme unavailable")).finally(()=>saveTheme(false))
 },[])
 async function changeTheme(){
   saveTheme(true)
   try{await api("theme",{dark:!dark});setDark(!dark)}
   catch{msg("Could not save theme.")}
   finally{saveTheme(false)}
 }
 const by=useMemo(()=>new Map(db.tracks.map(t=>[t.id,t])),[db.tracks])
 const list=db.lists.find(l=>l.id===id),detail=by.get(id||"")
 const playable=(t:Track|undefined):t is Track=>!!t?.ready
 const tracks=(ids:string[])=>ids.map(id=>by.get(id)).filter((t):t is Track=>!!t)
 const likes=useMemo(()=>db.liked.map(id=>by.get(id)).filter(playable),[db.liked,by]),recent=useMemo(()=>db.history.map(id=>by.get(id)).filter(playable),[db.history,by])
 const sortedLists=useMemo(()=>[...db.lists].sort((x,y)=>Number(y.pinned)-Number(x.pinned)||x.folder.localeCompare(y.folder)||x.name.localeCompare(y.name)),[db.lists])
 const rowOwner=useMemo(()=>{const m=new Map<string,Playlist>();for(const l of db.lists)for(const r of l.rows)m.set(r.id,l);return m},[db.lists])
 const searchPlaylists=useMemo(()=>{const out:Playlist[]=[],seen=new Set<string>()
  for(const h of results){const l=h.kind==="playlist"?db.lists.find(x=>x.id===h.id):h.kind==="row"?rowOwner.get(h.id):undefined
   if(l&&!seen.has(l.id)){seen.add(l.id);out.push(l)}}
  return out},[results,db.lists,rowOwner])
 const like=(t:Track)=>run(async()=>{const liked=await api<string[]>("like/"+t.id,{});set(old=>({...old,liked}))})
 const run=useCallback(async(fn:()=>Promise<void>)=>{try{await fn()}catch(e){msg(e instanceof Error?e.message:"Something went wrong")}},[])
 const go=useCallback((page:string,id?:string)=>{focus(false);nav(prev=>[...prev.slice(-40),{page,id}]);select([]);main.current?.scrollTo(0,0);if(window.innerWidth<1120)panel("")},[])
 const restore=useRef(a.restore)
 useEffect(()=>{
   void run(async()=>{const data=await api<Library>("library");set(data);restore.current(data.player);loaded(true)})
   const played=(e:Event)=>set(old=>({...old,history:(e as CustomEvent<string[]>).detail}))
   window.addEventListener("played",played);return ()=>window.removeEventListener("played",played)
 },[run])
 useEffect(()=>{if(note){const t=setTimeout(()=>msg(""),2500);return ()=>clearTimeout(t)}},[note])
 useEffect(()=>{
   function key(e:KeyboardEvent){
     if(modal||pickTrack||menu||remix!==undefined)return
     if(e.ctrlKey&&e.key==="k"){e.preventDefault();if(page!=="Search")go("Search");search.current?.focus();search.current?.select()}
     if(e.key==="Escape"){
       if(theater){closeTheaterRef.current();return}
       if(focusMode){focus(false);return}
       if(document.activeElement===search.current){if(q)query("");else search.current?.blur()}
       else panel("")
     }
     if(e.key==="q"&&!(e.target instanceof HTMLInputElement||e.target instanceof HTMLTextAreaElement))panel(d=>d==="Queue"?"":"Queue")
     }
     window.addEventListener("keydown",key);return ()=>window.removeEventListener("keydown",key)
     },[modal,pickTrack,menu,remix,focusMode,q,page,go,theater])
 useEffect(()=>{
   if(!q.trim()){hits([]);waiting(false);setSerr("");return}
   const controller=new AbortController();waiting(true)
   const timer=setTimeout(async()=>{
     const all:Hit[]=[]
     try{
       for(let n=0;n<10;n++){
         const batch=await api<Hit[]>("search?q="+encodeURIComponent(q)+"&limit=1000&offset="+all.length,undefined,controller.signal)
         all.push(...batch)
         if(batch.length<1000)break
       }
       if(controller.signal.aborted)return
       hits(all);setSerr("")
     }catch(e){
       if(controller.signal.aborted)return
       setSerr(e instanceof Error?e.message:"Search failed")
     }finally{
       if(!controller.signal.aborted)waiting(false)
     }
   },200)
   return ()=>{clearTimeout(timer);controller.abort()}
   },[q,retry,db.tracks,db.lists])
   useEffect(()=>{
   if(page!=="Global"||!gq.trim()){ghits([]);gpend(false);gerr("");return}
   const controller=new AbortController();gpend(true)
   const timer=setTimeout(async()=>{
     try{
       const r=await api<{hits:GHit[]}>("global/search?q="+encodeURIComponent(gq.trim())+"&type="+gt.toLowerCase()+"&limit=50",undefined,controller.signal)
       if(controller.signal.aborted)return
       ghits(r.hits);gerr("")
     }catch(e){
       if(controller.signal.aborted)return
       gerr(e instanceof Error?e.message:"Search failed")
     }finally{
       if(!controller.signal.aborted)gpend(false)
     }
   },250)
   return()=>{clearTimeout(timer);controller.abort()}
   },[gq,gt,page,globalRetry])
   // Warm the first rows of a fresh search so the first click starts in one round trip.
   useEffect(()=>{
   if(page!=="Global"||!gh.length)return
   const warm=gh.filter(h=>h.videoId&&!h.local).slice(0,3)
   const timers=warm.map((h,i)=>setTimeout(()=>prepare(h.videoId!,warmQuality.current),i*260))
   return ()=>timers.forEach(clearTimeout)
   },[gh,page])
   useEffect(()=>{
   if(!id||page!=="Global Album"&&page!=="Global Playlist"&&page!=="Global Artist")return
   const key=page+":"+id
   if(gb[key])return
   void run(async()=>{const l=await api<GList>("global/"+(page==="Global Playlist"?"playlist":"album")+"/"+id);gcache(old=>({...old,[key]:l}))})
   },[page,id,gb,run])
 const busy=gj.some(j=>!["done","error"].includes(j.state))
 useEffect(()=>{
   let stop=false,timer:ReturnType<typeof setTimeout>
   async function poll(){
     try{
       const list=await api<GJob[]>("global/jobs")
       if(stop)return
       gjobs(old=>[...old.filter(j=>!list.some(x=>x.id===j.id)),...list])
       const finished=list.filter(j=>j.state==="done"&&!gseen.current.has(j.id))
       if(finished.length){
         const data=await api<Library>("library")
         set(data)
         finished.forEach(j=>gseen.current.add(j.id))
         msg(finished.length===1?"Saved "+finished[0].title:finished.length+" songs saved")
       }
     }catch{if(!stop)msg("Could not refresh downloads.")}
     if(!stop&&busy)timer=setTimeout(poll,400)
   }
   void poll()
   return()=>{stop=true;clearTimeout(timer)}
 },[busy])
 function toggle(s:string){panel(d=>d===s?"":s)}
 function scanFolder(add:boolean){
   void run(async()=>{
     scanning(add?"Choose a folder…":"Scanning…")
     const timer=setInterval(()=>api<{count:number,scanning:boolean}>("status").then(s=>s.scanning&&scanning("Scanning · "+s.count)).catch(()=>{}),700)
     try{
       const s=await api<{count:number,rejected:number,cancelled:boolean}>("scan?add="+add,{})
       if(!s.cancelled){set(await api<Library>("library"));msg(s.count+" indexed · "+s.rejected+" skipped")}
     }finally{clearInterval(timer);scanning("")}
   })
 }
 function imported(){void run(async()=>{const lists=await api<Playlist[]>("import",{});if(lists.length){preview(lists);choose(0);show({kind:"preview"})}})}
 function saved(l:Playlist,open=true){
   set(old=>({...old,lists:[l,...old.lists.filter(x=>x.id!==l.id)]}));show(undefined);select([])
   if(open)go("Playlist",l.id)
 }
 function edit(op:string,data:object={},open=false){
   void run(async()=>{const l=await api<Playlist>("playlists",{op,id:list?.id,...data});saved(l,open);if(op==="add")msg("Added to "+l.name)})
 }
 type Song=Pick<GHit,"title"|"artists"|"videoId"|"thumb"|"ms"|"album">&{number?:number}
 const chosenQuality=useRef<string|null>(null)
 const qualityBar=<Quality quality={a.sound.s.quality} set={quality=>{chosenQuality.current=quality;a.sound.edit({quality})}}/>
 function listen(h:Song,queue=false,next=false){
   if(!h.videoId)return
   if(!queue&&a.item?.online?.id===h.videoId){a.toggle();return}
   const artist=h.artists.join(", ")
   a.listen({id:h.videoId,videoId:h.videoId,title:h.title,artist,albumArtist:artist,album:h.album||"YouTube Music",
    ms:h.ms||0,format:"YouTube Music",thumb:h.thumb,ready:true,hz:0,bits:0,added:0,number:h.number||0,art:false},queue,next)
   if(queue)msg(next?"Playing next":"Added to queue")
 }
 const warmTimer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined)
 useEffect(()=>()=>clearTimeout(warmTimer.current),[])
 function streamControls(h:Song){
   const playing=a.item?.online?.id===h.videoId&&a.playing
   const loading=a.item?.online?.id===h.videoId&&a.buffering
   return <><button className={"stream"+(loading?" loading":"")} onPointerEnter={()=>{
      clearTimeout(warmTimer.current)
      if(h.videoId&&a.item?.online?.id!==h.videoId)warmTimer.current=setTimeout(()=>prepare(h.videoId!,a.sound.s.quality),250)
    }} onPointerLeave={()=>clearTimeout(warmTimer.current)} onPointerDown={()=>clearTimeout(warmTimer.current)}
    title={playing?"Pause stream":"Play without downloading"} onClick={()=>listen(h)}>{loading?<RefreshCw/>:playing?<Pause/>:<Play/>}</button>
    <button title="Play stream next" onClick={()=>listen(h,true,true)}><ListStart/></button>
    <button className="enqueue" data-mouse-queue title="Add stream to queue" onClick={()=>listen(h,true)}><ListEnd/><span>Queue</span></button></>
 }
 function download(h:Song){
   if(!h.videoId)return
   void run(async()=>{
     const job=await api<GJob>("global/download",{...h,quality:chosenQuality.current??a.sound.s.quality})
     gjobs(old=>[job,...old.filter(x=>x.id!==job.id)])
     msg("Downloading "+h.title)
   })
 }
 async function repair(t:Track){
   refresh(true)
   try{
     const fixed=await api<Track>("global/refresh/"+t.id,{})
     set(old=>({...old,tracks:old.tracks.map(x=>x.id===t.id?fixed:x)}))
     msg("Updated "+fixed.title)
   }finally{refresh(false)}
 }
 const transfers=gj.slice().sort((x,y)=>Number(["done","error"].includes(x.state))-Number(["done","error"].includes(y.state)))
 function savedId(h:GHit){
   return h.trackId||db.tracks.find(t=>t.ready&&h.videoId&&t.videoId===h.videoId)?.id||gj.find(j=>j.videoId===h.videoId&&j.state==="done")?.trackId
 }
 function hitRow(h:GHit,i:number){
   const localTrack=by.get(savedId(h)||"")
   const job=gj.find(j=>j.videoId===h.videoId)
   const target=h.type==="playlist"?h.playlistId:h.browseId
   return <div className="mini" data-mouse-song data-queue-id={localTrack?.id} key={(h.videoId||h.browseId||h.playlistId||"h")+i+h.title}>
     <GArt url={h.thumb} seed={h.title+h.artists.join(",")}/>
     <span>
       {target?<button className="text" onClick={()=>go(h.type==="playlist"?"Global Playlist":h.type==="artist"?"Global Artist":"Global Album",target)}><b>{h.title}</b></button>:<b>{h.title}</b>}
       <small>{h.artists.join(", ")}{h.album?" · "+h.album:""}{h.meta?" · "+h.meta:""}</small>
     </span>
     {h.ms?<small className="gdur">{duration(h.ms)}</small>:null}
     {h.type==="song"||h.type==="video"?<>
       {h.videoId&&<button className="chip watch" title="Watch the video" onClick={()=>watch(h.videoId!,h.title,h.artists.join(", "))}><Video/>Watch</button>}
       {!localTrack&&h.videoId&&streamControls(h)}
       {localTrack?<button title="Play local copy" onClick={()=>a.context([localTrack])}><Play/></button>
         :job&&job.state!=="error"?<small>{job.percent!=null?Math.floor(job.percent)+"%":job.state}</small>:h.videoId?<button title="Download" onClick={()=>download(h)}><Download/></button>:null}
       {localTrack?queueActions(localTrack):null}
     </>:null}
   </div>
 }
 function globalView(){
   const visible=newOnly?gh.filter(h=>!savedId(h)):gh
   return <>
     <div className="eyebrow">Discover　 /　 Global search</div>
     <h1>Find a recording</h1>
     <div className="search gwide"><Search/><input id="gsearch" autoComplete="off" aria-label="Search YouTube Music" maxLength={160} value={gq} placeholder="Search songs, albums, artists, playlists…" onChange={e=>gquery(e.target.value)}/>{gq&&<button title="Clear search" onClick={()=>gquery("")}><X/></button>}</div>
     <div className="line filters">{["All","Songs","Albums","Artists","Playlists","Videos"].map(s=><button className={"chip "+(gt===s?"chosen":"")} key={s} onClick={()=>gtype(s)}>{s}</button>)}
       <button className={"chip "+(newOnly?"chosen":"")} aria-pressed={newOnly} onClick={()=>setNewOnly(!newOnly)}>{newOnly&&<Check/>}Outside my library</button></div>
     {!!gq.trim()&&qualityBar}
     {!!gj.length&&<div className="jobs">{transfers.slice(0,2).map(j=><Transfer job={j} key={j.id}/>)}
      <button className="chip" onClick={()=>panel("Downloads")}>All downloads ({gj.length})</button></div>}
     {!gq.trim()?<Discover db={db} streams={profile.data.streams} play={a.context} queue={queueSong} add={addButton} find={name=>{gquery(name);gtype("Songs");setNewOnly(false);main.current?.scrollTo(0,0)}}/>:gp?<p className="empty" role="status">Searching YouTube Music…</p>
       :ge?<p role="alert" className="empty">{ge} <button className="chip" onClick={()=>retryGlobal(n=>n+1)}>Retry</button></p>
       :visible.length?<div className="hits"><small>{visible.length} {visible.length===1?"match":"matches"}</small>{visible.map(hitRow)}</div>
       :gh.length?<p className="empty">All matches are in your library. <button className="chip" onClick={()=>setNewOnly(false)}>Show all</button></p>
       :<p className="empty">No matches on YouTube Music. Try another title or artist.</p>}
   </>
 }
 function globalBrowse(){
   const l=gb[(page||"")+":"+(id||"")]
   if(!l)return <><h1>{page}</h1><p className="empty" role="status">Loading…</p></>
   const localOf=(t:GTrack)=>db.tracks.find(x=>x.ready&&(x.videoId===t.videoId||x.title.toLowerCase()===t.title.toLowerCase()&&t.artists.some(ar=>ar.toLowerCase()===x.artist.toLowerCase())))
   const downloadable=l.tracks.filter(t=>t.videoId&&!localOf(t))
   const song=(t:GTrack)=>({...t,thumb:t.thumb||l.thumb,album:page==="Global Album"?l.title:undefined})
   return <>
     <div className="hero"><GArt url={l.thumb} seed={l.title}/><div><div className="eyebrow">YOUTUBE MUSIC</div>
     <h1>{l.title}</h1><p>{l.artists.join(", ")}{l.year?" · "+l.year:""}{l.description?" · "+l.description:""}</p>
     <div className="line"><button className="primary" disabled={!downloadable.length} onClick={()=>downloadable.forEach((t,i)=>setTimeout(()=>download(song(t)),i*250))}><Download/>Download all</button></div>
     </div></div>
     {qualityBar}
     <div className="tr head"><span>#</span><span>Title</span><span className="album">Artist</span><span className="format">Source</span><Clock3/><span/></div>
     <Rows count={l.tracks.length} render={i=>{const t=l.tracks[i],loc=localOf(t)
       return <div className="tr" data-mouse-song data-queue-id={loc?.id} key={t.videoId+i}>
         <small>{t.number}</small>
         <div className="identity"><GArt url={t.thumb} seed={t.title+t.artists.join(",")}/><div><b>{t.title}</b><small>{t.artists.join(", ")}</small></div></div>
         <small className="album">{t.artists.join(", ")}</small>
         <small className="format">YouTube Music</small>
         {t.ms?<small>{duration(t.ms)}</small>:<small>—</small>}
         <div className="actions">{loc?<><button title="Play local copy" onClick={()=>a.context([loc])}><Play/></button>{queueActions(loc)}</>:t.videoId?<>{streamControls(song(t))}<button title="Download" onClick={()=>download(song(t))}><Download/></button></>:null}</div>
       </div>
     }}/>
   </>
 }
 const addButton=<button id="add" className="primary" disabled={!ready||!!scan} onClick={()=>scanFolder(true)}><FolderPlus/>{scan||"Add Music Folder"}</button>
 const importButton=<button className="chip" onClick={imported}><Upload/>Import Playlist</button>
 const create=<button title="New playlist" onClick={()=>show({kind:"create"})}><Plus/></button>
 const [phosphor,light]=useState(false)
 const navItems=[["Home",House],["Your Library",Books],["Global",Globe],["Equalizer",SlidersVertical],["Liked Songs",Heart],["Sessions",Clock3],["Offline",HardDrive]] as const
 const [all,filtered]=useMemo(()=>{
   const all=db.tracks.slice()
   if(sort==="Title")all.sort((x,y)=>x.title.localeCompare(y.title))
   if(sort==="Artist")all.sort((x,y)=>x.artist.localeCompare(y.artist))
   if(sort==="Recent")all.sort((x,y)=>y.added-x.added)
   if(!q.trim())return[all,all]
   const rank=new Map<string,number>(),matched:Track[]=[],seen=new Set<string>()
   results.forEach((h,i)=>{if(h.kind==="track"&&!seen.has(h.id)){const t=by.get(h.id);if(t){seen.add(h.id);matched.push(t);rank.set(h.id,i)}}})
   matched.sort((x,y)=>rank.get(x.id)!-rank.get(y.id)!)
   if(sort==="Title")matched.sort((x,y)=>x.title.localeCompare(y.title))
   if(sort==="Artist")matched.sort((x,y)=>x.artist.localeCompare(y.artist))
   return[all,matched]
 },[db.tracks,sort,results,q,by])
 const readyTracks=useMemo(()=>all.filter(playable),[all])
 function surprise(){
   const pool=readyTracks.filter(x=>x.id!==pickTrack?.id&&x.id!==track?.id)
   const choices=pool.length?pool:readyTracks
   pickAnother(choices[Math.floor(Math.random()*choices.length)])
 }
 function queueSong(t:Track,next=false){
   a.add([t.id],next);msg((next?"Playing next · ":"Added to queue · ")+t.title)
 }
 function queueActions(t:Track){
   return <><button title="Play next" aria-label={"Play "+t.title+" next"} onClick={()=>queueSong(t,true)}><ListStart/></button>
   <button className="enqueue" title="Add to queue" aria-label={"Add "+t.title+" to queue"} onClick={()=>queueSong(t)}><ListEnd/><span>Queue</span></button></>
 }
 function queueAll(songs:Track[]){
   a.add(songs.map(t=>t.id));msg("Added "+songs.length+" to queue")
 }
 const grouped=useMemo(()=>{
   const items=page==="Search"?filtered:all
   const artists=new Map<string,Track>(),albums=new Map<string,Track>()
   if(page==="Search"||page==="Your Library")for(const t of items){
     artists.set(t.artist,t);albums.set(albumKey(t),t)
   }
   return {artists:[...artists.values()],albums:[...albums.values()]}
 },[page,all,filtered])
 const groups=(ts:Track[],artist=false)=>Array.from(new Map(ts.map(t=>[artist?t.artist:albumKey(t),t])).values())
 const artist=(t:Track)=>t.id===t.videoId?<small>{t.artist}</small>:<button className="text" onClick={()=>go("Artist",t.id)}>{t.artist}</button>
 const album=(t:Track)=>t.id===t.videoId?<small>{t.album}</small>:<button className="text album" data-album={t.album} onClick={()=>go("Album",t.id)}>{t.album}</button>
 function heart(t:Track){if(t.id===t.videoId)return <button title="Download playing song" onClick={()=>download({...t,artists:[t.artist]})}><Download/></button>;const yes=db.liked.includes(t.id);return <button title={yes?"Unlike":"Like"} className={yes?"active":""} onClick={()=>like(t)}><Heart fill={yes?"currentColor":"none"}/></button>}
 function cards(ts:Track[],kind="Album"){
   return <div className={grid?"cards":"lines"}>{ts.map(t=><button key={t.id} className={"tile "+kind} onClick={()=>kind==="Track"?a.context([t]):go(kind,t.id)}>
     {kind==="Artist"?<Portrait track={t} revision={revision}/>:<Art t={t}/>}<span><b>{kind==="Album"?t.album:kind==="Artist"?t.artist:t.title}</b><small>{kind==="Artist"?"Artist":kind==="Album"?t.albumArtist:t.artist}</small></span>
   </button>)}</div>
 }
 function listCard(l:Playlist){
   return <button key={l.id} className={"mini "+(l.id===id?"chosen":"")} onClick={()=>go("Playlist",l.id)}>
   <Art t={by.get(l.rows.find(r=>r.trackId)?.trackId||"")}/><span><b>{l.name}</b><small>{l.rows.length} tracks</small></span>{l.pinned&&<Pin/>}</button>
 }
 function table(ts:Track[],l?:Playlist){
   const rows=l?.rows,length=rows?rows.length:ts.length
   if(!length)return <p className="empty">{l?"Find a track in Search and use Add to playlist.":"No tracks here yet."}</p>
   const mapped=rows?rows.map(r=>by.get(r.trackId||"")):ts
   const available=mapped.filter(playable)
   return <><div className="tr head"><span>#</span><span>Title</span><span className="album">Album</span><span className="format">Source</span><Clock3/><span className={l?"playlistSpace":"trackSpace"}/></div>
   <Rows count={length} render={i=>{
     const r=rows?.[i],t=mapped[i],ok=playable(t),now=t&&t.id===track?.id
     const checked=r&&selected.includes(r.id)
     const play=()=>{if(ok)a.context(available,mapped.slice(0,i).filter(playable).length)}
     return <div data-queue-id={ok?t.id:undefined} className={"tr "+(checked?"chosen ":"")+(now?"live":"")} key={r?.id||t?.id||i} onDoubleClick={e=>{if(!(e.target as Element).closest("button,input"))play()}}>
       {r?<input type="checkbox" checked={checked} aria-label={"Select entry "+(i+1)} onChange={()=>select(checked?selected.filter(x=>x!==r.id):[...selected,r.id])}/>:<small>{now?<AudioLines/>:i+1}</small>}
       <div className="identity"><button title={"Play "+(t?.title||r?.title)} disabled={!ok} data-play={t?.title} onClick={play}><Art t={t}/><Play/></button>
       <div><button className="text" disabled={!ok} onClick={play}><b>{t?.title||r?.title||"Unavailable"}</b></button>{t?artist(t):<small>{r?.artist}</small>}</div></div>
       {t?album(t):<small className="album">{r?.album}</small>}
       <small className="format" title={ok?quality(t):r?.reason}>{ok?quality(t):r?.status==="Review"?"Review":"Missing"}</small>
       <small>{t?duration(t.ms):"—"}</small>
       <div className="actions">{r&&<><button title="Move up" disabled={!i} onClick={()=>edit("order",{ids:move(l!.rows,i,i-1).map(x=>x.id)})}><ChevronUp/></button>
       <button title="Move down" disabled={i===length-1} onClick={()=>edit("order",{ids:move(l!.rows,i,i+1).map(x=>x.id)})}><ChevronDown/></button></>}
       {ok?<>{heart(t)}{queueActions(t)}
       <button data-remix-menu title="Track menu" aria-label={"Track menu for "+t.title} onClick={()=>setMenu(t)}><Ellipsis/></button></>:r?<button className="chip" onClick={()=>{find("");show({kind:"review",row:r})}}>{r.status==="Review"?"Review":"Find file"}</button>:<small>Missing</small>}</div>
     </div>
   }}/></>
 }
 function browse(){
   const searching=page==="Search",want=(s:string)=>filter==="All"||filter===s
   const lists=searching&&!!q.trim()?searchPlaylists:sortedLists
   const ts=searching?filtered:all
   const {artists,albums}=grouped
   const sections=<>
   {searching&&q.trim()&&want("Tracks")&&ts.length>0&&<><h2>Tracks</h2>{table(ts)}</>}
   {want("Playlists")&&lists.length>0&&<><h2>Playlists</h2><div className={grid?"collections":"lines"}>{lists.map(listCard)}</div></>}
   {want("Albums")&&albums.length>0&&<><h2>Albums {filter==="All"&&albums.length>6&&<button onClick={()=>tab("Albums")}>See all</button>}</h2>{cards(filter==="All"?albums.slice(0,6):albums)}</>}
   {want("Artists")&&artists.length>0&&<><h2>Artists {filter==="All"&&artists.length>6&&<button onClick={()=>tab("Artists")}>See all</button>}</h2>{cards(filter==="All"?artists.slice(0,6):artists,"Artist")}</>}
   {!(searching&&q.trim())&&want("Tracks")&&!!ts.length&&<><h2>Tracks</h2>{table(ts)}</>}
   </>
   return <><h1>{page}</h1><div className="line filters">{types.map(s=><button className={"chip "+(filter===s?"chosen":"")} key={s} onClick={()=>tab(s)}>{s}</button>)}
   <span className="grow"/><select aria-label="Sort tracks" value={sort} onChange={e=>order(e.target.value)}>{["Recent","Title","Artist"].map(s=><option key={s}>{s}</option>)}</select>
   <button title={grid?"List view":"Grid view"} onClick={()=>view(!grid)}>{grid?<List/>:<LayoutGrid/>}</button>{create}</div>
   {searching&&q.trim()&&<button className="chip" onClick={()=>{gquery(q);gtype("Songs");setNewOnly(false);go("Global")}}><Globe/>Search YouTube Music</button>}
   {!searching&&<div className="line">{addButton}{importButton}</div>}
   {searching&&q.trim()?(
     pending?<p className="empty" role="status">Searching…</p>
     :serr?<div className="line"><p role="alert" className="grow">{serr}</p><button className="chip" onClick={()=>setRetry(n=>n+1)}><RefreshCw/>Retry</button></div>
     :lists.length+albums.length+artists.length+ts.length>0?sections
     :!all.length?<p className="empty">Your library is empty. Add a music folder or import a playlist to start searching.</p>
     :<p className="empty">No matches for “{q.trim()}”. Try fewer words or check the spelling.</p>
   ):sections}
   </>
 }
 function content(){
   if(page==="Equalizer")return <Equalizer engine={a.sound} track={track} playing={a.playing}/>
   if(page==="Home")return <Home db={db} player={a} profile={profile} go={go} listen={listen} find={s=>{gtype("Songs");gquery(s);go("Global")}} add={addButton} importLists={<>{importButton}{demo}</>}/>
   if(page==="Your Library"||page==="Search")return browse()
   if(page==="Global")return globalView()
   if(page==="Global Album"||page==="Global Playlist"||page==="Global Artist")return globalBrowse()
   if(page==="Sessions")return <Sessions player={a} by={by} note={msg} history={recent.length?table(recent):<p>Play a local track to start your history.</p>}/>
   if(page==="Now Playing")return <><div className="roomHead"><div className="eyebrow">Now Playing</div>
    {track&&<button className="chip" id="remixNow" disabled={!!unavailable(track)} title={unavailable(track)||"Remix this song"} onClick={()=>openRemix(track)}><AudioWaveform/>Remix</button>}
    {(!track||unavailable(track))&&demo}
    {track&&<button className="chip" aria-pressed={phosphor} onClick={()=>light(!phosphor)}><AudioLines/>{phosphor?"Cover only":"Phosphor"}</button>}{track&&<button className="chip" onClick={()=>{panel("");focus(!focusMode)}}>{focusMode?<Minimize/>:<Maximize/>}{focusMode?"Exit focus":"Focus"}</button>}</div>
    {track?<div className={phosphor?"record withScope":"record"}><div className="sleeve"><Art t={track}/></div>
    {phosphor&&<div className="lightShow"><div className="eyebrow">Phosphor　 /　 32 bands</div><Phosphor engine={a.sound} track={track} playing={a.playing}/></div>}
    <div className="liner"><div className="eyebrow">{a.buffering?"Buffering":a.playing?"Playing":"Paused"} · {p.index+1} / {p.queue.length}</div>
    <h1>{track.title}</h1>{artist(track)}{album(track)}
    {!phosphor&&progress}<div className="line"><button className="primary" onClick={a.toggle}>{a.playing?<Pause/>:<Play/>}{a.playing?"Pause":"Play"}</button>
    {track.videoId&&<button className="chip watch" onClick={()=>watch(track.videoId!,track.title,track.artist)}><Video/>Watch</button>}
    <button className="chip" onClick={()=>videos(track.title,track.artist)}><Search/>Find music video</button>
    {heart(track)}<button className="chip" onClick={()=>panel("Lyrics")}><Mic2/>Lyrics</button><button className="chip" onClick={()=>panel("Queue")}><ListMusic/>Queue</button><button className="chip" onClick={()=>a.item?.online?listen({...track,artists:[track.artist]},true):queueSong(track)}><Plus/>Queue again</button></div>
    {unavailable(track)&&<p>Remix unavailable · {unavailable(track)}</p>}<p>Source · {a.item?.online?"Stream":"Local file"} · {quality(track)||"Format unknown"}</p>
    {track.videoId&&!a.item?.online&&<button className="chip" disabled={refreshing} onClick={()=>run(()=>repair(track))}><RefreshCw/>{refreshing?"Refreshing…":"Refresh details"}</button>}
    </div></div>:<><h1>Nothing playing</h1><button className="primary" onClick={()=>go("Your Library")}>Choose a record</button></>}</>
   if(page==="Settings")return <div className="control"><div className="eyebrow">Settings</div><h1>Control Room</h1>
    <section><h2>Sound & Devices</h2><div>{qualityBar}<p>Source · {track?quality(track)||"Format unknown":"No track selected"}<br/>Windows default output · Hardware format unverified</p><button className="chip" onClick={()=>go("Equalizer")}><SlidersVertical/>Equalizer · {a.sound.s.enabled?"On":"Bypassed"}</button></div></section>
    <section><h2>Playback & Queue</h2><div><div className="line"><button className="chip" aria-pressed={p.shuffle} onClick={a.shuffle}>Shuffle</button><button className="chip" onClick={()=>a.change({repeat:p.repeat==="off"?"all":p.repeat==="all"?"one":"off"})}>Repeat · {p.repeat}</button><button className="chip" onClick={()=>panel("Queue")}>Queue · {p.queue.length}</button></div><p>Playback resumes paused when you reopen Resonance.</p></div></section>
    <PrepareMixes player={p} by={by} likes={likes} busy={a.playing||a.buffering||!!scan||remix!==undefined}/>
    <section><h2>Performance & Cache</h2><div><p>Global artwork stays in memory for up to seven days or until you quit. Downloads remain on disk.</p><div className="line"><button className="chip" onClick={()=>run(async()=>{await api("global/art/clear",{});msg("Artwork cache cleared")})}>Clear artwork cache</button><button className="chip" onClick={()=>panel("Downloads")}>View transfers</button></div></div></section>
    <section><h2>Library & Import</h2><div>
    <label className="line"><input type="checkbox" checked={onlineCovers} onChange={e=>{const enabled=e.target.checked;void run(async()=>setCovers(await api<boolean>("cover-mode",enabled)))}}/>Find missing covers online</label>
    <p>Checks embedded art, other tracks on the album and cover files first. When enabled, missing artwork searches send artist and album or song names to YouTube Music. Covers are saved on this PC.</p><div className="line">{addButton}{importButton}<button className="chip" onClick={()=>go("Offline")}>Manage folders · {db.folders}</button></div>
    <details><summary>Listening activity and discovery</summary><TastePanel profile={profile}/></details><details><summary>Artist photos and Google Drive backup</summary><Personal refresh={refreshPhotos}/></details></div></section>
    <section><h2>Mouse controls</h2>{mouseControls}</section>
    <section><h2>Appearance & Accessibility</h2><div><button disabled={savingTheme} className="chip" aria-pressed={dark} onClick={changeTheme}>{dark?<Moon/>:<Sun/>}Dark mode · {dark?"On":"Off"}</button><p>Follows Windows display scaling and reduced motion.</p><label>Sidebar width <input type="range" min="196" max="370" value={p.width} onChange={e=>a.change({width:+e.target.value})}/> {p.width} px</label></div></section>
    <section><h2>Shortcuts</h2><div>Ctrl K　 Search　　 Q　 Queue　　 Space　 Play / pause<p>← →　 Seek 10 seconds　　 Shift + ← →　 Change track</p></div></section></div>
   if(page==="Offline")return <><h1>Offline</h1><p>{db.folders} approved folders · {all.filter(playable).length} playable files · {all.filter(t=>!t.ready).length} missing at last scan</p>
    <div className="line">{addButton}<button className="chip" disabled={!db.folders||!!scan} onClick={()=>scanFolder(false)}><RefreshCw/>Rescan folders</button></div>
    {all.some(t=>t.ready&&t.videoId)&&<div className="line"><button className="chip" disabled={refreshing} onClick={()=>run(async()=>{
      let missed=0
      for(const t of all.filter(t=>t.ready&&t.videoId))try{await repair(t)}catch{missed++}
      msg(missed?missed+" songs could not be refreshed.":"Downloads refreshed.")
    })}><RefreshCw/>{refreshing?"Refreshing…":"Refresh download details"}</button><small>Look up titles, covers and lyrics for Global downloads</small></div>}
    <h2>Local files</h2>{table(all)}<h2>Unresolved playlists</h2>{db.lists.filter(l=>l.rows.some(r=>!r.trackId||!by.get(r.trackId)?.ready)).map(listCard)}</>
   const ts=list?tracks(list.rows.map(r=>r.trackId||"")):detail?all.filter(t=>page==="Album"?albumKey(t)===albumKey(detail):t.artist===detail.artist).sort((x,y)=>x.number-y.number):likes
   const available=ts.filter(playable)
   if(page==="Album"&&detail)return <Album key={detail.id} detail={detail} songs={available} duration={formatLongDuration(available.reduce((sum,t)=>sum+t.ms,0))} artist={artist(detail)} back={()=>{tab("Albums");go("Your Library")}} play={()=>a.context(available)} queue={()=>queueAll(available)}>{table(ts)}</Album>
   return <><div className="hero">{page==="Artist"&&detail?<Portrait track={detail} revision={revision}/>:<Art t={detail||ts[0]}/>}<div><div className="eyebrow">{list?.folder||page}</div><h1>{list?.name||(detail?page==="Album"?detail.album:detail.artist:"Liked Songs")}</h1>
   {page==="Album"&&detail&&artist(detail)}{list?.description&&<p>{list.description}</p>}
   <p>{available.length} playable · {formatLongDuration(available.reduce((n,t)=>n+t.ms,0))}{list&&" · "+(list.rows.length-available.length)+" unresolved"}</p>
   <div className="line"><button className="primary" disabled={!available.length} onClick={()=>a.context(available)}><Play/>Play</button>
   <button className="chip" disabled={!available.length} onClick={()=>queueAll(available)}><Plus/>Queue all</button>
   {page==="Artist"&&detail&&<PhotoButtons track={detail} refresh={refreshPhotos} notice={msg}/>}
   {list&&<><button title="Edit playlist" onClick={()=>show({kind:"edit"})}><Pencil/></button><button title={list.pinned?"Unpin playlist":"Pin playlist"} className={list.pinned?"active":""} onClick={()=>edit("pin")}><Pin/></button>
   <button className="chip" onClick={()=>run(async()=>{const result=await api<{cancelled?:boolean,written:number,missed:number[]}>("export/"+id,{})
     if(!result.cancelled)msg(result.written+" exported · "+result.missed.length+" omitted"+(result.missed.length?" · Rows "+result.missed.slice(0,10).join(", "):""))
   })}><Download/>M3U8</button></>}</div></div></div>
   {list&&<div className="line"><button className="chip" disabled={!list.rows.length} onClick={()=>select(selected.length?[]:list.rows.map(r=>r.id))}>{selected.length?"Clear selection":"Select all"}</button>
   {!!selected.length&&<button onClick={()=>edit("remove",{ids:selected})}><Trash2/>Remove {selected.length}</button>}</div>}
   {page==="Artist"&&cards(groups(ts))}{table(ts,list)}</>
 }
 function pop(){
   if(!modal)return null
   const editing=modal.kind==="edit",l=imports[pick],r=modal.row
   const close=()=>show(undefined)
   return <Modal title={({create:"New playlist",edit:"Edit playlist",add:"Add to playlist",preview:"Import preview",review:"Review recording"})[modal.kind]} close={close}>
    {(editing||modal.kind==="create")&&<form onSubmit={e=>{e.preventDefault();edit(editing?"update":"create",{...Object.fromEntries(new FormData(e.currentTarget)),ids:modal.track?[modal.track.id]:[]},true)}}>
     <label>Title<input required name="name" maxLength={1000} defaultValue={editing?list?.name:""}/></label>
     <label>Description<textarea name="description" maxLength={2000} defaultValue={editing?list?.description:""}/></label>
     <label>Playlist folder<input name="folder" list="folders" placeholder="Optional" maxLength={100} defaultValue={editing?list?.folder:""}/></label>
     <datalist id="folders">{Array.from(new Set(db.lists.map(x=>x.folder))).map(s=><option key={s}>{s}</option>)}</datalist>
     <button className="primary">Save playlist</button></form>}
    {modal.kind==="add"&&<><button className="chip" onClick={()=>show({...modal,kind:"create"})}><Plus/>New playlist</button>{sortedLists.map(l=><button key={l.id} className="mini" onClick={()=>edit("add",{id:l.id,ids:[modal.track?.id]})}>{l.name}</button>)}</>}
    {modal.kind==="preview"&&l&&<>
      <select aria-label="Playlist" value={pick} onChange={e=>choose(Number(e.target.value))}>{imports.map((x,i)=><option value={i} key={x.id}>{x.name}</option>)}</select>
      <p>{["Exact","Review","Missing"].map(s=>l.rows.filter(r=>r.status===s).length+" "+(s==="Review"?"ambiguous / review":s)).join(" · ")}</p>
      <div className="scroll">{l.rows.map((r,i)=><div key={r.id} className="mini"><span><b>{i+1}. {r.title} · {r.artist}</b><small>{r.reason}</small></span><strong>{r.status}</strong></div>)}</div>
      <p>Only exact local matches will play. Review the remaining entries in the playlist.</p>
      <button className="primary" onClick={()=>run(async()=>{saved(await api<Playlist>("import/"+l.id,{}));preview([])})}>Import playlist</button></>}
    {r&&<><b>{r.title} · {r.artist}</b><p>{r.album} · {r.reason}</p>
      <input placeholder="Search local files" value={manual} onChange={e=>find(e.target.value)}/>
      <div className="scroll">{all.filter(t=>t.ready&&(t.title+" "+t.artist+" "+t.album).toLowerCase().includes(manual.toLowerCase())).sort((a,b)=>Number(r.candidates.includes(b.id))-Number(r.candidates.includes(a.id))).slice(0,100).map(t=>
       <div className="mini" key={t.id}><button title="Listen" onClick={()=>a.context([t])}><Play/></button><span><b>{t.title} · {t.artist}</b><small>{t.album} · {duration(t.ms)} · {t.isrc||t.id.slice(0,6)}</small></span>
       <button className="chip" onClick={()=>edit("review",{row:r.id,trackId:t.id})}>Approve</button></div>)}</div></>}
    {note&&<small role="status">{note}</small>}
   </Modal>
 }
 const progress=<Clock player={a}>{seconds=><WaveSeek track={track} online={!!a.item?.online} seconds={seconds} seek={a.seek}/>}</Clock>
 return <Covers.Provider value={covers}><div ref={shell} data-page={page} data-theme={dark?"dark":"light"} className={"shell "+(focusMode?"immersive ":"")+(collapsed?"fold ":"")+(drawer?"open":"")} style={{"--rail":p.width+"px"} as React.CSSProperties}>
 <audio {...a.props}/>
 <aside><div className="brand"><svg viewBox="0 0 64 64" aria-hidden><path d="M40 12A22 22 0 1 0 53 36M55 10v12L43 34" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/><circle cx="31" cy="32" r="5" fill="currentColor"/></svg><b>resonance</b></div>
 <nav>{navItems.map(([s,Icon])=><button key={s} className={page===s?"chosen":""} title={s} onClick={()=>go(s)}><Icon/><span>{s==="Global"?"Discover":s}</span></button>)}</nav>
 <div className="line sidehead"><b>Playlists</b>{create}</div>
 <div className="grow library">{sortedLists.length?sortedLists.map((l,i)=><div key={l.id}>{l.folder&&l.folder!==sortedLists[i-1]?.folder&&<small className="folder"><FolderOpen/>{l.folder}</small>}{listCard(l)}</div>):<button onClick={()=>show({kind:"create"})} className="new"><Plus/>Create a playlist</button>}</div>
 <button className={page==="Settings"?"chosen":""} title="Settings" onClick={()=>go("Settings")}><Settings2/><span>Settings</span></button>
 <div role="separator" aria-label="Sidebar width" tabIndex={0} aria-orientation="vertical" aria-valuenow={p.width} aria-valuemin={196} aria-valuemax={370} className="resize" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
 onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId))shell.current?.style.setProperty("--rail",Math.max(196,Math.min(370,e.clientX))+"px")}}
 onPointerUp={e=>a.change({width:Math.max(196,Math.min(370,e.clientX))})} onKeyDown={e=>{if(e.key.startsWith("Arrow")){e.stopPropagation();a.change({width:Math.max(196,Math.min(370,p.width+(e.key==="ArrowLeft"?-12:12)))})}}}/></aside>
 <div className="center"><header><button title="Toggle library" onClick={()=>collapse(!collapsed)}><PanelLeftClose/></button>
 <button title="Back" disabled={stack.length<2} onClick={()=>{nav(s=>s.slice(0,-1));select([])}}><ArrowLeft/></button>
 <button className="masthead" title="Home" onClick={()=>go("Home")}><svg viewBox="0 0 64 64" aria-hidden><path d="M40 12A22 22 0 1 0 53 36M55 10v12L43 34" fill="none" stroke="currentColor" strokeWidth="6" strokeLinecap="round" strokeLinejoin="round"/><circle cx="31" cy="32" r="5" fill="currentColor"/></svg>resonance</button>
 <div className="topNav">{([["Your Library","Library",Books],["Global","Discover",Globe],["Now Playing","Now Playing",Disc3],["Sessions","Sessions",Clock3],["Settings","Settings",Settings2]] as const).map(([key,label,Icon])=>{
   const active=key===page||key==="Your Library"&&["Album","Artist","Playlist","Liked Songs","Offline","Search"].includes(page)||key==="Global"&&page.startsWith("Global")
   return <button key={String(key)} title={String(label)} aria-current={active?"page":undefined} onClick={()=>go(String(key))}><Icon/><span>{String(label)}</span></button>
 })}</div>
 <div className="search"><Search/><input id="search" autoComplete="off" ref={search} aria-label="Search library" maxLength={160} value={q} placeholder="Search library" onFocus={()=>{if(page!=="Search")go("Search")}} onChange={e=>{if(page!=="Search")go("Search");query(e.target.value)}}/>
 {q?<button title="Clear search" onClick={()=>query("")}><X/></button>:<kbd>Ctrl K</kbd>}</div>
 <button className="randomPick" disabled={!readyTracks.length} title="Surprise me" onClick={surprise}><Dices/></button>
 <button className="theme" disabled={savingTheme} title={dark?"Light mode":"Dark mode"} onClick={changeTheme}>{dark?<Sun/>:<Moon/>}</button>
 <button className="top" title="Add music folder" disabled={!!scan||!ready} onClick={()=>scanFolder(true)}><FolderPlus/></button>
 <button title="Downloads" className={busy?"active":""} onClick={()=>toggle("Downloads")}><Download/>{busy&&gj.filter(j=>!["done","error"].includes(j.state)).length}</button>
 <button title="Import playlist" onClick={imported}><Upload/></button></header>
 <main ref={main}>{ready?content():<p>{note||"Opening your library…"}</p>}</main>
{theater&&<section className="theater" aria-label={"Watch "+theater.title}>
<div className="theaterBar"><button title="Close video" onClick={closeTheater}><X/></button>
<div className="theaterMeta"><b>{theater.title}</b><small>{theater.artist}</small></div>
<a className="chip" href={"https://www.youtube.com/watch?v="+theater.id} target="_blank" rel="noreferrer"><ArrowUpRight/>Open on YouTube</a></div>
<div className="theaterStage"><iframe key={theater.id} src={"https://www.youtube.com/embed/"+theater.id+"?autoplay=1&rel=0&playsinline=1"}
allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowFullScreen title={theater.title+" video"}/></div>
</section>}</div>
 {drawer&&<section className="drawer"><div className="line"><h2>{drawer}</h2><button title="Close panel" onClick={()=>panel("")}><X/></button></div>
 {drawer==="Downloads"?<>{qualityBar}{transfers.length?transfers.map(j=><Transfer job={j} key={j.id}/>):<p>Downloads from this session will appear here.</p>}</>
 :drawer==="Lyrics"?track?<Clock player={a}>{seconds=><Lyrics key={track.id} track={track} seconds={seconds} seek={a.seek}/>}</Clock>:<p>Play a song to see its lyrics.</p>
 :drawer==="Queue"?<><p>{p.queue.length?p.queue.length+" tracks":"Add a track to get started."}</p>
 <Rows count={p.queue.length} render={i=>{
    const x=p.queue[i],t=x.online||by.get(x.trackId)
    return <div key={x.id} className={"mini "+(i===p.index?"chosen":"")}><button className="queueTitle" onClick={()=>a.select(i)}><Art t={t}/><span><b>{t?.title||"Missing"}</b><small>{t?.artist}</small></span></button>
    <button disabled={!i} title="Earlier" onClick={()=>a.reorder(i,i-1)}><ChevronUp/></button><button disabled={i===p.queue.length-1} title="Later" onClick={()=>a.reorder(i,i+1)}><ChevronDown/></button>
    <button title="Remove from queue" onClick={()=>a.remove(i)}><X/></button></div>
 }}/></>:null}</section>}
 <footer><div className="identity"><button title="Now Playing" onClick={()=>{panel("");go("Now Playing")}}>{track?<Art t={track}/>:<span className="stamp"><Headphones/></span>}</button>
 <div><b id="current">{track?.title||(a.item?"Missing file":"Nothing playing")}</b>{track?artist(track):<small>Choose a local track</small>}{a.buffering&&track&&<small role="status">{a.item?.online?"Connecting to stream…":"Buffering…"}</small>}</div>{track&&heart(track)}</div>
 <div className="transport"><div className="line">
 <button title="Shuffle upcoming tracks" className={p.shuffle?"active":""} onClick={a.shuffle}><Shuffle/></button>
 <button title="Previous" disabled={!a.item} onClick={()=>a.step(-1)}><SkipBack/></button><button className="start" title={a.playing?"Pause":"Play"} disabled={!track&&!all.some(playable)} onClick={a.toggle}>{a.playing?<Pause/>:<Play/>}</button>
 <button id="next" title="Next" disabled={!a.item} onClick={()=>a.step(1)}><SkipForward/></button>
 <button title={"Repeat · "+p.repeat} className={p.repeat!=="off"?"active":""} onClick={()=>a.change({repeat:p.repeat==="off"?"all":p.repeat==="all"?"one":"off"})}>{p.repeat==="one"?<Repeat1/>:<Repeat/>}</button>
 </div>{progress}</div>
 <div className="tools">{track&&<button title="Find music video" onClick={()=>videos(track.title,track.artist)}><Video/></button>}{track&&<div className="sourceTag" title={quality(track)||"Unknown format"}><small>Source</small><b>{quality(track).replace("PCM Audio","PCM").replace("MPEG-4 Audio","M4A").replace(/ Audio/g,"")||"Unknown"}</b></div>}<button title="Lyrics" className={drawer==="Lyrics"?"active":""} onClick={()=>toggle("Lyrics")}><Mic2/></button>
 <button title="Sound controls" className={page==="Equalizer"?"active":""} onClick={()=>go("Equalizer")}><SlidersVertical/></button>
 <button title="Now Playing" className={page==="Now Playing"?"active":""} onClick={()=>{panel("");go("Now Playing")}}><Disc3/></button>
 <button title="Queue" className={drawer==="Queue"?"active":""} onClick={()=>toggle("Queue")}><ListMusic/><span>Queue {p.queue.length}</span></button>
 <button title="Mute" onClick={()=>a.volume(p.volume,!p.muted)}>{p.muted?<VolumeX/>:<Volume2/>}</button>
 <input type="range" min="0" max="1" step=".01" aria-label="Volume" value={p.muted?0:p.volume} onChange={e=>a.volume(+e.target.value)}/></div></footer>
 {menu&&<Modal title={menu.title} close={()=>setMenu(undefined)}>
    <div className="line">
      <button id="remixSelected" className="primary" disabled={!!unavailable(menu)} onClick={()=>openRemix(menu)}><AudioWaveform/>Remix</button>
      <button className="chip" onClick={()=>{show({kind:"add",track:menu});setMenu(undefined)}}><ListPlus/>Add to playlist</button>
      {demo}
    </div>
    {unavailable(menu)&&<p>{unavailable(menu)}</p>}
 </Modal>}
 {remix!==undefined&&<RemixRoom key={remix?.id??"demo"} track={remix} player={a} demo={()=>setRemix(null)} close={()=>{setRemix(undefined);a.leaveRoom()}}/>}
 {pickTrack&&<Modal title="Surprise me" close={()=>pickAnother(undefined)}><div className="lucky"><Art t={pickTrack}/><div><h2>{pickTrack.title}</h2><p>{pickTrack.artist} · {pickTrack.album}</p></div></div>
 <div className="line"><button className="primary" onClick={()=>{a.context([pickTrack]);pickAnother(undefined)}}><Play/>Play</button>
 <button className="chip" onClick={()=>{queueSong(pickTrack);pickAnother(undefined)}}><Plus/>Queue</button>
 <button className="chip" disabled={readyTracks.length<2} onClick={surprise}><Dices/>Another pick</button></div></Modal>}
 {a.streamError&&!modal?<div className="toast streamError" role="alert">{a.streamError} <button onClick={a.toggle}>Retry playback</button></div>
 :note&&!modal&&<div className="toast" role="status">{note}</div>}{pop()}</div></Covers.Provider>
}




