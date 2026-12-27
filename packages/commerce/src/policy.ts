import { toPaise, type allergens, type cities, type diets, type vegTypes } from '../../contracts/src/constants.ts'

type Diet = typeof diets[number]
type Allergen = typeof allergens[number]
type City = typeof cities[number]
type Point = {lat:number, lng:number}
export type Restaurant = Point & {
  id:string, name:string, city:City, cuisine:string, rating:number,
  is_open:boolean, price_band:number, open_hours:string
}
export type Dish = {
  id:string, restaurant_id:string, name:string, veg_type:typeof vegTypes[number],
  jain_friendly:boolean, spice_level:number, allergens:Allergen[],
  price:number, prep_minutes:number, rating:number
}
export type Profile = {
  city:City, diet:Diet, allergens:Allergen[], budget:number,
  pin:(Point & {estimated:boolean}) | null
}
export type Rules = {
  diet?:Diet, allergens?:Allergen[], max_total?:number, max_eta_minutes?:number,
  spice_min?:number, spice_max?:number, address_id?:string
}
export type Filters = Rules & {
  rank?:'relevance'|'cheapest'|'fastest'|'rating'
  query?:string, cuisine?:string, city?:City, cursor?:string, min_rating?:number,
  veg_only?:boolean, max_price?:number, quantity?:number
}

export const errors = {
  INVALID_CONFIRMATION:'Request a new preview and confirm the displayed cart.',
  PREVIEW_EXPIRED:'This confirmation has expired. Preview your cart again.',
  ALREADY_PLACED:'This preview has already been used.',
  ORDER_NOT_FOUND:'No matching order was found.',
  CANNOT_CANCEL:'This order is no longer cancellable.',
  EMPTY_CART:'Add an eligible dish before requesting a preview.',
  FORBIDDEN:'Authentication required.',
  INVALID_INPUT:'Check the request fields.',
  PROFILE_REQUIRED:'Complete your profile first.',
  NOT_FOUND:'The requested item could not be found.',
  RESTAURANT_CLOSED:'This restaurant is closed.',
  CITY_MISMATCH:'This restaurant is outside your delivery city.',
  DIET_CONFLICT:'This dish conflicts with your diet.',
  ALLERGEN_CONFLICT:'This dish contains an excluded allergen.',
  SPICE_CONFLICT:'The spice level is outside your requested range.',
  OVER_BUDGET:'The total exceeds your active budget.',
  ETA_EXCEEDED:'This order would exceed your delivery deadline.',
  ADDRESS_REQUIRED:'Select one delivery address in your city.',
  RESTAURANT_CONFLICT:'Empty your cart before changing restaurants.',
  CART_CHANGED:'Your cart changed. Review the latest cart before editing.',
  CONFLICT:'The request conflicts with an earlier change.'
} as const
export type Code = keyof typeof errors
export class CommerceError extends Error {
  readonly code:Code
  constructor(code:Code) {
    super(errors[code])
    this.code=code
  }
}
export function fail(code:Code):never { throw new CommerceError(code) }

const dietOrder: Diet[] = ['jain','veg','eggetarian','nonveg']
export function tighten(a:Rules,b:Rules): Rules {
  const out:Rules = {}
  const diet = dietOrder.find(d=>a.diet===d || b.diet===d)
  if (diet) out.diet=diet
  const exclusions = new Set([...(a.allergens??[]),...(b.allergens??[])])
  if (exclusions.size) out.allergens=[...exclusions].sort()
  for (const k of ['max_total','max_eta_minutes','spice_max'] as const) {
    const cap = Math.min(a[k]??Infinity,b[k]??Infinity)
    if (Number.isFinite(cap)) out[k]=cap
  }
  if (a.spice_min!==undefined || b.spice_min!==undefined)
    out.spice_min=Math.max(a.spice_min??0,b.spice_min??0)
  if ((out.spice_min??0)>(out.spice_max??5)) fail('SPICE_CONFLICT')
  const address=b.address_id??a.address_id
  if (address) out.address_id=address
  return out
}

export function allowed(d:Dish,diet:Diet) {
  switch(diet) {
    case 'jain': return d.veg_type==='veg' && d.jain_friendly
    case 'veg': return d.veg_type==='veg'
    case 'eggetarian': return d.veg_type==='veg' || d.veg_type==='egg'
    case 'nonveg': return true
    default: return false
  }
}

export function delivery(r:Point, pin:Profile['pin'], prep:number) {
  if (!pin) return null
  const rad = Math.PI/180
  const h=Math.sin((pin.lat-r.lat)*rad/2)**2+
    Math.cos(r.lat*rad)*Math.cos(pin.lat*rad)*Math.sin((pin.lng-r.lng)*rad/2)**2
  const km=12742*Math.asin(Math.sqrt(Math.min(1,h)))
  const travel=Math.ceil(km*3)
  return {distance_km:Math.round(km*1000)/1000, travel_minutes:travel, prep_minutes:prep,
    eta_minutes:travel+prep, estimated_location:pin.estimated}
}

export function violations(p:Profile,r:Restaurant,d:Dish,rules:Rules,total:number,prep:number):Code[] {
  const reasons:Code[]=[]
  if (r.city!==p.city) reasons.push('CITY_MISMATCH')
  if (!r.is_open) reasons.push('RESTAURANT_CLOSED')
  if (!allowed(d,p.diet) || (rules.diet && !allowed(d,rules.diet))) reasons.push('DIET_CONFLICT')
  if (d.allergens.some(a=>p.allergens.includes(a)||rules.allergens?.includes(a)))
    reasons.push('ALLERGEN_CONFLICT')
  if (d.spice_level<(rules.spice_min??0) || d.spice_level>(rules.spice_max??5)) reasons.push('SPICE_CONFLICT')
  if (!Number.isSafeInteger(total) || total>toPaise(Math.min(p.budget,rules.max_total??Infinity)))
    reasons.push('OVER_BUDGET')
  if (rules.max_eta_minutes!=null) {
    const eta=delivery(r,p.pin,prep)
    if (!eta) reasons.push('ADDRESS_REQUIRED')
    else if (eta.eta_minutes>rules.max_eta_minutes) reasons.push('ETA_EXCEEDED')
  }
  return reasons
}
