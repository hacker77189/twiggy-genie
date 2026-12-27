import { toPaise } from '../../contracts/src/constants.ts'
import { delivery, fail, tighten, violations, type Filters, type Profile, type Dish, type Restaurant } from './policy.ts'
import { totals, type Basket } from './cart.ts'

export type Listing={restaurant:Restaurant,dish:Dish}

// Project only public fields even when the caller supplied a raw seed record.
function publicRestaurant(r:Restaurant) {
  const {id,name,city,cuisine,lat,lng,rating,open_hours,is_open,price_band}=r
  return {id,name,city,cuisine,lat,lng,rating,open_hours,is_open,price_band}
}

// Cache only normalized catalogue labels. Never retain requests, eligibility or user data.
const labels=new Map<string,string>()
function label(name:string){
  const known=labels.get(name)
  if(known!==undefined)return known
  const value=normalize(name)
  if(labels.size>=8192)labels.clear()
  labels.set(name,value)
  return value
}
function normalize(name:string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g,' ').trim()
    .replace(/\bbir(?:i|y)yanis?\b|\bbiryanis\b/g,'biryani')
    .replace(/\bvegetarian\b/g,'veg')
    .replace(/\bgulab jamuns\b/g,'gulab jamun')
}
function relevance(q:string,r:Restaurant,d:Dish) {
  if (!q) return 1
  const dish=label(d.name)
  if (dish===q || label(d.id)===q) return 4
  if ((' '+dish+' ').includes(' '+q+' ')) return 3
  if ([r.id,r.name,r.cuisine].some(x=>(' '+label(x)+' ').includes(' '+q+' '))) return 2
  return 0
}
function inspect(p:Profile,b:Basket,rows:Listing[],f:Filters) {
  const rules=tighten(b.rules,f)
  const query=normalize(f.query??'')
  const cuisine=f.cuisine?normalize(f.cuisine):undefined
  const current=totals(b.lines)
  const existing=b.restaurant
    ? b.lines.flatMap(({dish})=>violations(p,b.restaurant!,dish,rules,current.amount,current.prep))
    : []
  const blocked=new Set<string>()
  const items=[]
  for (const {dish:d,restaurant:r} of rows) {
    if (cuisine!==undefined && label(r.cuisine)!==cuisine) continue
    if (r.rating<(f.min_rating??0)) continue
    const score=relevance(query,r,d)
    if (!score || (f.query && !query)) continue
    const amount=current.amount+toPaise(d.price)*(f.quantity??1)
    const prep=Math.max(d.prep_minutes,current.prep)
    const reasons:string[]=[...new Set([...existing,...violations(p,r,d,rules,amount,prep)])]
    if (rules.address_id && !p.pin && !reasons.includes('ADDRESS_REQUIRED')) reasons.push('ADDRESS_REQUIRED')
    if (f.veg_only && d.veg_type!=='veg' && !reasons.includes('DIET_CONFLICT')) reasons.push('DIET_CONFLICT')
    if (f.max_price!==undefined && d.price>f.max_price) reasons.push('PRICE_LIMIT')
    if (b.restaurant && b.restaurant.id!==r.id) reasons.push('RESTAURANT_CONFLICT')
    const estimate=delivery(r,p.pin,prep)
    for (const code of reasons) blocked.add(code)
    items.push({r,d,score,reasons,estimate})
  }
  // Rank before grouping and pagination so cheaper or faster matches aren't hidden.
  items.sort((a,b)=>(f.rank==='cheapest'?a.d.price-b.d.price:
    f.rank==='fastest'?(a.estimate?.eta_minutes??Infinity)-(b.estimate?.eta_minutes??Infinity):
    f.rank==='rating'?b.d.rating-a.d.rating:0) ||
    b.score-a.score || b.d.rating-a.d.rating || b.r.rating-a.r.rating ||
    (a.estimate?.eta_minutes??Infinity)-(b.estimate?.eta_minutes??Infinity) ||
    a.d.price-b.d.price || a.d.id.localeCompare(b.d.id))
  return {items,blocked}
}

export function menu(p:Profile,b:Basket,rows:Listing[],f:Filters) {
  const restaurant=rows[0]?.restaurant
  if (!restaurant || restaurant.city!==p.city) fail('NOT_FOUND')
  const {items}=inspect(p,b,rows,f)
  return {restaurant:publicRestaurant(restaurant),dishes:items.map(({d,reasons,estimate})=>({...d,eligible:!reasons.length,reasons,delivery:estimate}))}
}

export function search(p:Profile,b:Basket,rows:Listing[],f:Filters) {
  if (f.city && f.city!==p.city) fail('CITY_MISMATCH')
  const {items,blocked}=inspect(p,b,rows,f)
  const groups=new Map<string,typeof items>()
  for (const item of items) {
    if (item.reasons.length) continue
    const group=groups.get(item.r.id)??[]
    group.push(item)
    groups.set(item.r.id,group)
  }
  const start=f.cursor===undefined?0:Number(f.cursor)
  if (!Number.isSafeInteger(start)||start<0||start>groups.size||String(start)!==(f.cursor??'0')) fail('INVALID_INPUT')
  const pageSize=10
  const restaurants=[...groups.values()].slice(start,start+pageSize).map(group=>{
    const {r,estimate}=group[0]!
    return {...publicRestaurant(r),matches:group.slice(0,3).map(i=>i.d),match_count:group.length,
      delivery:estimate,eta_minutes:estimate?.eta_minutes??null}
  })
  return {restaurants,next_cursor:start+pageSize<groups.size?String(start+pageSize):null,
    reasons:groups.size?[]:blocked.size?[...blocked].sort():['NO_MATCH']}
}
