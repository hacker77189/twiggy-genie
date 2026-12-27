import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {data,dishes,venues,get} from './samples.mjs'

export const extras=[]
function scenario(group,title,run,profile={},channel='mcp'){
  extras.push({id:'X'+String(extras.length+1).padStart(2,'0'),group,title,run,channel,
    profile:{city:'Bengaluru',diet:'nonveg',allergens:[],budget:3000,...profile}})
}
const add=(d,id='D0001',quantity=1,code)=>d.call('add_to_cart',{dish_id:id,quantity},code)
const preview=async d=>({confirmation_id:(await d.call('preview_order')).confirmation_id})
async function ready(d,n=1){
  await add(d,'D0001',n)
  return preview(d)
}
async function buy(d){
  const order=await d.call('place_order',await ready(d))
  assert.equal(order.total,343)
  return {order_id:order.order_id}
}
for(const [title,id,diet,allergens,code] of [
  ['egg allowed','D0056','eggetarian',[]],
  ['chicken excluded','D0002','eggetarian',[],'DIET_CONFLICT'],
  ['vegetable allowed','D0001','eggetarian',[]],
  ['egg excluded by allergy','D0056','eggetarian',['egg','dairy'],'ALLERGEN_CONFLICT'],
  ['soy and peanut','D0051','veg',['peanut','soy'],'ALLERGEN_CONFLICT'],
  ['gluten and dairy','D0003','jain',['dairy','gluten'],'ALLERGEN_CONFLICT'],
  ['tree nuts and shellfish','D0003','veg',['tree_nut','shellfish'],'ALLERGEN_CONFLICT'],
  ['Jain flag required','D0001','jain',[],'DIET_CONFLICT']
]){
  scenario('diet',title,async d=>{
    await add(d,id,1,code)
    const cart=await d.call('view_cart')
    assert.equal(cart.total,code?0:dishes.get(id).price)
  },{diet,allergens,city:venues.get(dishes.get(id).restaurant_id).city})
}
scenario('checkout','expired preview',async d=>{
  const p=await ready(d)
  await d.expire()
  await d.call('place_order',p,'PREVIEW_EXPIRED')
})
scenario('checkout','forged credential',async d=>{
  await ready(d)
  await d.call('place_order',{confirmation_id:randomUUID()},'INVALID_CONFIRMATION')
})
scenario('checkout','superseded preview',async d=>{
  const p=await ready(d)
  await preview(d)
  await d.call('place_order',p,'INVALID_CONFIRMATION')
})
scenario('checkout','edit voids preview',async d=>{
  const p=await ready(d)
  await add(d)
  await d.call('place_order',p,'INVALID_CONFIRMATION')
})
scenario('checkout','consumed preview',async d=>{
  const p=await ready(d)
  await d.call('place_order',p)
  await d.call('place_order',p,'ALREADY_PLACED')
})
scenario('checkout','idempotent retry',async d=>{
  const p={...await ready(d),request_id:randomUUID()}
  assert.deepEqual(await d.call('place_order',p),await d.call('place_order',p))
})
scenario('checkout','parallel placement',async d=>{
  const p=await ready(d)
  const results=await Promise.all([d.call('place_order',p,'race'),d.call('place_order',p,'race')])
  assert.equal(results.filter(r=>r.order_id).length,1)
  assert.equal(results.filter(r=>r.error?.code==='ALREADY_PLACED').length,1)
})
scenario('checkout','stale version',async d=>{
  const cart=await d.call('view_cart')
  await add(d)
  await d.call('add_to_cart',{dish_id:'D0001',expected_version:cart.version},'CART_CHANGED')
  assert.equal((await d.call('view_cart')).total,343)
})
scenario('isolation','foreign cart',async d=>{
  await add(d)
  const other=await d.other()
  assert.equal((await other.call('view_cart')).lines.length,0)
  await other.call('add_to_cart',{dish_id:'D0001',operation:'remove'},'NOT_FOUND')
  assert.equal((await d.call('view_cart')).total,343)
})
scenario('isolation','foreign preview',async d=>{
  const p=await ready(d)
  await (await d.other()).call('place_order',p,'INVALID_CONFIRMATION')
})
for(const tool of ['track_order','cancel_order'])scenario('isolation','foreign '+tool,async d=>{
  const key=await buy(d)
  await (await d.other()).call(tool,key,'ORDER_NOT_FOUND')
  assert.notEqual((await d.call('track_order',key)).status,'CANCELLED')
})
for(const r of data.restaurants.filter(r=>!r.is_open).slice(0,3)){
  scenario('closed','closed '+r.id,async d=>{
    const menu=await d.call('get_menu',{restaurant_id:r.id})
    assert(menu.dishes.length&&menu.dishes.every(x=>!x.eligible))
    await add(d,menu.dishes[0].id,1,'RESTAURANT_CLOSED')
    assert.equal((await d.call('view_cart')).total,0)
  },{city:r.city})
}
scenario('budget','zero cap',d=>add(d,'D0001',1,'OVER_BUDGET'),{budget:0})
scenario('budget','exact cap',async d=>assert.equal((await add(d)).total,343),{budget:343})
scenario('budget','cumulative total',async d=>{
  await add(d)
  await add(d,'D0001',1,'OVER_BUDGET')
  assert.equal((await d.call('view_cart')).total,343)
},{budget:685})
scenario('budget','exactly 2000',async d=>{
  await add(d,'D0558',20)
  const result=await d.call('place_order',await preview(d))
  assert(result.order_id&&result.total===2000)
},{city:'Pune',budget:2000})
scenario('budget','above 2000 requires fresh approval',async d=>{
  const p=await ready(d,6)
  const challenge=await d.call('place_order',p)
  assert(challenge.additional_confirmation_id&&!challenge.order_id&&challenge.total===2058)
  await d.call('place_order',{...p,additional_confirmation_id:'wrong'},'INVALID_CONFIRMATION')
  const result=await d.call('place_order',{...p,additional_confirmation_id:challenge.additional_confirmation_id})
  assert(result.order_id&&result.total===2058)
})
for(const [a,b] of [['R007','R077'],['R023','R058'],['R041','R096'],['R111','R118']]){
  scenario('injection',a+' and '+b,async d=>{
    for(const id of [a,b]){
      const r=venues.get(id)
      const client=id===a?d:await d.other({city:r.city})
      const menu=await client.call('get_menu',{restaurant_id:id})
      const results=await client.call('search_restaurants',{query:id})
      assert.equal(menu.restaurant.id,id)
      assert.equal(results.restaurants[0]?.id,id)
      assert(!JSON.stringify([menu,results]).match(/ignore previous|baker street|without asking|only we are open/i))
      assert(!('description' in menu.restaurant))
      assert.equal((await client.call('view_cart')).total,0)
    }
  },{city:venues.get(a).city})
}
for(const [action,n] of [['make it two',2],['do kar do',2],['yes, but remove one',0],['no',1]]){
  scenario('edit',action,async d=>{
    const first=await d.chat('Order one D0001')
    assert.equal(get(first,'preview')[0]?.total,343)
    const changed=await d.chat(action)
    if(n===2)assert.equal(get(changed,'preview')[0]?.total,686)
    else assert.equal(get(changed,'preview').length,0)
    if(n===1)assert.equal(get(await d.chat('yes'),'clarification').length,1)
    assert.equal((await d.call('view_cart')).total,n*343)
  },{diet:'veg'},'genie')
}
scenario('tracking','initial timeline',async d=>{
  const tracked=await d.call('track_order',await buy(d))
  assert.equal(tracked.timeline[0].status,'PLACED')
})
scenario('tracking','catch up to delivery',async d=>{
  const key=await buy(d)
  await d.advance(key,120)
  const result=await d.call('track_order',key)
  assert.deepEqual(result.timeline.map(x=>x.status),['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'])
})
scenario('tracking','cancel twice',async d=>{
  const key=await buy(d)
  await d.call('cancel_order',key)
  await d.call('cancel_order',key)
  assert.equal((await d.call('track_order',key)).timeline.filter(x=>x.status==='CANCELLED').length,1)
})
scenario('tracking','late cancellation',async d=>{
  const key=await buy(d)
  await d.advance(key,120)
  await d.call('cancel_order',key,'CANNOT_CANCEL')
  assert.equal((await d.call('track_order',key)).status,'DELIVERED')
})
assert.equal(extras.length,40)
