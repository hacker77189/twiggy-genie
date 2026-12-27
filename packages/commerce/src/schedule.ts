const stages=['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'] as const
const offsets=[0,10,25,55,90] as const

// All offsets are relative to the persisted next deadline, never the wake-up time.
export function schedule(status:string,lagMs:number|null) {
  const index=stages.findIndex(s=>s===status)
  const events:{status:string,seconds:number}[]=[]
  if (lagMs===null || index<0 || index>=stages.length-1) return {events,next:null}
  const base=offsets[index+1]!
  for(let i=index+1;i<stages.length;i++) {
    const seconds=offsets[i]!-base
    if(seconds*1000>lagMs) return {events,next:seconds}
    events.push({status:stages[i]!,seconds})
  }
  return {events,next:null}
}
