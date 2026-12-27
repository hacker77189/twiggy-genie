const currency=new Intl.NumberFormat('en-IN',{style:'currency',currency:'INR',minimumFractionDigits:0,maximumFractionDigits:2})
export const rupees=(n:number)=>currency.format(n)
export function remaining(expires:string,now:number){
  const seconds=Math.max(0,Math.ceil((Date.parse(expires)-now)/1000))
  return seconds?Math.floor(seconds/60)+':'+String(seconds%60).padStart(2,'0'):''
}
export async function stream(body:ReadableStream<Uint8Array>,receive:(name:string,payload:unknown)=>void){
  const reader=body.getReader()
  const decoder=new TextDecoder('utf-8',{fatal:true})
  let buffer=''
  try{
    for(;;){
      const {value,done}=await reader.read()
      buffer+=done?decoder.decode():decoder.decode(new Uint8Array(value),{stream:true})
      buffer=buffer.replaceAll('\r\n','\n')
      let index
      while((index=buffer.indexOf('\n\n'))>=0){
        const lines=buffer.slice(0,index).split('\n')
        buffer=buffer.slice(index+2)
        const name=lines.find(line=>line.startsWith('event:'))?.slice(6).trim()
        const data=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n')
        if(name&&data)receive(name,JSON.parse(data))
      }
      if(done) break
    }
    if(buffer.trim()) throw Error('The reply was interrupted. Check your ticket.')
  }finally{reader.releaseLock()}
}
