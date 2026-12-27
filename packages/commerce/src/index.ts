import { createHash } from 'node:crypto'
import type { Pool, PoolClient } from '@twiggy/db'
import { tools, type ToolInput } from '@twiggy/contracts'
import { fail } from './policy.ts'
import { menu, search } from './catalogue.ts'
import { plan, quote, type Basket, type Edit } from './cart.ts'

import {sharedEdit} from './shared.ts'
import { active, context, transaction } from './context.ts'
import {readSnapshot} from './snapshot.ts'
export { CommerceError } from './policy.ts'
export {groupSnapshot} from './snapshot.ts'
export {quote} from './cart.ts'
type ReadAction = 'search_restaurants'|'get_menu'|'view_cart'
export {rooms} from './rooms.ts'
export { orders } from './orders.ts'
export { advanceDue, orderEvents } from './lifecycle.ts'

async function persist(c:PoolClient,owner:string,b:Basket,host=owner) {
  // Replace only this contributor’s rows while holding the common cart lock.
  await c.query('DELETE FROM cart_items WHERE cart_id=$1 AND contributor_id=$2',[b.id,owner])
  // Delete first to respect the cart/restaurant foreign key when the last line is removed.
  // Reinsert only this contributor's lines, using the locked cart returned by UPDATE.
  await c.query(`WITH updated AS (
    UPDATE carts SET version=$3,restaurant_id=$4,constraints=$5
    WHERE id=$1 AND user_id=$2 RETURNING id,restaurant_id
  ), invalidated AS (
    UPDATE previews SET stage='void' WHERE cart_id=$1 AND user_id=$2 AND stage IN ('pending','extra')
  )
  INSERT INTO cart_items(cart_id,restaurant_id,dish_id,contributor_id,quantity)
    SELECT updated.id,updated.restaurant_id,x.dish_id,$6,x.qty FROM updated
    CROSS JOIN unnest($7::text[],$8::integer[]) AS x(dish_id,qty)`,
    [b.id,host,b.version,b.restaurant?.id??null,b.rules,owner,
      b.lines.map(l=>l.dish.id),b.lines.map(l=>l.quantity)])
}

async function mutate(client:PoolClient,owner:string,input:Edit,room?:string) {
  const cart=await active(client,owner,true,room)
  if(room&&input.constraints?.address_id)fail('FORBIDDEN')
  const fingerprint=createHash('sha256').update(JSON.stringify(room?['room',room,input]:['cart',input])).digest('hex')
  if (input.request_id) {
    const {rows:[previous]}=await client.query(
      'SELECT fingerprint,result FROM idempotency_keys WHERE actor_id=$1 AND request_id=$2',
      [owner,input.request_id])
    if (previous) {
      if (previous.fingerprint!==fingerprint) fail('CONFLICT')
      return tools.add_to_cart.output.parse(previous.result)
    }
  }
  const {profile,basket,rows}=await context(client,owner,cart,{
    write:true,target:input.dish_id,address:input.constraints?.address_id
  })
  const target=rows.find(row=>row.dish.id===input.dish_id)
  let next:Basket
  if(room){
    const mine=await client.query('SELECT dish_id,quantity FROM cart_items WHERE cart_id=$1 AND contributor_id=$2',[cart.id,owner])
    const change=sharedEdit(profile,basket,new Map(mine.rows.map(r=>[r.dish_id,r.quantity])),input,target)
    next=change.full
    await persist(client,owner,change.own,cart.host)
  }else{
    next=plan(profile,basket,input,target)
    await persist(client,owner,next)
  }
  const result=tools.add_to_cart.output.parse(quote(profile,next))
  if (input.request_id) {
    await client.query(`INSERT INTO idempotency_keys(actor_id,request_id,fingerprint,result)
      VALUES($1,$2,$3,$4)`,[owner,input.request_id,fingerprint,result])
  }
  return result
}

function parse<K extends ReadAction|'add_to_cart'>(key:K,raw:unknown):ToolInput<K> {
  const result=tools[key].input.safeParse(raw)
  if (!result.success) fail('INVALID_INPUT')
  return result.data as ToolInput<K>
}

// Both HTTP and the MCP adapter supply the actor exclusively from authentication.
export function commerce(pool:Pool,owner:string,room?:string) {
  if (!owner) fail('FORBIDDEN')
  return {
    async search(raw:unknown) {
      const input=parse('search_restaurants',raw)
      const {profile,basket,rows}=await readSnapshot(pool,owner,room,{all:true,address:input.address_id})
      return tools.search_restaurants.output.parse(search(profile,basket,rows,input))
    },
    async menu(raw:unknown) {
      const input=parse('get_menu',raw)
      const {profile,basket,rows}=await readSnapshot(pool,owner,room,{menuId:input.restaurant_id,address:input.address_id})
      return tools.get_menu.output.parse(menu(profile,basket,
        rows.filter(row=>row.restaurant.id===input.restaurant_id),input))
    },
    async cart() {
      const {profile,basket}=await readSnapshot(pool,owner,room)
      return tools.view_cart.output.parse(quote(profile,basket))
    },
    edit(raw:unknown) {
      const input=parse('add_to_cart',raw)
      return transaction(pool,true,c=>mutate(c,owner,input,room))
    }
  }
}
