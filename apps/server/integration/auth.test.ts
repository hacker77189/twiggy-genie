import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID, randomBytes } from 'node:crypto'
import request from 'supertest'
import { connect } from '@twiggy/db'
import { migrate } from '@twiggy/db/migrate'
import { createApp } from '../src/app.ts'
import { digest } from '../src/identity.ts'

test('HTTP authentication with PostgreSQL',async t=>{
  const schema='twiggy_test_'+randomUUID().replaceAll('-','')
  const admin=connect()
  t.after(async ()=>{await admin.pool.end()})
  await admin.pool.query('CREATE SCHEMA '+schema)
  const {pool,db}=connect(schema)
  t.after(async ()=>{
    await pool.end()
  })
  // Use a separate cleanup connection so teardown is independent of hook ordering.
  t.after(async ()=>{
    const cleanup=connect()
    try {await cleanup.pool.query('DROP SCHEMA '+schema+' CASCADE')}
    finally {await cleanup.pool.end()}
  })
  // Never run the forced rollback test against a shared schema.
  const target = await pool.query('SELECT current_schema() AS name')
  assert.equal(target.rows[0].name,schema)
  await migrate(db)
  const origin='http://localhost:3000'
  const host='localhost:3000'
  const app=createApp(pool,origin,randomBytes(32).toString('hex'))
  const profile={city:'Pune',diet:'jain',allergens:['tree_nut'],budget:0}
  const evaluate=()=>request(app).post('/api/eval/token').set('Host',host)
  const get=(token:string,path='/api/profile')=>request(app).get(path).set('Host',host).set('Authorization','Bearer '+token)

  await t.test('exact eval contract, isolated repeat calls and expired token rejection',async()=>{
    const [a,b]=await Promise.all([evaluate().send(profile).expect(200),evaluate().send(profile).expect(200)])
    assert.deepEqual(Object.keys(a.body),['token'])
    assert.equal(a.headers['cache-control'],'no-store')
    assert.notEqual(a.body.token,b.body.token)
    await get(a.body.token).expect(200,{...profile,version:1})
    const ac=await get(a.body.token,'/api/cart').expect(200)
    const bc=await get(b.body.token,'/api/cart?user_id='+ac.body.id).expect(200)
    assert.notEqual(ac.body.id,bc.body.id)
    const rows=await pool.query(`SELECT u.id,a.estimated,t.digest,c.id AS cart_id FROM users u
      JOIN addresses a ON a.user_id=u.id JOIN access_tokens t ON t.user_id=u.id
      JOIN carts c ON c.user_id=u.id WHERE u.is_eval AND NOT EXISTS
        (SELECT 1 FROM cart_items i WHERE i.cart_id=c.id)`)
    assert.equal(rows.rowCount,2)
    assert.equal(new Set(rows.rows.map(r=>r.id)).size,2)
    assert(rows.rows.every(r=>r.estimated && r.digest!==a.body.token))
    assert(rows.rows.some(r=>r.digest===digest(a.body.token)))
    await request(app).patch('/api/profile').set('Host',host).set('Authorization','Bearer '+a.body.token)
      .send({diet:'nonveg'}).expect(403)
    await pool.query("UPDATE access_tokens SET created_at=now()-interval '2 days',expires_at=now()-interval '1 day' WHERE digest=$1",[digest(a.body.token)])
    await get(a.body.token).expect(401)
    await get(b.body.token).expect(200)
  })
  await t.test('bad profiles, untrusted origin and missing credentials fail closed',async()=>{
    const before=(await pool.query('SELECT count(*) FROM users')).rows[0].count
    for (const patch of [{user_id:'other'},{budget:-1},{diet:'unknown'},{allergens:['invalid']}])
      await evaluate().send({...profile,...patch}).expect(400)
    await evaluate().set('Origin','https://untrusted.invalid').send(profile).expect(403)
    await evaluate().send('plain text').expect(415)
    await request(app).get('/api/profile').set('Host',host).expect(401)
    assert.equal((await pool.query('SELECT count(*) FROM users')).rows[0].count,before)
    const result=await evaluate().send({city:'mumbai',diet:'eggetarian'}).expect(200)
    await get(result.body.token).expect(200,{city:'Mumbai',diet:'eggetarian',budget:500,allergens:[],version:1})
  })
  await t.test('token insertion failure rolls back user, address, profile and cart',async()=>{
    await pool.query('ALTER TABLE access_tokens ADD CONSTRAINT force_failure CHECK(false) NOT VALID')
    const counts=async()=> (await pool.query(`SELECT (SELECT count(*) FROM users) AS users,
      (SELECT count(*) FROM profiles) AS profiles,(SELECT count(*) FROM carts) AS carts,
      (SELECT count(*) FROM addresses) AS addresses`)).rows[0]
    const before=await counts()
    try {
      await evaluate().send(profile).expect(500)
      assert.deepEqual(await counts(),before)
    } finally {await pool.query('ALTER TABLE access_tokens DROP CONSTRAINT force_failure')}
  })
  await t.test('two browser sessions isolate profile, address and token management',async()=>{
    const alice=request.agent(app), bob=request.agent(app)
    const headers={Host:host,Origin:origin}
    const password=randomBytes(24).toString('hex')
    for (const [agent,name] of [[alice,'alice'],[bob,'bob']] as const) {
      await agent.post('/api/auth/sign-up/email').set(headers).send({email:name+'@example.org',name,password}).expect(200)
      await agent.patch('/api/profile').set(headers).send({...profile,city:name==='alice'?'Pune':'Delhi'}).expect(200)
    }
    await alice.patch('/api/profile').set('Host',host).send({budget:400}).expect(403)
    await alice.patch('/api/profile').set(headers).send({budget:400}).expect(200,{...profile,budget:400,version:2})
    await bob.get('/api/profile').set(headers).expect(200,{...profile,city:'Delhi',version:1})
    await alice.get('/api/profile').set(headers).set('Authorization','Bearer bad').expect(401)
    const pin={city:'Pune',address:'Sample address',lat:18.52,lng:73.85}
    const added=await alice.post('/api/addresses').set(headers).send(pin).expect(201)
    const home=await alice.get('/api/home').set(headers).expect(200)
    assert.match(home.headers['cache-control']??'',/no-store/)
    assert.equal(home.body.user.email,'alice@example.org')
    assert.equal(home.body.profile.budget,400)
    assert.equal(home.body.pin.id,added.body.id)
    assert.deepEqual(home.body.orders,[])
    assert.equal(typeof home.body.voice,'boolean')
    assert.deepEqual(home.body.emptyCart.lines,[])
    assert.equal(home.body.emptyCart.checkout_eligible,false)
    const {id:cartId,...ticket}=(await alice.get('/api/cart').set(headers).expect(200)).body
    assert.equal(cartId,home.body.emptyCart.cart_id)
    assert.deepEqual(ticket,home.body.emptyCart)
    assert.equal((await bob.get('/api/home').set(headers).expect(200)).body.pin,undefined)
    await alice.get('/api/home').set(headers).set('Authorization','Bearer bad').expect(403)
    assert.equal((await request(app).get('/api/home').set(headers).expect(200)).body,null)
    const path='/api/addresses/'+added.body.id
    await bob.get(path).set(headers).expect(404)
    await bob.put(path).set(headers).send({...pin,address:'Changed'}).expect(404)
    await bob.delete(path).set(headers).expect(404)
    await bob.get('/api/addresses').set(headers).expect(200,[])
    await alice.get(path).set(headers).expect(200,added.body)
    const key=await alice.post('/api/tokens').set(headers).send({}).expect(201)
    const revoke='/api/tokens/'+key.body.id
    await bob.delete(revoke).set(headers).expect(404)
    await get(key.body.token).expect(200)
    await alice.delete(revoke).set(headers).expect(204)
    await get(key.body.token).expect(401)
    await alice.post('/api/auth/sign-out').set(headers).send({}).expect(200)
    await alice.get('/api/profile').set(headers).expect(401)
    await alice.post('/api/auth/sign-in/email').set(headers).send({email:'alice@example.org',password}).expect(200)
    await alice.get('/api/profile').set(headers).expect(200)
  })
})
