import test from 'node:test'
import assert from 'node:assert/strict'
import {sharedEdit,combined} from '../packages/commerce/src/shared.ts'
import {readSource} from '../packages/db/src/catalogue.ts'
import type {Profile,Dish,Restaurant} from '../packages/commerce/src/policy.ts'
import {quote,type Basket} from '../packages/commerce/src/cart.ts'
const raw=readSource()
const restaurant=raw.restaurants[0] as Restaurant
const dish=raw.dishes[0] as Dish
const host:Profile={diet:'nonveg',budget:1100,city:'Bengaluru',allergens:['soy'],pin:{lat:restaurant.lat,lng:restaurant.lng,estimated:false}}
const basket:Basket={id:'test',version:3,restaurant,rules:{},lines:[{dish,quantity:2}]}
const own=new Map([[dish.id,1]])
const add={dish_id:dish.id,operation:'add',quantity:1} as const
test('new and emptied group tickets retain the kitchen without an invalid zero-prep estimate',()=>{
  const empty={...basket,lines:[]}
  const first=sharedEdit(host,empty,new Map(),add,{dish,restaurant}).full
  assert.equal(quote(host,first).delivery?.prep_minutes,dish.prep_minutes)
  const cleared=sharedEdit(host,first,own,{...add,operation:'remove'}).full
  for(const cart of [empty,cleared]){
    const result=quote(host,cart)
    assert.equal(result.restaurant_id,restaurant.id)
    assert.equal(result.delivery,null)
    assert.equal(result.eta_minutes,null)
    assert.equal(result.checkout_eligible,false)
    assert.equal(result.total,0)
    assert.deepEqual(result.reasons,[])
  }
})
test('group policy combines diets and allergies without importing guest budgets or addresses',()=>{
  const group=combined(host,[{diet:'veg',allergens:['peanut']},{diet:'jain',allergens:['gluten','soy']}])
  assert.equal(group.diet,'jain')
  assert.deepEqual(group.allergens,['gluten','peanut','soy'])
  assert.equal(group.budget,host.budget)
  assert.throws(()=>sharedEdit(group,basket,own,add,{restaurant,dish}),{code:'DIET_CONFLICT'})
})
test('removing a shared dish only removes the current contribution and preserves the kitchen',()=>{
  const change=sharedEdit(host,basket,own,{...add,operation:'remove'})
  assert.equal(change.full.lines[0]?.quantity,1)
  assert.equal(change.own.lines.length,0)
  assert.equal(change.full.restaurant?.id,restaurant.id)
  assert.throws(()=>sharedEdit(host,basket,new Map(),{...add,operation:'remove'}),{code:'NOT_FOUND'})
})
test('remove clears both guest portions while keeping the host portion of the same dish',()=>{
  const three={...basket,lines:[{dish,quantity:3}]}
  const change=sharedEdit(host,three,new Map([[dish.id,2]]),{...add,operation:'remove'})
  assert.deepEqual(change.own.lines,[])
  assert.deepEqual(change.full.lines,[{dish,quantity:1}])
  assert.equal(quote(host,change.full).total,343)
})
test('shared edits enforce aggregate spending, restaurant and version before writing',()=>{
  const item={restaurant,dish}
  assert.equal(sharedEdit(host,basket,own,add,item).full.lines[0]?.quantity,3)
  assert.throws(()=>sharedEdit(host,basket,own,{...add,quantity:2},item),{code:'OVER_BUDGET'})
  assert.throws(()=>sharedEdit(host,basket,own,{...add,expected_version:2},item),{code:'CART_CHANGED'})
  assert.throws(()=>sharedEdit(host,basket,own,add,{dish,restaurant:{...restaurant,id:'R002'}}),{code:'RESTAURANT_CONFLICT'})
  assert.equal(basket.lines[0]?.quantity,2)
})
