import type {ToolInput} from '@twiggy/contracts'
type Limits=NonNullable<ToolInput<'preview_order'>['constraints']>
const allergies=[
  ['peanut','peanuts?|groundnuts?|moongfali'],['tree_nut','tree[ _-]?nuts?|almonds?|cashews?|walnuts?|pistachios?'],
  ['dairy','dairy|milk|lactose'],['egg','eggs?'],['soy','soy|soya'],['gluten','gluten|wheat'],['shellfish','shellfish|shrimp|prawns?']
] as const
const counts:Record<string,number>={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,do:2}
const count='(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)'
// Use the full name as a catalogue query. A cuisine and serving count are optional.
const servingCount=new RegExp('^'+count+' (?:portions? of |plates? of )?')
const partySize=new RegExp(' for '+count+'(?: people| persons)?$')
function namedOrder(s:string){
  const command=/^(?:please )?(?:order(?: me)?|add|get me|i want(?: to order)?|i would like(?: to order)?|bring me|send me) /
  const explicit=command.test(s)||/ (?:order|add)$/.test(s)
  let name=s.replace(command,'').replace(/ (?:order|add|please)$/,'').replace(/ to (?:my |the )?cart$/,'')
    .replace(/ for the office$/,'')
    .replace(/(?:,? (?:under|below|up to|within|at most) (?:₹\s*|rs\.? |inr )?\d+(?:\.\d{1,2})?(?: minutes?| mins?)?|,? (?:without|no|avoid) (?:dairy|peanuts?|soy|gluten|eggs?|shellfish|tree nuts?))+$/,'')
  const counted=servingCount.test(name)||partySize.test(name)
  if(!explicit&&!counted)return
  if(counted&&(!quantity(s)||(servingCount.test(name)&&partySize.test(name))))return
  name=name.replace(servingCount,'').replace(partySize,'').replace(/^(?:a|an|the) /,'')
    .replace(/^(?:(?:vegetarian|jain|eggetarian|spicy|mild) )+/,'')
  if(/^d\d{4}$/.test(name))return {query:name.toUpperCase()}
  if(!/^[a-z]+(?:[ -][a-z]+){0,7}$/.test(name))return
  if(/\b(?:it|this|that|them|anything|something|whatever|some|nice|food|meal|lunch|breakfast|dinner|desserts?|from|for|without|no|avoid|allergic|allergy|free|under|over|less|more|order|add|cart|category|cuisine|dishes|status|usual|again|same|one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(name))return
  if(localQuery(name).cuisine)return
  return {query:name}
}
export function previewRequest(s:string){
  if(/[?]/.test(s)||/\b(?:show|find|options?|recommend|suggest|browse|which|what|list|search|or|and|but|not|only|except|if|can|could|price|cost|menu|available)\b/.test(s))return
  const named=namedOrder(s)
  if(named)return named
  // A constrained meal request can produce a reversible ticket. A bare meal stays ambiguous.
  const meal=s.match(/^(?:(?:get me|order|i want) )?(?:a )?(?:light )?(?:(?:vegetarian|jain|eggetarian) )?(breakfast|lunch|dinner|food|dessert)(?:,? (?:without (?:dairy|peanuts?|soy|gluten|eggs?|shellfish|tree nuts?)|(?:gluten|peanut|dairy|soy)[ -]free))?(?: (?:under|below|up to) (?:₹|rs\.? )?\d+(?:\.\d{1,2})?)?$/)
  if(meal&&Object.keys(restrictions(s)).length)return {cuisine:meal[1]==='dessert'?'Desserts':undefined}
}
export const clean=(s:string)=>s.trim().toLowerCase().replace(/[.!?]+$/g,'').replace(/\s+/g,' ')
export {confirmsOrder as approval} from '../../contracts/src/constants.ts'
export const decline=(s:string)=>/^(no|no thanks|no, thanks|cancel|stop|never mind|nevermind|nahi|नहीं|नही|नको|नाही|வேண்டாம்|இல்லை|వద్దు|లేదు|ಬೇಡ|ಇಲ್ಲ|না|ના|ഇല്ല|ਨਹੀਂ|ନା|don't order|do not order)$/.test(clean(s).replace(/।$/u,''))
export const cancellation=(s:string)=>/^(please )?cancel (my |the |this |last )?(last )?order( please)?$/.test(clean(s))
export function quantity(text:string) {
  const s=clean(text)
  const value=s.match(new RegExp('(?:make (?:it|that)|set (?:it )?to|for|order(?: me)?|add|get me|i want|i would like|bring me|send me) '+count+'\\b(?![.,]\\d|\\s*(?:minutes?|mins?|hours?|hrs?|rs|rupees|inr)\\b)'))?.[1]
    ??s.match(new RegExp('\\bto '+count+'$'))?.[1]
    ??s.match(new RegExp('^'+count+' (?!min|rupees|rs)'))?.[1]
    ??s.match(new RegExp('\\b'+count+' (?:portions?|servings?|plates?|people|persons?)\\b'))?.[1]
  return value===undefined?undefined:counts[value]??Number(value)
}
export function relativeEdit(s:string){
  const match=s.match(new RegExp('^(?:please )?(add|remove|delete|take off) '+count+
    '( more)?(?: portions?| servings?)?(?: (?:of|from) (?:it|that|this))?(?: please)?$'))
  if(!match||match[1]==='add'&&!match[3])return
  const n=counts[match[2]!]??Number(match[2])
  return match[1]==='add'?n:-n
}

// Resolve only a displayed position. Never let the planner supply an item ID for a reference.
export function optionIndex(s:string){
  const match=s.match(/^(?:(?:please )?(?:add|order|take|choose|pick|i want|i'll take|go with) )?(?:the )?(?:option |number )?(it|that|first|second|third|[1-9]\d*)(?: one| option)?(?: please)?$/)
  if(!match||/^(it|that)$/.test(s))return
  const key=match[1]!
  if(key==='it'||key==='that')return 0
  return ['first','second','third'].includes(key)?['first','second','third'].indexOf(key):Number(key)-1
}
export function restrictions(text:string):Limits {
  const s=clean(text).replace(/(\d),(?=\d{3}\b)/g,'$1')
  const out:Limits={}
  const excluded=new Set<NonNullable<Limits['allergens']>[number]>()
  const clauses=s.split(/\b(?:no|without|exclude|avoid|allergic to|allergy to|allergies to|can't eat|cannot eat|free of|don't want|do not want|sensitive to|intolerant to|leave out)\b/).slice(1)
  for (const [key,terms] of allergies) {
    const term='\\b(?:'+terms+')\\b'
    if(clauses.some(c=>new RegExp(term).test(c.split(/[.;]|\bbut\b/)[0]!)) ||
      new RegExp(term+'[ -]?(?:free|allerg)').test(s)) excluded.add(key)
  }
  if(/\bnuts?[- ]free\b|\b(?:no|without|avoid|allergic to) nuts?\b/.test(s)){
    excluded.add('peanut');excluded.add('tree_nut')
  }
  if(excluded.size) out.allergens=[...excluded]
  if(/\bjain\b/.test(s)) out.diet='jain'
  else if(/\beggetarian\b/.test(s)) out.diet='eggetarian'
  else if(/\bveg(?:etarian)?\b/.test(s.replace(/non[- ]?veg(etarian)?/g,''))) out.diet='veg'
  for(const m of s.matchAll(/\b(under|below|less than|up to|upto|within|at most|budget(?: of| is)?|max(?:imum)?|no more than|not more than|don't spend more than|do not exceed)\s*:?\s*(?:₹|rs\.?|inr)?\s*(\d+(?:\.\d{1,2})?)\b/g)){
    const strict=['under','below','less than'].includes(m[1]!)
    const v=Number(m[2])
    if(/^\s*(?:min|hour|hr)/.test(s.slice(m.index!+m[0].length))) continue
    out.max_total=Math.min(out.max_total??Infinity,(Math.round(v*100)-(strict?1:0))/100)
  }
  for(const m of s.matchAll(/(?:₹|rs\.?|inr)?\s*\b(\d+(?:\.\d{1,2})?)\s*(?:rupees?|rs\.?|inr)?\s*(?:max(?:imum)?|or less|budget|tops)\b/g)){
    out.max_total=Math.min(out.max_total??Infinity,Number(m[1]))
  }
  const eta=s.match(/(?:(under|less than|below) )?(\d+)\s*(minutes?|mins?|hours?|hrs?)\b/)
  if(eta) out.max_eta_minutes=Number(eta[2])*(eta[3]!.startsWith('h')?60:1)-(eta[1]?1:0)
  if(/\b(no spice|not spicy|non[- ]spicy|zero spice)\b/.test(s)) out.spice_max=0
  else if(/\bmild\b/.test(s)) out.spice_max=2
  else if(/\bspicy\b/.test(s)&&!s.includes('less spicy')) out.spice_min=3
  return out
}
export function localQuery(text:string):{query?:string,cuisine?:string} {
  const s=clean(text)
  const cuisine=s.match(/\b(north indian|south indian|chinese|street food|healthy|seafood|desserts?)\b/)?.[1]
  const explicit=s.match(/\b(d\d{4}|r\d{3})\b/)?.[1]
  if(explicit) return {query:explicit.toUpperCase()}
  const venue=s.match(/\bfrom (.+?)(?:,|$)/)?.[1]
  if(venue) return {query:venue}
  const q=s.replace(/\b(?:under|up to|within|below|in|at most|for|budget|less than)\s*(?:rs\.?|inr|₹)?\s*(?:\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)(?:\s*(?:minutes?|mins?|people|persons?|rupees))?\b/g,' ')
    .replace(/\b(?:without|no|avoid|allergic to) (?:peanuts?|soy|dairy|gluten|eggs?|shellfish|tree nuts?)\b|\b(?:gluten|dairy|peanut|soy)[ -]free\b/g,' ')
    .replace(/\b(?:i|am|want|please|would|like|order|add|get|me|show|find|recommend|suggest|something|a|an|the|food|for|office|lunch|dinner|breakfast|light|vegetarian|jain|spicy|that|arrives?|my|to|cart|some|of|portions?|plates?|nice|one|two|three|four|five|six|seven|eight|nine|ten|\d+)\b/g,' ')
    .replace(/\b(?:dishes|within\s+(?:my )?budget)\b/g,' ')
    .replace(cuisine??'',' ').replace(/[,?]/g,' ').replace(/\s+/g,' ').trim()
  return {...(q?{query:q}:{}),...(cuisine?{cuisine:cuisine.startsWith('dessert')?'Desserts':cuisine}:{})}
}
