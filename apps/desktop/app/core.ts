export type Track={id:string,title:string,artist:string,album:string,albumArtist:string,ms:number,added:number,format:string,hz:number,bits:number,isrc?:string,number:number,art:boolean,ready:boolean,videoId?:string,kbps?:number,thumb?:string}
export type Entry={id:string,trackId:string,online?:Track}
export type Player={queue:Entry[],index:number,seconds:number,volume:number,muted:boolean,shuffle:boolean,repeat:string,width:number}
export type Row={id:string,trackId:string|null,title:string,artist:string,album:string,status:string,reason:string,candidates:string[]}
export type Playlist={id:string,name:string,description:string,folder:string,pinned:boolean,rows:Row[]}
export type Hit={id:string,kind:"track"|"playlist"|"row"}
export type Library={tracks:Track[],player:Player,folders:number,lists:Playlist[],liked:string[],history:string[]}
export type GHit={type:string,title:string,artists:string[],album?:string,videoId?:string,browseId?:string,playlistId?:string,thumb?:string,ms?:number,meta?:string,local:boolean,trackId?:string}
export type GTrack={videoId:string,title:string,artists:string[],ms?:number,number:number,thumb?:string}
export type GList={title:string,artists:string[],year?:string,description?:string,thumb?:string,tracks:GTrack[]}
export type GJob={id:string,videoId:string,title:string,state:string,percent?:number,speed?:string,quality:string,error?:string,trackId?:string}
export const gart=(url:string)=>"/api/global/art?url="+encodeURIComponent(url)
export const quality=(t:Track)=>[t.format,t.kbps?t.kbps+" kbps":null,t.hz?t.hz/1000+" kHz":null,t.bits>0?t.bits+" bit":null].filter(Boolean).join(" · ")
export async function api<T>(path:string,data?:unknown,signal?:AbortSignal):Promise<T>{
 const r=await fetch('/api/'+path,{signal,...(data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)})})
 const result=await r.json().catch(()=>null)
 if(!r.ok)throw Error(result?.error?.message||"Request failed ("+r.status+")")
 return result
}
export const entry=(trackId:string)=>({id:crypto.randomUUID(),trackId})
export function move<T>(list:T[],from:number,to:number){const a=list.slice();a.splice(to,0,...a.splice(from,1));return a}
export const albumKey=(t:Track)=>JSON.stringify([t.albumArtist,t.album])

