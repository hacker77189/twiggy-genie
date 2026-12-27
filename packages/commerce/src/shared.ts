import {fail,tighten,type Profile} from './policy.ts'
import {plan,quote,type Basket,type Edit} from './cart.ts'
import type {Listing} from './catalogue.ts'

export function combined(host:Profile,members:Pick<Profile,'diet'|'allergens'>[]){
  let limits={diet:host.diet,allergens:host.allergens}
  for(const member of members){
    const rules=tighten(limits,{diet:member.diet,allergens:member.allergens})
    limits={diet:rules.diet!,allergens:rules.allergens??[]}
  }
  return {...host,...limits}
}

// Apply the command to the actor's slice and validate the recombined basket before persistence.
export function sharedEdit(profile:Profile,basket:Basket,mine:Map<string,number>,input:Edit,target?:Listing){
  const slice={...basket,lines:basket.lines.flatMap(l=>{
    const quantity=mine.get(l.dish.id)
    return quantity?[{dish:l.dish,quantity}]:[]
  })}
  const own=plan(profile,slice,input,target)
  const lines=new Map(own.lines.map(l=>[l.dish.id,{...l}]))
  for(const line of basket.lines){
    const id=line.dish.id
    const other=line.quantity-(mine.get(id)??0)
    const quantity=other+(lines.get(id)?.quantity??0)
    if(quantity>2147483647) fail('INVALID_INPUT')
    if(quantity>0) lines.set(id,{dish:line.dish,quantity})
  }
  const full={...basket,version:own.version,rules:own.lines.length?own.rules:basket.rules,
    lines:[...lines.values()].sort((a,b)=>a.dish.id.localeCompare(b.dish.id))}
  if(!full.lines.length)full.rules={}
  const problem=quote(profile,full).reasons[0]
  if(problem&&input.operation!=='remove')fail(problem)
  return {full,own:{...own,restaurant:basket.restaurant,rules:full.rules}}
}
