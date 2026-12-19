import {useEffect,useRef,useState} from "react"
import {api,Track} from "./core"
import type {usePlayer} from "./usePlayer"
import {demoId,Grid,loadSong,Mix,mix,Move,Recipe,savePath,Source} from "./remix"

type Player=ReturnType<typeof usePlayer>
type Session=Omit<Source,"channels"> & {duration:number,level:GainNode,node:AudioWorkletNode}
type State={seconds:number,playing:boolean,fill:boolean,levels:number[]}
type Update=({type:"state"} & State)|({type:"applied"|"queued",request?:number,replay?:boolean}&Move)|{type:"stopped"}
const loaded=new WeakMap<AudioContext,Promise<void>>()
function loadEngine(ctx:AudioContext){
 if(!ctx.audioWorklet)throw Error("AudioWorklet is unavailable. Check the WebView2 runtime.")
 if(!loaded.has(ctx))loaded.set(ctx,ctx.audioWorklet.addModule("/remix-engine.js").catch(error=>{
   loaded.delete(ctx)
   throw error
 }))
 return loaded.get(ctx)!
}

// Protect the device after an existing positive trim or stacked EQ boosts.
// This last safety knee is common to A and B and only in circuit in the room.
function protectOutput(ctx:AudioContext,meter:AnalyserNode){
 const safety=ctx.createWaveShaper()
 safety.curve=Float32Array.from({length:16385},(_,i)=>{
   const v=i/8192-1,over=Math.abs(v)-.94
   return over<=0?v:Math.sign(v)*(.94+.05*over/(over+.05))
 })
 safety.connect(ctx.destination)
 meter.disconnect(ctx.destination)
 meter.connect(safety)
 return ()=>{meter.disconnect(safety);safety.disconnect();meter.connect(ctx.destination)}
}

