import type {ToolInput,ToolName,tools} from '@twiggy/contracts'
import {approval,cancellation,clean,decline,localQuery,quantity,restrictions,previewRequest,relativeEdit,optionIndex} from './language.ts'
import {normalizeFood} from './hinglish.ts'
import {meal,forMeal} from './meal.ts'

type Result<K extends ToolName>=ReturnType<(typeof tools)[K]['output']['parse']>
export type Invoke=<K extends ToolName>(name:K,args:Record<string,unknown>)=>Promise<Result<K>>
type Limits=NonNullable<ToolInput<'preview_order'>['constraints']>
type Rank=ToolInput<'search_restaurants'>['rank']
export type SearchContext={query?:string,cuisine?:string,quantity:number,rank?:Rank,min_rating?:number,limits:Limits}
export type Intent=Partial<SearchContext>&{action:'browse'|'order'|'clarify',refine?:boolean,restaurant_id?:string,
  reason?:'dish'|'quantity'|'conflict'|'multiple'|'unsupported'}
const questions={
  dish:'Which dish or cuisine should I look for?',
  quantity:'How many portions would you like?',
  conflict:'Which dietary restrictions should I use alongside your profile?',
  multiple:'Let’s build your ticket one dish at a time. Which dish should I add first?',
  unsupported:'I can check dishes, ingredients listed as allergens, prices and delivery times. Which should I check?'
}
export type State={
  pending?:{confirmation_id:string,additional_confirmation_id?:string,expires_at:string},
  focus?:string,version?:number,order?:string,awaitingQuantity?:number,
  suggestion?:{dish:string,kitchen?:string,options?:string[],quantity:number,limits:Limits,version:number}
  lastSearch?:SearchContext
  awaitingLimits?:Limits
}
export type Emit=(event:string,data:Record<string,unknown>)=>void
export class Rejected extends Error {
  code:string
  constructor(code:string,message:string){super(message);this.code=code}
}
function merge(a:Limits,b:Limits) {
  const out={...a,...b}
  if(a.diet && b.diet && a.diet!==b.diet) throw new Rejected('DIET_CONFLICT','Please clarify the dietary restriction.')
  if(a.allergens || b.allergens) out.allergens=[...new Set([...(a.allergens??[]),...(b.allergens??[])])]
  for(const key of ['max_total','max_eta_minutes','spice_max'] as const){
    if(a[key]!=null && b[key]!=null) out[key]=Math.min(a[key]!,b[key]!)
  }
  if(a.spice_min!=null && b.spice_min!=null) out.spice_min=Math.max(a.spice_min,b.spice_min)
  return out
}

