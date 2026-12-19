import {useEffect,useState,type ReactNode} from "react"
import {ChevronLeft,Play,Plus} from "lucide-react"
import {Art} from "./Art"
import {api,Track,quality} from "./core"

type Tags={genre?:string,year:number,label?:string}
export function Album({detail,songs,duration,back,play,queue,artist,children}:{
 detail:Track,songs:Track[],duration:string,back:()=>void,play:()=>void,queue:()=>void,artist:ReactNode,children:ReactNode
}){
 const [tags,set]=useState<Tags>()
 const id=songs[0]?.id
 useEffect(()=>{
   if(!id)return
   const c=new AbortController()
   void api<Tags>("liner/"+id,undefined,c.signal).then(set).catch(()=>{})
   return ()=>c.abort()
 },[id])
 return <article className="albumSpread">
   <div className="jacket">
     <button onClick={back}><ChevronLeft/>Albums</button>
     <Art t={songs.find(t=>t.art)||detail}/>
     <div className="imprint"><span>{tags?.label||detail.albumArtist}</span><span>{songs[0]&&quality(songs[0])}</span></div>
   </div>
   <div className="albumInfo">
    <div className="eyebrow">Album {tags?.year? "　/　"+tags.year:""}</div>
    <h1>{detail.album}</h1>{artist}
    <p>{[tags?.genre,songs.length+" "+(songs.length===1?"track":"tracks"),duration,songs.length?"On this PC":"Unavailable"].filter(Boolean).join("　·　")}</p>
    <div className="line"><button className="primary" disabled={!songs.length} onClick={play}><Play/>Play album</button>
    <button className="chip" disabled={!songs.length} onClick={queue} title="Add album to queue"><Plus/>Queue album</button></div>
    {children}
   </div>
 </article>
}
