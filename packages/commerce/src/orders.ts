import { isDeepStrictEqual } from 'node:util'
import type { Pool, PoolClient } from '@twiggy/db'
import { Constraints, tools, toPaise, type ToolInput } from '@twiggy/contracts'
import { active, context, transaction } from './context.ts'
import { fail, tighten, type Rules } from './policy.ts'
import { quote } from './cart.ts'
import { lockCurrent } from './lifecycle.ts'
import { approvalStep, challenge, digest, opaqueId } from './confirmation.ts'

type Header=Awaited<ReturnType<typeof active>>
async function checked(c:PoolClient,owner:string,cart:Header,limits:Rules) {
  const rules=tighten(cart.constraints,limits)
  const {profile,basket,destination,members}=await context(c,owner,cart,{write:true,address:rules.address_id})
  if (!basket.lines.length) fail('EMPTY_CART')
  if (!destination) fail('ADDRESS_REQUIRED')
  const result=quote(profile,{...basket,rules})
  if (result.reasons[0]) fail(result.reasons[0])
  return {quote:result,destination,profileVersion:profile.version,...(members?{members}:{})}
}

async function preview(c:PoolClient,owner:string,input:ToolInput<'preview_order'>,room?:string) {
  const cart=await active(c,owner,true,room)
  if(cart.host&&cart.host!==owner)fail('FORBIDDEN')
  if (input.expected_version!==undefined && cart.version!==input.expected_version) fail('CART_CHANGED')
  const snapshot=await checked(c,owner,cart,input.constraints??{})
  const {quote:q,destination:pin}=snapshot
  const token=opaqueId()
  await c.query(`UPDATE previews SET stage='void' WHERE cart_id=$1 AND user_id=$2
    AND stage IN ('pending','extra')`,[cart.id,owner])
  const {rows:[row]}=await c.query(`INSERT INTO previews
    (digest,user_id,cart_id,cart_version,address_id,address_version,profile_version,snapshot,total_paise,group_revision,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,clock_timestamp()+interval '5 minutes') RETURNING expires_at`,
    [digest(token),owner,cart.id,cart.version,pin.id,pin.version,snapshot.profileVersion,snapshot,toPaise(q.total),cart.revision??null])
  return tools.preview_order.output.parse({
    confirmation_id:token,expires_at:row.expires_at.toISOString(),items:q.lines,total:q.total,
    delivery_summary:(q.eta_minutes+' min to '+(pin.estimated?'estimated city centre':pin.address)).slice(0,256),
    requires_extra_confirmation:q.requires_extra_confirmation
  })
}

async function place(c:PoolClient,owner:string,input:ToolInput<'place_order'>,room?:string) {
  const {confirmation_id:token,additional_confirmation_id:second,request_id:key}=input
  const fingerprint=digest(JSON.stringify(room?['group-place',room,token,second??null]:['place',token,second??null]))
  const cart=await active(c,owner,true,room,true)
  if(cart.host&&cart.host!==owner)fail('FORBIDDEN')
  let repeatingChallenge=false
  if (key) {
    const {rows:[retry]}=await c.query('SELECT fingerprint,result FROM idempotency_keys WHERE actor_id=$1 AND request_id=$2',[owner,key])
    if (retry) {
      if (retry.fingerprint!==fingerprint) fail('CONFLICT')
      if (!retry.result.challenge) return tools.place_order.output.parse(retry.result)
      repeatingChallenge=true
    }
  }
  const {rows:[row]}=await c.query(`SELECT *,expires_at<=clock_timestamp() AS expired FROM previews
    WHERE user_id=$1 AND digest=$2 FOR UPDATE`,[owner,digest(token)])
  if (!row) fail('INVALID_CONFIRMATION')
  const step=approvalStep(row.stage,row.total_paise,row.expired,row.challenge_digest,second)
  if (row.cart_id!==cart.id || row.cart_version!==cart.version || row.group_revision!==(cart.revision??null)) fail('CART_CHANGED')
  const snapshot=await checked(c,owner,cart,Constraints.parse(row.snapshot.quote.constraints))
  const q=snapshot.quote
  if (!isDeepStrictEqual(snapshot,row.snapshot) || row.total_paise!==toPaise(q.total)) fail('CART_CHANGED')
  if (step!=='place') {
    const extra=challenge(row.id,token)
    if (step==='challenge') {
      const changed=await c.query("UPDATE previews SET stage='extra',challenge_digest=$2 WHERE id=$1 AND expires_at>clock_timestamp()",[row.id,digest(extra)])
      if (!changed.rowCount) fail('PREVIEW_EXPIRED')
      await c.query('INSERT INTO approvals VALUES($1,1,gen_random_uuid(),now())',[row.id])
    }
    // Rebuild the challenge from the live preview. Never cache its raw credential.
    if (key && !repeatingChallenge) await c.query(
      'INSERT INTO idempotency_keys(actor_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4)',
      [owner,key,fingerprint,{challenge:true}])
    return tools.place_order.output.parse({code:'ADDITIONAL_CONFIRMATION_REQUIRED',total:q.total,
      additional_confirmation_id:extra,expires_at:row.expires_at.toISOString()})
  }
  const used=await c.query(`UPDATE previews SET stage='consumed',consumed_at=clock_timestamp()
    WHERE id=$1 AND expires_at>clock_timestamp()`,[row.id])
  if (!used.rowCount) fail('PREVIEW_EXPIRED')
  await c.query('INSERT INTO approvals(preview_id,stage,event_id) VALUES($1,$2,gen_random_uuid())',
    [row.id,q.requires_extra_confirmation?2:1])
  const {rows:[order]}=await c.query(`INSERT INTO orders
    (user_id,cart_id,preview_id,total_paise,address_snapshot,created_at,next_transition_at)
    VALUES($1,$2,$3,$4,$5,statement_timestamp(),statement_timestamp()+interval '10 seconds') RETURNING id`,
    [owner,cart.id,row.id,row.total_paise,snapshot.destination])
  await c.query(`INSERT INTO order_items(order_id,dish_id,name,unit_paise,quantity)
    SELECT $1,d.id,d.name,d.price_paise,sum(i.quantity)::int FROM cart_items i
    JOIN dishes d ON d.id=i.dish_id WHERE i.cart_id=$2 AND ($4::boolean OR i.contributor_id=$3) GROUP BY d.id,d.name,d.price_paise`,[order.id,cart.id,owner,!!room])
  await c.query("UPDATE carts SET state='checked_out' WHERE id=$1",[cart.id])
  // A stale edit must not match the next basket's version.
  if(!room) await c.query('INSERT INTO carts(user_id,version) VALUES($1,$2)',[owner,cart.version+1])
  await record(c,owner,order.id,'PLACED')
  const result=tools.place_order.output.parse({order_id:order.id,status:'PLACED',total:q.total})
  if (key) await c.query('INSERT INTO idempotency_keys(actor_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4)',
    [owner,key,fingerprint,result])
  return result
}

