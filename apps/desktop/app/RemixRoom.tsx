import {memo,useEffect,useRef,useState,type CSSProperties} from "react"
import {AudioWaveform,ChevronDown,Download,GripVertical,Headphones,Pause,Play,RotateCcw,Save,Shuffle,StepBack,Undo2,Volume2,X} from "lucide-react"
import {Track} from "./core"
import {formatDuration} from "./playback"
import type {usePlayer} from "./usePlayer"
import {Art} from "./Art"
import {artworkPalette} from "./Sound"
import {banks,directions,Direction,Grid,Slot,suggest} from "./remix"
import {useRemix} from "./useRemix"
import "./remix.css"

const time=(seconds:number)=>formatDuration(seconds*1000)
const palette=["#f8a575","#97c8f5","#9bdec8","#c3aafa"]
const colors=(inks:string[])=>Object.fromEntries(inks.map((color,i)=>["--r"+i,color])) as CSSProperties
const clamp=(x:number,a:number,b:number)=>Math.min(b,Math.max(a,x))
const bars=Array.from({length:29},(_,i)=>i)
const label=(s:string)=>s.slice(0,1).toUpperCase()+s.slice(1)

// The four traces respond to actual peaks and transport phase. No independent
// animation loop. Each still glyph remains distinct with reduced motion.
const Signal=memo(function Signal({index,level,phase}:{index:number,level:number,phase:number}){
 const drive=Math.sqrt(level),v=drive*phase*Math.PI*2
 return <svg className="rmSignal" viewBox="0 0 200 72" aria-hidden>
   <path stroke="currentColor" opacity=".19" strokeDasharray="2 4" d="M0 36H200"/>
   <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
   {index===0?bars.map(i=>{
     const h=1.7+(13+15*drive)*Math.pow(Math.cos(i*.45+v*.25),6)*(1-Math.abs(i-14)/25)
     return <path key={i} d={"M"+(16+6*i)+" "+(36-h)+"v"+h*2} strokeWidth="3.4"/>
   }):index===1?bars.slice(0,6).map(i=>{
     const h=12+i*2+drive*10
     return <path key={i} opacity={1-i*.125} d={bars.map(x=>(x?"L":"M")+(16+x*6)+" "+(36+Math.sin(x*.39+i*.32+v*.25)*Math.sin(Math.PI*x/28)*h)).join(" ")}/>
   }):index===2?bars.slice(0,10).map(i=>
     <ellipse key={i} cx={46+i*12} cy={36} rx={15+drive*9} ry={16+Math.sin(i*.6+v)*7} transform={"rotate(35 "+(46+i*12)+" 36)"} opacity={.5+i*.05}/>
   ):bars.slice(0,9).map(i=>
     <path key={i} d={"M"+(20+i*16)+" 52l16 "+(-16-(i%3)*9-12*drive)+"v16"} opacity={.52+.48*Math.sin(i+v)**2} strokeWidth={2.4}/>)}
   </g>
 </svg>
})

const Envelope=memo(function Envelope({energy}:{energy:number[]}){
 const count=180
 return <svg viewBox="0 0 720 56" preserveAspectRatio="none" aria-hidden>
   {Array.from({length:count},(_,i)=>{
     const start=i/count*energy.length,j=Math.floor(start)
     const strength=energy[j]+((energy[j+1]??energy[j])-energy[j])*(start-j)
     const h=2+strength*50
     return <rect key={i} x={4*i} y={28-h/2} width="2.3" height={h} rx="1"/>
   })}
 </svg>
})

