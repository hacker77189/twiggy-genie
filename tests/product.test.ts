import {test} from 'node:test'
import assert from 'node:assert/strict'
import {readSource,audit} from '../packages/db/src/catalogue.ts'
import {productExtras,useProductData} from '../packages/db/src/product.ts'
import {cities,toPaise} from '../packages/contracts/src/constants.ts'
import {violations,allowed} from '../packages/commerce/src/policy.ts'

test('demo listings extend the audited source without changing any original IDs',()=>{
  const base=readSource()
  audit(base)
  const extra=productExtras()
  assert.deepEqual(extra,productExtras())
  const ids=(rows:unknown[])=>new Set(rows.map(row=>(row as {id:string}).id))
  assert.equal(ids([...base.restaurants,...extra.restaurants]).size,228)
  assert.equal(ids([...base.dishes,...extra.dishes]).size,4080)
  for(const city of cities)assert.equal(extra.restaurants.filter(r=>r.city===city).length,18)
  for(const r of extra.restaurants){
    assert.match(r.id,/^R\d{3}$/)
    const menu=extra.dishes.filter(d=>d.restaurant_id===r.id)
    assert.equal(menu.length,10)
    assert.equal(new Set(menu.map(d=>d.name)).size,10)
    for(const d of menu){
      assert.match(d.id,/^D\d{4}$/)
      assert.ok(toPaise(d.price)>0 && d.prep_minutes>0 && d.spice_level>=0 && d.spice_level<=5)
      assert.equal(allowed(d,'jain'),d.name.startsWith('Jain ')||['Sweet Lassi','Nimbu Pani','Mango Yogurt'].includes(d.name))
      if(d.veg_type!=='veg')assert.equal(allowed(d,'veg'),false)
      for(const allergen of d.allergens){
        const profile={city:r.city,diet:'nonveg' as const,allergens:[allergen],budget:1000,pin:null}
        assert.ok(violations(profile,r,d,{},d.price,d.prep_minutes).includes('ALLERGEN_CONFLICT'))
      }
    }
  }
})

test('product seed requires explicit opt-in and a dedicated database name',()=>{
  const saved=process.env
  try{
    process.env={...saved,TWIGGY_CATALOGUE:''}
    assert.equal(useProductData(),false)
    process.env.TWIGGY_CATALOGUE='sarvam'
    for(const db of ['twiggy_prod','twiggy_dev','twiggy_sarvam?database=twiggy_prod']){
      process.env.DATABASE_URL='postgresql://localhost/'+db
      assert.throws(useProductData)
    }
    process.env.DATABASE_URL='postgresql://localhost/twiggy_sarvam'
    assert.equal(useProductData(),true)
  }finally{process.env=saved}
})
