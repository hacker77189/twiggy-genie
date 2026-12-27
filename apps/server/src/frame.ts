// PostgreSQL jsonb can reorder nested object keys. Preserve array and event order.
export function encodeFrame(event:string,data:Record<string,unknown>) {
  const json=JSON.stringify(data,(_key,value:unknown)=>{
    if(!value || typeof value!=='object' || Array.isArray(value)) return value
    const object=value as Record<string,unknown>
    return Object.fromEntries(Object.keys(object).sort().map(key=>[key,object[key]]))
  })
  return 'event: '+event+'\ndata: '+json+'\n\n'
}
