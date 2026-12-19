import {Track,gart,albumKey} from "./core"
import {memo,useState,createContext,useContext} from "react"

const prints=[
 ["#ead6ae","#c25433","#6c8b78","#18433d"],
 ["#b9c8c7","#f5e4be","#657b89","#284056"],
 ["#e5ba99","#faddaf","#a16254","#513940"],
 ["#ede1b8","#ed9c50","#607972","#354c40"],
 ["#c7bad0","#fff0d9","#866b7a","#383950"],
 ["#dec491","#f7e2a8","#9c643a","#552e2a"]
]
// Use a stable sleeve for every track on an album with no embedded art.
export const Abstract=memo(function Abstract({h}:{h:number}){
 const [paper,sun,ridge,sea]=prints[h%prints.length]
 const cx=25+h%54,cy=24+(h*17)%18,peak=23+(h*7)%50
 return <span className="art abstract" style={{background:paper}}>
  <svg viewBox="0 0 100 100" fill="none" aria-hidden>
    <circle cx={cx} cy={cy} r={12+h%10} fill={sun}/>
    <path d={"M0 65L"+peak+" 32L"+(peak+21)+" 54L100 39V100H0Z"} fill={ridge}/>
    <path d={"M0 "+(40+h%17)+"Q22 67 62 53T100 51V100H0Z"} fill={sea}/>
    <path d="M0 73Q24 64 62 74T105 64M0 77Q24 68 62 78T105 68M0 81Q24 72 62 82T105 72M0 85Q24 76 62 86T105 76M0 89Q24 80 62 90T105 80" stroke={paper} strokeWidth=".32" opacity=".68"/>
    <rect x="4" y="4" width="92" height="92" stroke={paper} strokeWidth=".22" opacity=".74"/>
  </svg>
 </span>
})
export const Covers=createContext({online:false,albums:new Map<string,string>()})
export function Art({t}:{t?:Track}){
 const {online,albums}=useContext(Covers)
 const key=t?albumKey(t):""
 const h=key.split("").reduce((v,c)=>(v*31+c.charCodeAt(0))%360,8)
 const local=t?.ready&&t.id!==t.videoId
 const sibling=albums.get(key)
 const urls=[local&&t.art&&"/api/art/"+t.id,local&&sibling&&sibling!==t.id&&"/api/art/"+sibling,
  t?.thumb&&gart(t.thumb),local&&"/api/covers/"+t.id+"?online="+online].filter((url):url is string=>!!url)
 const [failed,fail]=useState<string[]>([])
 const src=urls.find(url=>!failed.includes(url))
 if(src)return <img key={src} decoding="async" loading="lazy" className="art" src={src} alt="" onError={()=>fail(prev=>[...prev.slice(-3),src])}/>
 return <Abstract h={h}/>
}
export function GArt({url,seed}:{url?:string,seed:string}){
 const [bad,set]=useState(false)
 const h=seed.split("").reduce((v,c)=>(v*31+c.charCodeAt(0))%360,8)
 if(url&&!bad)return <img loading="lazy" className="art" src={gart(url)} alt="" onError={()=>set(true)}/>
 return <Abstract h={h}/>
}
export function Vinyl(){
 return <div className="vinyl" aria-hidden><div className="disc"><div className="label"><span>R</span></div></div></div>
}

