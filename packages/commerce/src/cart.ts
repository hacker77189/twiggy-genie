import { toPaise } from '../../contracts/src/constants.ts'
import { delivery, fail, tighten, violations, type Code, type Dish, type Profile, type Restaurant, type Rules } from './policy.ts'

export type Line = {dish:Dish,quantity:number}
export type Basket = {id:string,version:number,rules:Rules,lines:Line[],restaurant:Restaurant|null}
export type Edit = {
  dish_id:string, operation:'add'|'set'|'replace'|'remove', quantity:number,
  constraints?:Rules, expected_version?:number, replace_dish_id?:string, request_id?:string
}

export function totals(lines:Line[]) {
  return lines.reduce((s,l)=>({
    amount:s.amount+toPaise(l.dish.price)*l.quantity,
    prep:Math.max(s.prep,l.dish.prep_minutes)
  }),{amount:0,prep:0})
}

export function quote(p:Profile,cart:Basket) {
  const {amount,prep}=totals(cart.lines)
  const r=cart.restaurant
  // A group selects a restaurant before it has any dishes to prepare.
  const estimate=r && cart.lines.length>0 ? delivery(r,p.pin,prep) : null
  const reasons=new Set<Code>()
  for (const {dish} of cart.lines) {
    if (!r || dish.restaurant_id!==r.id) fail('RESTAURANT_CONFLICT')
    for (const code of violations(p,r,dish,cart.rules,amount,prep)) reasons.add(code)
  }
  if (cart.lines.length && !estimate) reasons.add('ADDRESS_REQUIRED')
  return {
    cart_id:cart.id, restaurant_id:r?.id??null, version:cart.version, constraints:cart.rules,
    lines:cart.lines.map(({dish,quantity})=>({dish_id:dish.id,name:dish.name,quantity,unit_price:dish.price})),
    total:amount/100,eta_minutes:estimate?.eta_minutes??null,delivery:estimate,
    requires_extra_confirmation:amount>200000, reasons:[...reasons],
    checkout_eligible:cart.lines.length>0 && reasons.size===0
  }
}

// Plan the complete new state before any SQL mutation. A removal may repair a stale cart in stages.
export function plan(p:Profile,cart:Basket,input:Edit,target?:{dish:Dish,restaurant:Restaurant}):Basket {
  if (input.expected_version!==undefined && input.expected_version!==cart.version) fail('CART_CHANGED')
  const {operation:op,dish_id:id}=input
  const lines=new Map(cart.lines.map(l=>[l.dish.id,l]))
  const next:Basket={...cart,version:cart.version+1}
  if (op==='remove') {
    if (!lines.delete(id)) fail('NOT_FOUND')
    if (!lines.size) {next.restaurant=null; next.rules={}}
    return {...next,lines:[...lines.values()]}
  }
  if (!target || target.dish.id!==id) fail('NOT_FOUND')
  if (cart.restaurant && cart.restaurant.id!==target.restaurant.id) fail('RESTAURANT_CONFLICT')
  if (op==='replace' && (!input.replace_dish_id || input.replace_dish_id===id ||
    !lines.delete(input.replace_dish_id))) fail('NOT_FOUND')
  if (op==='set' && !lines.has(id)) fail('NOT_FOUND')
  const quantity=input.quantity+(op==='set'?0:lines.get(id)?.quantity??0)
  if (!Number.isSafeInteger(quantity) || quantity<=0 || quantity>2147483647) fail('INVALID_INPUT')
  lines.set(id,{dish:target.dish,quantity})
  next.lines=[...lines.values()].sort((a,b)=>a.dish.id.localeCompare(b.dish.id))
  next.restaurant=target.restaurant
  next.rules=tighten(cart.rules,input.constraints??{})
  const problem=quote(p,next).reasons.find(c=>c!=='ADDRESS_REQUIRED' || next.rules.max_eta_minutes!=null || next.rules.address_id)
  if (problem) fail(problem)
  return next
}
