import {useState,useRef,useEffect} from 'react'
import {ArrowUp,ArrowUpRight,CheckCircle2,ChevronDown,CircleAlert,Clock3,Flame,Leaf,LoaderCircle,Mic,Volume2,VolumeX,Plus,ShieldAlert,Square,Star,Languages} from 'lucide-react'
import {type Message,type Suggestion,type Trace,label} from '../lib/api'
import {rupees} from '../lib/wire'
import {Mark} from './ticket'
import {Tracking} from './tracking'
import {recordSpeech,readSpeech} from '../lib/voice'
import {isReplyLanguage,languageNames,replyLanguages,type ReplyLanguage} from '@twiggy/contracts/constants'
import {EmptyArt,GenieFace} from './brand'

const examples=[
  ['Show spicy food under ₹300',Flame],
  ['Find a Jain lunch',Leaf],
  ['Show dishes within 30 minutes',Clock3]
] as const
export function Welcome({send,busy}:{send:(s:string)=>void,busy:boolean}){
  return <div className="welcome"><EmptyArt/><h1>What are you craving?</h1>
    <p>Tell me what you like. I’ll check prices, listed allergens and delivery time.</p>
    <div className="examples">{examples.map(([s,Icon])=><button disabled={busy} key={s} onClick={()=>send(s)}><span className="promptIcon"><Icon/></span><span>{s}</span><ArrowUpRight/></button>)}</div>
  </div>
}

const steps:Record<string,string>={view_cart:'Checked your ticket',search_restaurants:'Searched nearby kitchens',get_menu:'Checked the menu',
  add_to_cart:'Updated the ticket',preview_order:'Checked the order total',place_order:'Checked confirmation',track_order:'Checked delivery',cancel_order:'Checked cancellation'}
