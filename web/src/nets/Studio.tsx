import {useRef,useEffect,useState} from 'react'
import type {Analysis,Rep} from './core/types'
import type {Part} from './annotate/notes'
import {drawSkeleton,drawTrail} from './draw'
import {clock as stamp,momentOf} from './dashboard/stats'
import './studio.css'

function Motion({vid,part,trail}:{vid:React.RefObject<HTMLVideoElement>;part:Part;trail:boolean}){
 const ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
  const v=vid.current!,c=ref.current!,ctx=c.getContext('2d')!,k=part.k
  const draw=()=>{
   ctx.clearRect(0,0,c.width,c.height)
   const t=(v.currentTime-part.t0)*part.scale
   if(t<0||t>k.t[k.n-1])return
   const i=k.at(t)
   drawSkeleton(ctx,{x:j=>k.X[j][i],y:j=>k.Y[j][i],ok:j=>k.ok(j,i)},1)
   if(trail)drawTrail(ctx,k,i,1,[0])
  }
  let id=0
  const tick=()=>{draw();if(!v.paused)id=requestAnimationFrame(tick)}
  const play=()=>{cancelAnimationFrame(id);tick()}
  v.addEventListener('play',play);v.addEventListener('seeked',draw);play()
  return ()=>{cancelAnimationFrame(id);v.removeEventListener('play',play);v.removeEventListener('seeked',draw)}
 },[vid,part,trail])
 return <canvas ref={ref} width={part.k.w} height={part.k.h}/>
}
function Thumb({url,t}:{url:string;t:number}){
 const ref=useRef<HTMLCanvasElement>(null)
 useEffect(()=>{
  const c=ref.current!,observer=new IntersectionObserver(entries=>{
   if(!entries.some(e=>e.isIntersecting))return
   observer.disconnect()
   v.onloadedmetadata=()=>{v.currentTime=t}
   v.onseeked=()=>{c.getContext('2d')?.drawImage(v,0,0,160,90);clear()}
   v.src=url
  })
  const v=document.createElement('video')
  v.muted=true;v.playsInline=true
  function clear(){v.onloadedmetadata=v.onseeked=null;v.removeAttribute('src');v.load()}
  observer.observe(c)
  return ()=>{observer.disconnect();clear()}
 },[url,t])
 return <canvas ref={ref} width={160} height={90}/>
}
export default function Studio({a,url,parts}:{a:Analysis;url:string;parts:Part[]}){
 const root=useRef<HTMLElement>(null)
 const shots=a.reps,bowl=a.role==='bowl',one=bowl?'Ball':'Shot',anchor=bowl?'estimated release':'peak hand speed'
 const part=(i:number)=>parts[shots[i].seg??0]
 const peak=(i:number)=>momentOf(shots[i])??0
 const start=(i:number)=>Math.max(-peak(i),Math.min(-.1,...shots[i].events.map(e=>e.t-peak(i))))
 const end=(i:number)=>Math.max(.1,...shots[i].events.map(e=>e.t-peak(i)))
 const fmt=(t:number)=>Math.abs(t)<.01?(bowl?'Release':'Swing'):(t>0?'+':'−')+Math.abs(t).toFixed(2)+' s'
 const [idx,I]=useState(0),[other,J]=useState(1),[compare,C]=useState(false),[playing,P]=useState(false),[speed,S]=useState(.5),[time,T]=useState(0),[zoom,Z]=useState(false),[body,B]=useState(true),[trail,H]=useState(true),[only,F]=useState(false),[stars,U]=useState<number[]>([])
 const main=useRef<HTMLVideoElement>(null),peer=useRef<HTMLVideoElement>(null),strip=useRef<HTMLDivElement>(null),touch=useRef<React.Touch|null>(null)
 const lo=compare?Math.max(start(idx),start(other)):start(idx), hi=compare?Math.min(end(idx),end(other)):end(idx)
 const step=1/(part(idx).k.fps*part(idx).scale)
 const seek=(x:number)=>{P(false);x=Math.max(lo,Math.min(hi,x));T(x);if(main.current)main.current.currentTime=peak(idx)+x;if(peer.current)peer.current.currentTime=peak(other)+x}
 const go=(i:number)=>{if(i===idx){seek(0);return}if(i===other)J(idx);I(i);P(false)}
 const toggle=()=>{if(playing){P(false);return}seek(lo);P(true)}
 useEffect(()=>{seek(0);const el=strip.current!.querySelector<HTMLElement>('[aria-current=true]');if(el)strip.current!.scrollTo({left:el.offsetLeft-strip.current!.clientWidth/2+el.offsetWidth/2,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'})},[idx,other,compare,only])
 useEffect(()=>{
  let id=0,dead=false
  const v=main.current!,w=peer.current
  const play=()=>{for(const player of [v,w])if(player){player.playbackRate=speed;player.play().catch(e=>{if(!dead&&e.name!=='AbortError')P(false)})}}
  const tick=()=>{if(dead)return;const x=v.currentTime-peak(idx)
   if(x>=hi){v.currentTime=peak(idx)+lo;if(w)w.currentTime=peak(other)+lo}
   else {T(x);if(w&&Math.abs(w.currentTime-peak(other)-x)>.055)w.currentTime=peak(other)+x}
   id=requestAnimationFrame(tick)}
  if(playing){play();id=requestAnimationFrame(tick)}
  return ()=>{dead=true;cancelAnimationFrame(id);v?.pause();w?.pause()}
 },[playing,speed,compare,idx,other])
 const move=(d:number)=>{for(let n=1;n<=shots.length;n++){let i=(idx+d*n+shots.length)%shots.length;if(!only||stars.includes(i))return go(i)}}
 useEffect(()=>{const key=(e:KeyboardEvent)=>{if(!root.current?.contains(document.activeElement)||/BUTTON|INPUT|SELECT|TEXTAREA/.test((e.target as HTMLElement).tagName))return
 if(e.code==='Space'){e.preventDefault();toggle()}else if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();let d=e.key==='ArrowLeft'?-1:1;e.shiftKey?move(d):seek(time+d*step)}}
 window.addEventListener('keydown',key);return ()=>window.removeEventListener('keydown',key)})
 const fav=()=>U(stars.includes(idx)?stars.filter(n=>n!==idx):[...stars,idx])
 const pane=(i:number,ref:React.RefObject<HTMLVideoElement>)=><div className="pitch" onTouchStart={e=>touch.current=e.touches[0]} onTouchEnd={e=>{if(!touch.current)return;let d=e.changedTouches[0].clientX-touch.current.clientX;if(Math.abs(d)>60&&Math.abs(d)>Math.abs(e.changedTouches[0].clientY-touch.current.clientY)*2&&ref===main)move(d<0?1:-1)}}>
  <div className={'camera '+(zoom?'close':'')}><video ref={ref} muted preload="auto" playsInline src={url} onLoadedMetadata={e=>e.currentTarget.currentTime=peak(i)+time}/>{body&&<Motion vid={ref} part={part(i)} trail={trail}/>}</div>
  <div className="slug">{one} {String(i+1).padStart(2,'0')}　{stamp(peak(i))}</div>
  <button className="zoom" onClick={()=>Z(!zoom)}>{zoom?'Full view':'Zoom in'}</button>
 </div>
 const chosen=shots[idx]
 const read=(r:Rep)=>bowl?(r.releaseFrom==='stride'?'Stride estimate':'Arm movement'):r.metrics.find(m=>m.key==='finish'&&m.conf!=='low')?.text
 const result=read(chosen)
 return <section className="studio" ref={root} tabIndex={0}>
 <div className="wrap"><div className="heading"><h2>{bowl?'Bowling':'Batting'} review</h2>{shots.length>1&&<button className="primary" aria-pressed={compare} onClick={()=>C(!compare)}>{compare?'Exit comparison':'Compare '+(bowl?'balls':'shots')}</button>}</div>
 <div className={'workbench '+(compare?'dual':'')}>
 <div className="viewer"><div className="panes">{pane(idx,main)}{compare&&pane(other,peer)}</div>
 <div className="controls">
 <div className="stages">{([[lo,'Start'],[0,bowl?'Release':'Swing'],[hi,'Finish']] as const).map(([x,label])=><button key={label} aria-pressed={Math.abs(time-x)<.045} onClick={()=>seek(x)}>{label}</button>)}</div>
 <div className="scrub"><div className="pin" style={{left:(-lo/(hi-lo)*100)+'%'} as React.CSSProperties}/><input aria-label="Scrub event" type="range" min={lo} max={hi} step="0.001" value={time} onChange={e=>seek(+e.target.value)} style={{'--fill':((time-lo)/(hi-lo)*100)+'%'} as React.CSSProperties}/></div>
 <div className="transport"><button title="Previous frame" aria-label="Previous frame" onClick={()=>seek(time-step)}>◀Ⅰ</button><button className="gold" onClick={toggle}>{playing?'Ⅱ Pause':'▶ Loop'}</button><button title="Next frame" aria-label="Next frame" onClick={()=>seek(time+step)}>Ⅰ▶</button>
 <select aria-label="Playback rate" value={speed} onChange={e=>S(+e.target.value)}>{[.25,.5,1].map(s=><option key={s} value={s}>{s}×</option>)}</select><span className="readout">{fmt(time)}</span></div></div>
 </div>
 <div className="reel"> <div className="stripHead"><h2>{one} {idx+1} <span className="muted">/ {shots.length}</span></h2><button onClick={()=>F(!only)} aria-pressed={only}>{only?'All events':'★ Saved ('+stars.length+')'}</button><button aria-label="Previous event" onClick={()=>move(-1)}>←</button><button aria-label="Next event" onClick={()=>move(1)}>→</button></div>
 <div className="strip" ref={strip}>{shots.map((_,i)=>only&&!stars.includes(i)?null:<button aria-current={idx===i} key={i} onClick={()=>go(i)}><Thumb url={url} t={peak(i)}/><span>{stars.includes(i)?'★ ':''}{String(i+1).padStart(2,'0')}　{stamp(peak(i))}</span></button>)}{only&&!stars.length&&<p>Tap ☆ to mark an event during this review.</p>}</div>
</div><aside className="notes"><div className="tools"><button aria-pressed={body} onClick={()=>B(!body)}>Body overlay</button><button aria-pressed={body&&trail} onClick={()=>{if(!body){B(true);H(true)}else H(!trail)}}>Head trail</button>
 <button className="star" aria-label="Bookmark event" aria-pressed={stars.includes(idx)} onClick={fav}>{stars.includes(idx)?'★':'☆'}</button></div>
 {compare&&<label>Compare with <select aria-label="Reference event" value={other} onChange={e=>J(+e.target.value)}>{shots.map((_,i)=>i===idx?null:<option key={i} value={i}>{one} {i+1} · {stamp(peak(i))}</option>)}</select></label>}

 <div className="insight" key={idx}><div className="eyebrow">{one} {idx+1} · {compare?'Aligned at '+anchor:'Review'}</div>
 <h2>{result??'Check the footage'}</h2>
 <p>{bowl?'Release timing is estimated from the body. Step through the frames to check the arm and landing.':'Check whether you were already stepping away to reset at the estimated finish.'}</p>
 <button className="jump" onClick={()=>seek(bowl?0:hi)}>Show {bowl?'release':'finish'} →</button></div>
 {result&&<div className="pattern"><b>{shots.filter(r=>read(r)===result).length} of {shots.length}</b> with the same {bowl?'timing method':'finish label'}</div>}
 {compare&&<p>{one} {other+1} · {read(shots[other])??'Uncertain'}</p>}
 </aside></div><footer>Estimated poses · {anchor} is the alignment point. Stars last for this review.</footer></div></section>
}
