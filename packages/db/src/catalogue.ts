import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { toPaise } from '../../contracts/src/constants.ts'

export function readSource() {
  const dir = process.env.TWIGGY_DATA_DIR || resolve(import.meta.dirname, '../../../twiggy_genie_v1')
  function read(file: string): unknown[] {
    const data: unknown = JSON.parse(readFileSync(resolve(dir, file+'.json'), 'utf8'))
    assert(Array.isArray(data), file+' must be an array')
    return data
  }
  return {restaurants:read('restaurants'), dishes:read('dishes'), intents:read('intents')}
}

function checkIds(rows: unknown[], prefix: string, size: number) {
  assert.equal(rows.length,size)
  const ids = new Set(rows.map(row => {
    assert(row && typeof row === 'object' && 'id' in row)
    return row.id
  }))
  for (let i=1;i<=size;i++) {
    const id = prefix ? prefix+String(i).padStart(String(size).length,'0') : i
    assert(ids.has(id), 'Missing ID '+id)
  }
}

export function audit(data: ReturnType<typeof readSource>) {
  checkIds(data.restaurants,'R',120)
  checkIds(data.dishes,'D',3000)
  checkIds(data.intents,'',40)
  const counts = new Map<string,number>()
  let zero = 0
  for (const row of data.dishes) {
    assert(row && typeof row === 'object' && 'restaurant_id' in row && typeof row.restaurant_id === 'string')
    assert('price' in row && typeof row.price === 'number')
    toPaise(row.price)
    assert('spice_level' in row && Number.isInteger(row.spice_level))
    if (row.spice_level===0) zero++
    counts.set(row.restaurant_id,(counts.get(row.restaurant_id) ?? 0)+1)
  }
  for (const row of data.restaurants) {
    assert(row && typeof row === 'object' && 'id' in row && typeof row.id === 'string')
    assert.equal(counts.get(row.id),25,row.id+' must have 25 dishes')
  }
  assert.equal(zero,430)
  return {restaurants:data.restaurants.length,dishes:data.dishes.length,intents:data.intents.length,zeroSpice:zero}
}

export function priceRow<T extends {price:number}>({price,...fields}:T) {
  return {...fields,price_paise:toPaise(price)}
}
