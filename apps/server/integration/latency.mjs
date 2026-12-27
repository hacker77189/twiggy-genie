import {randomBytes,randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {before,compare,report} from '../../../scripts/compare.mjs'

// The release branch pin is mandatory. No production credentials or external models.
const url=new URL(process.env.DATABASE_URL)
const pin=readFileSync(new URL('../../../.local/neon-development.sha256',import.meta.url),'utf8').trim()
if(!['postgres:','postgresql:'].includes(url.protocol)||!url.hostname.endsWith('.neon.tech')||
   url.hostname.includes('-pooler')||(url.port&&url.port!=='5432')||!url.password||
   url.searchParams.size!==2||url.searchParams.get('sslmode')!=='require'||
   url.searchParams.get('channel_binding')!=='require'||
   createHash('sha256').update(url.hostname+url.pathname).digest('hex')!==pin)
  throw Error('Use the pinned direct Neon development connection from release verification.')
process.env.GENIE_MODE='local'
process.env.NODE_ENV='test'
const {connect}=await import('@twiggy/db')
const {migrate}=await import('@twiggy/db/migrate')
const {seed}=await import('@twiggy/db/seed')
const versions={before:await before('apps/server/src/app.ts'),after:await import('../src/app.ts')}
const admin=connect()
const cleanup=[]
const stats={before:{},after:{}}
const queries={before:{},after:{}}

async function start(side){
  const schema='twiggy_test_'+randomUUID().replaceAll('-','')
  await admin.pool.query('CREATE SCHEMA '+schema)
  cleanup.push(()=>admin.pool.query('DROP SCHEMA '+schema+' CASCADE'))
  const {pool,db}=connect(schema)
  cleanup.push(()=>pool.end())
  // Count round trips only in these disposable pools. Never record SQL or bind values.
  let queriesSent=0
  pool.on('connect',client=>{
    const query=client.query
    client.query=function(...args){
      queriesSent++
      return Reflect.apply(query,this,args)
    }
  })
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema)
  await migrate(db)
  await seed(db)
  const server=createServer()
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  cleanup.push(()=>{server.close();server.closeAllConnections()})
  const origin='http://127.0.0.1:'+server.address().port
  server.on('request',versions[side].createApp(pool,origin,randomBytes(48).toString('hex')))
  const headers={'Content-Type':'application/json'}
  async function request(path,body,status=200,options={}){
    const res=await fetch(origin+'/api/'+path,{headers,method:body?'POST':'GET',...options,
      redirect:'error',signal:AbortSignal.timeout(60000),body:body?JSON.stringify(body):undefined})
    const data=await res.text()
    assert.equal(res.status,status,path+' returned HTTP '+res.status)
    return path==='chat'?data:JSON.parse(data)
  }
  const {token}=await request('eval/token',{diet:'veg',allergens:['peanut'],city:'Bengaluru',budget:2000})
  headers.Authorization='Bearer '+token
  // A real session exercises the same group access checks as the browser.
  const browser={Origin:origin,'Content-Type':'application/json'}
  const signup=await fetch(origin+'/api/auth/sign-up/email',{method:'POST',headers:browser,
    body:JSON.stringify({name:'Benchmark',email:randomUUID()+'@example.org',password:randomBytes(30).toString('hex')})})
  assert.equal(signup.status,200)
  await signup.arrayBuffer()
  browser.Cookie=signup.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ')
  assert(browser.Cookie)
  await request('addresses',{city:'Bengaluru',address:'Benchmark pin',lat:12.9716,lng:77.5946},201,{headers:browser})
  await request('profile',{city:'Bengaluru',diet:'veg',allergens:['peanut'],budget:2000},200,{method:'PATCH',headers:browser})
  const {id}=await request('groups',{restaurant_id:'R001'},201,{headers:browser})
  const group={headers:{...browser,'X-Twiggy-Group':id}}
  await request('cart/items',{dish_id:'D0001'},200,group)
  async function sync(){
    if(side==='after')return request('groups/'+id+'/snapshot',undefined,200,{headers:browser})
    const [info,cart,menu]=await Promise.all([
      request('groups/'+id,undefined,200,{headers:browser}),
      request('cart',undefined,200,group),request('restaurants/R001/menu',undefined,200,group)])
    return {info,cart,menu}
  }
  return {request,sync,queryCount:()=>queriesSent,preferences:()=>request('preferences',undefined,200,{headers:browser})}
}

try{
  const clients={before:await start('before'),after:await start('after')}
  const samples=await compare(10,async(side,i,measure)=>{
    const {request,sync,preferences,queryCount}=clients[side]
    async function time(name,run){
      const start=queryCount()
      const value=await measure(name,run)
      if(i>=0)(queries[side][name]??=[]).push(queryCount()-start)
      return value
    }
    const prefs=await time('preferences',preferences)
    const group=await time('group refresh',sync)
    assert.equal(group.cart.version,group.info.version)
    assert.equal(group.cart.total,343)
    assert.equal(group.info.members[0].key,group.info.items[0].key)
    const {cart_id:groupId,id:groupAlias,...groupCart}=group.cart
    const run=(label,path,body)=>time(label,()=>request(path,body))
    const search=await run('search','restaurants?query=dosa')
    const menu=await run('menu','restaurants/R001/menu')
    const current=await run('cart','cart')
    const quantity=i%2===0?2:1
    const command={dish_id:'D0001',operation:current.lines.length?'set':'add',quantity,
      expected_version:current.version,request_id:randomUUID()}
    const edited=await run('cart edit','cart/items',command)
    assert.equal(edited.total,343*quantity)
    const preview=await run('preview','orders/preview',{expected_version:edited.version})
    assert.equal(preview.total,edited.total)
    const raw=await run('chat via MCP','chat',{conversation_id:randomUUID(),turn_id:randomUUID(),text:'show D0001'})
    assert.doesNotMatch(raw,/event: (error|receipt)/)
    assert.match(raw,/event: cart/)
    const calls=raw.split('\n\n').filter(f=>f.startsWith('event: tool_result')).map(f=>JSON.parse(f.split('data: ')[1]))
    assert(calls.length>0&&calls.every(c=>c.ok))
    if(i>=0)for(const c of calls){
      assert(Number.isFinite(c.elapsed_ms))
      ;(stats[side]['MCP '+c.name]??=[]).push(c.elapsed_ms)
    }
    if(i===-1){
      assert.deepEqual(await request('cart/items',command),edited)
      const blocked=await request('cart/items',{dish_id:'D0002'},422)
      assert.equal(blocked.error.code,'DIET_CONFLICT')
      assert.equal((await request('cart')).version,edited.version)
    }
    console.log(side,i<0?'warm-up':'round '+(i+1))
    const {cart_id,id,...cart}=current
    const {cart_id:updatedId,...updated}=edited
    const {confirmation_id,expires_at,...quote}=preview
    return {prefs,groupCart,groupMenu:group.menu,search,menu,cart,updated,quote,calls:calls.map(c=>c.name)}
  })
  for(const side of Object.keys(stats))Object.assign(samples[side],stats[side])
  const avg=a=>a.reduce((sum,n)=>sum+n,0)/a.length
  console.table(Object.keys(queries.before).map(name=>({name,
    beforeQueries:avg(queries.before[name]),afterQueries:avg(queries.after[name])})))
  report('neon',samples,queries)
}finally{
  const failures=[]
  for(const release of [...cleanup.reverse(),()=>admin.pool.end()]){
    try{await release()}catch(e){failures.push(e)}
  }
  if(failures.length)throw new AggregateError(failures,'Failed to clean up benchmark schemas')
}