function BeatTools({grid,correct,seconds}:{grid:Grid,correct:(g:Grid)=>void,seconds:number}){
 const taps=useRef<number[]>([])
 const [count,setCount]=useState(0)
 const bpm=(n:number)=>correct({...grid,confidence:1,bpm:clamp(Math.round(n*100)/100,30,320)})
 function tap(){
   const now=performance.now()
   if(now-(taps.current.at(-1)??0)>2000)taps.current=[]
   const times=taps.current=[...taps.current.slice(-7),now]
   setCount(times.length)
   if(times.length<3)return
   const period=clamp((now-times[0])/(times.length-1),187.5,2000)/1000
   correct({confidence:1,bpm:Math.round(6000/period)/100,offset:Math.round(seconds%period*1000)/1000})
 }
 return <div className="rmRow rmGrid">
   <button onClick={tap}>Tap tempo {count>0&&count<3?count+"/3":""}</button>
   <button aria-label="Half tempo" onClick={()=>bpm(grid.bpm/2)}>½×</button>
   <label>BPM <input key={grid.bpm} type="number" min="30" max="320" step=".01" defaultValue={+grid.bpm.toFixed(2)}
     onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur()}} onBlur={e=>{if(e.target.value)bpm(+e.target.value);else e.target.value=String(grid.bpm)}}/></label>
   <button aria-label="Double tempo" onClick={()=>bpm(grid.bpm*2)}>2×</button>
   <label>Offset (ms) <input key={grid.offset} type="number" min="-10000" max="10000" step="5" defaultValue={Math.round(grid.offset*1000)}
     onKeyDown={e=>{if(e.key==="Enter")e.currentTarget.blur()}} onBlur={e=>correct({...grid,offset:clamp(+e.target.value/1000,-10,10)})}/></label>
   <button onClick={()=>correct({...grid,confidence:1,offset:seconds%(60/grid.bpm)})}>Set beat here</button>
 </div>
}

