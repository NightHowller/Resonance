import {useCallback,useEffect,useMemo,useRef,useState,type RefObject} from "react"
import {Power,RotateCcw,Bookmark,Maximize2,Minimize2} from "lucide-react"
import {api,Track,gart} from "./core"
import {Art} from "./Art"
import "./sound-room.css"

const hz=[31,62,125,250,500,1000,2000,4000,8000,16000]
// Original 10-band voicings, ordered from 31 Hz to 16 kHz.
const library:Record<string,number[]>={
 Bass:[5,5,3,1,0,0,0,0,0,0],
 "Bass Extreme":[9,8,6,2,-1,-2,-1,0,1,1],
 "Bass & Treble":[5,4,3,1,0,-1,0,2,4,5],
 Treble:[0,0,0,0,0,1,2,3,4,5],
 Classical:[2,2,1,0,-1,0,1,1,2,3],
 Dance:[6,5,2,0,-2,-1,1,3,3,2],
 Techno:[6,4,1,-1,-2,0,2,2,4,4],
 "Speaker (Loud)":[-7,-4,0,2,1,2,3,2,0,-1],
 Live:[-2,0,1,2,1,2,3,1,2,2],
 Middle:[-3,-2,0,2,3,4,3,1,-1,-3],
 Pop:[1,2,1,0,1,3,3,2,1,2],
 Soft:[1,1,1,0,0,-1,-2,-3,-3,-2],
 "Soft Bass":[3,3,2,1,0,0,0,-1,-1,-1],
 "Soft Treble":[0,0,0,0,0,0,1,1,2,2]
}
const quick:Record<string,number[]>={
 "IEM warmth":[3,2,1,0,0,0,-1,-2,-1,0],
 Flat:hz.map(()=>0),
 "Deep bass":[7,6,4,1,-1,-1,0,1,1,0],
 Vocals:[-3,-2,-1,0,2,4,4,2,1,0],
 Rock:[4,3,1,-1,-2,1,3,4,3,2],
 Electronic:[5,4,1,0,-2,0,2,3,5,4],
 Acoustic:[1,2,2,0,0,2,3,2,3,2],
 "Late night":[-4,-3,-1,1,2,2,1,0,-2,-4]
}
const presets={...quick,...library}
type Sound={bands:number[],trim:number,enabled:boolean,quality:string,sensitivity:number,memory?:{bands:number[],trim:number}}
type Graph={ctx:AudioContext,eq:BiquadFilterNode[],volume:GainNode,meter:AnalyserNode}
function apply(graph:Graph,s:Sound){
 const now=graph.ctx.currentTime
 const gain=s.enabled?s.trim-Math.max(0,...s.bands):0
 graph.volume.gain.setTargetAtTime(10**(gain/20),now,.015)
 graph.eq.forEach((node,i)=>node.gain.setTargetAtTime(s.enabled?s.bands[i]:0,now,.015))
}
export function useSound(audio:RefObject<HTMLAudioElement|null>,notice:(s:string)=>void){
 const [s,set]=useState<Sound>({bands:presets.Flat,trim:0,enabled:true,quality:"best",sensitivity:125})
 const graph=useRef<Graph|null>(null),saves=useRef(Promise.resolve()),changed=useRef(false)
 useEffect(()=>{
   let stopped=false
   void api<Sound>("sound").then(v=>{if(!stopped&&!changed.current)set(v)}).catch(()=>notice("Could not load sound settings."))
   return ()=>{stopped=true}
 },[notice])
 useEffect(()=>{
   if(graph.current)apply(graph.current,s)
   if(!changed.current)return
   const timer=setTimeout(()=>{saves.current=saves.current.then(()=>api("sound",s)).then(()=>{}).catch(()=>notice("Could not save sound settings."))},160)
   return ()=>clearTimeout(timer)
 },[s,notice])
 useEffect(()=>()=>{void graph.current?.ctx.close();graph.current=null},[])
 const start=useCallback(()=>{
   if(!audio.current)return
   try{
     if(!graph.current){
       const ctx=new AudioContext(),meter=ctx.createAnalyser(),volume=ctx.createGain()
       meter.fftSize=4096;meter.smoothingTimeConstant=.16;meter.minDecibels=-96;meter.maxDecibels=-8
       const eq=hz.map(f=>{
         const n=ctx.createBiquadFilter()
         n.type="peaking";n.frequency.value=Math.min(f,ctx.sampleRate*.46);n.Q.value=1.38
         return n
       })
       const source=ctx.createMediaElementSource(audio.current)
       source.connect(volume)
       eq.reduce<AudioNode>((prev,n)=>prev.connect(n),volume).connect(meter).connect(ctx.destination)
       graph.current={ctx,meter,volume,eq}
       apply(graph.current,s)
     }
     if(graph.current.ctx.state==="suspended")void graph.current.ctx.resume()
   }catch{notice("Audio processing is unavailable on this device.")}
 },[audio,s,notice])
 return {s,graph,start,edit:(v:Partial<Sound>)=>{changed.current=true;set(old=>({...old,...v}))}}
}
type Engine=ReturnType<typeof useSound>

