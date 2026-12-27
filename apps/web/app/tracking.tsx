import {useEffect,useState} from 'react'
import {Check,Clock3,PackageCheck} from 'lucide-react'
import {api,type Order} from '../lib/api'
import {rupees} from '../lib/wire'
const steps=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED']
const titles=['Placed','Accepted','Preparing','Out for delivery','Delivered']
export function Tracking({id,total}:{id:string,total:number}){
  const [order,set]=useState<Order>()
  const [error,report]=useState('')
  const [working,wait]=useState(false)
  const path='orders/'+id
  const done=order?.status==='DELIVERED'||order?.status==='CANCELLED'
  useEffect(()=>{
    if(done)return
    let live=true,poll:number|undefined
    let seq=0
    async function refresh(){
      const n=++seq
      try{
        const data=await api<Order>(path)
        if(live&&n===seq){set(data);report('')}
      }catch{if(live)report('Updates interrupted. Retrying…')}
    }
    void refresh()
    const source=typeof EventSource==='undefined'?null:new EventSource('/api/'+path+'/events')
    const fallback=()=>{source?.close();if(!poll)poll=window.setInterval(refresh,5000)}
    if(source){
      for(const event of ['order.status','reset','terminal'])source.addEventListener(event,refresh)
      source.onerror=fallback
    }else fallback()
    return ()=>{live=false;source?.close();clearInterval(poll)}
  },[path,done])
  async function cancel(){
    if(!window.confirm('Cancel this order for '+rupees(total)+'?'))return
    wait(true)
    try{await api(path+'/cancel',{request_id:crypto.randomUUID()});set(await api<Order>(path))}
    catch{report('Couldn’t cancel. Check the latest status.')}
    finally{wait(false)}
  }
  return <section className="tracking" aria-live="polite"><h3 className="flex items-center gap-2"><PackageCheck/>Order · {rupees(total)}</h3>
    <small>#{id.slice(0,8)} · Accelerated simulation</small>
    <ol>{(order?.status==='CANCELLED'?order.timeline.map(t=>t.status):steps).map((s,i)=>{
      const entry=order?.timeline.find(e=>e.status===s)
      return <li key={s} className={entry?'complete':''}>{entry?<Check/>:<Clock3/>}
        {s==='CANCELLED'?'Cancelled':titles[i]}{entry&&<time>{new Date(entry.at).toLocaleTimeString('en-IN')}</time>}</li>
    })}</ol>
    {error&&<p role="alert">{error}</p>}
    {order&&['PLACED','ACCEPTED'].includes(order.status)&&<button className="outline danger" disabled={working} onClick={cancel}>Cancel order</button>}
  </section>
}
