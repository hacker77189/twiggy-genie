import type {Pool,PoolClient} from '@twiggy/db'
import {transaction} from './context.ts'
import {schedule} from './schedule.ts'
import {fail} from './policy.ts'

type Locked={id:string,user_id:string,status:string,lag:number|null}
const fields='id,user_id,status,extract(epoch from (clock_timestamp()-next_transition_at))::float8*1000 AS lag'

async function advance(c:PoolClient,row:Locked) {
  const {events,next}=schedule(row.status,row.lag)
  const last=events.at(-1)
  if (!last) return row.status
  // Preserve PostgreSQL timestamp precision and append every missed transition in order.
  await c.query(`INSERT INTO events(audience_id,order_id,kind,payload,created_at)
    SELECT o.user_id,o.id,'order.status',jsonb_build_object('status',s.status),
      o.next_transition_at+s.seconds*interval '1 second'
    FROM orders o CROSS JOIN unnest($2::text[],$3::int[]) AS s(status,seconds)
    WHERE o.id=$1 ORDER BY s.seconds`,[row.id,events.map(e=>e.status),events.map(e=>e.seconds)])
  await c.query(`UPDATE orders SET status=$2,
    next_transition_at=next_transition_at+$3::int*interval '1 second' WHERE id=$1`,
    [row.id,last.status,next])
  return last.status
}

export async function lockCurrent(c:PoolClient,owner:string,id:string) {
  const {rows:[row]}=await c.query<Locked>(
    `SELECT ${fields} FROM orders WHERE id=$1 AND user_id=$2 FOR UPDATE`,[id,owner])
  if (!row) fail('ORDER_NOT_FOUND')
  return advance(c,row)
}

export function advanceDue(pool:Pool) {
  return transaction(pool,true,async c=>{
    const {rows}=await c.query<Locked>(`SELECT ${fields} FROM orders
      WHERE next_transition_at<=now() AND status NOT IN ('DELIVERED','CANCELLED')
      ORDER BY next_transition_at,id LIMIT 16 FOR UPDATE SKIP LOCKED`)
    for(const row of rows) await advance(c,row)
    return rows.length
  })
}

export function orderEvents(pool:Pool,owner:string,id:string) {
  return transaction(pool,true,async c=>{
    const status=await lockCurrent(c,owner,id)
    const {rows}=await c.query<{id:string,status:string,at:Date}>(`
      SELECT id::text,payload->>'status' AS status,created_at AS at FROM events e
      WHERE audience_id=$1 AND order_id=$2 AND kind='order.status' ORDER BY e.id`,[owner,id])
    return {status,rows}
  })
}