// The analyser sits downstream of all ten filters. Both displays read the
// same node; mounting a visualizer never re-routes or starts the player.
type Props={engine:Engine,track?:Track,playing:boolean}
export function Phosphor({engine,track,playing}:Props){
 return <Sphere track={track} graph={engine.graph} playing={playing} sensitivity={engine.s.sensitivity}/>
}
function observeMeter(el:Element,graph:Engine["graph"],playing:boolean,
  draw:(bins:Float32Array,binHz:number,dt:number,moving:boolean)=>void){
 const reduced=matchMedia("(prefers-reduced-motion: reduce)")
 const bins=new Float32Array(graph.current?.meter.frequencyBinCount??2048).fill(-Infinity)
 let visible=false,frame=0,last=-Infinity
 function tick(time:number){
   if(!visible||document.hidden)return
   const meter=graph.current?.meter
   const moving=!!meter&&playing&&!reduced.matches
   if(moving)frame=requestAnimationFrame(tick)
   if(time-last<30)return
   if(playing&&meter)meter.getFloatFrequencyData(bins)
   draw(bins,meter?meter.context.sampleRate/meter.fftSize:48000/4096,Math.min(.06,(time-last)/1000),moving)
   last=time
 }
 function restart(){cancelAnimationFrame(frame);last=-Infinity;tick(performance.now())}
 const observer=new IntersectionObserver(([entry])=>{visible=entry.isIntersecting;restart()})
 observer.observe(el)
 reduced.addEventListener("change",restart)
 document.addEventListener("visibilitychange",restart)
 return ()=>{
   observer.disconnect();cancelAnimationFrame(frame)
   reduced.removeEventListener("change",restart)
   document.removeEventListener("visibilitychange",restart)
 }
}

