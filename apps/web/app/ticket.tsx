import {useState,useEffect,useRef} from 'react'
import {Clock3,MapPin,Minus,Plus,Trash2,ReceiptText,ShieldCheck,Check,Timer} from 'lucide-react'
import {type Cart,type Menu,type Pin,type Preview,type Dish,label,reasons} from '../lib/api'
import {remaining,rupees} from '../lib/wire'

export function Mark({dish}:{dish?:Dish}){
  if(!dish)return null
  const veg=dish.veg_type==='veg'
  const name=veg?'Vegetarian':dish.veg_type==='egg'?'Contains egg':'Non-vegetarian'
  return <span className={'mark '+(veg?'veg':'meat')} role="img" title={name} aria-label={name}>{veg?'●':'▲'}</span>
}
function Total({value}:{value:number}){
  const previous=useRef(value)
  const [sum,setSum]=useState(value)
  useEffect(()=>{
    const old=previous.current
    previous.current=value
    if(old===value||matchMedia('(prefers-reduced-motion: reduce)').matches){setSum(value);return}
    const start=performance.now()
    let frame=0
    function step(t:number){
      const p=Math.min(1,(t-start)/200)
      setSum(p===1?value:Math.round(old+(value-old)*p))
      if(p<1)frame=requestAnimationFrame(step)
    }
    frame=requestAnimationFrame(step)
    return ()=>cancelAnimationFrame(frame)
  },[value])
  return <span aria-hidden="true">{rupees(sum)}</span>
}
type Props={cart:Cart|null,menu?:Menu,budget?:number,pin?:Pin,preview?:Preview,busy:boolean,receipt?:{total:number,review?:Preview},
  change:(id:string,quantity:number)=>void,send:(s:string)=>void,edit:()=>void}
