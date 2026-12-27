'use client'
import {useEffect,useRef,useState} from 'react'
import {ChevronDown,ChevronUp,History,LoaderCircle,MapPin,ReceiptText,ShieldCheck,UserRound,UsersRound,Utensils,X} from 'lucide-react'
import {api,Failure,getCart,diets,label,reasons,type User,type Profile,type Cart,type Pin,type Menu,type Message,type Suggestion,type Trace,type Preview} from '../lib/api'
import {remaining,rupees,stream} from '../lib/wire'
import dynamic from 'next/dynamic'
import {Brand} from './brand'
import {Account} from './account'
import {Ticket} from './ticket'
import {Bubble,Composer,Welcome} from './chat'
import {confirmsOrder,type ReplyLanguage} from '@twiggy/contracts/constants'

const Groups=dynamic(()=>import('./groups').then(m=>m.Groups),{
  loading:()=><div role="status" className="notice">Opening group ticket...</div>
})

type HomeData={voice:boolean,emptyCart?:Cart,user:User,profile:Profile|null,pin?:Pin,orders:{order_id:string,total:number}[]}
type Frame={text?:string,localized?:string,language?:ReplyLanguage,message?:string,code?:string,name?:string,hours?:string,reasons?:string[],order_id?:string,total?:number,replies?:string[]}
const failure=(e:unknown)=>e instanceof Failure?e.message:'Connection interrupted. Review your ticket before retrying.'
export default function Home(){
  const [user,setUser]=useState<User|null>(null)
  const [voiceAvailable,setVoiceAvailable]=useState(false)
  const [editing,setEditing]=useState(false)
  const [profile,setProfile]=useState<Profile|null>(null)
  const [pin,setPin]=useState<Pin>()
  const [cart,setCart]=useState<Cart|null>(null)
  const [menu,setMenu]=useState<Menu>()
  const [preview,setPreview]=useState<Preview>()
  const [messages,setMessages]=useState<Message[]>([])
  const [language,setLanguage]=useState<ReplyLanguage>('en-IN')
  const [reply,setReply]=useState<{text:string,language:ReplyLanguage}>()
  const [value,setValue]=useState('')
  const [busy,setBusy]=useState(false)
  const [streaming,setStreaming]=useState(false)
  const [loading,setLoading]=useState(true)
  const [receipt,setReceipt]=useState<{total:number,review?:Preview,kitchen?:Menu}>()
  const [groups,openGroups]=useState(false)
  const [resumeRoom,setResumeRoom]=useState<string>()
  function rememberRoom(id?:string){
    setResumeRoom(id)
    if(!user)return
    try{
      const key='twiggy.room.'+user.id
      if(id)sessionStorage.setItem(key,id)
      else sessionStorage.removeItem(key)
    }catch{/* Storage may be disabled. Live group ordering still works. */}
  }
  const [invite,setInvite]=useState('')
  const [sheet,setSheet]=useState(false)
  const [mobile,setMobile]=useState(false)
  const [account,setAccount]=useState(false)
  const [problem,setProblem]=useState('')
  const form=useRef<HTMLDialogElement>(null)
  const drawer=useRef<HTMLDialogElement>(null)
  const end=useRef<HTMLDivElement>(null)
  const controller=useRef<AbortController|null>(null)
  const conversation=useRef('')
  const startup=useRef(0)
  const changed=useRef(0)
  const active=useRef(false)
  const count=cart?.lines.reduce((n,l)=>n+l.quantity,0)??0
  const addMessage=(m:Message)=>setMessages(old=>[...old,m])
  const feedback=(text:string)=>addMessage({kind:'error',text})
  function reveal(){if(matchMedia('(max-width: 820px)').matches)setSheet(true)}
  function install(c:Cart){
    setCart(c)
    if(c.lines.length)setReceipt(undefined)
    setPreview(p=>p&&p.items.length===c.lines.length&&p.items.every((l,i)=>
      l.dish_id===c.lines[i]?.dish_id&&l.quantity===c.lines[i]?.quantity&&l.unit_price===c.lines[i]?.unit_price&&l.name===c.lines[i]?.name)
      &&p.total===c.total&&c.checkout_eligible?p:undefined)
  }
  async function refresh(){
    const turn=++changed.current
    try{
      const next=await getCart()
      if(turn===changed.current)install(next)
    }catch(e){if(turn===changed.current)throw e}
  }
  async function load(){
    const attempt=++startup.current
    changed.current++
    setLoading(true)
    setProblem('')
    try{
      const home=await api<HomeData|null>('home')
      if(attempt!==startup.current)return
      if(home?.user.id!==user?.id){
        setCart(null);setReceipt(undefined);setMessages([]);setReply(undefined);setResumeRoom(undefined)
      }
      setVoiceAvailable(home?.voice===true)
      setUser(home?.user??null)
      setProfile(home?.profile??null)
      setPin(home?.pin)
      setPreview(undefined)
      if(!home)return
      const {profile:p,pin:address,orders:recent}=home
      setAccount(!p||!address)
      conversation.current=crypto.randomUUID()
      if(p&&address){
        setMessages(prev=>[...prev,...recent.filter(o=>!prev.some(m=>m.kind==='order'&&m.id===o.order_id))
          .map(o=>({kind:'order' as const,id:o.order_id,total:o.total}))])
        if(home.emptyCart)install(home.emptyCart)
        else void refresh().catch(e=>{if(attempt===startup.current)setProblem(failure(e))})
      }
    }catch(e){if(attempt===startup.current)setProblem(failure(e))}
    finally{if(attempt===startup.current)setLoading(false)}
  }
  useEffect(()=>{
    const fonts=document.getElementById('twiggy-fonts')
    if(fonts instanceof HTMLLinkElement)fonts.media='all'
    const code=location.hash.match(/^#join=([a-zA-Z0-9_-]{43})$/)?.[1]
    if(code){
      history.replaceState(history.state,'',location.pathname+location.search)
      setInvite(code);openGroups(true)
    }
    let live=true
    queueMicrotask(()=>{if(live)void load()})
    const media=matchMedia('(max-width: 820px)')
    const resize=()=>{setMobile(media.matches);if(!media.matches)setSheet(false)}
    const fit=()=>document.documentElement.style.setProperty('--height',(window.visualViewport?.height??innerHeight)+'px')
    resize();fit()
    media.addEventListener('change',resize)
    window.visualViewport?.addEventListener('resize',fit)
    return ()=>{live=false;startup.current++;changed.current++;media.removeEventListener('change',resize);window.visualViewport?.removeEventListener('resize',fit);controller.current?.abort()}
  },[])
  useEffect(()=>{
    if(!profile)return
    const check=()=>{if(!active.current)void refresh().catch(e=>setProblem(failure(e)))}
    window.addEventListener('focus',check)
    return ()=>window.removeEventListener('focus',check)
  },[profile])
  useEffect(()=>{
    let live=true
    setMenu(undefined)
    if(cart?.restaurant_id)void api<Menu>('restaurants/'+cart.restaurant_id+'/menu')
      .then(m=>{if(live)setMenu(m)}).catch(()=>{if(live)setProblem('Couldn’t load kitchen details. Refresh before confirming.')})
    return ()=>{live=false}
  },[cart?.restaurant_id])
  useEffect(()=>{
    if(!user||invite)return
    try{
      const id=sessionStorage.getItem('twiggy.room.'+user.id)
      if(id){setResumeRoom(id);openGroups(true)}
    }catch{/* No saved room available. */}
  },[user?.id])
  useEffect(()=>{if(invite&&!loading&&(!user||!profile||!pin))setAccount(true)},[invite,loading,user,profile,pin])
  useEffect(()=>{if(account)form.current?.showModal();else form.current?.close()},[account])
  useEffect(()=>{if(sheet&&mobile)drawer.current?.showModal();else drawer.current?.close()},[sheet,mobile])
  useEffect(()=>{end.current?.scrollIntoView({block:'nearest'})},[messages])
  function allowed(){
    if(active.current||loading)return false
    if(!user||!profile||!pin){setAccount(true);return false}
    active.current=true;setBusy(true);setProblem('');changed.current++
    return true
  }
  function finish(){active.current=false;setBusy(false)}
  async function change(id:string,n:number,item?:Suggestion){
    if(!cart||!allowed())return
    setEditing(true)
    setPreview(undefined)
    try{
      const next=await api<Cart>('cart/items',{dish_id:id,quantity:n||1,operation:item?'add':n?'set':'remove',
        expected_version:item?.version??cart.version,request_id:crypto.randomUUID(),constraints:item?.constraints})
      install(next)
      addMessage({kind:'text',text:next.lines.length?'Ticket updated. Review it when you’re ready.':'Your ticket is empty.'})
      if(item)reveal()
    }catch(e){setSheet(false);feedback(failure(e));await refresh().catch(()=>{})}
    finally{setEditing(false);finish()}
  }
  async function send(input:string){
    const text=input.trim()
    if(!text)return
    if(!user||!profile||!pin)setValue(text)
    if(!allowed())return
    const yes=confirmsOrder(text)
    if(yes&&(!preview||!remaining(preview.expires_at,Date.now()))){
      feedback('Review a fresh ticket before confirming.');finish();reveal();return
    }
    window.speechSynthesis?.cancel()
    const prior=preview
    setStreaming(true);setValue('');setPreview(undefined);setSheet(false)
    addMessage({kind:'user',text})
    const abort=controller.current=new AbortController()
    conversation.current ||=crypto.randomUUID()
    let complete=false
    let receivedCart=false
    let reconcile=false
    const spoken:string[]=[]
    let speechLanguage:ReplyLanguage='en-IN'
    try{
      const response=await fetch('/api/chat',{method:'POST',headers:{'Content-Type':'application/json'},signal:abort.signal,
        body:JSON.stringify({conversation_id:conversation.current,turn_id:crypto.randomUUID(),text,language})})
      if(!response.ok||!response.body){
        if(response.status===401)setAccount(true)
        throw new Failure(response.status,response.status===409?'A reply is still in progress. Wait a moment and retry.':'Couldn’t start this request. Check your session and try again.')
      }
      await stream(response.body,(name,payload)=>{
        const f=payload as Frame
        if(name==='tool_start')addMessage({kind:'trace',trace:payload as Trace})
        else if(name==='tool_result')setMessages(old=>old.map((m,i)=>i===old.length-1&&m.kind==='trace'?{kind:'trace',trace:{...m.trace,...payload as Trace}}:m))
        else {
          complete=true
          if((name==='text'||name==='clarification')&&f.text){
            spoken.push(f.localized??f.text)
            if(f.localized&&f.language)speechLanguage=f.language
          }
          if(language==='en-IN'&&name==='preview')spoken.push('Your ticket total is '+f.total+' rupees.')
          if(language==='en-IN'&&name==='receipt')spoken.push('Order placed for '+f.total+' rupees.')
          if(name==='suggestion'&&!spoken.length){
            const {dish}=payload as Suggestion
            spoken.push(dish.name+', '+dish.price+' rupees.')
          }
          if(name==='error')spoken.push(f.message??'Check your ticket before retrying.')
          if(name==='cart'){install(payload as Cart);receivedCart=true}
          if(name==='receipt'||name==='error')reconcile=true
          if(name==='text'||name==='clarification')addMessage({kind:name==='text'?'text':'ask',text:f.text??'',localized:f.localized,language:f.language,replies:f.replies})
          if(name==='suggestion')addMessage({kind:'dish',item:payload as Suggestion})
          if(name==='preview'){setPreview(payload as Preview);reveal()}
          if(name==='challenge'&&prior){
            setPreview({...prior,second:true});reveal()
            addMessage({kind:'text',text:'Please confirm '+rupees(prior.total)+' once more on the ticket.'})
          }
          if(name==='closed')addMessage({kind:'closed',name:f.name??'Kitchen',hours:f.hours??'unavailable'})
          if(name==='blocked')addMessage({kind:'blocked',text:'Nothing added. '+(f.reasons??[]).map(r=>reasons[r]??label(r)).join(' ')})
          if(name==='error')feedback(f.message??'Your request was interrupted. Review the current ticket.')
          if(name==='receipt'&&f.order_id){
            setCart(null);setSheet(false)
            setReceipt({total:f.total??prior?.total??0,review:prior?.total===f.total?prior:undefined,kitchen:menu})
            addMessage({kind:'order',id:f.order_id,total:f.total??0})
          }
          if(name==='order')addMessage({kind:'text',text:'Order status · '+label((payload as {status:string}).status.toLowerCase())})
        }
      })
      if(!complete)throw Error()
      if(spoken.length)setReply({text:spoken.join(' '),language:speechLanguage})
    }catch(e){
      reconcile=true
      setMessages(old=>old.map(m=>m.kind==='trace'&&m.trace.ok===undefined?{kind:'trace',trace:{...m.trace,ok:false}}:m))
      feedback(abort.signal.aborted?'Reply stopped. A change may already have gone through. Check your ticket and orders.':failure(e))
      conversation.current=crypto.randomUUID()
    }finally{
      controller.current=null;setStreaming(false)
      // Successful MCP cart frames already include the confirmed version and quote.
      // Reconcile interrupted writes and receipts before allowing the next action.
      if(reconcile||!receivedCart){
        try{await refresh()}catch(e){setProblem(failure(e));setPreview(undefined)}
      }
      finish()
    }
  }
  const restoring=loading||!!(user&&profile&&pin&&!cart&&!receipt&&!problem)
  const ticket=restoring?<article className="ticket" aria-label="Kitchen ticket" aria-busy="true">
    <h2>Kitchen ticket</h2><div className="meta" role="status"><LoaderCircle className="spin"/>Checking your ticket…</div>
  </article>:<Ticket cart={cart} menu={receipt?.kitchen??menu} budget={profile?.budget} pin={pin} preview={preview} busy={busy} editing={editing} receipt={receipt}
    send={send} change={change} edit={()=>{setPreview(undefined);setSheet(false);void send('no')}}/>
  return <div className="shell">
    <header><div className="wrap flex items-center gap-4"><Brand/>
      <button className="location" disabled={busy||loading} onClick={()=>setAccount(true)}><MapPin/><span>{pin?pin.address+', '+pin.city:'Set delivery address'}</span><ChevronDown/></button>
      <div className="preferences">{profile&&<><span><ShieldCheck/>{diets[profile.diet]}</span>
        {!!profile.allergens.length&&<span>Avoid {profile.allergens.map(label).join(', ')}</span>}</>}</div>
      {user&&profile&&pin&&<button className="groupButton" disabled={busy} onClick={()=>openGroups(true)}><UsersRound/>Group order</button>}
      <button className="profile" disabled={busy||loading} aria-label={user?'Delivery profile':'Sign in'} onClick={()=>setAccount(true)}><UserRound/><span>{user?user.name.split(' ')[0]:'Sign in'}</span></button>
    </div></header>
    <main className="wrap">
      <section className="chat" aria-label="Chat with Genie">
        {problem&&<div className="notice" role="alert">{problem}<button disabled={busy||loading} onClick={()=>void load()}>Retry</button></div>}
        <div className="history">
          {!messages.length?<Welcome send={send} busy={busy||loading}/>:
            <div className="thread" role="log" aria-live="polite" aria-label="Conversation">
              {messages.map((m,i)=><Bubble key={i} message={m} stale={m.kind==='dish'&&m.item.version!==cart?.version}
                disabled={busy||(m.kind==='ask'&&i!==messages.length-1)} send={send} add={item=>change(item.dish.id,item.quantity,item)}/>)}
              {streaming&&<div role="status" className="meta"><LoaderCircle className="spin"/>Genie is checking…</div>}<div ref={end}/>
            </div>}
        </div>
        {user&&profile&&!preview&&!busy&&<div className="shortcuts">
          <button onClick={()=>send('My usual')}><History/>My usual</button>
          <button onClick={()=>send('Suggest something now')}><Utensils/>Suggest something now</button>
        </div>}
        <Composer reply={reply} onLanguage={setLanguage} available={voiceAvailable} value={value} set={setValue} send={send} busy={busy||loading} streaming={streaming} stop={()=>controller.current?.abort()}/>
      </section>
      {!mobile&&<aside>{ticket}</aside>}
      <span className="sr-only" role="status">{editing?'Updating ticket':restoring?'Checking your ticket':receipt?'Order placed · '+rupees(receipt.total):count+' items · '+rupees(cart?.total??0)}{preview?' · Order review ready':''}</span>
      {mobile&&<button className="bar" aria-haspopup="dialog" aria-expanded={sheet} onClick={()=>setSheet(true)}><ReceiptText/>{preview?'Review order':receipt?'Placed':count?'Ticket · '+count+' '+(count===1?'item':'items'):'Kitchen ticket'}<span className="ml-auto">{editing?'Updating...':restoring?'Checking…':rupees(receipt?.total??preview?.total??cart?.total??0)}</span><ChevronUp/></button>}
    </main>
    {mobile&&<dialog ref={drawer} className="sheet" aria-label="Kitchen ticket" onClose={()=>setSheet(false)}>
      <button className="close" aria-label="Close ticket" onClick={()=>setSheet(false)}><X/></button>{ticket}</dialog>}
    {groups&&user&&profile&&pin&&!account&&<Groups pin={pin} budget={profile.budget} invite={invite}
      resumeRoom={invite?undefined:resumeRoom} remember={rememberRoom}
      clear={()=>setInvite('')} close={()=>{rememberRoom();openGroups(false)}}
      placed={o=>addMessage({kind:'order',id:o.order_id,total:o.total})}/>}
    <dialog ref={form} aria-labelledby="account-title" onClose={()=>setAccount(false)}>
      <button className="close" aria-label="Close profile" onClick={()=>setAccount(false)}><X/></button>
      {account&&<Account key={user?.id??'guest'} user={user} profile={profile} pin={pin} reload={load}/>}
    </dialog>
  </div>
}