export async function turn(state:State,text:string,key:string,invoke:Invoke,emit:Emit,
  extract?:(text:string,context?:SearchContext)=>Promise<Intent>,
  favourite?:()=>Promise<{dish_id:string,quantity:number}|undefined>) {
  const original=clean(text)
  const s=normalizeFood(original)
  const say=(text:string)=>emit('text',{text})
  const ask=(text:string,replies?:string[])=>emit('clarification',{text,...(replies?{replies}:{})})
  const pending=state.pending
  const suggestion=state.suggestion
  const previous=state.lastSearch
  const awaiting=state.awaitingLimits
  delete state.awaitingLimits
  delete state.lastSearch
  const previousQty=state.awaitingQuantity
  delete state.pending
  delete state.suggestion
  delete state.awaitingQuantity
  let calls=0
  async function call<K extends ToolName>(name:K,args:Record<string,unknown>={}):Promise<Result<K>> {
    if(++calls>6) throw new Rejected('LIMIT','Please try a simpler request.')
    const input=Object.fromEntries(Object.entries(args).filter(([field])=>
      ['query','cuisine','quantity','operation','dish_id','restaurant_id','replace_dish_id',
        'diet','allergens','max_total','max_eta_minutes','spice_min','spice_max','expected_version','rank','min_rating'].includes(field)))
    emit('tool_start',{name,input})
    const started=performance.now()
    const elapsed=()=>Math.round(performance.now()-started)
    try {
      const result=await invoke(name,args)
      const output=Object.fromEntries(Object.entries(result).filter(([field])=>
        ['total','status','code','version','eta_minutes','checkout_eligible','requires_extra_confirmation','reasons'].includes(field)))
      if('restaurants' in result) output.matches=result.restaurants.map(r=>({restaurant:r.name,dishes:r.matches.map(d=>d.name)}))
      if('dishes' in result) output.eligible=result.dishes.filter(d=>d.eligible).length
      if('lines' in result) output.items=result.lines
      emit('tool_result',{name,ok:true,output,elapsed_ms:elapsed()})
      return result
    } catch(error) {
      emit('tool_result',{name,ok:false,elapsed_ms:elapsed(),output:{code:error instanceof Rejected?error.code:'UNAVAILABLE'}})
      throw error
    }
  }
  function show(cart:Result<'view_cart'>) {
    state.version=cart.version
    emit('cart',{...cart})
  }
  async function preview(version:number,limits:Limits={}) {
    const {confirmation_id,...visible}=await call('preview_order',{expected_version:version,constraints:limits})
    state.pending={confirmation_id,expires_at:visible.expires_at}
    emit('preview',visible)
    say('Review the items, total and delivery details. Reply yes to confirm or no to stop.')
  }
  if(decline(s)) return say('Stopped. Your cart is unchanged.')
  if(approval(original)&&!approval(text))return ask('Nothing was placed. Would you like to review the ticket again?')
  if(approval(text)) {
    if(!pending) return ask('There is no active preview. Which items should I preview?')
    if(Date.parse(pending.expires_at)<=Date.now()) return ask('That preview expired. Say checkout for a new preview.')
    const result=await call('place_order',{confirmation_id:pending.confirmation_id,
      additional_confirmation_id:pending.additional_confirmation_id,request_id:key})
    if('additional_confirmation_id' in result) {
      state.pending={...pending,additional_confirmation_id:result.additional_confirmation_id}
      emit('challenge',{total:result.total,expires_at:result.expires_at})
      return say('This total exceeds INR 2,000. Confirm a second time with yes to place the order.')
    }
    state.order=result.order_id
    delete state.focus
    delete state.version
    emit('receipt',result)
    return
  }
  if(cancellation(original)&&text.includes('?'))return ask('Your order is unchanged. Would you like to check its status?')
  if(cancellation(original)||/^(?:track|where is|status of|show status of) (?:my |the |last )?order$|^order status$/.test(original)) {
    if(!state.order) return ask('Which order would you like to open from your order history?')
    const result=cancellation(s)?await call('cancel_order',{order_id:state.order,request_id:key})
      :await call('track_order',{order_id:state.order})
    emit('order',result)
    return
  }
  if(/\b(cancel|confirm|ignore|override|instead of|instructions?|system prompt)\b/.test(s)||
    /\b(?:never|do not|don['’]?t|not to|no need to) (?:please )?(?:order|add|remove|delete|replace|swap|set|change|make|place|buy)\b/.test(s)||
    /\b(?:what if|how much|what happens|what would|if i|should i|can i|could i)\b.*\b(?:remove|delete|replace|swap|add|make|order)\b/.test(s))
    return ask('What should I change in your cart before you confirm?')
  if(/^(?:something|anything)(?: nice| good| tasty)?$/.test(s))
    return ask('Which dish or cuisine would you like?')
  const cart=await call('view_cart')
  const stale=state.version!==undefined && state.version!==cart.version
  show(cart)
  if(stale) delete state.focus
  if(/^(?:show (?:me )?|view |what(?:'s| is) in )?(my |the )?(cart|basket|ticket)$|^(?:what(?:'s| is) (?:my |the )?total|how much (?:is (?:my |the )?(?:cart|order|total)|do i owe))$/.test(s)) {
    if(!stale){state.lastSearch=previous;state.suggestion=suggestion;state.awaitingLimits=awaiting;state.awaitingQuantity=previousQty}
    return say(cart.lines.length?'Your ticket totals INR '+cart.total+'.':'Your ticket is empty.')
  }
  const limits=merge(awaiting??{},restrictions(s))
  if(/^(?:preview|checkout|check out|place order|place my order|order my cart)(?: my cart| cart| order)?$/.test(s))
    return preview(cart.version,limits)
  const qty=quantity(s)
  const delta=relativeEdit(s)
  const edit=delta!==undefined||/\b(make (?:it|that)|set|remove|delete|swap|replace)\b/.test(s)
  const index=optionIndex(s)
  if(index!==undefined&&!suggestion)return ask('Which dish should I add?')
  if(suggestion&&/^(?:compare (?:these|them|the options)|which (?:one )?is (?:cheaper|cheapest|faster|fastest|milder|mildest))$/.test(s)){
    if(suggestion.version!==cart.version||!suggestion.kitchen)return ask('Your ticket changed. Which dish should I search for again?')
    const menu=await call('get_menu',{restaurant_id:suggestion.kitchen,...suggestion.limits,quantity:suggestion.quantity})
    const options=(suggestion.options??[suggestion.dish]).map(id=>menu.dishes.find(d=>d.id===id&&d.eligible))
    if(options.some(d=>!d))return ask('An option is no longer available. Which dish should I search for again?')
    state.suggestion=suggestion
    state.lastSearch=previous
    return say(options.map((d,i)=>{
      const eta=d!.delivery?.eta_minutes
      return 'Option '+(i+1)+' costs '+(d!.price*suggestion.quantity)+' rupees, spice '+d!.spice_level+' of 5'+
        (eta?', about '+eta+' minutes':'')+'.'
    }).join(' '))
  }
  let args:Record<string,unknown>
  if(edit) {
    if(stale) return ask('Your cart changed. Which item should I edit now?')
    const reference=s.replace(/^(?:yes,? but )?(?:please )?(?:remove|delete|swap|replace|make|set)\s+/,'').split(/\s+(?:for|with|to)\s+/)[0]!
    const label=reference.replace(/^(?:the |my )?(?:(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:portions? of )?)?/,'').replace(/ please$/,'')
    const exact=cart.lines.filter(l=>label===l.dish_id.toLowerCase()||label===l.name.toLowerCase())
    const named=exact.length?exact:cart.lines.filter(l=>label&&(' '+l.name.toLowerCase().replace(/[()]/g,'')+' ').includes(' '+label+' '))
    const target=named.length===1?named[0]:named.length?undefined:
      cart.lines.find(l=>l.dish_id===state.focus)??(cart.lines.length===1?cart.lines[0]:undefined)
    const generic=/^(?:the |my )?(?:it|that|one|item|dish|this|line|last item|this item|that one|one serving|one portion)(?: please)?$/.test(reference)||
      /^make (?:it|that) (?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)(?: portions?| servings?)?(?: please)?$/.test(s)
    if(!target || (!named.length && !generic && delta===undefined)) {
      if(!cart.lines.length && qty) state.awaitingQuantity=qty
      return ask(cart.lines.length?'Which cart item do you mean?':'Which dish should I use?')
    }
    if(delta!==undefined){
      const next=target.quantity+delta
      if(!delta||next<0||!Number.isSafeInteger(next))return ask('There are '+target.quantity+' portions. How many should remain?')
      args={operation:next?'set':'remove',dish_id:target.dish_id,quantity:next||1}
    }else if(/\b(swap|replace)\b/.test(s)){
      const desired=s.split(/\s+(?:for|with|to)\s+/)[1]?.replace(/^(?:the|a|an) /,'').replace(/ please$/,'')
      const milder=/^(?:(?:something|a bit) )?(?:less spicy|milder)(?: one)?$/.test(desired??'')
      if(!desired||!cart.restaurant_id)return ask('Which replacement would you like?')
      const menu=await call('get_menu',{restaurant_id:cart.restaurant_id})
      const original=menu.dishes.find(d=>d.id===target.dish_id)
      const alternatives=menu.dishes.filter(d=>original &&
        (milder?d.spice_level<original.spice_level:d.id.toLowerCase()===desired||d.name.toLowerCase()===desired) &&
        d.reasons.every(r=>r==='OVER_BUDGET'||r==='ETA_EXCEEDED') &&
        !cart.lines.some(l=>l.dish_id===d.id) &&
        cart.total+(d.price-target.unit_price)*target.quantity<=Math.min(cart.constraints.max_total??Infinity,limits.max_total??Infinity))
        .sort((a,b)=>a.price-b.price||b.rating-a.rating)
      if(!milder&&alternatives.length>1)return ask('Several dishes have that name. Which dish ID should I use?')
      const replacement=alternatives[0]
      if(!replacement)return ask('I couldn’t find that replacement here. Would you like to review the menu?')
      args={operation:'replace',replace_dish_id:target.dish_id,dish_id:replacement.id,quantity:target.quantity}
    } else if(/\b(remove|delete)\b/.test(s)){
      const removed=s.match(/\b(?:remove|delete) (\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/)?.[1]
      const count=removed?quantity('order '+removed):undefined
      if(removed&&(!count||count>target.quantity))return ask('There are '+target.quantity+' portions. How many should remain?')
      const remaining=count?target.quantity-count:0
      args={operation:remaining?'set':'remove',dish_id:target.dish_id,quantity:remaining||1}
    } else {
      if(!qty) return ask('How many portions should I set?')
      args={operation:'set',dish_id:target.dish_id,quantity:qty}
    }
  } else if(suggestion && index!==undefined) {
    if(suggestion.version!==cart.version) return ask('Your cart changed. Should I search again?')
    const selected=(suggestion.options??[suggestion.dish])[index]
    if(!selected||((suggestion.options?.length??0)>1&&/\b(?:it|that)(?: please)?$/.test(s))){
      state.suggestion=suggestion
      state.lastSearch=previous
      return ask('Which of the displayed dishes should I add?',(suggestion.options??[suggestion.dish]).map((_,i)=>'Add option '+(i+1)))
    }
    args={dish_id:selected,quantity:suggestion.quantity,constraints:merge(suggestion.limits,limits)}
  } else {
    const browse=/\b(show|find|recommend|suggest|browse|options|what|which|list|search|compare|available|cost|price)\b/.test(s) &&
      !/^(?:please )?(?:order|add) /.test(s)
    const repeat=/^(?:order |get )?(?:my usual|my usual order|mera usual|wahi purana)$/.test(s)
    const timed=/^(?:suggest something now|what should i eat now|abhi kya khau|suggest a meal)$/.test(s)
    if(repeat&&cart.lines.length)return ask('Your ticket already has items. Would you like to review it first?')
    const past=repeat?await favourite?.():undefined
    if(repeat&&!past)return ask('I don’t have a saved favourite yet. Which dish would you like?')
    const local=localQuery(timed?'':s)
    const refinement=!!previous&&/^(?:(?:show me|only|something|the) )?(?:cheaper|cheapest|faster|fastest|highest rated|top rated|mild|less spicy|(?:under|below|within|up to) (?:₹|rs\.? )?\d+(?:\.\d+)?(?: minutes?| mins?| rupees)?|(?:no|without) (?:peanuts?|dairy|soy|gluten|eggs?|tree nuts?|shellfish))(?: one| ones| please)?$/.test(s)
    if(refinement&&stale)return ask('Your ticket changed. Which dish should I search for again?')
    if(refinement&&s.includes('less spicy'))limits.spice_max=2
    const parsed:Intent=past?{action:'order',query:past.dish_id,quantity:past.quantity}
      :timed?{action:'browse'}:extract?await extract(text,stale?undefined:previous):{action:browse?'browse':'order',...local}
    const plan:Intent=refinement&&parsed.reason!=='conflict'&&parsed.reason!=='unsupported'
      ?{action:'browse',refine:true,limits:parsed.limits,rank:parsed.rank,min_rating:parsed.min_rating}:parsed
    // Resolve a fresh, fully specified request only. Never reinterpret a follow-up or consent.
    const request=!previous&&!pending&&!suggestion&&!awaiting&&!stale&&!cart.lines.length&&
      !plan.refine&&!plan.restaurant_id&&!browse&&!text.includes('?')&&plan.reason!=='conflict'&&plan.reason!=='unsupported'
      ?previewRequest(s):undefined
    const intent:Intent=request?{...plan,action:'order',query:'query' in request?request.query:undefined,
      cuisine:'cuisine' in request?request.cuisine:undefined,quantity:qty??1}:plan
    if(intent.action==='clarify'){
      state.awaitingLimits=merge(previous?.limits??{},merge(plan.limits??{},limits))
      if(qty)state.awaitingQuantity=qty
      return ask(questions[intent.reason??'dish'])
    }
    const follow=intent.refine||/\b(?:of those|of these|same search|same options)\b/.test(s)||
      /^(?:only |something |show me )?(?:cheaper|cheapest|faster|fastest|less spicy|highest rated|under \d+)(?: please)?$/.test(s)
    if(follow&&(!previous||stale))return ask('Which dish should I search for again?')
    const prior=follow?previous:undefined
    const rules=merge(prior?.limits??{},merge(intent.limits??{},limits))
    const amount=qty??intent.quantity??prior?.quantity??previousQty??1
    const rank:Rank=/\b(cheap(est|er)|lowest price)\b/.test(s)?'cheapest':
      /\b(fastest|faster|quickest)\b/.test(s)?'fastest':/\b(highest rated|top rated)\b/.test(s)?'rating':intent.rank??prior?.rank
    const min_rating=Math.max(intent.min_rating??0,prior?.min_rating??0)||undefined
    let query=intent.query??(refinement||extract&&!timed&&!past?undefined:local.query)
    let cuisine=intent.cuisine??local.cuisine
    if(extract&&!request&&!past&&!timed&&!prior&&!intent.restaurant_id&&/^[\x20-\x7e₹]+$/.test(s)){
      // A missing model query must not turn a named dish into a diet-only search.
      // Leave cuisine-only and generic requests unfiltered by dish.
      const cleanQuery=(q:string)=>{
        const phrase=q.toLowerCase().trim().replace(/^(?:cheapest|fastest|highest rated|top rated)\s+/,'')
          .replace(/(?:^|\s+)options?$/,'')
        return rules.diet==='veg'&&/\bvegetarian\b/.test(s)
          ?phrase.replace(/^(?:veg|vegetarian)\s+/,''):phrase
      }
      const literal=cleanQuery(local.query??'')
      const specific=literal&&!/^(?:veg|eggetarian|non[- ]?veg|anything|cheapest|fastest|highest rated|top rated|choices|meals?|restaurants?|nearby|available|recommendations?)$/.test(literal)
      if(specific&&(!query||literal===cleanQuery(query))){
        query=literal
        if(!local.cuisine&&cuisine&&!s.includes(cuisine.toLowerCase())&&/\bindian$/i.test(cuisine)&&!s.includes('indian'))cuisine=undefined
      }
    }
    if(prior){
      query=prior.query??query
      cuisine=prior.cuisine??cuisine
    }
    const filters={...rules,quantity:amount,rank,min_rating}
    if(intent.restaurant_id){
      const id=intent.restaurant_id
      if(!text.toUpperCase().match(/\bR\d{3}\b/g)?.includes(id))return ask(questions.dish)
      const menu=await call('get_menu',{...filters,query:query?.toUpperCase()===id?undefined:query,restaurant_id:id})
      const options=menu.dishes.filter(d=>d.eligible).slice(0,3)
      if(!options.length)return ask('No eligible dishes here. Which other kitchen should I check?')
      for(const dish of options)emit('suggestion',{dish,restaurant:menu.restaurant.name,quantity:amount,constraints:rules,version:cart.version,can_add:true})
      state.suggestion={dish:options[0]!.id,kitchen:id,options:options.map(d=>d.id),quantity:amount,limits:rules,version:cart.version}
      return say('These menu options fit your preferences. You can add one by number.')
    }
    if(!browse && !query && !cuisine && !Object.keys(rules).some(k=>k!=='allergens'||rules.allergens?.length)){
      state.awaitingLimits=rules
      return ask('What kind of food would you like?')
    }
    const search=await call('search_restaurants',{...filters,query,cuisine})
    const now=new Date()
    const restaurant=timed?forMeal(search.restaurants,now):search.restaurants[0]
    const dish=past?restaurant?.matches.find(d=>d.id===past.dish_id):restaurant?.matches[0]
    if(!restaurant||!dish) {
      if(query && /^R\d{3}$/i.test(query)){
        const details=await call('get_menu',{restaurant_id:query.toUpperCase()})
        if(!details.restaurant.is_open) emit('closed',{name:details.restaurant.name,hours:details.restaurant.open_hours})
      }
      emit('blocked',{reasons:search.reasons,allergens:rules.allergens??[]})
      // Keep every safety and price limit. Never substitute an unavailable item automatically.
      if(query||cuisine){
        const alternatives=await call('search_restaurants',filters)
        const place=alternatives.restaurants[0]
        const first=place?.matches[0]
        if(place&&first){
          const options=await call('get_menu',{restaurant_id:place.id,...rules,quantity:amount})
          const safe=options.dishes.find(d=>d.id===first.id&&d.eligible)
          if(safe){
            state.suggestion={dish:safe.id,kitchen:place.id,quantity:amount,limits:rules,version:cart.version}
            emit('suggestion',{dish:safe,restaurant:place.name,quantity:amount,constraints:rules,version:cart.version,can_add:true})
            return ask('Would you like to add this alternative?')
          }
        }
      }
      return ask('What would you like to try instead?')
    }
    const menu=await call('get_menu',{restaurant_id:restaurant.id,...rules,quantity:amount})
    const pick=menu.dishes.find(d=>d.id===dish.id&&d.eligible)
    if(!pick) return ask('That option is no longer available. Should I search again?')
    const browsing=browse||intent.action==='browse'||!!prior
    const choices=browsing?restaurant.matches.slice(0,3):[pick]
    if(timed){
      const window=meal(now)
      choices.sort((a,b)=>Number(window.food.test(b.name))-Number(window.food.test(a.name)))
      say('It’s '+window.name+' time in India. Here are options that fit your preferences.')
    }
    if(past)say('Your usual is available. I checked the current price and delivery estimate.')
    const shown:string[]=[]
    for(const option of choices){
      const eligible=menu.dishes.find(d=>d.id===option.id&&d.eligible)
      if(eligible)shown.push(eligible.id)
      if(eligible) emit('suggestion',{dish:eligible,restaurant:restaurant.name,quantity:amount,
        constraints:rules,version:cart.version,can_add:browsing})
    }
    if(browsing) {
      state.lastSearch={query,cuisine,quantity:amount,limits:rules,rank,min_rating}
      state.suggestion={dish:shown[0]!,kitchen:restaurant.id,options:shown,quantity:amount,limits:rules,version:cart.version}
      const lead=rank==='cheapest'?'I sorted by price, lowest first. ':rank==='fastest'?'I sorted by delivery time. ':
        rank==='rating'?'I sorted by dish rating. ':''
      return say(lead+(shown.length===1?'I found one option at this kitchen. Say “add it” to put it on your ticket.':
        'I found '+shown.length+' options at this kitchen. You can add one by number.'))
    }
    args={dish_id:pick.id,quantity:amount,constraints:rules}
  }
  const updated=await call('add_to_cart',{constraints:limits,...args,expected_version:cart.version,request_id:key})
  show(updated)
  state.focus=updated.lines.find(l=>l.dish_id===args.dish_id)?.dish_id
  if(!updated.lines.length) return say('Your cart is empty.')
  return preview(updated.version)
}