async function record(c:PoolClient,owner:string,id:string,status:string) {
  await c.query("INSERT INTO events(audience_id,order_id,kind,payload,created_at) SELECT $1,$2,'order.status',$3,CASE WHEN status='PLACED' THEN created_at ELSE clock_timestamp() END FROM orders WHERE id=$2 AND user_id=$1",
    [owner,id,{status}])
}

async function inspect(c:PoolClient,owner:string,id:string,cancel:boolean) {
  await lockCurrent(c,owner,id)
  const {rows:[row]}=await c.query(`SELECT o.status,o.total_paise,p.snapshot
    FROM orders o JOIN previews p ON p.id=o.preview_id
    WHERE o.id=$1 AND o.user_id=$2`,[id,owner])
  if (!row) fail('ORDER_NOT_FOUND')
  if (cancel && row.status!=='CANCELLED') {
    if (!['PLACED','ACCEPTED'].includes(row.status)) return null
    await c.query("UPDATE orders SET status='CANCELLED',next_transition_at=NULL WHERE id=$1 AND user_id=$2",[id,owner])
    await record(c,owner,id,'CANCELLED')
  }
  const events=await c.query(`SELECT payload->>'status' AS status,created_at FROM events
    WHERE order_id=$1 AND audience_id=$2 AND kind='order.status' ORDER BY id`,[id,owner])
  const timeline=events.rows.map(e=>({status:e.status,at:e.created_at.toISOString()}))
  if (cancel) return tools.cancel_order.output.parse({order_id:id,status:'CANCELLED',cancelled_at:timeline.at(-1)?.at})
  return tools.track_order.output.parse({order_id:id,status:row.status,total:row.total_paise/100,
    eta_minutes:['CANCELLED','DELIVERED'].includes(row.status)?0:row.snapshot.quote.eta_minutes,timeline})
}

async function cancelOrder(c:PoolClient,owner:string,input:ToolInput<'cancel_order'>) {
  const {request_id:key,order_id:id,reason}=input
  if (!key) return inspect(c,owner,id,true)
  const fingerprint=digest(JSON.stringify(['cancel',id,reason??null]))
  await c.query('SELECT id FROM users WHERE id=$1 FOR NO KEY UPDATE',[owner])
  const {rows:[retry]}=await c.query('SELECT fingerprint,result FROM idempotency_keys WHERE actor_id=$1 AND request_id=$2',[owner,key])
  if (retry) {
    if (retry.fingerprint!==fingerprint) fail('CONFLICT')
    return tools.cancel_order.output.parse(retry.result)
  }
  const result=await inspect(c,owner,id,true)
  if (!result) return null
  await c.query('INSERT INTO idempotency_keys(actor_id,request_id,fingerprint,result) VALUES($1,$2,$3,$4)',
    [owner,key,fingerprint,result])
  return result
}

async function scoped(c:PoolClient,owner:string,room:string|undefined,id:string){
  if(!room)return
  const match=await c.query(`SELECT 1 FROM orders o JOIN groups g ON g.cart_id=o.cart_id
    WHERE o.id=$1 AND g.id=$2 AND g.host_id=$3 AND o.user_id=$3`,[id,room,owner])
  if(!match.rowCount)fail('ORDER_NOT_FOUND')
}

export function orders(pool:Pool,owner:string,room?:string) {
  if (!owner) fail('FORBIDDEN')
  return {
    preview:(input:ToolInput<'preview_order'>)=>transaction(pool,true,c=>preview(c,owner,input,room)),
    place:(input:ToolInput<'place_order'>)=>transaction(pool,true,c=>place(c,owner,input,room)),
    track:(input:ToolInput<'track_order'>)=>transaction(pool,true,async c=>{
      await scoped(c,owner,room,input.order_id)
      return inspect(c,owner,input.order_id,false)
    }),
    // Commit elapsed simulation steps even when the cancellation window has closed.
    cancel:async(input:ToolInput<'cancel_order'>)=>{
      const result=await transaction(pool,true,async c=>{
        await scoped(c,owner,room,input.order_id)
        return cancelOrder(c,owner,input)
      })
      return result??fail('CANNOT_CANCEL')
    }
  }
}