export function Step({trace:t}:{trace:Trace}){
  const {diet,max_total,query,cuisine,max_eta_minutes}=t.input
  const subject=[diet,cuisine,query].filter(v=>typeof v==='string'&&v).join(' ')
  const description=t.name==='search_restaurants'?
    'Searched for '+(subject||'nearby dishes')+(typeof max_total==='number'?' up to '+rupees(max_total):'')+
    (typeof max_eta_minutes==='number'?' within '+max_eta_minutes+' min':''):steps[t.name]??t.name
  return <details className="trace"><summary>
    {t.ok===undefined?<LoaderCircle className="spin"/>:t.ok?<CheckCircle2 className="positive"/>:<CircleAlert className="danger"/>}
    {t.ok===false?'Could not finish · ':t.ok===undefined?'Working · ':''}{description}{t.elapsed_ms!==undefined&&<span>{(t.elapsed_ms/1000).toFixed(1)} s</span>}<ChevronDown/></summary>
    <pre>{t.name+'\n'+JSON.stringify({input:t.input,output:t.output??'Waiting'},null,2)}</pre></details>
}
function DishRow({item,disabled,add,stale}:{item:Suggestion,disabled:boolean,add:()=>void,stale:boolean}){
  const {dish:d,restaurant,quantity}=item
  return <article className="dish">
    <div className="grow min-w-0"><small>{restaurant}</small>
      <h3 className="flex items-center gap-2"><Mark dish={d}/>{d.name}</h3>
      <div className="specs"><b>{rupees(d.price)}{quantity>1?' each':''}</b><span><Star aria-hidden="true"/><span className="sr-only">Rating </span>{d.rating}</span>
        <span><Clock3/>{d.delivery?d.delivery.eta_minutes+' min':'ETA unavailable'}</span>
        <span aria-label={'Spice '+d.spice_level+' of 5'} title={'Spice '+d.spice_level+'/5'}>{d.spice_level===0?'No spice':
          Array.from({length:Math.ceil(d.spice_level*3/5)},(_,i)=><svg key={i} viewBox="0 0 24 24" className="pepper" aria-hidden="true"><path d="M15 6c-4 0-3 10-13 14 9 1 17-4 19-11z" fill="currentColor"/><path d="M18 7q0-5 5-5" stroke="currentColor" strokeWidth="2" fill="none"/></svg>)}</span>
      </div>
      <small>{label(d.veg_type)} · {d.allergens.length?'Contains '+d.allergens.map(label).join(', '):'No listed allergens'}</small>
    </div>
    {item.can_add&&<div className="dishAction">{stale?<small>Ticket changed</small>:<button className="outline" disabled={disabled} onClick={add}><Plus/>Add{quantity>1?' × '+quantity:''}</button>}
      {quantity>1&&<small>{rupees(quantity*d.price)} total</small>}</div>}
  </article>
}
function quickReplies(text:string){
  if(text.includes('this alternative'))return ['Add it','No thanks']
  if(/how many portions/i.test(text))return ['Make it one','Make it two','Make it three']
  if(/preview|review|ticket|cart item/i.test(text))return ['View cart','Checkout','No thanks']
  if(/dish or cuisine|what kind of food|which dish should I look for/i.test(text))return ['Show South Indian','Show Chinese','Show Desserts']
  return []
}
export function Bubble({message:m,disabled,send,add,stale}:{message:Message,disabled:boolean,send:(s:string)=>void,add:(s:Suggestion)=>void,stale:boolean}){
  if(m.kind==='trace')return <Step trace={m.trace}/>
  if(m.kind==='order')return <Tracking id={m.id} total={m.total}/>
  if(m.kind==='dish')return <DishRow item={m.item} disabled={disabled} stale={stale} add={()=>add(m.item)}/>
  if(m.kind==='closed')return <div className="closed"><Clock3/>{m.name} is closed · Hours {m.hours}</div>
  if(m.kind==='error'||m.kind==='blocked')return <div className="notice" role="alert"><ShieldAlert/><div>{m.text}
    {m.kind==='error'&&<button disabled={disabled} onClick={()=>send('Show food within my budget')}>Find other options <ArrowUpRight/></button>}</div></div>
  return <div className={'bubble '+m.kind}><span lang={m.language}>{m.localized??m.text}</span>
    {m.localized&&<details><summary>English original</summary>{m.text}</details>}
    {m.kind==='ask'&&<div className="replies flex flex-wrap gap-2 mt-2">{(m.replies??quickReplies(m.text)).map(s=>
      <button className="outline" key={s} disabled={disabled} onClick={()=>send(s)}>{s}</button>)}</div>}</div>
}