const totalBands=32
// Equal-area points. Latitude identifies one logarithmic frequency band,
// so a sustained note brightens one belt without inflating the whole orb.
const samples=Array.from({length:2368},(_,i)=>{
 const fraction=(i+.5)/2368, y=2*fraction-1, r=Math.sqrt(1-y*y)
 const azimuth=Math.PI*(3-Math.sqrt(5))*i
 return {y,r,cos:Math.cos(azimuth),sin:Math.sin(azimuth),band:Math.floor(totalBands*fraction)}
})
const defaultInks=["#e5ac80","#8ac4b4","#f7e5bb"]
export function artworkPalette(image:HTMLImageElement){
 const sample=document.createElement("canvas")
 sample.width=sample.height=24
 const pen=sample.getContext("2d")
 if(!pen)return defaultInks
 pen.drawImage(image,0,0,24,24)
 const data=pen.getImageData(0,0,24,24).data
 // Choose three representative colors across the range of cover luminance.
 const pixels:number[][]=[]
 for(let i=0;i<data.length;i+=4)if(data[i+3]>128)pixels.push([data[i],data[i+1],data[i+2]])
 if(!pixels.length)return defaultInks
 const luma=([r,g,b]:number[])=>.21*r+.72*g+.07*b
 pixels.sort((a,b)=>luma(a)-luma(b))
 return [.2,.52,.84].map((f,j)=>{
   const rgb=pixels[Math.floor(f*pixels.length)]
   const mix=Math.max(0,(148+31*j-luma(rgb))/(256-luma(rgb)))
   return "rgb("+rgb.map(v=>Math.round(v+(255-v)*mix)).join(" ")+")"
 })
}
function Sphere({graph,playing,sensitivity,track}:{track?:Track,graph:Engine["graph"],playing:boolean,sensitivity:number}){
 const [torus,shape]=useState(false),[palette,color]=useState(0)
 const [ink,tint]=useState(defaultInks)
 const src=track?.thumb?gart(track.thumb):track?.art?"/api/art/"+track.id:""
 useEffect(()=>{
   tint(defaultInks)
   if(!src)return
   const img=new Image()
   img.onload=()=>tint(artworkPalette(img))
   img.src=src
   return ()=>{img.onload=null}
 },[src])
 const rotation=useRef(0),amount=useRef(sensitivity)
 useEffect(()=>{amount.current=sensitivity},[sensitivity])
 const canvas=useRef<HTMLCanvasElement>(null),readout=useRef<HTMLSpanElement>(null),status=useRef<HTMLSpanElement>(null)
 useEffect(()=>{
   const el=canvas.current!,ctx=el.getContext("2d")
   if(!ctx)return
   const colors=[ink,["#bfb6ed","#e3a8bd","#fae2c4"],["#ef956e","#f8c476","#ffebbd"]][palette]
   const targets=new Float32Array(totalBands),levels=new Float32Array(totalBands)
   const previous=new Float32Array(graph.current?.meter.frequencyBinCount??2048)
   let envelope=0,average=0,fluxFloor=0,lastHit=-500,phase=0
   return observeMeter(el,graph,playing,(spectrum,bin,dt,moving)=>{
     targets.fill(0)
     let peak=-Infinity,peakHz=0,energy=0,flux=0
     for(let k=Math.ceil(31/bin);k<spectrum.length&&k*bin<=16000;k++){
       const f=k*bin,db=spectrum[k]
       if(db>peak){peak=db;peakHz=f}
       const index=Math.min(totalBands-1,Math.floor(totalBands*Math.log(f/31)/Math.log(16000/31)))
       targets[index]=Math.max(targets[index],Math.min(1,(db+82)/64))
       if(f>=4600)continue
       const amp=10**(db/20),weight=f<170?1:f<1200?.17:.08
       energy+=weight*amp*amp
       flux+=weight*Math.max(0,amp-previous[k])**2
       previous[k]=amp
     }
     const live=peak>-82
     if(readout.current)readout.current.textContent=live?Math.round(peakHz)+" Hz":"—"
     if(status.current)status.current.textContent=moving&&live?"SPECTRUM":"STATIC"
     // A transient meter is kept independent from band displacement.
     energy=Math.sqrt(energy);flux=Math.sqrt(flux)
     const rise=Math.max(0,energy-average)/(average+.003)
     const attack=Math.max(0,flux-1.22*fluxFloor)/(average+.004)
     const strength=Math.min(1,Math.max(0,.9*rise+2.1*attack-.1))
     average+=(energy-average)*(1-Math.exp(-dt/.34))
     fluxFloor+=(flux-fluxFloor)*(1-Math.exp(-dt/.42))
     envelope*=Math.exp(-dt/.145)
     const ms=performance.now()
     if(strength>.12&&ms-lastHit>105){
       lastHit=ms;envelope=Math.max(envelope,strength)
     }
     el.dataset.beat=(envelope*amount.current/100).toFixed(3)
     for(let i=0;i<totalBands;i++){
       const next=Math.min(1,targets[i]*amount.current/100)
       levels[i]=moving&&live?levels[i]+(next-levels[i])*(1-Math.exp(-dt*(next>levels[i]?32:9))):next
     }
     if(live&&moving)phase+=dt*.155
     const yaw=rotation.current+phase,cs=Math.cos(yaw),sn=Math.sin(yaw)
     const tilt=torus?.9:.265,ct=Math.cos(tilt),st=Math.sin(tilt)
     const center=el.width/2,radius=center*.72
     ctx.clearRect(0,0,el.width,el.height)
     ctx.fillStyle=colors[2];ctx.globalAlpha=.28
     for(let i=0;i<48;i++){
       const angle=Math.PI*i/24
       const x=Math.cos(angle),y=Math.sin(angle)
       for(let k=0;k<(i%6===0?10:3);k+=1.5)ctx.fillRect(center+x*(radius*1.27-k),center+y*(radius*1.27-k),2,2)
     }
     for(const p of samples){
       const a=levels[p.band],depth=torus?.73+.24*Math.cos(p.y*Math.PI):p.r
       const x=(p.cos*cs-p.sin*sn)*depth,z=(p.sin*cs+p.cos*sn)*depth
       const y=torus?.24*Math.sin(p.y*Math.PI):p.y
       const py=y*ct-z*st,pz=z*ct+y*st
       const shift=moving?.13*a**1.4:0
       const scale=radius*(1+.06*pz+shift)
       const dx=center+x*scale,dy=center-py*scale
       const size=2.15+.65*Math.max(0,pz)+.8*a
       const color=colors[Math.floor(p.band*3/totalBands)]
       if(pz>0&&shift>.025){
         ctx.strokeStyle=color;ctx.globalAlpha=.34*a;ctx.lineWidth=1.2
         ctx.beginPath();ctx.moveTo(dx,dy);ctx.lineTo(dx-x*radius*shift*.55,dy+py*radius*shift*.55);ctx.stroke()
       }
       ctx.fillStyle=color
       ctx.globalAlpha=pz<0?.15+.1*(1+pz):Math.min(1,.43+.25*(1-pz)+.52*a)
       ctx.fillRect(dx-size/2,dy-size/2,size,size)
     }
   })
 },[playing,graph,torus,palette,ink,track?.id])
 return <section className="scope">
 <div className="scopeTools">
   {["Orb","Halo"].map((name,i)=><button key={name} aria-pressed={torus===!!i} onClick={()=>shape(!!i)}>{name}</button>)}
   <span className="grow"/>
   {["Artwork","Iris","Solar"].map((name,i)=><button className="swatch" key={name} title={name} aria-label={name} aria-pressed={palette===i} onClick={()=>color(i)}/>)}
 </div>
 <div className="sphere"><canvas title="Drag to rotate during playback" onPointerDown={e=>e.currentTarget.setPointerCapture(e.pointerId)}
 onPointerMove={e=>{if(e.currentTarget.hasPointerCapture(e.pointerId)&&playing)rotation.current+=e.movementX*.012}} width="800" height="800" ref={canvas} aria-label="Live 3D frequency spectrum"/>
 </div><div className="scopeStats"><span ref={status}>STATIC</span>
 {graph.current&&<span>DSP {graph.current.ctx.sampleRate/1000} kHz</span>}
 <div className="peak">PEAK <span ref={readout}/></div></div></section>
}
export function Equalizer({engine,track,playing}:{engine:Engine,track?:Track,playing:boolean}){
 const {s,edit,graph}=engine
 const [expanded,expand]=useState(false)
 const preset=Object.keys(presets).find(k=>presets[k].every((n,i)=>n===s.bands[i]))||"Custom"
 const control=(i:number,value:number,name:string)=>{
   const change=(v:number)=>edit(i===-1?{trim:v,enabled:true}:{bands:s.bands.map((b,k)=>k===i?v:b),enabled:true})
   return <div className="band" key={i}><output>{value>0?"+":""}{value}</output>
     <input type="range" min="-12" max={i===-1?6:12} aria-label={i<0?name:hz[i]+" Hz"} aria-valuetext={value+" dB"}
       value={value} onChange={e=>change(+e.target.value)} onDoubleClick={()=>change(0)}/><span>{name}</span>
     <div className="nudge">{[-1,1].map(d=><button key={d} aria-label={name+" "+(d>0?"plus":"minus")+" 1 dB"} disabled={value+d< -12||value+d>(i<0?6:12)} onClick={()=>change(value+d)}>{d>0?"+":"−"}</button>)}</div></div>
 }
 return <div className={"studio"+(expanded?" immerse":"")}>
   <div className="line"><h1 className="grow">Equalizer</h1>
     <button className="chip" title="Expand visualizer" onClick={()=>expand(!expanded)}>{expanded?<Minimize2/>:<Maximize2/>}{expanded?"Controls":"Visualizer"}</button>
     <button className="chip" onClick={()=>edit({bands:presets.Flat,trim:0})}><RotateCcw/>Reset</button>
     <button className={"chip "+(s.enabled?"chosen":"")} aria-pressed={s.enabled} onClick={()=>edit({enabled:!s.enabled})}><Power/>{s.enabled?"On":"Bypassed"}</button></div>
   <div className="console">
     <div className="visual">
       <div className="identity">{track&&<Art t={track}/>}<div><b>{track?.title||"Nothing playing"}</b><small>{track?.artist||"Play music to see its spectrum"}</small></div></div>
       <Sphere track={track} graph={graph} playing={playing} sensitivity={s.sensitivity}/>
     </div>
     <div className="mixer">
       <div className="eqHeading"><div className="eyebrow">10-band EQ <span>{preset}</span></div>
         <button onClick={()=>edit({memory:{bands:s.bands,trim:s.trim}})} title="Store current bands and preamp in My sound"><Bookmark/>Save preset</button></div>
       <div className="line presets">{Object.entries(quick).map(([k,bands])=><button key={k} className={"chip "+(preset===k?"chosen":"")} onClick={()=>edit({bands,enabled:true})}>{k}</button>)}<select aria-label="More EQ presets" value={Object.hasOwn(library,preset)?preset:""} onChange={e=>edit({bands:library[e.target.value],enabled:true})}>
         <option disabled value="">More presets (14)</option>
         {Object.keys(library).map(name=><option key={name}>{name}</option>)}
       </select>{s.memory&&<button className="chip memory" onClick={()=>edit({...s.memory,enabled:true})}>My sound</button>}</div>
       <Response graph={graph} playing={playing} bands={s.bands} enabled={s.enabled}/>
       <div className="reactivity">
         <span>Phosphor sensitivity</span>
         <input type="range" aria-label="Phosphor sensitivity" min={0} max={200} step={5} value={s.sensitivity}
           aria-valuetext={s.sensitivity+" percent"} onChange={e=>edit({sensitivity:+e.target.value})}
           onDoubleClick={()=>edit({sensitivity:125})}/>
         <output>{s.sensitivity}%</output>
       </div>
       <div className="faders">{control(-1,s.trim,"Pre")}{hz.map((f,i)=>control(i,s.bands[i],f>=1000?f/1000+"k":String(f)))}</div>
       <small>Auto headroom {s.enabled?-Math.max(0,...s.bands):0} dB · Double-click any slider to reset</small>
     </div>
   </div>
 </div>
}