export function useRemix(player:Player,track:Track|null,close:()=>void){
 const id=track?.id??demoId
 const [error,fail]=useState(""),[session,ready]=useState<Session>()
 const [state,update]=useState<State>({seconds:0,playing:false,fill:false,levels:[0,0,0,0]})
 const [grid,setGrid]=useState<Grid>({bpm:120,offset:0,confidence:0})
 const [dry,setDry]=useState(false),[quantize,snap]=useState<1|4>(1)
 const [current,setMix]=useState<Mix>(()=>mix()),[pending,queue]=useState<Move>()
 const [history,remember]=useState<Mix[]>([]),[moves,record]=useState<Move[]>([])
 const [saved,store]=useState<Recipe|null>(null),[status,report]=useState("")
 const [replaying,replayMode]=useState(false),[writing,write]=useState(false)
 const [gain,level]=useState(player.p.muted?0:player.p.volume)
 const initial=useRef({player,track,gain})
 const closing=useRef(false),detach=useRef<()=>void>(()=>{})
 const requested=useRef(0)
 const restore=useRef(false)

 useEffect(()=>{
   const {player,track,gain}=initial.current
   const controller=new AbortController(),signal=controller.signal
   async function start(){
     const graph=player.sound.graph.current
     if(!graph)throw Error("Audio processing is unavailable on this device.")
     const {ctx,volume,meter}=graph
     const [{channels,analysis,recipe,fingerprint}]=await Promise.all([loadSong(track,ctx,signal),loadEngine(ctx)])
     signal.throwIfAborted()
     const duration=channels[0].length/ctx.sampleRate
     const position=track&&player.track?.id===track.id?player.props.ref.current?.currentTime||0:0
     const node=new AudioWorkletNode(ctx,"remix-engine",{numberOfInputs:0,outputChannelCount:[2]})
     const level=ctx.createGain()
     level.gain.value=gain
     const unprotect=protectOutput(ctx,meter)
     node.connect(level).connect(volume)
     const disconnect=()=>{
       if(player.room.current)player.room.current.send=undefined
       node.onprocessorerror=null;node.port.onmessage=null;node.port.postMessage({type:"stop"})
       node.port.close();node.disconnect();level.disconnect();unprotect()
       detach.current=()=>{}
     }
     detach.current=disconnect
     node.onprocessorerror=()=>{disconnect();fail("Audio processing stopped. Close and reopen Remix Room.")}
     if(player.room.current)player.room.current.send=type=>node.port.postMessage({type})
     node.port.onmessage=({data}:MessageEvent<Update>)=>{
       if(data.type==="state"){update(data);return}
       if(data.type==="stopped")return
       if(data.type==="queued"){if(data.request===requested.current)queue(data);return}
       const {at,mix}=data
       setMix(mix)
       if(data.replay)return
       if(data.request===requested.current)queue(undefined)
       if(restore.current){restore.current=false;return}
       // A new performance after seeking back replaces its future, like a punch-in.
       record(old=>[...old.filter(m=>m.at<at),{at,mix}].slice(-256))
     }
     const {bpm,offset,confidence}=analysis
     setGrid({bpm,offset,confidence});store(recipe)
     node.port.postMessage({type:"init",demo:!track,channels,analysis,mix:mix(),seconds:position<duration?position:0},channels.map(c=>c.buffer))
     ready({analysis,recipe,fingerprint,duration,level,node})
   }
   void start().catch(e=>{if(!signal.aborted){detach.current();fail(e.message||"Cannot open this recording.")}})
   return ()=>{controller.abort();detach.current()}
 },[])

 function send(type:string,params:object={}){
   session?.node.port.postMessage({type,...params})
 }
 function exit(){
   if(closing.current)return
   closing.current=true
   if(!session||error||session.node.context.state!=="running"){detach.current();close();return}
   // Wait for the processor's final fade, with a watchdog for device loss.
   const done=()=>{clearTimeout(timer);detach.current();close()}
   const timer=setTimeout(done,350)
   session.node.port.onmessage=({data})=>{if(data.type==="stopped")done()}
   send("stop")
 }
 function volume(value:number){
   level(value)
   if(session)session.level.gain.setTargetAtTime(value,session.level.context.currentTime,.012)
 }
 function compare(value:boolean){setDry(value);send("dry",{dry:value})}
 function correct(value:Grid){report("");setGrid(value);send("grid",{grid:value})}
 const target=pending?.mix??current
 function change(next:Mix,undo=false,start=false){
   if(!undo)remember(old=>[...old.slice(-63),target])
   replayMode(false);report("")
   if(dry)compare(false)
   queue({mix:next,at:-1})
   // While stopped, set levels in place. Starting a new part in playback
   // requests the next boundary, including when entering mid-song.
   if(start&&!state.playing&&state.seconds>0)send("play")
   send("mix",{mix:next,quantize,request:++requested.current})
   if(start&&!state.playing&&state.seconds===0)send("play")
 }
 function undo(){
   const last=history.at(-1)
   if(last){remember(history.slice(0,-1));change(last,true)}
 }
 async function save(exporting=false){
   if(!session||pending||writing)return
   const recipe:Recipe={version:1,trackId:id,grid,mix:current,moves}
   write(true)
   try{
     const result=await api<{saved:boolean}>(savePath(id,exporting?"export":"recipe",session.fingerprint),recipe)
     if(result.saved&&!exporting)store(recipe)
     report(!result.saved?"Export cancelled":exporting?"Recipe exported":"Recipe saved")
   }catch(e){report((e as Error).message)}
   finally{write(false)}
 }
 // Edit a saved performance by cueing a move, then playing a new ending.
 function cue(move:Move){
   if(pending)return
   send("pause")
   send("seek",{seconds:move.at})
   replayMode(false);remember([])
   restore.current=true
   queue({at:-1,mix:move.mix})
   send("mix",{mix:move.mix,quantize,request:++requested.current})
   report("Cued · Your next edit replaces later moves")
 }
 function load(){
   if(!saved||pending)return
   send("pause");correct(saved.grid);compare(false)
   remember([]);record(saved.moves);replayMode(false)
   restore.current=true
   queue({at:-1,mix:saved.mix})
   send("mix",{mix:saved.mix,quantize,request:++requested.current})
   report("Recipe loaded")
 }
 function replay(){
   compare(false);remember([]);replayMode(true);report("")
   send("replay",{moves})
 }
 return {session,state,error,exit,grid,correct,dry,compare,gain,volume,quantize,snap,
   current,target,pending,change,undo,canUndo:!!history.length,moves,cue,replay,replaying,
   saved,save,writing,load,status,send}
}
