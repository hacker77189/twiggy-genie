import {useEffect,useRef,useState} from 'react'
import {Check,Copy,Minus,Plus,Users,X} from 'lucide-react'
import {api,Failure,type Cart,type Menu,type Order,type Preview,type Pin,reasons} from '../lib/api'
import {remaining,rupees} from '../lib/wire'
import {Mark} from './ticket'

type Room={id:string,restaurant_id:string,name:string,role:'host'|'member'}
type Info={version:number,members:{key:string,role:string,me:boolean}[],
  items:{dish_id:string,quantity:number,key:string}[],invites:{id:string,expires_at:string}[]}
type Snapshot={info:Info,cart:Cart,menu:Menu}
type Approval=Preview&{version:number,confirmation_id:string,additional_confirmation_id?:string}
type Props={pin:Pin,budget:number,invite:string,clear:()=>void,close:()=>void,placed:(order:Order)=>void}

export function Groups({pin,budget,invite,clear,close,placed,resumeRoom,remember}:Props&{
  resumeRoom:string|undefined,remember:(id?:string)=>void
}){
  const [list,setList]=useState<Room[]>([])
  const [room,select]=useState<Room>()
  const [restaurants,setRestaurants]=useState<{id:string,name:string}[]>([])
  const [term,query]=useState('')
  const [data,set]=useState<Snapshot>()
  const [approval,review]=useState<Approval>()
  const [link,share]=useState<{url:string,id:string}>()
  const [copied,copy]=useState(false)
  const [busy,wait]=useState(false)
  const [error,warn]=useState('')
  const [now,tick]=useState(Date.now)
  const dialog=useRef<HTMLDialogElement>(null)
  const seq=useRef(0)
  const working=useRef(false)
  const host=room?.role==='host'
  const time=approval?remaining(approval.expires_at,now):''
  const base='groups/'+room?.id
  function reset(){
    seq.current++;remember();select(undefined);set(undefined);review(undefined);share(undefined);warn('')
  }
  async function lobby(id?:string){
    const rooms=await api<Room[]>('groups')
    setList(rooms)
    if(id)select(rooms.find(r=>r.id===id))
  }
  async function browse(search:string){
    const result=await api<{restaurants:{id:string,name:string}[]}>('groups/restaurants?query='+encodeURIComponent(search))
    setRestaurants(result.restaurants)
  }
  async function sync(){
    if(!room)return
    const n=++seq.current
    const [info,cart,menu]=await Promise.all([api<Info>(base),api<Cart>('cart',undefined,'GET',room.id),
      api<Menu>('restaurants/'+room.restaurant_id+'/menu',undefined,'GET',room.id)])
    if(n!==seq.current||cart.version!==info.version)return
    set({info,cart,menu})
    review(old=>old?.version===cart.version?old:undefined)
    share(old=>info.invites.some(i=>i.id===old?.id)?old:undefined)
  }
  async function run(action:()=>Promise<void>){
    if(working.current)return
    working.current=true;wait(true);warn('');seq.current++
    try{await action()}
    catch(e){
      review(undefined)
      warn(e instanceof Failure?e.message:'Connection interrupted. Reopen the group to check changes.')
      if(room)await sync().catch(()=>set(undefined))
    }finally{working.current=false;wait(false)}
  }
  useEffect(()=>{dialog.current?.showModal()},[])
  useEffect(()=>{
    if(!room){
      let active=true
      // Revalidate membership before restoring a room. Never store invitations or approvals.
      void api<Room[]>('groups').then(rooms=>{
        if(!active)return
        setList(rooms)
        const saved=rooms.find(r=>r.id===resumeRoom)
        if(saved){select(saved);return}
        if(resumeRoom){remember();warn('This group has closed or you no longer have access.')}
        return browse('')
      }).catch(()=>{if(active)warn('Could not load your groups. Please reopen.')})
      return ()=>{active=false}
    }
    remember(room.id)
    let alive=true,polling=false
    async function poll(){
      if(working.current||polling||document.hidden)return
      polling=true
      try{await sync()}catch(e){
        if(alive&&e instanceof Failure&&e.status===404){
          reset();warn('This group has closed or you no longer have access.')
        }else if(alive)warn('Could not refresh this ticket. Retrying…')
      }finally{polling=false}
    }
    void poll()
    const timer=setInterval(poll,5000)
    document.addEventListener('visibilitychange',poll)
    window.addEventListener('focus',poll)
    return ()=>{
      alive=false;clearInterval(timer);seq.current++
      document.removeEventListener('visibilitychange',poll)
      window.removeEventListener('focus',poll)
    }
  },[room])
  useEffect(()=>{
    if(!approval)return
    const timer=setInterval(()=>tick(Date.now()),500)
    return ()=>clearInterval(timer)
  },[approval])
  const mine=data?.info.members.find(m=>m.me)
  const names=new Map(data?.info.members.map((m,i):[string,string]=>[m.key,m.me?'You':m.role==='host'?'Host':'Guest '+i]))
  function edit(id:string,quantity:number,add=false){
    if(!room||!data)return
    void run(async()=>{
      review(undefined)
      await api('cart/items',{dish_id:id,quantity:quantity||1,operation:add?'add':quantity?'set':'remove',
        expected_version:data.cart.version,request_id:crypto.randomUUID()},'POST',room.id)
      await sync()
    })
  }
  async function checkout(){
    if(!host||!data||!room)return
    if(!approval||!time){
      const p=await api<Approval>('orders/preview',{expected_version:data.cart.version},'POST',room.id)
      if(p.total!==data.cart.total || p.items.length!==data.cart.lines.length || p.items.some((item,i)=>{
        const line=data.cart.lines[i]
        return !line||line.dish_id!==item.dish_id||line.quantity!==item.quantity||line.name!==item.name||line.unit_price!==item.unit_price
      }))throw new Failure(409,'The menu changed. Review your updated ticket.')
      tick(Date.now());review({...p,version:data.cart.version})
      return
    }
    if(!remaining(approval.expires_at,Date.now()))return
    const result=await api<Order|{additional_confirmation_id:string}>('orders',{
      confirmation_id:approval.confirmation_id,additional_confirmation_id:approval.additional_confirmation_id,
      request_id:crypto.randomUUID()},'POST',room.id)
    if('additional_confirmation_id' in result)review({...approval,second:true,additional_confirmation_id:result.additional_confirmation_id})
    else{placed(result);close()}
  }
  return <dialog ref={dialog} className="groups" aria-label="Group order" onCancel={e=>{e.preventDefault();if(!busy)close()}}>
    <button className="close" disabled={busy} aria-label="Close group" onClick={close}><X/></button>
    <h2><Users/> {room?.name??'Group order'}</h2>
    {error&&<p role="alert" className="danger">{error}</p>}
    {!room?<>{invite&&<section className="invite">
      <h3>Join a shared ticket?</h3><p>Your dietary restrictions will apply to everyone. Only the host can place the order.</p>
      <button className="primary" disabled={busy} onClick={()=>run(async()=>{
        const joined=await api<{id:string}>('groups/join',{token:invite})
        clear();await lobby(joined.id)
      })}>Join group</button><button onClick={clear}>Dismiss</button></section>}
      {!!list.length&&<><h3>Your open tickets</h3>{list.map(r=><button key={r.id} className="outline" onClick={()=>select(r)}>{r.name} · {r.role}</button>)}</>}
      <h3>Start a group</h3><p>Pick one kitchen in {pin.city}. Your personal cart stays separate.</p>
      <form className="flex gap-2" onSubmit={e=>{e.preventDefault();void run(()=>browse(term))}}>
        <input aria-label="Find kitchen" placeholder="Kitchen name or ID" value={term} onChange={e=>query(e.target.value)}/>
        <button className="outline" disabled={busy}>Search</button>
      </form>
      {restaurants.map(r=><div className="pair" key={r.id}>{r.name}
        <button disabled={busy} onClick={()=>run(async()=>{
          const group=await api<{id:string}>('groups',{restaurant_id:r.id})
          await lobby(group.id)
        })}>Start group</button></div>)}
    </>:<>
      <button disabled={busy} onClick={reset}>Back to groups</button>
      {!data?<p role="status">Opening ticket…</p>:<>
        <p>{host?'You host this order. It uses your address and budget.':'The host checks out. Edit only your portions.'}</p>
        <details open><summary>{data.info.members.length} on this ticket</summary>
          {data.info.members.map(m=><div key={m.key} className="pair">{names.get(m.key)}
            {m.role==='member'&&(m.me||host)&&<button disabled={busy} onClick={()=>run(async()=>{
              await api(base+'/members/'+m.key,undefined,'DELETE')
              if(m.me)reset();else await sync()
            })}>{m.me?'Leave group':'Remove guest'}</button>}</div>)}
          {host&&<><button className="outline" disabled={busy} onClick={()=>run(async()=>{
            const result=await api<{id:string,token:string}>(base+'/invites',{})
            copy(false);share({id:result.id,url:location.origin+'/#join='+result.token});await sync()
          })}>Invite a friend</button>
          {link&&<div className="invite"><p>Single use · Expires in 15 minutes</p>
            <input readOnly aria-label="Invite link" value={link.url} onFocus={e=>e.target.select()}/>
            <button onClick={()=>navigator.clipboard.writeText(link.url).then(()=>copy(true),()=>warn('Select and copy the link above.'))}>{copied?<Check/>:<Copy/>}{copied?'Copied':'Copy link'}</button></div>}
          {data.info.invites.map(i=><div className="pair" key={i.id}>Expires {new Date(i.expires_at).toLocaleTimeString('en-IN')}
            <button disabled={busy} onClick={()=>run(async()=>{await api(base+'/invites/'+i.id,undefined,'DELETE');await sync()})}>Revoke link</button></div>)}</>}
        </details>
        <section className="sharedTicket" aria-live="polite">
          <h3>Shared ticket</h3>
          {!data.cart.lines.length&&<p>Choose a dish below to get started.</p>}
          {data.cart.lines.map(l=>{
            const items=data.info.items.filter(i=>i.dish_id===l.dish_id)
            const own=items.find(i=>i.key===mine?.key)
            return <div key={l.dish_id}><div className="pair"><b>{l.quantity} × {l.name}</b>{rupees(l.quantity*l.unit_price)}</div>
              <small>{items.map(i=>names.get(i.key)+' × '+i.quantity).join(' · ')}</small>
              {own&&<div className="stepper"><button disabled={busy} aria-label={'Decrease my '+l.name} onClick={()=>edit(l.dish_id,own.quantity-1)}><Minus/></button>{own.quantity}
                <button disabled={busy} aria-label={'Increase my '+l.name} onClick={()=>edit(l.dish_id,own.quantity+1)}><Plus/></button></div>}
            </div>
          })}
          <div className="pair total"><span>Total</span>{rupees(data.cart.total)}</div>
          {host&&<p>Budget {rupees(budget)} · {pin.address}</p>}
          {data.cart.reasons.map(r=><p key={r} className="danger">{reasons[r]??'Review the ticket before ordering.'}</p>)}
          {host&&data.cart.lines.length>0&&<>
            {approval&&<div className="confirm"><h3>{approval.second?'Second confirmation required':'Confirm the shared ticket'}</h3>
              <p>{approval.delivery_summary} · {time||'Expired'}</p></div>}
            <button disabled={busy||!data.cart.checkout_eligible} className="primary" onClick={()=>run(checkout)}>
              {!approval?'Review group order':!time?'Refresh preview':(approval.second?'Confirm again · ':'Place group order · ')+rupees(approval.total)}</button>
            {approval&&<button onClick={()=>review(undefined)}>Change items</button>}
          </>}
        </section>
        <h3>Kitchen menu</h3>
        {data.menu.dishes.map(d=><div className="pair" key={d.id} data-dish-id={d.id}><div><Mark dish={d}/> {d.name} · {rupees(d.price)}
          <small className="block">{d.allergens.length?'Contains '+d.allergens.join(', '):'No listed allergens'}</small></div>
          <button className="outline" disabled={busy||!d.eligible} onClick={()=>edit(d.id,1,true)}>{d.eligible?'Add':'Blocked'}</button></div>)}
      </>}
    </>}
  </dialog>
}
