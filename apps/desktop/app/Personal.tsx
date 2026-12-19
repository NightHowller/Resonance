import {useEffect,useState} from "react"
import {Camera,Cloud,Download,Upload} from "lucide-react"
import {api,Track} from "./core"
import {Art} from "./Art"

export function Portrait({track,revision}:{track:Track,revision:number}){
 const [failed,set]=useState("")
 const url="/api/portraits/"+track.id+"?v="+revision
 return failed===url?<Art t={track}/>:<img className="art portrait" alt="" loading="lazy" src={url} onError={()=>set(url)}/>
}

export function PhotoButtons({track,refresh,notice}:{track:Track,refresh:()=>void,notice:(s:string)=>void}){
 async function choose(reset:boolean){
   try{
     const result=await api<{changed:boolean}>("portraits/"+track.id+"?reset="+reset,{})
     if(result.changed){refresh();notice(reset?"Using default artwork":"Artist photo saved")}
   }catch(e){notice((e as Error).message)}
 }
 return <><button className="chip" onClick={()=>choose(false)}><Camera/>Choose photo</button>
 <button className="chip" onClick={()=>choose(true)}>Reset photo</button></>
}

export function Personal({refresh}:{refresh:()=>void}){
 const [prefs,set]=useState<{online:boolean,configured:boolean}>()
 const [busy,working]=useState(false),[status,message]=useState("")
 useEffect(()=>{void api<{online:boolean,configured:boolean}>("preferences").then(set).catch(()=>message("Could not load preferences."))},[])
 async function act(action:string){
   if(!prefs||busy)return
   working(true)
   message("")
   try{
     if(action==="photos"){
       await api("preferences/photos?online="+!prefs.online,{})
       set({...prefs,online:!prefs.online});refresh()
     }else{
       if(action!=="setup")message("Choose your Google account in the browser, then return here.")
       const r=await api<{configured?:boolean,saved?:boolean,restored?:boolean}>("drive/"+action,{})
       if(r.configured)set({...prefs,configured:true})
       if(r.restored){window.location.reload();return}
       message(r.saved?"Backup saved to Google Drive.":r.configured?"Desktop client configured.":"Cancelled.")
     }
   }catch(e){message((e as Error).message)}
   finally{working(false)}
 }
 return <section className="personal">
 <h2>Artist photos</h2>
 <label className="line"><input type="checkbox" disabled={busy||!prefs} checked={!!prefs?.online} onChange={()=>act("photos")}/> Find artist photos online</label>
 <p>Look up visible artist names on YouTube Music. Photos you choose on an artist page always take priority. Album artwork fills any gaps.</p>
 <h2><Cloud/> Google Drive backup</h2>
 <p>Save playlists, likes, recent history, sound settings and custom photos to private app storage in Drive. Each backup replaces the previous one. Music files stay on this PC.</p>
 <details open={!prefs?.configured}><summary>Set up Google Drive</summary>
 <p>In Google Cloud, enable the Drive API, configure Google Auth Platform and create a Desktop app OAuth client. Download its JSON file and select it here. Use the same project on each device.</p>
 <button className="chip" disabled={busy||!prefs} onClick={()=>act("setup")}>Choose client JSON</button></details>
 <div className="line"><button className="primary" disabled={!prefs?.configured||busy} onClick={()=>act("backup")}><Upload/>Back up now</button>
 <button className="chip" disabled={!prefs?.configured||busy} onClick={()=>act("restore")}><Download/>Restore backup</button></div>
 <small>Scan your music before restoring. Confirming restore replaces saved data and reloads Resonance.</small>
 <p role="status">{status}</p>
 </section>
}