// Display post-EQ bin magnitudes in dBFS on the right axis. The static
// transfer curve has a separate gain axis, with no playback-level offset.
function Spectrum({graph,playing}:{graph:Engine["graph"],playing:boolean}){
 const trace=useRef<SVGPathElement>(null)
 useEffect(()=>{
   const el=trace.current!
   let bounds:number[]=[]
   const levels=new Float32Array(120).fill(-90)
   return observeMeter(el.ownerSVGElement!,graph,playing,(bins,step,dt,moving)=>{
     if(!bounds.length)bounds=Array.from({length:121},(_,i)=>Math.round(31*(16000/31)**(i/120)/step))
     let d="",active=false
     for(let i=0;i<120;i++){
       let db=-90
       const end=Math.min(bins.length,Math.max(bounds[i]+1,bounds[i+1]))
       for(let k=bounds[i];k<end;k++)db=Math.max(db,bins[k])
       levels[i]=moving?Math.max(db,levels[i]-dt*76):db
       const y=Math.max(0,-levels[i]*100/90)
       if(y<99)active=true
       d+=(i?"L":"M")+((i+.5)*5)+" "+y.toFixed(1)
     }
     el.setAttribute("d",active?d:"")
   })
 },[graph,playing])
 return <path ref={trace} className="liveSpectrum" fill="none" stroke="#ff926d" strokeWidth="1.65"
   strokeLinejoin="round" vectorEffect="non-scaling-stroke"/>
}

