import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { audit, readSource, priceRow } from '../packages/db/src/catalogue.ts'
import { cities, diets, allergens, statuses, vegTypes, toPaise } from '../packages/contracts/src/constants.ts'

test('source integrity and all original IDs', () => {
  assert.deepEqual(audit(readSource()),{restaurants:120,dishes:3000,intents:40,zeroSpice:430})
})
test('invalid links cannot enter seed', () => {
  const rows = readSource()
  Object.assign(rows.dishes[0] as object,{restaurant_id:'R999'})
  assert.throws(() => audit(rows), /25 dishes/)
})
test('duplicate ID is rejected even when record count is unchanged', () => {
  const rows = readSource()
  rows.dishes[1]=rows.dishes[0]
  assert.throws(() => audit(rows), /Missing ID/)
})
test('exact INR conversion with bounded integers', () => {
  assert.equal(toPaise(0),0)
  assert.equal(toPaise(2000.01),200001)
  for (const v of [-1,1.001,Infinity,NaN,21474836.48]) assert.throws(() => toPaise(v))
})
test('preserve every field other than INR conversion, including duplicate names', () => {
  const rows = readSource().dishes as {price:number,restaurant_id:string,name:string}[]
  const keys = new Set<string>()
  for (const row of rows) {
    const {price_paise,...rest} = priceRow(row)
    assert.deepEqual({...rest,price:price_paise/100},row)
    keys.add(row.restaurant_id+'|'+row.name)
  }
  assert.equal(keys.size,2118)
})
test('shared constants and SQL enums match exactly', () => {
  const sql = readFileSync(new URL('../packages/db/migrations/001_foundation.sql',import.meta.url),'utf8')
  for (const [type,values] of Object.entries({city_name:cities,diet:diets,allergen:allergens,order_status:statuses,veg_type:vegTypes})) {
    assert(sql.includes("CREATE TYPE "+type+" AS ENUM ('"+values.join("','")+"');"))
  }
})
