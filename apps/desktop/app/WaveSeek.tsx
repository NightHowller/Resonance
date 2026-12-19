import {useEffect,useMemo,useRef,useState} from "react"
import {formatDuration} from "../../web/lib/format"
import type {Track} from "./core"
import "./wave.css"

// Both the receiver and Now Playing can show the same track. Share the work
// and keep only small amplitude envelopes in memory between plays.
const bins=1024
const cache=new Map<string,Float32Array|null>()
const pending=new Map<string,{controller:AbortController,readers:number,result:Promise<Float32Array|null>}>()
let lastDecode=Promise.resolve()

async function analyse(id:string,online:boolean,signal:AbortSignal){
  signal.throwIfAborted()
  const response=await fetch((online?"/api/listen/":"/api/media/")+encodeURIComponent(id),{signal,priority:"low"})
  const bytes=Number(response.headers.get("Content-Length"))
  if(!response.ok||!Number.isFinite(bytes)||bytes<=0||bytes>64*1024*1024){
    await response.body?.cancel()
    return null
  }
  const encoded=await response.arrayBuffer()
  signal.throwIfAborted()
  // No interaction with the live element, audio graph or output device.
  const buffer=await new OfflineAudioContext(1,1,12000).decodeAudioData(encoded)
  signal.throwIfAborted()
  const levels=new Float32Array(bins)
  for(let c=0;c<buffer.numberOfChannels;c++){
    const samples=buffer.getChannelData(c)
    for(let i=0;i<bins;i++){
      const start=Math.floor(i*samples.length/bins),end=Math.floor((i+1)*samples.length/bins)
      let power=0
      for(let j=start;j<end;j++)power+=samples[j]*samples[j]
      levels[i]+=power/Math.max(1,end-start)
    }
  }
  const peak=Math.max(...levels)
  if(!Number.isFinite(peak)||peak<=0)return null
  return levels.map(power=>Math.sqrt(power/peak))
}

function subscribe(key:string,id:string,online:boolean,show:(data:Float32Array)=>void){
  if(cache.has(key)){
    const data=cache.get(key)
    if(data)show(data)
    return
  }
  let job=pending.get(key)
  if(!job){
    const controller=new AbortController()
    // Web Audio cannot cancel a decode already in flight. Serialize it so
    // even very rapid skips cannot start a pile of concurrent decoders.
    const result=lastDecode.then(()=>analyse(id,online,controller.signal)).catch(()=>null)
    lastDecode=result.then(data=>{
      if(controller.signal.aborted)return
      pending.delete(key)
      if(cache.size>=48)cache.delete(cache.keys().next().value!)
      cache.set(key,data)
    })
    job={controller,readers:0,result}
    pending.set(key,job)
  }
  job.readers++
  let mounted=true
  void job.result.then(data=>{if(mounted&&data)show(data)})
  return ()=>{
    mounted=false
    if(!--job.readers&&pending.get(key)===job){
      pending.delete(key)
      job.controller.abort()
    }
  }
}

function Envelope({data,played}:{data:Float32Array,played:number}){
  const ref=useRef<SVGSVGElement>(null)
  const [count,setCount]=useState(120)
  useEffect(()=>{
    const observer=new ResizeObserver(([entry])=>setCount(Math.min(bins,Math.max(1,Math.floor(entry.contentRect.width/4)))))
    observer.observe(ref.current!)
    return ()=>observer.disconnect()
  },[])
  const path=useMemo(()=>{
    let output=""
    for(let i=0;i<count;i++){
      const start=Math.floor(i*bins/count),end=Math.floor((i+1)*bins/count)
      let sum=0
      for(let j=start;j<end;j++)sum+=data[j]
      const amplitude=Math.max(1,Math.round(13*sum/(end-start)))
      output+="M"+(4*i+2)+" "+(14-amplitude)+"v"+(2*amplitude)
    }
    return output
  },[count,data])
  return <svg ref={ref} aria-hidden="true" viewBox={"0 0 "+count*4+" 28"} preserveAspectRatio="none">
    <path d={path} stroke="currentColor" opacity=".4"/>
    <path d={path} stroke="var(--hot)" style={{clipPath:"inset(0 "+(100-played)+"% 0 0)"}}/>
  </svg>
}

type Props={track?:Track,online:boolean,seconds:number,seek:(t:number)=>void}
export function WaveSeek({track,online,seconds,seek}:Props){
  const [wave,setWave]=useState<{key:string,data:Float32Array}>()
  const id=track?.id,ms=track?.ms||0
  const key=track?.ready&&ms>0&&ms<=600000?[online?"stream":"file",id,track.added,ms].join(":"):""
  useEffect(()=>{
    if(!id||!key)return
    let unsubscribe:(()=>void)|undefined
    const timer=setTimeout(()=>{
      unsubscribe=subscribe(key,id,online,data=>setWave({key,data}))
    },cache.has(key)?0:350)
    return ()=>{clearTimeout(timer);unsubscribe?.()}
  },[key,id,online])
  const elapsed=formatDuration(seconds*1000),duration=formatDuration(ms)
  return <div className="progress waveSeek">
    <small>{elapsed}</small>
    <div className="waveLane">
      {wave?.key===key&&<Envelope data={wave.data} played={Math.min(100,Math.max(0,seconds*100000/ms))}/>}
      <input aria-label="Seek" type="range" step=".1" min="0" max={ms/1000} value={seconds}
        aria-valuetext={elapsed+" of "+duration} disabled={!track||!ms} onChange={e=>seek(+e.target.value)}/>
    </div>
    <small>{duration}</small>
  </div>
}