// Magnitude response of the same peaking biquads used by Web Audio.
function Response({bands,enabled,graph,playing}:{bands:number[],enabled:boolean,graph:Engine["graph"],playing:boolean}){
 const rate=graph.current?.ctx.sampleRate??48000
 const path=useMemo(()=>{
   const db=(f:number)=>bands.reduce((acc,g,i)=>{
     if(!enabled||!g)return acc
     const w=2*Math.PI*Math.min(hz[i],rate*.46)/rate,u=2*Math.PI*f/rate
     const a=10**(g/40),b=Math.sin(w)/(2*1.38)
     const re=(Math.cos(u)-Math.cos(w))**2,im=(b*Math.sin(u))**2
     return acc+10*Math.log10((re+im*a*a)/(re+im/(a*a)))
   },0)
   return Array.from({length:241},(_,i)=>{
     const f=31*(16000/31)**(i/240)
     return (i?"L":"M")+(i*2.5)+" "+Math.max(0,Math.min(100,50-db(f)*50/18)).toFixed(2)
   }).join(" ")
 },[bands,enabled,rate])
 return <div className="response">
   <div className="eqKey"><span>Filter response · dB</span><span>Live spectrum · dBFS</span></div>
   <div className="eqPlot">
     <div className="gainAxis"><span>+18</span><span>0</span><span>−18</span></div>
     <svg role="img" aria-label="Filter gain and post-EQ spectrum from 31 Hz to 16 kHz" viewBox="0 0 600 100" preserveAspectRatio="none">
       {hz.map((v,i)=><line key={v} x1={i*600/9} x2={i*600/9} y1="0" y2="100" stroke="#ffffff22"/>)}
       <path d="M0 0H600 M0 25H600 M0 75H600 M0 100H600" stroke="#ffffff19"/>
       <path d="M0 50H600" stroke="#ffffff50" strokeDasharray="3 5"/>
       <path d={path+" L600 100 H0Z"} fill="#ecd4a40c"/>
       <Spectrum graph={graph} playing={playing}/>
       <path className="filterResponse" d={path} stroke="#f1dda8" strokeWidth="2.1" vectorEffect="non-scaling-stroke" fill="none"/>
     </svg>
     <div className="levelAxis"><span>0</span><span>−45</span><span>−90</span></div>
   </div>
   <div className="eqTicks">{hz.map(f=><span key={f}>{f>=1000?f/1000+"k":f}</span>)}</div>
 </div>
}

