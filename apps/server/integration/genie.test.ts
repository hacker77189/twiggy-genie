import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { advanceDue } from '@twiggy/commerce'
import { connect } from '@twiggy/db'
import { migrate } from '@twiggy/db/migrate'
import { seed } from '@twiggy/db/seed'
import { createApp } from '../src/app.ts'
test('Genie through the HTTP MCP endpoint and PostgreSQL',async t=>{
  process.env.GENIE_MODE='local'
  const schema='twiggy_test_'+randomUUID().replaceAll('-','')
  const admin=connect()
  const {pool,db}=connect(schema)
  const server=createServer()
  let created=false
  t.after(async()=>{
    server.close()
    server.closeAllConnections()
    try {
      await pool.end()
      if (created) await admin.pool.query('DROP SCHEMA '+schema+' CASCADE')
    } finally { await admin.pool.end() }
  })
  await admin.pool.query('CREATE SCHEMA '+schema)
  created=true
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema)
  await migrate(db)
  await seed(db)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const addr=server.address()
  assert(addr && typeof addr!=='string')
  const origin='http://127.0.0.1:'+addr.port
  server.on('request',createApp(pool,origin,randomBytes(48).toString('hex')))
  async function user(budget=1000):Promise<string> {
    const response=await fetch(origin+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget})})
    assert.equal(response.status,200)
    const body=await response.json() as {token:string}
    assert.deepEqual(Object.keys(body),['token'])
    return body.token
  }
  const a=await user(3000),b=await user()
  const conversation_id=randomUUID()
  async function chat(text:string,token=a,turn_id:string=randomUUID(),status=200,conversation=conversation_id){
    const res=await fetch(origin+'/api/chat',{method:'POST',headers:{
      Authorization:'Bearer '+token,'Content-Type':'application/json'
    },body:JSON.stringify({conversation_id:conversation,turn_id,text})})
    const data=await res.text()
    assert.equal(res.status,status)
    assert(!/confirmation_id|twg_|Bearer /i.test(data))
    if(status===200){
      assert.match(res.headers.get('content-type')??'',/text\/event-stream/)
      assert.doesNotMatch(data,/event: error/)
    }
    return data
  }
  const count=async()=>Number((await pool.query('SELECT count(*) FROM orders')).rows[0].count)
  await t.test('one clarification, discovery, replay and foreign conversation rejection',async()=>{
    assert.match(await chat('something nice'),/event: clarification/)
    const id=randomUUID()
    const preview=await chat('order D0001',a,id)
    assert.match(preview,/search_restaurants/)
    assert.match(preview,/get_menu/)
    assert.match(preview,/event: preview/)
    assert.equal(await chat('order D0001',a,id),preview)
    await chat('order D0002',a,id,409)
    await chat('yes',b,randomUUID(),404)
    assert.equal(await count(),0)
  })
  await t.test('tentative yes and negated edits cannot authorize an order or delete a line',async()=>{
    assert.match(await chat('yes?'),/event: clarification/)
    assert.match(await chat('yes'),/event: clarification/)
    assert.doesNotMatch(await chat("don't remove it"),/add_to_cart|place_order/)
    assert.match(await chat('add two more'),/"total":1029/)
    assert.match(await chat('remove 2'),/"total":343/)
    assert.equal(await count(),0)
  })
  await t.test('quantity set, refusal, fresh consent and single receipt on retry',async()=>{
    const edited=await chat('make it two')
    assert.match(edited,/"total":686/)
    assert.match(edited,/event: preview/)
    await chat('no')
    assert.match(await chat('yes'),/event: clarification/)
    assert.equal(await count(),0)
    assert.match(await chat('checkout'),/event: preview/)
    const id=randomUUID()
    const result=await chat('yes',a,id)
    assert.match(result,/event: receipt/)
    assert.equal(await chat('yes',a,id),result)
    assert.match(await chat('track my order'),/event: order/)
    assert.equal(await count(),1)
  })
  await t.test('high-value approval held server-side and repeated yes turn deduplicated',async()=>{
    assert.match(await chat('order 6 D0001'),/event: preview/)
    const id=randomUUID()
    const first=await chat('yes',a,id)
    assert.match(first,/event: challenge/)
    assert.equal(await chat('yes',a,id),first)
    assert.equal(await count(),1)
    assert.match(await chat('haan'),/event: receipt/)
    assert.equal(await count(),2)
    const saved=await pool.query('SELECT messages FROM turns')
    assert(!JSON.stringify(saved.rows).includes('confirmation_id'))
  })
  await t.test('usual is private, uses delivered history and requires a fresh preview',async()=>{
    let last=performance.now()
    const mark=(label:string)=>{
      const now=performance.now()
      t.diagnostic(label+' '+Math.round(now-last)+' ms')
      last=now
    }
    await pool.query("UPDATE orders SET next_transition_at=now()-interval '2 minutes'")
    await advanceDue(pool)
    mark("Advance deliveries")
    assert.match(await chat('my usual',b,randomUUID(),200,randomUUID()),/event: clarification/)
    mark('Other user, no history')
    const result=await chat('my usual')
    mark('Reorder and preview')
    assert.match(result,/event: preview/)
    assert.match(result,/"total":2058/)
    assert.equal(await count(),2)
    assert.match(await chat('do kar do'),/"total":686/)
    mark('Quantity change')
    assert.equal(await count(),2)
    await chat('no')
    mark('Count and refusal')
    assert.match(await chat('suggest something now'),/event: suggestion/)
    mark('Time-based suggestions')
    assert.equal(await count(),2)
    const tokens=await pool.query("SELECT 1 FROM access_tokens WHERE 'genie'=ANY(scopes)")
    assert.equal(tokens.rowCount,0,'Completed turns must release internal credentials')
  })
})
