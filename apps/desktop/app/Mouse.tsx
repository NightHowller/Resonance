import {useEffect,useRef,useState} from "react"
import {api} from "./core"
import type {usePlayer} from "./usePlayer"
import "./mouse.css"

type MousePrefs={wheel:"off"|"seek"|"volume",sideButtons:boolean,middleClick:boolean}

function eligibleTarget(event:MouseEvent){
  if(event.defaultPrevented||event.altKey||event.ctrlKey||event.metaKey||event.shiftKey)return
  if(!(event.target instanceof Element)||document.querySelector("dialog[open]"))return
  if(event.target.closest("input:not([type=range]),textarea,select,[contenteditable],a"))return
  return event.target
}

export function useMouse(player:ReturnType<typeof usePlayer>,note:(s:string)=>void){
  const [prefs,setPrefs]=useState<MousePrefs>()
  const [failed,setFailed]=useState(false)
  const [retry,loadAgain]=useState(0)
  const [saving,setSaving]=useState(false)
  const current=useRef({player,note})
  useEffect(()=>{current.current={player,note}},[player,note])
  useEffect(()=>{
    const controller=new AbortController()
    void api<MousePrefs>("mouse",undefined,controller.signal).then(value=>{
      if(!controller.signal.aborted)setPrefs(value)
    }).catch(()=>{if(!controller.signal.aborted)setFailed(true)})
    return ()=>controller.abort()
  },[retry])

  useEffect(()=>{
    if(!prefs)return
    const {wheel,sideButtons,middleClick}=prefs
    let distance=0,last=0
    function scroll(event:WheelEvent){
      if(Math.abs(event.deltaX)<=Math.abs(event.deltaY)||!eligibleTarget(event))return
      const a=current.current.player
      if(wheel==="seek"&&(!a.track?.ms||!a.props.ref.current?.currentSrc))return
      // Accumulate small precision-wheel deltas, with one step per coarse notch.
      event.preventDefault()
      if(event.timeStamp-last>220||Math.sign(distance)!==Math.sign(event.deltaX))distance=0
      last=event.timeStamp
      distance+=event.deltaX*(event.deltaMode===0?1:event.deltaMode===1?16:48)
      if(Math.abs(distance)<32)return
      const direction=Math.sign(distance)
      distance=0
      if(wheel==="volume"){
        const volume=a.p.muted?0:a.p.volume
        a.volume(Math.min(1,Math.max(0,volume+direction*.02)))
      }else{
        const position=a.props.ref.current?.currentTime??a.clock.get()
        a.seek(Math.max(0,Math.min((a.track?.ms||0)/1000,position+direction*2)))
      }
    }
    function button(event:MouseEvent){
      const target=eligibleTarget(event)
      if(!target)return
      const a=current.current.player
      if(sideButtons&&(event.button===3||event.button===4)&&a.item){
        event.preventDefault()
        if(event.type==="mousedown")a.step(event.button===3?-1:1)
        return
      }
      if(!middleClick||event.button!==1)return
      const row=target.closest<HTMLElement>("[data-queue-id],[data-mouse-song],.tr,.mini")
      if(!row)return
      const id=row.dataset.queueId
      const queue=row.querySelector<HTMLButtonElement>('button[data-mouse-queue],button[title="Add to queue"],button[title="Add stream to queue"]')
      if(!id&&(!queue||queue.disabled))return
      // Stop Windows autoscroll on press, queue once on the completed click.
      event.preventDefault()
      if(event.type!=="auxclick")return
      if(id){
        a.add([id])
        current.current.note("Added to queue")
      }else queue?.click()
    }
    const receiver=document.querySelector("footer")
    if(wheel!=="off")receiver?.addEventListener("wheel",scroll,{passive:false})
    const events=["mousedown","mouseup","auxclick"] as const
    if(sideButtons||middleClick)for(const name of events)window.addEventListener(name,button)
    return ()=>{
      receiver?.removeEventListener("wheel",scroll)
      for(const name of events)window.removeEventListener(name,button)
    }
  },[prefs])

  if(failed)return <div><p role="alert">Mouse settings could not be loaded.</p>
    <button className="chip" onClick={()=>{setFailed(false);loadAgain(n=>n+1)}}>Retry</button></div>
  if(!prefs)return <div role="status">Loading mouse settings…</div>
  async function update(next:MousePrefs){
    setSaving(true)
    try{
      await api("mouse",next)
      setPrefs(next)
    }catch{note("Could not save mouse settings. Your previous controls are still active.")}
    finally{setSaving(false)}
  }
  return <div className="mouseControls">
    <p>MX Master 3S and compatible mice · Only in Resonance</p>
    <fieldset disabled={saving}>
      <label>Thumb wheel over player
        <select value={prefs.wheel} onChange={e=>void update({...prefs,wheel:e.target.value as MousePrefs["wheel"]})}>
          <option value="seek">Seek by 2 seconds</option>
          <option value="volume">Adjust volume by 2%</option>
          <option value="off">Off</option>
        </select>
      </label>
      <label><input type="checkbox" checked={prefs.sideButtons} onChange={e=>void update({...prefs,sideButtons:e.target.checked})}/>Back and Forward control Previous and Next</label>
      <label><input type="checkbox" checked={prefs.middleClick} onChange={e=>void update({...prefs,middleClick:e.target.checked})}/>Middle-click a song to add it to the queue</label>
    </fieldset>
    <small>If your mouse software remaps these buttons, choose horizontal scrolling and standard mouse clicks for Resonance.</small>
  </div>
}