type Props={track:Track|null,player:ReturnType<typeof usePlayer>,close:()=>void,demo:()=>void}
export function RemixRoom({track,player,close,demo}:Props){
 const dialog=useRef<HTMLDialogElement>(null)
 const [inks,tint]=useState(palette)
 const [direction,choose]=useState<Direction>("Subtle")
 const [tools,expand]=useState(false),[timeline,showMoves]=useState(false)
 const [drag,dragging]=useState("")
 const r=useRemix(player,track,close)
 const {grid,state,current,target,session,pending}=r
 const {seconds,playing}=state
 const reliable=grid.confidence>=.65
 const beat=(seconds-grid.offset)*grid.bpm/60
 const phase=beat-Math.floor(beat)
 const [reduced]=useState(()=>window.matchMedia("(prefers-reduced-motion: reduce)").matches)
 useEffect(()=>{dialog.current?.showModal()},[])
 function edit(i:number,patch:Partial<Slot>,launch=false){
   const slots=target.slots.map((s,n)=>n===i?{...s,...patch}:s)
   r.change({slots,preset:reliable?target.preset:"Manual"},false,launch)
 }
 function assign(i:number,sound:string){edit(i,{sound,mute:false},true)}
 function auto(){
   if(!session)return
   const options=reliable===(session.analysis.confidence>=.65)?session.analysis.suggestions:suggest(grid,!track)
   r.change(options[direction],false,true)
 }
 const waiting=pending&&pending.at>=0
 const active=target.slots.some(s=>s.solo)
 const best=target.slots.some(s=>s.sound)
 const toggle=()=>r.send(playing?"pause":"play")
 return <dialog className="rmRoom" ref={dialog} style={colors(inks)} aria-label="Remix Room" onCancel={e=>{e.preventDefault();r.exit()}}
   onKeyDown={e=>{
     if(e.target instanceof HTMLInputElement||e.target instanceof HTMLSelectElement)return
     if(e.key===" "&&(!(e.target instanceof HTMLButtonElement)||!e.target.matches(":focus-visible"))){e.preventDefault();toggle()}
     if(e.ctrlKey&&e.key==="z"){e.preventDefault();r.undo()}
   }}>
   <div className="rmWrap">
     <div className="rmRow rmHead">
       <AudioWaveform/><h1>Remix Room</h1>
       <span className="grow"/>
       {session&&<>
       {r.saved&&<button id="remixLoad" disabled={!!pending} onClick={r.load}>Load recipe</button>}
       <button id="remixExport" disabled={!!pending||r.writing} onClick={()=>r.save(true)}><Download/>Export JSON</button>
       <button className="rmSave" id="remixSave" disabled={!!pending||r.writing} onClick={()=>r.save()}><Save/>Save recipe</button></>}
       <button id="remixExit" onClick={r.exit} title="Return to player"><X/>Exit</button>
     </div>
     {r.error?<div role="alert" className="rmMessage"><h2>{r.error}</h2>{track&&<button onClick={demo}>Try the demo</button>}</div>:
     !session?<div className="rmMessage" role="status">{track?"Opening your song and checking the beat…":"Building Afterglow Circuit…"}</div>:
     <div id="remixStage" data-playing={playing} data-seconds={seconds} data-preset={current.preset} data-moves={r.moves.length}
       data-level={Math.max(...state.levels)} data-waiting={!!pending}>
       <div className="rmRow rmSource">
         <div className="rmCover" onLoadCapture={e=>{
           if(track&&e.target instanceof HTMLImageElement)tint([...artworkPalette(e.target),palette[3]])
         }}>{track?<Art t={track}/>:<img alt="" src="/afterglow.svg"/>}</div>
         <div className="rmTitle"><small>{track?"Local recording":"Original demo"}</small>
           <h2 title={track?.title}>{track?.title??"Afterglow Circuit"}</h2>
           <span>{track?.artist??"Resonance"}</span>
         </div>
         <div className="rmTransport">
           <div className="rmRow">
             <button title="Restart song" onClick={()=>r.send("seek",{seconds:0})}><StepBack/></button>
             <button className="rmPlay" id="remixPlay" aria-label={playing?"Pause":"Play"} onClick={toggle}>{playing?<Pause/>:<Play/>}</button>
             <span>{time(seconds)}</span>
             <div className="rmLane" style={{"--progress":100*seconds/session.duration+"%"} as CSSProperties}>
               <Envelope energy={session.analysis.energy}/><Envelope energy={session.analysis.energy}/>
               <input type="range" id="remixSeek" aria-label="Seek remix" min="0" step=".01" max={session.duration} value={seconds} onChange={e=>r.send("seek",{seconds:+e.target.value})}/>
             </div>
             <span>{time(session.duration)}</span>
           </div>
           <div className="rmRow rmMeta">
             <button onClick={()=>expand(!tools)} aria-expanded={tools||!reliable}>{+grid.bpm.toFixed(2)} BPM · {reliable?Math.round(grid.confidence*100)+"% confidence":"Uncertain grid"}<ChevronDown/></button>
             {reliable&&<span className="rmBeats">{[0,1,2,3].map(i=><i key={i} className={playing&&Math.floor(beat)%4===i?"on":""}/>)}</span>}
             <span className="grow"/>
             <Volume2/><input aria-label="Remix volume" type="range" min="0" max="1" step=".01" value={r.gain} onChange={e=>r.volume(+e.target.value)}/>
           </div>
         </div>
       </div>
       {!reliable&&<p>Tempo uncertain · Auto Mix uses texture only. Tap along at least three times or set a beat to confirm the grid.</p>}
       {(tools||!reliable)&&<BeatTools grid={grid} correct={g=>{expand(true);r.correct(g)}} seconds={seconds}/>}
       <div className="rmRow rmBar">
         <div className="rmRow rmSegment">{directions.map(d=><button key={d} id={"remix"+d} aria-pressed={direction===d} onClick={()=>choose(d)}>{d}</button>)}</div>
         <button className="rmAuto" id="remixAuto" onClick={auto}><Shuffle/>Auto Mix</button>
         <span className="grow"/>
         <select aria-label="Apply changes on" value={r.quantize} onChange={e=>r.snap(e.target.value==="1"?1:4)}>
           <option value="1">Next beat</option><option value="4">Next bar</option>
         </select>
         <div className="rmRow rmSegment">
           <button id="remixDry" aria-pressed={r.dry} onClick={()=>r.compare(true)}>A · Dry</button>
           <button id="remixWet" aria-pressed={!r.dry} onClick={()=>r.compare(false)}>B · Mix</button>
         </div>
       </div>
       <div className="rmRack">
         {banks.map(({name,sounds},i)=>{
           const slot=target.slots[i],{sound,gain,mute,solo}=slot
           const queued=!!pending&&JSON.stringify(current.slots[i])!==JSON.stringify(slot)
           const muted=mute||active&&!solo
           const live=!muted&&sound&&!r.dry
           const level=playing&&live?state.levels[i]:0
           return <div key={name} className={"rmModule"+(live?" live":"")+(sounds.includes(drag)?" drop":"")} style={{"--voice":"var(--r"+i+")"} as CSSProperties}
             onDragOver={e=>{if(sounds.includes(drag))e.preventDefault()}}
             onDrop={e=>{e.preventDefault();if(sounds.includes(drag))assign(i,drag);dragging("")}}>
             <div className="rmRow rmModuleTitle"><span>0{i+1}</span><b>{name}</b></div>
             <div className="rmScope">
               <Signal index={i} phase={reduced||!level?0:phase} level={reduced?0:level}/>
               <div className="rmRow"><strong>{sound||"Empty"}</strong>
                 <small className={queued?"pending":""}>{queued?"Waiting":!sound?"Off":muted?"Muted":r.dry?"Dry":playing?"Active":"Ready"}</small></div>
             </div>
             <div className="rmRow rmPads">{sounds.map(s=>
               <button key={s} data-sound={s} draggable aria-pressed={s===sound} onDragStart={e=>{dragging(s);e.dataTransfer.setData("text/plain",s)}} onDragEnd={()=>dragging("")}
                 onClick={()=>assign(i,s)}><GripVertical/>{label(s)}</button>)}</div>
             <div className="rmRow rmLevel">
               <input aria-label={name+" level"} type="range" min="0" max="1" step=".01" value={gain} onChange={e=>edit(i,{gain:+e.target.value})}/>
               <output>{Math.round(gain*100)}%</output>
             </div>
             <div className="rmRow rmSwitches">
               <button disabled={!sound} aria-pressed={mute} aria-label={"Mute "+name} onClick={()=>edit(i,{mute:!mute})}>Mute</button>
               <button disabled={!sound} aria-pressed={solo} aria-label={"Solo "+name} onClick={()=>edit(i,{solo:!solo})}>Solo</button>
               <span className="grow"/>
               <button disabled={!sound} title={"Clear "+name} onClick={()=>edit(i,{sound:"",mute:false,solo:false})}><X/></button>
             </div>
           </div>
         })}
       </div>
       <div className="rmRow rmPerformance">
         <button id="remixUndo" disabled={!r.canUndo} onClick={r.undo}><Undo2/>Undo</button>
         <button id="remixReplay" disabled={!!pending||!r.moves.length} onClick={r.replay}><RotateCcw/>Replay moves · {r.moves.length}</button>
         {r.moves.length>0&&<button aria-expanded={timeline} onClick={()=>showMoves(!timeline)}>Edit moves<ChevronDown/></button>}
         {(current.preset!=="Manual"||r.replaying)&&<button onClick={()=>r.change({...target,preset:"Manual"})}>Take over</button>}
         <span className="grow"/>
         <span id="remixStatus" role="status">{state.fill?"Unlocked · Two-bar fill":r.status||(waiting?"Waiting · "+time(pending.at):r.replaying?"Replaying moves":!best?"Original recording":current.preset+" · "+(playing?"Playing":"Paused"))}</span>
       </div>
       {timeline&&<div className="rmMoves">
         <p>Select a move to cue it. Your next change replaces the performance from that point. Save to keep the edit.</p>
         <div className="rmRow">
           {r.moves.map((move,i)=><button key={i} disabled={!!pending} onClick={()=>{r.cue(move);showMoves(false)}}>
             {move.at.toFixed(2)}s · {move.mix.preset}
             <small>{move.mix.slots.map(s=>s.mute?"":s.sound).filter(Boolean).join(" + ")||"Original"}</small>
           </button>)}
         </div>
       </div>}
       <div className="rmRow rmFoot">
         <span>Drag a sound to its module or choose it with Enter. Choose another to swap.</span>
         <span className="grow"/>
         <span><Headphones/> {track?"Key unknown · Bass is manual":"A minor · Demo"} · EQ {player.sound.s.enabled?"on":"off"}</span>
       </div>
       <details className="rmHint"><summary>Find the two-bar fill</summary>Combine the light percussion, moving bass and darker texture on a confirmed grid. Listen at the next downbeat.</details>
     </div>}
   </div>
 </dialog>
}
