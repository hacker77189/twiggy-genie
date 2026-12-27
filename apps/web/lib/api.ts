import {tools, type Profile, type ToolName} from '@twiggy/contracts'
export type {Profile}
type Result<K extends ToolName>=ReturnType<(typeof tools)[K]['output']['parse']>
export type Cart=Result<'view_cart'>
export type Menu=Result<'get_menu'>
export type Dish=Menu['dishes'][number]
export type Order=Result<'track_order'>
export type Preview=Omit<Result<'preview_order'>,'confirmation_id'> & {second?:boolean}
export type Pin={id:string,city:Profile['city'],address:string,lat:number,lng:number}
export type User={id:string,name:string,email:string}
export type Suggestion={dish:Dish,quantity:number,restaurant:string,constraints:Cart['constraints'],version:number,can_add:boolean}
export type Trace={elapsed_ms?:number,name:string,input:Record<string,unknown>,ok?:boolean,output?:Record<string,unknown>}
export type Message=
  | {kind:'user'|'text'|'ask'|'error'|'blocked',text:string,localized?:string,language?:string,replies?:string[]}
  | {kind:'trace',trace:Trace}
  | {kind:'dish',item:Suggestion}
  | {kind:'closed',name:string,hours:string}
  | {kind:'order',id:string,total:number}
export class Failure extends Error{
  status:number
  constructor(status:number,message:string){super(message);this.status=status}
}
export async function api<T>(path:string,body?:object,method=body?'POST':'GET',room?:string):Promise<T>{
  const r=await fetch('/api/'+path,{method,cache:'no-store',headers:{...(body?{'Content-Type':'application/json'}:{}),...(room?{'X-Twiggy-Group':room}:{})},
    body:body?JSON.stringify(body):undefined})
  const data=await r.json().catch(()=>null)
  if(!r.ok) throw new Failure(r.status,data?.error?.message||data?.message||(
    r.status===401?'Sign in again to continue.':r.status===409?'Your cart changed. Review the ticket and try again.':
    r.status===429?'Too many requests. Wait a minute and retry.':'Unable to save that change. Check your details and try again.'))
  return data as T
}
export const getCart=async()=>{const {id,...cart}=await api<Cart&{id:string}>('cart');return tools.view_cart.output.parse(cart)}
export const label=(s:string)=>s.replaceAll('_',' ')
export const diets={veg:'Vegetarian',nonveg:'Non-vegetarian',eggetarian:'Eggetarian',jain:'Jain'}
export const reasons:Record<string,string>={
  ALLERGEN_CONFLICT:'An allergen conflicts with your exclusions.',DIET_CONFLICT:'This doesn’t fit your diet.',
  SPICE_CONFLICT:'The spice level is outside your range.',RESTAURANT_CLOSED:'The kitchen is closed.',
  ETA_EXCEEDED:'Delivery would miss your deadline.',OVER_BUDGET:'This would exceed your budget.',
  CITY_MISMATCH:'That kitchen is outside your delivery city.',ADDRESS_REQUIRED:'Check your delivery address and pin.',
  RESTAURANT_CONFLICT:'Your current items are from another restaurant.',NO_MATCH:'I couldn’t find that in your city.'
}
