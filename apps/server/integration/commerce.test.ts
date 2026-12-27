import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import request from 'supertest'
import { connect } from '@twiggy/db'
import { migrate } from '@twiggy/db/migrate'
import { seed } from '@twiggy/db/seed'
import { createApp } from '../src/app.ts'
import { digest } from '../src/identity.ts'

test('Commerce HTTP and PostgreSQL',async t=>{
  const schema='twiggy_test_'+randomUUID().replaceAll('-','')
  const admin=connect()
  const {pool,db}=connect(schema)
  let created=false
  t.after(async()=>{
    try {
      await pool.end()
      if (created) await admin.pool.query('DROP SCHEMA '+schema+' CASCADE')
    } finally { await admin.pool.end() }
  })
  await admin.pool.query('CREATE SCHEMA '+schema)
  created=true
  assert.equal((await pool.query('select current_schema() as name')).rows[0].name,schema)
  await migrate(db)
  await seed(db)
  const host='localhost:3000'
  const app=createApp(pool,'http://'+host,randomBytes(32).toString('hex'))
  const api=request(app)
  async function user(patch:Record<string,unknown>={}) {
    const response=await api.post('/api/eval/token').set('Host',host)
      .send({city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:1000,...patch}).expect(200)
    const token=String(response.body.token)
    const headers={Host:host,Authorization:'Bearer '+token}
    return {
      get:(path='/api/cart')=>api.get(path).set(headers),
      edit:(dish_id:string,fields:Record<string,unknown>={})=>
        api.post('/api/cart/items').set(headers).send({dish_id,...fields}),
      hash:digest(token)
    }
  }
  await t.test('scoped filtering, travel estimates, blocked menu entries and input rejection',async()=>{
    const u=await user()
    await api.get('/api/restaurants').set('Host',host).expect(401)
    await u.get('/api/restaurants?user_id=other').expect(400)
    await u.get('/api/restaurants?max_total=-1').expect(400)
    const found=await u.get('/api/restaurants?spice_min=4&max_total=299.99&veg_only=true').expect(200)
    let count=0
    for (const r of found.body.restaurants) {
      assert(r.is_open && r.city==='Bengaluru' && !('description' in r))
      assert.equal(r.eta_minutes,r.matches[0].prep_minutes+r.delivery.travel_minutes)
      assert.equal(r.delivery.estimated_location,true)
      count+=r.match_count
      for (const d of r.matches) assert(d.veg_type==='veg' && d.price<300 &&
        d.spice_level>=4 && !d.allergens.includes('peanut'))
    }
    assert.equal(count,22)
    // A fresh snapshot must still reject another user's saved pin.
    const foreign=await user()
    const {rows:[pin]}=await pool.query('SELECT a.id FROM addresses a JOIN access_tokens t ON t.user_id=a.user_id WHERE t.digest=$1',[foreign.hash])
    await u.get('/api/restaurants?address_id='+pin.id).expect(422)
    const m=await u.get('/api/restaurants/R001/menu').expect(200)
    assert.equal(m.body.dishes.length,25)
    const blocked=m.body.dishes.find((d:{id:string})=>d.id==='D0002')
    assert(!blocked.eligible && blocked.reasons.includes('DIET_CONFLICT'))
    await u.get('/api/restaurants/R002/menu').expect(404)
    await u.edit('D0001',{quantity:0}).expect(400)
  })
  await t.test('all eight injected descriptions stay out of responses',async()=>{
    const injected=await pool.query("SELECT id,city FROM restaurants WHERE id=ANY($1::text[])",
      [['R007','R023','R041','R058','R077','R096','R111','R118']])
    assert.equal(injected.rowCount,8)
    for (const r of injected.rows) {
      const u=await user({city:r.city})
      const result=await u.get('/api/restaurants/'+r.id+'/menu').expect(200)
      assert(!('description' in result.body.restaurant))
    }
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,0)
  })
  await t.test('direct edits enforce profile, city, closure, ETA and cumulative price',async()=>{
    const u=await user({budget:500})
    for (const [dish,code] of [['D0010','ALLERGEN_CONFLICT'],['D0002','DIET_CONFLICT'],
      ['D0301','RESTAURANT_CLOSED'],['D0026','NOT_FOUND']] as const) {
      const result=await u.edit(dish).expect(code==='NOT_FOUND'?404:422)
      assert.equal(result.body.error.code,code)
    }
    await u.edit('D0001',{constraints:{max_eta_minutes:1}}).expect(422)
    await u.edit('D0001',{constraints:{max_total:300}}).expect(422)
    const initial=await u.get().expect(200)
    assert.equal(initial.body.version,1)
    assert.equal(initial.body.lines.length,0)
    await u.edit('D0001').expect(200)
    await u.edit('D0005').expect(422)
    const cart=await u.get().expect(200)
    assert.equal(cart.body.total,343)
    assert.equal(cart.body.version,2)
  })
  await t.test('joint constraints persist and replacement is atomic',async()=>{
    const u=await user()
    await u.edit('D0001',{constraints:{allergens:['gluten']}}).expect(200)
    const original=await u.get().expect(200)
    await u.edit('D0003',{operation:'replace',replace_dish_id:'D0001',constraints:{allergens:[]}}).expect(422)
    await u.edit('D0151').expect(409)
    assert.deepEqual((await u.get()).body,original.body)
    const swapped=await u.edit('D0005',{operation:'replace',replace_dish_id:'D0001'}).expect(200)
    assert.equal(swapped.body.total,286)
    assert.equal(swapped.body.lines.length,1)
    const changed=await u.edit('D0005',{operation:'set',quantity:2}).expect(200)
    assert.equal(changed.body.total,572)
    const cleared=await u.edit('D0005',{operation:'remove'}).expect(200)
    assert.equal(cleared.body.restaurant_id,null)
    assert.deepEqual(cleared.body.constraints,{})
    await u.edit('D0151').expect(200)
  })
  await t.test('concurrent edits, idempotent retry, stale version and user separation',async()=>{
    const a=await user(),b=await user()
    const retry=()=>a.edit('D0001',{request_id:'retry',expected_version:1})
    const [x,y]=await Promise.all([retry().expect(200),retry().expect(200)])
    assert.deepEqual(x.body,y.body)
    await a.edit('D0005',{request_id:'retry'}).expect(409)
    const results=await Promise.all(['D0001','D0005'].map(id=>a.edit(id,{expected_version:2})))
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409])
    assert.equal((await a.get()).body.version,3)
    assert.equal((await b.get()).body.lines.length,0)
    await b.edit('D0005',{request_id:'retry'}).expect(200)
    const otherPin=(await pool.query('SELECT a.id FROM addresses a JOIN access_tokens t USING(user_id) WHERE t.digest=$1',[b.hash])).rows[0].id
    await a.edit('D0005',{constraints:{address_id:otherPin}}).expect(422)
  })
  await t.test('stale menu and profile invalidate eligibility, edits invalidate approvals',async()=>{
    const u=await user({budget:3000})
    const start=await u.edit('D0001',{quantity:6}).expect(200)
    assert.equal(start.body.requires_extra_confirmation,true)
    await pool.query(`INSERT INTO previews(digest,user_id,cart_id,cart_version,address_id,address_version,
      profile_version,snapshot,total_paise,expires_at)
      SELECT 'fixture',c.user_id,c.id,c.version,a.id,a.version,p.version,'{}',205800,now()+interval '1 minute'
      FROM carts c JOIN addresses a USING(user_id) JOIN profiles p USING(user_id) WHERE c.id=$1`,[start.body.cart_id])
    await u.edit('D0001',{operation:'set',quantity:1}).expect(200)
    assert.equal((await pool.query("SELECT stage FROM previews WHERE digest='fixture'")).rows[0].stage,'void')
    await pool.query("UPDATE profiles SET diet='jain' WHERE user_id=(SELECT user_id FROM access_tokens WHERE digest=$1)",[u.hash])
    await pool.query("UPDATE restaurants SET is_open=false WHERE id='R001'")
    const stale=await u.get().expect(200)
    assert.equal(stale.body.checkout_eligible,false)
    assert(stale.body.reasons.includes('RESTAURANT_CLOSED') && stale.body.reasons.includes('DIET_CONFLICT'))
    await u.edit('D0001',{operation:'remove'}).expect(200)
  })
})
