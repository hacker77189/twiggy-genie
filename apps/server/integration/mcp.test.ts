import {advanceDue} from '@twiggy/commerce'
import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { Client, StreamableHTTPClientTransport } from '@modelcontextprotocol/client'
import { Client as LegacyClient } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport as LegacyTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { connect } from '@twiggy/db'
import { migrate } from '@twiggy/db/migrate'
import { seed } from '@twiggy/db/seed'
import { tools, ToolError, type ToolName } from '@twiggy/contracts'
import { createApp } from '../src/app.ts'
import { digest } from '../src/identity.ts'

test('official MCP clients over loopback HTTP with PostgreSQL',async t=>{
  const schema='twiggy_test_'+randomUUID().replaceAll('-','')
  const admin=connect()
  const {pool,db}=connect(schema)
  const server=createServer()
  const clients:(Client|LegacyClient)[]=[]
  let created=false
  t.after(async()=>{
    await Promise.allSettled(clients.map(client=>client.close()))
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
  const url=new URL('/mcp',origin)
  async function user(budget=1000):Promise<string> {
    const response=await fetch(origin+'/api/eval/token',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget})})
    assert.equal(response.status,200)
    const body=await response.json() as {token:string}
    assert.deepEqual(Object.keys(body),['token'])
    return body.token
  }
  const options=(token:string)=>({requestInit:{headers:{Authorization:'Bearer '+token}}})
  async function modern(token:string) {
    const client=new Client({name:'twiggy-verify',version:'1.0.0'},
      {versionNegotiation:{mode:{pin:'2026-07-28'}}})
    clients.push(client)
    await client.connect(new StreamableHTTPClientTransport(url,options(token)))
    assert.equal(client.getProtocolEra(),'modern')
    return client
  }
  async function call(client:Client,name:ToolName,args:Record<string,unknown>={},error?:string) {
    const result=await client.callTool({name,arguments:args})
    if (error) {
      assert.equal(result.isError,true,name)
      assert.equal(ToolError.parse(result.structuredContent).error.code,error)
      return
    }
    assert(!result.isError,name+' failed')
    const value=tools[name].output.parse(result.structuredContent)
    assert(Array.isArray(result.content) && result.content[0]?.type==='text')
    assert.deepEqual(JSON.parse(result.content[0].text),value)
    return value
  }
  const a=await user(),b=await user(3000)
  const raw=(headers:Record<string,string>)=>fetch(url,{method:'POST',headers:{
    'Content-Type':'application/json',Accept:'application/json, text/event-stream',...headers
  },body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/list'})})
  await t.test('discovery requires a valid bearer and trusted origin',async()=>{
    assert.equal((await raw({})).status,401)
    assert.equal((await raw({Authorization:'Bearer invalid'})).status,401)
    assert.equal((await raw({Origin:'https://untrusted.invalid',Authorization:'Bearer '+a})).status,403)
  })
  const alice=await modern(a),bob=await modern(b)
  await t.test('modern and v1 clients discover exactly eight typed tools on one endpoint',async()=>{
    const legacy=new LegacyClient({name:'twiggy-v1',version:'1.0.0'})
    clients.push(legacy)
    await legacy.connect(new LegacyTransport(url,options(a)))
    for (const list of [await alice.listTools(),await legacy.listTools()]) {
      assert.deepEqual(list.tools.map(x=>x.name).sort(),Object.keys(tools).sort())
      for (const tool of list.tools) {
        assert.equal(tool.inputSchema.type,'object',tool.name)
        assert.equal(tool.outputSchema?.type,'object',tool.name)
      }
    }
    const result=await legacy.callTool({name:'view_cart',arguments:{}})
    assert.equal(tools.view_cart.output.parse(result.structuredContent).lines.length,0)
  })
  await t.test('shared policy, safe menu data, input validation and separate carts',async()=>{
    const found=tools.search_restaurants.output.parse(await call(alice,'search_restaurants',{query:'D0001'}))
    assert.equal(found.restaurants[0]?.id,'R001')
    const menu=tools.get_menu.output.parse(await call(alice,'get_menu',{restaurant_id:'R007'}))
    assert(!('description' in menu.restaurant))
    await call(alice,'add_to_cart',{dish_id:'D0002'},'DIET_CONFLICT')
    await call(alice,'add_to_cart',{dish_id:'D0010'},'ALLERGEN_CONFLICT')
    await call(alice,'add_to_cart',{dish_id:'D0301'},'RESTAURANT_CLOSED')
    await call(alice,'add_to_cart',{dish_id:'D0001',quantity:3},'OVER_BUDGET')
    for (const req of [{name:'place_order',arguments:{}},{name:'add_to_cart',arguments:{dish_id:'D0001',user_id:'other'}}]) {
      // An SDK may reject an invalid call locally or return a protocol/tool error.
      const rejected=await alice.callTool(req).then(r=>r.isError===true,()=>true)
      assert(rejected)
    }
    const cart=tools.view_cart.output.parse(await call(alice,'view_cart'))
    assert.equal(cart.lines.length,0)
    await call(alice,'add_to_cart',{dish_id:'D0001',request_id:'add'})
    const other=tools.view_cart.output.parse(await call(bob,'view_cart'))
    assert.notEqual(cart.cart_id,other.cart_id)
    assert.equal(other.lines.length,0)
  })
  const preview=async(client:Client)=>tools.preview_order.output.parse(await call(client,'preview_order'))
  const count=async()=>Number((await pool.query('SELECT count(*) FROM orders')).rows[0].count)
  await t.test('foreign, fabricated, superseded, edited and expired previews fail without orders',async()=>{
    await call(alice,'place_order',{confirmation_id:'fake'},'INVALID_CONFIRMATION')
    const first=await preview(alice)
    await call(bob,'place_order',{confirmation_id:first.confirmation_id},'INVALID_CONFIRMATION')
    const second=await preview(alice)
    await call(alice,'place_order',{confirmation_id:first.confirmation_id},'INVALID_CONFIRMATION')
    await call(alice,'add_to_cart',{dish_id:'D0001',operation:'set',quantity:2})
    await call(alice,'place_order',{confirmation_id:second.confirmation_id},'INVALID_CONFIRMATION')
    const expired=await preview(alice)
    await pool.query(`UPDATE previews SET created_at=now()-interval '6 minutes',expires_at=now()-interval '1 second'
      WHERE digest=$1`,[digest(expired.confirmation_id)])
    await call(alice,'place_order',{confirmation_id:expired.confirmation_id},'PREVIEW_EXPIRED')
    assert.equal(await count(),0)
  })
  // Keep these two isolation tests in PLACED regardless of Neon round-trip time.
  // First check the real initial deadline. Dedicated lifecycle tests exercise progression.
  async function holdPlaced(id:string) {
    const result=await pool.query(`UPDATE orders SET next_transition_at=now()+interval '1 hour'
      WHERE id=$1 AND status='PLACED' AND next_transition_at=created_at+interval '10 seconds'`,[id])
    assert.equal(result.rowCount,1)
  }
  await t.test('place once, retry, isolate tracking and cancel idempotently',async()=>{
    const p=await preview(alice)
    assert.equal(p.total,686)
    const args={confirmation_id:p.confirmation_id,request_id:'buy'}
    const receipt=tools.place_order.output.parse(await call(alice,'place_order',args))
    assert('order_id' in receipt)
    await holdPlaced(receipt.order_id)
    assert.deepEqual(await call(alice,'place_order',args),receipt)
    await call(alice,'place_order',{confirmation_id:p.confirmation_id},'ALREADY_PLACED')
    const key={order_id:receipt.order_id}
    await call(bob,'track_order',key,'ORDER_NOT_FOUND')
    await call(bob,'cancel_order',key,'ORDER_NOT_FOUND')
    const tracked=tools.track_order.output.parse(await call(alice,'track_order',key))
    assert.equal(tracked.status,'PLACED')
    const cancelled=await call(alice,'cancel_order',key)
    assert.deepEqual(await call(alice,'cancel_order',key),cancelled)
    const final=tools.track_order.output.parse(await call(alice,'track_order',key))
    assert.deepEqual(final.timeline.map(e=>e.status),['PLACED','CANCELLED'])
    assert.equal(await count(),1)
  })
  await t.test('high value requires two distinct calls and no duplicate receipt',async()=>{
    await call(bob,'add_to_cart',{dish_id:'D0001',quantity:6})
    const p=await preview(bob)
    assert(p.requires_extra_confirmation)
    const args={confirmation_id:p.confirmation_id}
    const extra=tools.place_order.output.parse(await call(bob,'place_order',args))
    assert('additional_confirmation_id' in extra)
    assert.equal(await count(),1)
    await call(bob,'place_order',{...args,additional_confirmation_id:'wrong'},'INVALID_CONFIRMATION')
    assert.deepEqual(await call(bob,'place_order',args),extra)
    const final={...args,additional_confirmation_id:extra.additional_confirmation_id,request_id:'bulk'}
    const [x,y]=await Promise.all([call(bob,'place_order',final),call(bob,'place_order',final)])
    assert.deepEqual(x,y)
    assert.equal(await count(),2)
    assert.equal((await pool.query('SELECT stage FROM approvals')).rowCount,3)
  })
  await t.test('live clients lose access on credential revocation',async()=>{
    await pool.query('UPDATE access_tokens SET revoked_at=now() WHERE digest=$1',[digest(a)])
    assert.equal((await raw({Authorization:'Bearer '+a})).status,401)
    await assert.rejects(alice.listTools())
    await call(bob,'view_cart')
  })
  async function rest(token:string,path:string,body?:object,status=200) {
    const response=await fetch(origin+'/api/'+path,{
      method:body===undefined?'GET':'POST',
      headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    })
    assert.equal(response.status,status,path)
    assert.equal(response.headers.get('cache-control'),'no-store')
    return response.json() as Promise<Record<string,unknown>>
  }
  await t.test('REST and MCP race on one preview, then retry and cancel exactly once',async()=>{
    const token=await user(), client=await modern(token)
    const cart=await rest(token,'cart/items',{dish_id:'D0001'})
    await rest(token,'orders/preview',{user_id:'other'},400)
    await rest(token,'orders',{},400)
    const p=tools.preview_order.output.parse(await rest(token,'orders/preview',{expected_version:cart.version}))
    const args={confirmation_id:p.confirmation_id,request_id:'shared'}
    const before=await count()
    const [receipt,copy]=await Promise.all([rest(token,'orders',args),call(client,'place_order',args)])
    const placed=tools.place_order.output.parse(receipt)
    assert('order_id' in placed)
    await holdPlaced(placed.order_id)
    assert.deepEqual(placed,copy)
    assert.equal(await count(),before+1)
    await rest(token,'orders',{...args,confirmation_id:'different'},409)
    await rest(token,'cart/items',{dish_id:'D0001',expected_version:cart.version},409)
    assert.deepEqual((await rest(token,'cart')).lines,[])
    const path='orders/'+placed.order_id
    await rest(b,path,undefined,404)
    await rest(b,path+'/cancel',{},404)
    await rest(token,path+'/cancel',{order_id:placed.order_id},400)
    const cancel={request_id:'cancel',reason:'changed plans'}
    const [x,y]=await Promise.all([rest(token,path+'/cancel',cancel),rest(token,path+'/cancel',cancel)])
    assert.deepEqual(x,y)
    await rest(token,path+'/cancel',{...cancel,reason:'changed payload'},409)
    const tracked=tools.track_order.output.parse(await rest(token,path))
    assert.deepEqual(tracked.timeline.map(e=>e.status),['PLACED','CANCELLED'])
  })
  await t.test('high-value challenge reserves its key and competing purchases have one winner',async()=>{
    const token=await user(3000)
    await rest(token,'cart/items',{dish_id:'D0001',quantity:6})
    const {confirmation_id}=await rest(token,'orders/preview',{})
    const first={confirmation_id,request_id:'first'}
    const before=await count()
    const [one,two]=await Promise.all([rest(token,'orders',first),rest(token,'orders',first)])
    assert.deepEqual(one,two)
    assert.equal(one.code,'ADDITIONAL_CONFIRMATION_REQUIRED')
    assert.equal(await count(),before)
    const final={confirmation_id,additional_confirmation_id:one.additional_confirmation_id}
    await rest(token,'orders',{...final,request_id:'first'},409)
    const attempts=await Promise.all(['a','b'].map(request_id=>fetch(origin+'/api/orders',{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify({...final,request_id})
    })))
    assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409])
    const loser=await attempts.find(r=>r.status===409)!.json() as {error:{code:string}}
    assert.equal(loser.error.code,'ALREADY_PLACED')
    assert.equal(await count(),before+1)
  })
  await t.test('an edit racing placement cannot change a receipt or enter a fresh cart',async()=>{
    const token=await user()
    const cart=await rest(token,'cart/items',{dish_id:'D0001'})
    const {confirmation_id}=await rest(token,'orders/preview',{})
    const before=await count()
    const post=(path:string,body:object)=>fetch(origin+'/api/'+path,{
      method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
      body:JSON.stringify(body)
    })
    const [edit,buy]=await Promise.all([
      post('cart/items',{dish_id:'D0001',expected_version:cart.version}),
      post('orders',{confirmation_id})
    ])
    const after=await rest(token,'cart')
    if (buy.status===200) {
      assert.equal(edit.status,409)
      assert.equal((await buy.json() as {total:number}).total,343)
      assert.deepEqual(after.lines,[])
      assert.equal(await count(),before+1)
    } else {
      assert.equal(buy.status,422)
      assert.equal(edit.status,200)
      assert.equal(after.total,686)
      assert.equal(await count(),before)
    }
  })
  await t.test('price changes invalidate checkout and a failed event insert rolls back the purchase',async()=>{
    const token=await user()
    await rest(token,'cart/items',{dish_id:'D0001'})
    const stale=await rest(token,'orders/preview',{})
    await pool.query("UPDATE dishes SET price_paise=price_paise+100 WHERE id='D0001'")
    try {
      await rest(token,'orders',{confirmation_id:stale.confirmation_id},409)
    } finally {
      await pool.query("UPDATE dishes SET price_paise=price_paise-100 WHERE id='D0001'")
    }
    const {confirmation_id}=await rest(token,'orders/preview',{})
    const args={confirmation_id,request_id:'rollback'}
    const before=await count()
    await pool.query("ALTER TABLE events ADD CONSTRAINT block_event CHECK (kind <> 'order.status') NOT VALID")
    try { await rest(token,'orders',args,500) }
    finally { await pool.query('ALTER TABLE events DROP CONSTRAINT block_event') }
    assert.equal(await count(),before)
    const cart=tools.view_cart.output.parse(await call(await modern(token),'view_cart'))
    assert.equal(cart.lines.length,1)
    const receipt=await rest(token,'orders',args)
    assert.equal(await count(),before+1)
    const items=await pool.query('SELECT unit_paise,quantity FROM order_items WHERE order_id=$1',[receipt.order_id])
    assert.deepEqual(items.rows,[{unit_paise:34300,quantity:1}])
  })
  async function simulatedOrder() {
    const token=await user()
    await rest(token,'cart/items',{dish_id:'D0001'})
    const {confirmation_id}=await rest(token,'orders/preview',{})
    const receipt=tools.place_order.output.parse(await rest(token,'orders',{confirmation_id}))
    assert('order_id' in receipt)
    const id=receipt.order_id
    return {token,id,path:'orders/'+id}
  }
  const rewind=async(id:string,seconds:number)=>{
    await pool.query(`UPDATE orders SET next_transition_at=now()-$2::int*interval '1 second'
      WHERE id=$1`,[id,seconds])
    await pool.query(`UPDATE events e SET created_at=o.next_transition_at-interval '10 seconds'
      FROM orders o WHERE o.id=e.order_id AND o.id=$1`,[id])
  }
  const stream=(token:string,path:string,cursor='')=>fetch(origin+'/api/'+path+'/events',{
    headers:{Authorization:'Bearer '+token,'Last-Event-ID':cursor},signal:AbortSignal.timeout(12000)
  })
  await t.test('concurrent workers recover all missed deadlines once, SSE resumes only owned events',async()=>{
    const {token,id,path}=await simulatedOrder()
    await rewind(id,85)
    await Promise.all([advanceDue(pool),advanceDue(pool)])
    await advanceDue(pool)
    const snapshot=tools.track_order.output.parse(await rest(token,path))
    assert.deepEqual(snapshot.timeline.map(e=>e.status),['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED'])
    const start=Date.parse(snapshot.timeline[0]!.at)
    assert.deepEqual(snapshot.timeline.map(e=>Date.parse(e.at)-start),[0,10000,25000,55000,90000])
    assert.equal(snapshot.eta_minutes,0)
    await rest(token,path+'/cancel',{},409)
    assert.equal((await stream(b,path)).status,404)
    assert.equal((await stream(token,path,'bad')).status,400)
    const response=await stream(token,path)
    assert.match(response.headers.get('content-type')??'',/text\/event-stream/)
    const events=await response.text()
    const ids=[...events.matchAll(/^id: (\d+)$/gm)].map(m=>m[1]!)
    assert.equal(new Set(ids).size,5)
    const resumed=await (await stream(token,path,ids[2])).text()
    assert.deepEqual([...resumed.matchAll(/^id: (\d+)$/gm)].map(m=>m[1]),ids.slice(3))
    assert.match(resumed,/event: terminal/)
    assert.match(await (await stream(token,path,'0')).text(),/event: reset/)
  })
  await t.test('serverless reads catch up and cancellation cannot race past preparation',async()=>{
    const {token,id,path}=await simulatedOrder()
    await rewind(id,18)
    await Promise.all([advanceDue(pool),rest(token,path+'/cancel',{},409)])
    const tracked=tools.track_order.output.parse(await rest(token,path))
    assert.equal(tracked.status,'PREPARING')
    assert.deepEqual(tracked.timeline.map(e=>e.status),['PLACED','ACCEPTED','PREPARING'])
    await pool.query("UPDATE orders SET next_transition_at=now()-interval '40 seconds' WHERE id=$1",[id])
    const final=tools.track_order.output.parse(await call(await modern(token),'track_order',{order_id:id}))
    assert.equal(final.status,'DELIVERED')
  })
  await t.test('accepted cancellation stays terminal after another worker pass',async()=>{
    const {token,id,path}=await simulatedOrder()
    await rewind(id,1)
    await Promise.all([advanceDue(pool),rest(token,path+'/cancel',{})])
    await advanceDue(pool)
    const snapshot=tools.track_order.output.parse(await rest(token,path))
    assert.deepEqual(snapshot.timeline.map(e=>e.status),['PLACED','ACCEPTED','CANCELLED'])
    assert.equal((await pool.query('SELECT next_transition_at FROM orders WHERE id=$1',[id])).rows[0].next_transition_at,null)
  })
})