type Speech={lang:string,start:()=>void,stop:()=>void,abort:()=>void,onstart:()=>void,onspeechstart:()=>void,onspeechend:()=>void,onresult:(e:{results:ArrayLike<ArrayLike<{transcript:string}>>})=>void,onerror:()=>void,onend:()=>void}
const wave=[5,8,14,9,18,26,14,22,30,18,10,22,32,20,12,24,16,10,15,8,5]
export function Composer({value,set,send,stop,busy,streaming,reply,onLanguage,signedIn}:{reply?:{text:string,language:ReplyLanguage},onLanguage:(lang:ReplyLanguage)=>void,signedIn:boolean,value:string,set:(v:string)=>void,send:(s:string)=>void,stop:()=>void,busy:boolean,streaming:boolean}){
  const [spoken,speak]=useState(true)
  const [talking,setTalking]=useState(false)
  useEffect(()=>{
    try{if(localStorage.getItem('twiggy.muted')==='yes')speak(false)}catch{/* Session only */}
  },[])
  const [phase,setPhase]=useState<'idle'|'starting'|'listening'|'speaking'|'transcribing'>('idle')
  const listening=phase!=='idle'
  const draft=useRef<HTMLTextAreaElement>(null)
  useEffect(()=>{
    const field=draft.current
    if(!field)return
    field.style.height='auto'
    field.style.height=field.scrollHeight+'px'
  },[value,listening])
  const [lang,language]=useState('en-IN')
  const voice=useRef<Speech|null>(null)
  const uploading=phase==='transcribing'
  const meter=useRef<HTMLDivElement>(null)
  const levels=useRef(wave.map(()=>0))
  function showLevel(value:number){
    const el=meter.current
    if(!el)return
    levels.current.shift()
    levels.current.push(value)
    el.dataset.live='true'
    levels.current.forEach((v,i)=>{
      const bar=el.children[i] as HTMLElement
      bar.style.height=(4+28*Math.sqrt(v))+'px'
    })
  }
  const [warning,warn]=useState('')
  const [available,enable]=useState(false)
  const capture=useRef<AbortController|null>(null)
  const playback=useRef<AbortController|null>(null)
  const finish=useRef<(()=>void)|null>(null)
  const sarvam=available&&lang.startsWith('sarvam:')
  useEffect(()=>{
    if(!signedIn){enable(false);onLanguage('en-IN');language('en-IN');return}
    const abort=new AbortController()
    void fetch('/api/voice',{signal:abort.signal}).then(async r=>{
      if(r.ok)enable((await r.json()).enabled===true)
    }).catch(()=>{})
    return ()=>abort.abort()
  },[signedIn,onLanguage])
  useEffect(()=>()=>{capture.current?.abort();playback.current?.abort();voice.current?.abort();window.speechSynthesis?.cancel()},[])
  function stopSpeech(){
    playback.current?.abort()
    window.speechSynthesis?.cancel()
    setTalking(false)
  }
  useEffect(()=>{if(busy||!spoken||listening)stopSpeech()},[busy,spoken,listening])
  useEffect(()=>{
    if(!reply||!spoken||listening)return
    stopSpeech()
    const controller=playback.current=new AbortController()
    const playing=(value:boolean)=>{if(!controller.signal.aborted)setTalking(value)}
    if(sarvam){
      void readSpeech(reply.text,reply.language,controller.signal,playing).catch(()=>{
        if(!controller.signal.aborted)warn('Sarvam audio unavailable. Read the reply in chat.')
      })
      return
    }
    if(!window.speechSynthesis)return
    const utterance=new SpeechSynthesisUtterance(reply.text)
    utterance.onstart=utterance.onresume=()=>playing(true)
    utterance.onend=utterance.onpause=()=>playing(false)
    utterance.lang='en-IN'
    utterance.rate=0.92
    const voices=window.speechSynthesis.getVoices().filter(v=>/^en[-_]IN$/i.test(v.lang))
    const preferred=voices.find(v=>/\b(?:female|heera|veena|neerja|raveena|aditi|priya)\b/i.test(v.name))
    if(preferred)utterance.voice=preferred
    utterance.onerror=e=>{
      playing(false)
      if(!controller.signal.aborted&&e.error!=='canceled'&&e.error!=='interrupted')warn('Audio unavailable. Your reply is in chat.')
    }
    window.speechSynthesis.speak(utterance)
  },[reply])
  function toggle(){
    if(!spoken&&!sarvam&&!window.speechSynthesis){warn('This browser does not support spoken replies.');return}
    stopSpeech()
    try{localStorage.setItem('twiggy.muted',spoken?'yes':'no')}catch{/* Session only */}
    speak(!spoken)
  }
  function dictate(){
    if(listening){
      if(capture.current){
        if(finish.current)finish.current()
        else {capture.current.abort();capture.current=null;setPhase('idle')}
      }else if(phase==='starting'){
        voice.current?.abort()
        setPhase('idle')
      }else{
        voice.current?.stop()
        setPhase('transcribing')
      }
      return
    }
    window.speechSynthesis?.cancel()
    playback.current?.abort()
    if(sarvam){
      const controller=capture.current=new AbortController()
      warn('');setPhase('starting');finish.current=null
      levels.current.fill(0)
      void recordSpeech(controller.signal,stop=>{finish.current=stop;setPhase('listening')},()=>setPhase('transcribing'),showLevel)
        .then(text=>{
          const draft=(value+' '+text).trim()
          if(draft.length>1600)warn('That message is too long. Try a shorter recording.')
          else set(draft)
        }).catch(()=>{
          if(!controller.signal.aborted)warn('Could not transcribe. Check microphone access or type instead.')
        }).finally(()=>{
          if(capture.current===controller){setPhase('idle');finish.current=null;capture.current=null}
        })
      return
    }
    const w=window as Window & {SpeechRecognition?:new()=>Speech,webkitSpeechRecognition?:new()=>Speech}
    const Engine=w.SpeechRecognition??w.webkitSpeechRecognition
    if(!Engine){warn('Voice input is unavailable in this browser. Please type your request.');return}
    const rec=voice.current=new Engine()
    rec.lang=lang
    rec.onstart=()=>setPhase('listening')
    rec.onspeechstart=()=>setPhase('speaking')
    rec.onspeechend=()=>setPhase('transcribing')
    rec.onresult=e=>set((value+' '+(e.results[0]?.[0]?.transcript??'')).trim().slice(0,1600))
    rec.onerror=()=>warn('Couldn’t hear you. Check microphone access or type instead.')
    rec.onend=()=>{voice.current=null;setPhase('idle')}
    warn('');setPhase('starting')
    try{rec.start()}catch{voice.current=null;setPhase('idle');warn('Could not start the microphone. Try again.')}
  }
  return <footer className="composer"><div className="voiceTools">
    <div className="genieSpeaker">
      <GenieFace talking={talking}/>
      <button type="button" aria-pressed={spoken} aria-label="Read replies aloud" title={spoken?'Mute Genie':'Read replies aloud'} onClick={toggle}>
        {spoken?<Volume2/>:<VolumeX/>}{talking?'Speaking…':spoken?'Voice on':'Muted'}
      </button>
    </div>
    <label className="language"><Languages aria-hidden="true"/><select aria-label={available?'Voice and reply language':'Dictation language'} value={lang} onChange={e=>{
      const next=e.target.value
      const code=next.split(':')[1]
      stopSpeech();warn('')
      language(next);onLanguage(isReplyLanguage(code)?code:'en-IN')
    }} disabled={listening||busy}>
      {available&&<optgroup label="Sarvam · Voice and replies">{replyLanguages.map(code=>
        <option key={code} value={'sarvam:'+code}>Sarvam · {languageNames[code]}</option>)}</optgroup>}
      <option value="en-IN">English</option><option value="hi-IN">हिन्दी</option>
    </select></label></div><form className={listening?'voiceActive':''} onSubmit={e=>{e.preventDefault();if(!busy&&!listening&&value.trim())send(value)}}>
    {listening&&<div className="voiceState" data-phase={phase}>
      <span role="status">{phase==='starting'?'Starting mic…':uploading?'Transcribing…':'Listening…'}</span>
      <div className="soundWave" ref={meter} aria-hidden="true">
        {wave.map((height,i)=><i key={i} style={{height,animationDelay:(i*.075-2)+'s'}}/>)}
      </div>
    </div>}
    <textarea ref={draft} rows={1} aria-label="Message Genie" readOnly={listening} placeholder={uploading?'Transcribing…':listening?'Listening…':'Tell Genie what you’d like…'} value={value} maxLength={1600} onChange={e=>set(e.target.value)}
      onKeyDown={e=>{
        if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){
          e.preventDefault()
          e.currentTarget.form?.requestSubmit()
        }
      }}/>
    <button type="button" disabled={(!listening&&busy)||uploading} onClick={dictate} title={listening?'Stop listening':sarvam?'Send up to 25 seconds to Sarvam for transcription.':'Your browser may process speech online.'} aria-label={uploading?'Transcribing':listening?'Stop listening':'Dictate message'} aria-pressed={listening}>
      {uploading?<LoaderCircle className="spin"/>:listening?<Square fill="currentColor"/>:<Mic/>}
    </button>
    {streaming?<button className="primary" type="button" aria-label="Stop reply" onClick={stop}><Square/></button>:
      !listening&&<button className="primary" aria-label="Send message" disabled={busy||!value.trim()}><ArrowUp/></button>}
  </form>{(warning||listening||sarvam)&&<small>{listening?'Review the text before sending.':warning?<span role="alert">{warning}</span>:'Sarvam processes recordings and replies you choose to play.'}</small>}</footer>
}
