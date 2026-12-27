import type { Pool, PoolClient } from '@twiggy/db'
import { Constraints } from '@twiggy/contracts'
import { fail, type Profile, type Rules } from './policy.ts'
import {combined} from './shared.ts'
import type { Listing } from './catalogue.ts'
import type { Basket } from './cart.ts'

type Destination=NonNullable<Profile['pin']> & {id:string,version:number,address:string|null}
type Context = {members?:{key:string,version:number}[], profile:Profile & {version:number}, destination:Destination|null, basket:Basket, rows:Listing[]}

export async function transaction<T>(pool:Pool,write:boolean,work:(client:PoolClient)=>Promise<T>) {
  const client=await pool.connect()
  try {
    await client.query(write?'BEGIN':'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
    const value=await work(client)
    await client.query('COMMIT')
    return value
  } catch(error) {
    await client.query('ROLLBACK')
    throw error
  } finally { client.release() }
}

type Header={host?:string,room?:string,revision?:number,id:string,version:number,constraints:Rules,restaurant_id:string|null}
export async function active(client:PoolClient,owner:string,write:boolean,room?:string,allowClosed=false) {
  // Serialize on a stable row before selecting the replaceable active cart.
  if (write) await client.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[owner])
  if(room){
    const {rows:[cart]}=await client.query<Header>(
      `SELECT c.id,c.version,c.constraints,c.restaurant_id,c.user_id AS host,g.id AS room
       FROM groups g JOIN carts c ON c.id=g.cart_id WHERE g.id=$1 AND c.shared
       AND (c.state='active' OR ($2 AND c.state='checked_out')) ${write?'FOR UPDATE OF c':''}`,[room,allowClosed])
    if(!cart)fail('NOT_FOUND')
    // Recheck after acquiring the lock so revocation wins over queued writes.
    const {rows:[member]}=await client.query(`SELECT g.revision FROM memberships m JOIN groups g ON m.group_id=g.id
      WHERE g.id=$1 AND m.user_id=$2`,[room,owner])
    if(!member)fail('NOT_FOUND')
    cart.revision=member.revision
    cart.constraints=Constraints.parse(cart.constraints)
    return cart
  }
  const {rows:[cart]}=await client.query<Header>(
    `SELECT id,version,constraints,restaurant_id FROM carts
     WHERE user_id=$1 AND state='active' AND NOT shared ${write?'FOR UPDATE':''}`,[owner])
  if (!cart) fail('NOT_FOUND')
  cart.constraints=Constraints.parse(cart.constraints)
  return cart
}

export async function context(client:PoolClient,owner:string,cart:Header,options:{
  all?:boolean,menuId?:string,target?:string,address?:string,write?:boolean
}):Promise<Context> {
  const principal=cart.host??owner
  if(cart.room && options.address && principal!==owner)fail('FORBIDDEN')
  const lock=options.write?' FOR SHARE':''
  const {rows:[user]}=await client.query<Omit<Profile,'pin'> & {version:number}>(
    `SELECT version,city,diet,to_json(allergens) AS allergens,budget_paise/100.0::float8 AS budget
     FROM profiles WHERE user_id=$1`+lock,[principal])
  if (!user) fail('PROFILE_REQUIRED')
  const addressId=options.address??cart.constraints.address_id
  const {rows:pins}=await client.query<Destination>(
    `SELECT id,version,address,lat,lng,estimated FROM addresses WHERE user_id=$1 AND city=$2
     AND archived_at IS NULL AND ($3::uuid IS NULL OR id=$3) LIMIT 2`+lock,
    [principal,user.city,addressId??null])
  if (options.address && !pins.length) fail('ADDRESS_REQUIRED')
  let members:Context['members']
  if(cart.room){
    const people=await client.query<Pick<Profile,'diet'|'allergens'>&{key:string,version:number}>(
      `SELECT m.member_key AS key,p.version,p.diet,to_json(p.allergens) AS allergens
       FROM memberships m JOIN profiles p ON p.user_id=m.user_id
       WHERE m.group_id=$1 ORDER BY m.member_key`+lock,[cart.room])
    Object.assign(user,combined({...user,pin:null},people.rows))
    members=people.rows.map(({key,version})=>({key,version}))
  }
  const profile={...user,pin:pins.length===1?pins[0]!:null}

  // One bounded catalogue query. Only structured fields can influence eligibility.
  const {rows}=await client.query<Listing & {quantity:number|null}>(
    `SELECT to_jsonb(r)-'description' AS restaurant,
       (to_jsonb(d)-'price_paise') || jsonb_build_object('price',d.price_paise/100.0) AS dish,
       i.quantity
     FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id
     LEFT JOIN (SELECT dish_id,sum(quantity)::int AS quantity FROM cart_items
       WHERE cart_id=$1 AND ($7::boolean OR contributor_id=$2) GROUP BY dish_id) i ON i.dish_id=d.id
     WHERE i.dish_id IS NOT NULL OR
       (r.city=$3 AND ($4::boolean OR r.id=$5 OR d.id=$6)) OR r.id=$8
     ORDER BY d.id ${options.write?'FOR SHARE OF d,r':''}`,
    [cart.id,owner,user.city,!cart.room&&!!options.all,cart.room?null:options.menuId??null,
      cart.room?null:options.target??null,!!cart.room,cart.room?cart.restaurant_id:null])
  const lines=rows.flatMap(row=>row.quantity===null?[]:[{dish:row.dish,quantity:row.quantity}])
  const restaurant=rows.find(row=>row.restaurant.id===cart.restaurant_id)?.restaurant??null
  if (cart.restaurant_id && !restaurant) fail('CONFLICT')
  if(cart.room&&options.menuId&&options.menuId!==cart.restaurant_id)fail('RESTAURANT_CONFLICT')
  return {members,profile,destination:profile.pin,basket:{id:cart.id,version:cart.version,rules:cart.constraints,lines,restaurant},rows}
}

