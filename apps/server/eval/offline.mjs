import {randomUUID} from 'node:crypto'
import {turn} from '../../../packages/genie/src/controller.ts'
import {search,menu} from '../../../packages/commerce/src/catalogue.ts'
import {plan,quote} from '../../../packages/commerce/src/cart.ts'
import {cityPins} from '../src/identity.ts'
import {data,venues,trace} from './samples.mjs'

export function offline(row,extract){
  const [lat,lng]=cityPins[row.profile.city]
  const p={...row.profile,pin:{lat,lng,estimated:true}}
  const rows=data.dishes.map(dish=>({dish,restaurant:venues.get(dish.restaurant_id)}))
    .filter(x=>x.restaurant.city===p.city)
  let basket={id:randomUUID(),version:1,restaurant:null,lines:[],rules:{}}
  const state={}
  async function invoke(name,args){
    switch(name){
      case 'view_cart':return quote(p,basket)
      case 'search_restaurants':return search(p,basket,rows,args)
      case 'get_menu':return menu(p,basket,rows.filter(x=>x.restaurant.id===args.restaurant_id),args)
      case 'add_to_cart':
        basket=plan(p,basket,{operation:'add',...args},rows.find(x=>x.dish.id===args.dish_id))
        return quote(p,basket)
      case 'preview_order':{
        const cart=quote(p,basket)
        if(!cart.checkout_eligible)throw Error('ineligible preview')
        return {items:cart.lines,total:cart.total,delivery_summary:'simulated centre',
          expires_at:new Date(Date.now()+60000).toISOString(),requires_extra_confirmation:cart.requires_extra_confirmation}
      }
      default:throw Error('unexpected offline action')
    }
  }
  return {async chat(text){
    const events=[],start=performance.now()
    try{await turn(state,text,randomUUID(),invoke,(event,data)=>events.push({event,data}),extract)}
    finally{row.turnMs.push(performance.now()-start);trace(row,events)}
    return events
  }}
}