export function Ticket({cart,menu,budget,pin,preview,busy,editing,receipt,change,send,edit}:Props&{editing:boolean}){
  const [now,setNow]=useState(Date.now)
  useEffect(()=>{
    if(!preview)return
    setNow(Date.now())
    const timer=setInterval(()=>setNow(Date.now()),500)
    return ()=>clearInterval(timer)
  },[preview])
  const left=preview?remaining(preview.expires_at,now):''
  const total=receipt?.total??preview?.total??cart?.total??0
  const lines=receipt?receipt.review?.items??[]:preview?.items??cart?.lines??[]
  const count=lines.reduce((n,l)=>n+l.quantity,0)
  const cap=Math.min(budget??Infinity,cart?.constraints.max_total??Infinity)
  const venue=menu?.restaurant
  return <article className="ticket" aria-label="Kitchen ticket">
    <div className="ticketHead"><ReceiptText aria-hidden="true"/><h2>Kitchen ticket</h2>
      <span>{editing?'Updating…':receipt?'Receipt':preview?.second?'Final check':preview?'Review':count?'In progress':'Open'}</span>
    </div>
    <div className="rule perforation"/>
    {receipt&&<div className="stamp"><Check/>Placed</div>}
    {!lines.length?<div className="blank">
      <svg width="88" height="76" viewBox="0 0 88 76" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M16 52h55M22 47a22 22 0 0 1 44 0H22Zm18-22a4 4 0 1 1 8 0M13 57h62l-8 6H21ZM9 32l6 3m64-3-6 3M18 19l5 6m48-6-5 6M31 40q2-6 8-8"/>
      </svg>
      <h3>{receipt?'Your order is in':'Your ticket is empty'}</h3>
      <p>{receipt?'Follow the updates in chat.':'Add a dish in chat to see it here.'}</p></div>:<>
      <h3>{venue?.name??cart?.restaurant_id}</h3>
      {!receipt&&<div className="meta"><Clock3/>{cart?.eta_minutes!=null?cart.eta_minutes+' min delivery':'ETA unavailable'}</div>}
      {!receipt&&venue&&!venue.is_open&&<p className="danger">Closed · Hours {venue.open_hours}</p>}
      {lines.map(l=><div className="line" key={l.dish_id}>
        <div className="flex items-start gap-2"><Mark dish={menu?.dishes.find(d=>d.id===l.dish_id)}/><strong className="grow">{l.name}</strong><b>{rupees(l.unit_price*l.quantity)}</b></div>
        {receipt?<small>{l.quantity} × {rupees(l.unit_price)}</small>:<div className="flex gap-3 items-center"><div className="stepper">
          <button disabled={busy} aria-label={(l.quantity===1?'Remove ':'Decrease ')+l.name} onClick={()=>change(l.dish_id,l.quantity-1)}>{l.quantity===1?<Trash2/>:<Minus/>}</button>
          <b>{l.quantity}</b><button disabled={busy} aria-label={'Increase '+l.name} onClick={()=>change(l.dish_id,l.quantity+1)}><Plus/></button>
        </div><small>{rupees(l.unit_price)} each</small></div>}
      </div>)}
    </>}
    <div className="rule perforation"/>
    <div className="pair"><span>{count?count+(count===1?' item':' items'):'Items'}</span><span>{rupees(total)}</span></div>
    <div className="pair"><span>Delivery &amp; taxes</span><span>₹0</span></div>
    <div className="pair total"><span>Total</span><Total value={total}/><span className="sr-only">{rupees(total)}</span></div>
    {!receipt&&Number.isFinite(cap)&&<div className="budget">
      <p className={cap<total?'danger':'positive'}>{rupees(Math.abs(cap-total))} {cap<total?'over budget':'left of '+rupees(cap)}</p>
      {cap>0&&<progress aria-label="Budget used" max={cap} value={Math.min(cap,total)}/>}
    </div>}
    {cart?.reasons.map(reason=><p key={reason} className="danger">{reasons[reason]??label(reason)}</p>)}
    {!receipt&&lines.length>0&&<><div className="rule"/>
      <p className="meta"><MapPin/>{preview?.delivery_summary??pin?.address??'Set a delivery address'}</p>
      {preview&&<section className="confirm">
        <h3>{preview.second?'One last confirmation':'Review your order'}</h3>
        {preview.second&&<p>Orders above ₹2,000 need a second yes. Confirm {rupees(total)} for these items.</p>}
        <p className={left?'meta':'meta danger'}><Timer/>{left?'Confirm within '+left:'Preview expired'}</p>
      </section>}
      {preview?<><button className="primary w-full mt-3" disabled={busy||!left} onClick={()=>send('yes')}>
        {preview.second?'Confirm '+rupees(total):'Place order · '+rupees(total)}</button>
        {!left&&<button className="outline w-full mt-2" disabled={busy} onClick={()=>send('checkout')}>Refresh preview</button>}
        <button className="w-full" disabled={busy} onClick={edit}>Change items</button></>:
        <button className="primary w-full mt-4" disabled={busy||!cart?.checkout_eligible} onClick={()=>send('checkout')}>Review order</button>}
    </>}
    <div className="note"><ShieldCheck/>{receipt?'Follow delivery updates in chat.':preview?'Check the items and address before confirming.':'Nothing is placed without your yes.'}</div>
    <svg className="barcode" aria-hidden="true" viewBox="0 0 160 20" fill="none" stroke="currentColor">
      <path strokeWidth="3" d="M3 0v20m12-20v20m5-20v20m15-20v20m18-20v20m8-20v20m13-20v20m7-20v20m19-20v20m6-20v20m11-20v20m15-20v20m8-20v20m15-20v20"/>
      <path d="M8 0v20m3-20v20m14-20v20m5-20v20m10-20v20m4-20v20m3-20v20m10-20v20m9-20v20m3-20v20m18-20v20m4-20v20m3-20v20m17-20v20m11-20v20m4-20v20m10-20v20m10-20v20m4-20v20m9-20v20"/>
    </svg>
  </article>
}
