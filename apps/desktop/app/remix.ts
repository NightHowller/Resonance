import {api,Track} from "./core"

export const demoId="demo-v1"
export const banks=[
 {name:"Percussion",sounds:["tick","break"],gain:.68},
 {name:"Bass",sounds:["sub","pulse"],gain:.52},
 {name:"Texture",sounds:["air","haze"],gain:.55},
 {name:"FX",sounds:["echo","slice"],gain:.50}
]
export const directions=["Subtle","Club","Glitch"] as const
export type Direction=typeof directions[number]
export type Grid={bpm:number,offset:number,confidence:number}
export type Slot={sound:string,gain:number,mute:boolean,solo:boolean}
export type Mix={preset:Direction|"Manual",slots:Slot[]}
export type Move={at:number,mix:Mix}
export type Recipe={version:1,trackId:string,grid:Grid,mix:Mix,moves:Move[]}
type Measurement=Grid & {energy:number[],rms:number}
type Analysis=Measurement & {suggestions:Record<Direction,Mix>}
type Saved={analysis:Analysis|null,recipe:Recipe|null,fingerprint:string,size:number}
export type Source={channels:Float32Array[],analysis:Analysis,recipe:Recipe|null,fingerprint:string}

export function mix(preset:Mix["preset"]="Manual",sounds:string[]=[],gains:number[]=[]):Mix{
 return {preset,slots:banks.map((bank,i)=>({
   sound:sounds[i]||"",gain:gains[i]??bank.gain,mute:false,solo:false
 }))}
}
export function suggest(grid:Grid,knownKey:boolean){
 const soft=(preset:Direction,gain:number)=>mix(preset,["","","air"],[.68,.52,gain])
 if(grid.confidence<.65)return {Subtle:soft("Subtle",.36),Club:soft("Club",.52),Glitch:mix("Glitch",["","","haze"],[.68,.52,.44])}
 return {
   Subtle:mix("Subtle",["tick"],[.4]),
   Club:mix("Club",["break",knownKey?"sub":"","air","echo"],[.8,.5,.4,.45]),
   Glitch:mix("Glitch",["tick","","haze","slice"],[.6,.52,.55,.65])
 }
}

export function unavailable(t:Track){
 if(t.videoId||!/^[0-9a-f]{32}$/i.test(t.id))return "Online sources don’t grant Remix Room decoded audio access."
 if(!t.ready)return "The file is unavailable. Reconnect your drive and rescan."
 if(!t.ms||t.ms>600000)return "Choose a local song up to 10 minutes long."
 return ""
}
function workerTask<T>(signal:AbortSignal,job:object,transfer:Transferable[]=[]){
 signal.throwIfAborted()
 return new Promise<T>((resolve,reject)=>{
   const worker=new Worker("/remix-analysis.js")
   function cleanup(){worker.terminate();signal.removeEventListener("abort",abort)}
   function abort(){cleanup();reject(signal.reason)}
   signal.addEventListener("abort",abort,{once:true})
   worker.onerror=()=>{cleanup();reject(Error("Could not start local analysis."))}
   worker.onmessage=({data})=>{cleanup();resolve(data)}
   worker.postMessage(job,transfer)
 })
}
export const savePath=(id:string,kind:string,fp:string)=>"remix/"+id+"/"+kind+"?fingerprint="+encodeURIComponent(fp)

// The native catalog verifies ownership of the path, availability and file stamp
// before the renderer may request any samples. Never resolve a stream here.
export async function loadSong(t:Track|null,ctx:BaseAudioContext,signal:AbortSignal,prepare=false):Promise<Source>{
 if(t&&unavailable(t))throw Error(unavailable(t))
 const id=t?.id??demoId,rate=ctx.sampleRate
 const saved=await api<Saved>("remix/"+id,undefined,signal)
 const {recipe,fingerprint}=saved
 let analysis=saved.analysis
 if(analysis&&prepare)return {channels:[],analysis,recipe,fingerprint}
 let channels:Float32Array[]
 if(t){
   const limit="Choose a mono or stereo song up to 128 MiB and 10 minutes (5 minutes at 96 kHz output)."
   if(saved.size>128*1024*1024||t.ms*rate>28800000000)throw Error(limit)
   const response=await fetch("/api/media/"+id,{signal,priority:prepare?"low":"auto"})
   if(!response.ok||Number(response.headers.get("Content-Length"))!==saved.size){
     await response.body?.cancel()
     throw Error("Recording unavailable or changed. Please rescan.")
   }
   const encoded=await response.arrayBuffer()
   signal.throwIfAborted()
   const decoded=await ctx.decodeAudioData(encoded).catch(()=>{throw Error("WebView2 couldn’t decode this local recording.")})
   signal.throwIfAborted()
   if(decoded.numberOfChannels>2||decoded.duration>600||decoded.length>28800000)throw Error(limit)
   channels=Array.from({length:decoded.numberOfChannels},(_,i)=>decoded.getChannelData(i))
   if(!analysis){
     const [pcm,right]=channels.map(c=>c.slice())
     const measurement=await workerTask<Measurement>(signal,{type:"analyze",pcm,right,rate},right?[pcm.buffer,right.buffer]:[pcm.buffer])
     analysis={...measurement,suggestions:suggest(measurement,false)}
   }
 }else{
   const demo=await workerTask<{analysis:Measurement,channels:Float32Array[]}>(signal,{type:"demo",rate})
   channels=demo.channels
   analysis={...demo.analysis,suggestions:suggest(demo.analysis,true)}
 }
 if(!saved.analysis)await api(savePath(id,"analysis",fingerprint),analysis,signal)
 // Web Audio owns its channel memory. Copy to transferable buffers before
 // handing off to the audio thread. Idle preparation retains no decoded data.
 return {channels:prepare?[]:channels.map(c=>c.slice()),analysis,recipe,fingerprint}
}
