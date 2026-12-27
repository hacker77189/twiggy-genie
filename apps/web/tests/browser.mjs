import {groups} from './groups.mjs'
import {chromium,expect} from '@playwright/test'
import {connect} from '@twiggy/db'
import {migrate} from '@twiggy/db/migrate'
import {seed} from '@twiggy/db/seed'
import {randomBytes,randomUUID} from 'node:crypto'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {resolve} from 'node:path'
import {existsSync} from 'node:fs'
import assert from 'node:assert/strict'
import {setTimeout as delay} from 'node:timers/promises'

const liveSarvam=process.argv.includes('--sarvam')
async function run(){
if(liveSarvam&&(!process.env.SARVAM_API_KEY?.trim()||process.env.GENIE_MODE==='local'))
  throw Error('Live check requires SARVAM_API_KEY and GENIE_MODE other than local')
const schema='twiggy_test_'+randomUUID().replaceAll('-','')
const admin=connect()
const {pool,db}=connect(schema)
let created=false,browser,app
const server=createServer()
try{
  await admin.pool.query('CREATE SCHEMA '+schema)
  created=true
  assert.equal((await pool.query('SELECT current_schema() AS name')).rows[0].name,schema)
  await migrate(db)
  await seed(db)
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const port=server.address().port
  const origin='http://127.0.0.1:'+port
  Object.assign(process.env,{NODE_ENV:'development',APP_ORIGIN:origin,TWIGGY_TEST_SCHEMA:schema,GENIE_MODE:liveSarvam?'sarvam':'local',
    BETTER_AUTH_SECRET:randomBytes(48).toString('hex'),NEXT_TELEMETRY_DISABLED:'1'})
  const {default:next}=await import('next')
  app=next({dev:true,dir:resolve(import.meta.dirname,'..'),hostname:'127.0.0.1',port,webpack:true})
  await app.prepare()
  server.on('request',app.getRequestHandler())
  server.on('upgrade',app.getUpgradeHandler())
  const channel=process.platform==='win32'?(existsSync('C:/Program Files/Google/Chrome/Application/chrome.exe')?'chrome':'msedge'):undefined
  browser=await chromium.launch({channel,headless:true})
  const page=await browser.newPage({viewport:{width:1366,height:840},reducedMotion:'reduce'})
  page.setDefaultTimeout(90000)
  const check=expect.configure({timeout:90000})
  const button=name=>page.getByRole('button',{name,exact:true})
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  let resumeHome
  const gate=new Promise(resolve=>{resumeHome=resolve})
  await page.route('**/api/home',async route=>{await gate;await route.continue()},{times:1})
  const starting=page.waitForRequest('**/api/home')
  await page.goto(origin,{waitUntil:'domcontentloaded'})
  try{
    await starting
    await check(page.getByText('What are you craving?')).toBeVisible()
    await check(page.getByText('Kitchen ticket')).toBeVisible()
    await check(button('Sign in')).toBeDisabled()
  }finally{resumeHome()}
  await check(button('Sign in')).toBeEnabled()
  const composer=page.getByLabel('Message Genie')
  const speaker=button('Read replies aloud')
  await check(speaker).toHaveAttribute('aria-pressed','true')
  await check(page.locator('.genieFace')).toHaveAttribute('data-talking','false')
  await speaker.click()
  await page.reload({waitUntil:'domcontentloaded'})
  await check(speaker).toHaveAttribute('aria-pressed','false')
  await check(page.getByText('What are you craving?')).toBeVisible()
  await check(page.locator('.examples button')).toHaveCount(3)
  for(const width of [360,768,821,1366]){
    await page.setViewportSize({width,height:740})
    await check(page.locator(width<=820?'.bar':'aside .ticket')).toBeVisible()
    await check(composer).toBeInViewport()
    assert(await page.evaluate(()=>['header .wrap','.composer form','.welcome','.voiceTools'].every(selector=>{
      const el=document.querySelector(selector)
      return el&&el.scrollWidth<=el.clientWidth+1
    })),'Overflow at '+width+'px')
  }
  await composer.fill('A vegetarian lunch')
  await composer.press('Shift+Enter')
  await composer.pressSequentially('under 500')
  await check(composer).toHaveValue('A vegetarian lunch\nunder 500')
  await composer.fill('')
  assert.equal((await page.request.get(origin+'/mcp')).status(),401)
  await button('Sign in').click()
  await button('New here? Create an account').click()
  await page.getByLabel('Name',{exact:true}).fill('Test diner')
  await page.getByLabel('Email',{exact:true}).fill(randomUUID()+'@example.com')
  await page.getByLabel('Password',{exact:true}).fill(randomBytes(20).toString('hex'))
  const [signup]=await Promise.all([
    page.waitForResponse(r=>r.request().method()==='POST'&&r.url()===origin+'/api/auth/sign-up/email'),
    button('Create account').click()
  ])
  assert.ok(signup.ok(),'Account creation failed with HTTP '+signup.status())
  await page.getByLabel('Delivery address',{exact:true}).fill('Test pin, Bengaluru')
  await page.getByLabel('Latitude').fill('12.9716')
  await page.getByLabel('Longitude').fill('77.5946')
  await page.getByLabel('Default budget',{exact:false}).fill('3000')
  const redundantReads=[]
  const watchRead=req=>{
    const path=new URL(req.url()).pathname
    if(req.method()==='GET'&&['/api/voice','/api/cart'].includes(path))redundantReads.push(path)
  }
  page.on('request',watchRead)
  await button('Save profile').click()
  await check(page.getByRole('dialog')).toHaveCount(0)
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM users')).rows[0].n,1)
  const send=async text=>{
    await page.getByLabel('Message Genie').fill(text)
    await button('Send message').click()
  }
  if(liveSarvam){
    // Use synthetic audio only. No microphone permission, real user recording or checkout.
    const headers={Origin:origin}
    const menu=page.getByLabel('Voice and reply language')
    await menu.selectOption('sarvam:hi-IN')
    const audio=await page.request.post(origin+'/api/voice/read',{headers,
      data:{text:'Please show me vegetarian masala dosa options.',language:'en-IN'}})
    assert.equal(audio.status(),200,'Bulbul speech synthesis')
    const wav=await audio.body()
    assert.equal(wav.subarray(0,4).toString(),'RIFF')
    const speech=await page.request.post(origin+'/api/voice/listen',{
      headers:{...headers,'Content-Type':'audio/wav'},data:wav})
    assert.equal(speech.status(),200,'Saaras speech recognition')
    const {text}=await speech.json()
    assert.match(text,/dosa|dosai|दोसा|डोसा/i)
    console.log('Synthetic voice round trip passed:',text)
    const response=page.waitForResponse(r=>r.url()===origin+'/api/chat'&&r.request().method()==='POST')
    await send(text)
    const chat=await response
    assert.equal(chat.status(),200)
    const stream=await chat.text()
    const events=stream.split('\n\n').filter(line=>line.startsWith('event: tool_start'))
      .map(line=>JSON.parse(line.split('data: ')[1]))
    console.log('Search filters:',events.filter(e=>e.name==='search_restaurants').map(e=>e.input))
    assert.match(stream,/search_restaurants/)
    assert.match(stream,/event: suggestion/)
    assert.doesNotMatch(stream,/event: (blocked|error|receipt|preview)|"name":"(add_to_cart|place_order)"/)
    await check(page.locator('.dish h3').first()).toHaveText(/masala dosa/i)
    const translated=page.locator('.bubble span[lang="hi-IN"]').last()
    await expect(translated).toHaveText(/\p{Script=Devanagari}/u,{timeout:10000})
    console.log('Sarvam chat, MCP search and Hindi reply passed:',await translated.innerText())
    await menu.selectOption('sarvam:en-IN')
    const followUp=async message=>{
      const pending=page.waitForResponse(r=>r.url()===origin+'/api/chat'&&r.request().method()==='POST')
      await send(message)
      const response=await pending
      assert.equal(response.status(),200)
      const raw=await response.text()
      assert.doesNotMatch(raw,/event: (error|receipt)|confirmation_id|"name":"place_order"/)
      const frames=raw.trim().split(/\r?\n\r?\n/).map(chunk=>{
        const [event,data]=chunk.split(/\r?\n/)
        return {event:event.slice(7),data:JSON.parse(data.slice(6))}
      })
      return name=>frames.filter(f=>f.event===name).map(f=>f.data)
    }
    const refined=await followUp('Show me the cheapest of those, still vegetarian and under 900 rupees total.')
    const filter=refined('tool_start').find(t=>t.name==='search_restaurants')?.input
    assert.equal(filter?.rank,'cheapest')
    assert.match(filter?.query??'',/masala dosa/i)
    assert.equal(filter.diet,'veg')
    assert.equal(filter.max_total,899.99)
    assert.equal(refined('preview').length,0)
    const choices=refined('suggestion')
    assert(choices.length>0)
    const comparison=await followUp('Compare these')
    assert.equal(comparison('tool_start').at(-1)?.name,'get_menu')
    assert(comparison('text')[0].text.includes('Option 1 costs '+choices[0].dish.price+' rupees'))
    const second=choices.length>1
    const chosen=choices[second?1:0].dish
    assert.match(chosen.name,/masala dosa/i)
    const add=await followUp(second?'Add the second one':'Add the first one')
    const preview=add('preview')[0]
    assert.equal(preview.items[0].dish_id,chosen.id)
    assert.equal(preview.total,chosen.price)
    const changed=await followUp('Make it two')
    assert.equal(changed('preview')[0].total,chosen.price*2)
    assert.equal(changed('preview')[0].items[0].quantity,2)
    const declined=await followUp('No')
    assert.equal(declined('preview').length,0)
    assert.equal((await pool.query('SELECT sum(quantity)::int AS n FROM cart_items')).rows[0].n,2)
    console.log('Ranked refinement, displayed selection, two portions, preview and refusal passed')
    assert.equal((await pool.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,0)
    assert.deepEqual(errors,[])
    return
  }
  await send('show D0001')
  await check(button('Add')).toBeEnabled()
  page.off('request',watchRead)
  assert.deepEqual(redundantReads,[],'Empty ticket and successful search should need no separate voice or cart reads')
  await button('Add').click()
  await check(page.getByRole('article',{name:'Kitchen ticket'}).getByText('₹343',{exact:true}).first()).toBeVisible()
  const restored=await page.request.get(origin+'/api/home')
  assert.equal(restored.status(),200)
  assert.equal((await restored.json()).emptyCart,undefined,'A populated ticket needs a fresh quote')
  await page.setViewportSize({width:360,height:740})
  await check(page.locator('.bar')).toBeVisible()
  assert(await page.evaluate(()=>document.documentElement.scrollWidth<=360))
  await page.locator('.bar').click()
  await check(page.locator('.sheet .budget progress')).toHaveAttribute('value','343')
  await check(page.locator('.sheet .ticketHead')).toContainText('In progress')
  await button('Review order').click()
  await check(button('Place order · ₹343')).toBeEnabled()
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,0)
  await button('Place order · ₹343').click()
  // Wait for the first committed timeline, not just the receipt shell.
  await check(page.locator('.tracking li.complete').first()).toBeVisible()
  await check(page.locator('.bar')).toContainText('₹343')
  await page.locator('.bar').click()
  await check(page.locator('.sheet .stamp')).toContainText('Placed')
  await check(page.locator('.sheet .line')).toHaveCount(1)
  await check(page.locator('.sheet .total')).toContainText('₹343')
  await check(page.locator('.sheet .stepper, .sheet .primary')).toHaveCount(0)
  await button('Close ticket').click()
  await check(page.locator('.sheet')).not.toBeVisible()
  assert.equal((await pool.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,1)
  const settings=await page.request.get(origin+'/api/preferences')
  assert.equal((await settings.json()).enabled,true)
  const update=async enabled=>{
    const result=await page.request.patch(origin+'/api/preferences',{headers:{Origin:origin},data:{enabled,reset:true}})
    assert.equal(result.status(),200)
    const current=await page.request.get(origin+'/api/preferences')
    assert.deepEqual(await current.json(),{enabled,usual:null})
  }
  await update(false)
  await update(true)
  if(process.env.TWIGGY_GROUP_TEST==='1')await groups(browser,page,origin,check,pool)
  assert.deepEqual(errors,[])
}finally{
  await browser?.close()
  server.close()
  server.closeAllConnections()
  await app?.close()
  await pool.end()
  try{if(created)await dropAfterDrain(admin.pool,schema)}
  finally{await admin.pool.end()}
}
}

async function dropAfterDrain(pool,schema){
  assert.match(schema,/^twiggy_test_[0-9a-f]{32}$/)
  // Closing the HTTP stream does not cancel a transaction already running in Neon.
  // Wait without holding any locks, then bound the race with a final in-flight read.
  const deadline=Date.now()+30000
  const client=await pool.connect()
  try{
    await client.query("SET lock_timeout='750ms'")
    while(Date.now()<deadline){
      const {rowCount}=await client.query(`SELECT 1 FROM pg_locks l
        JOIN pg_class c ON c.oid=l.relation
        JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname=$1 AND l.pid<>pg_backend_pid() LIMIT 1`,[schema])
      if(!rowCount){
        try{await client.query('DROP SCHEMA '+schema+' CASCADE');return}
        catch(e){if(!['40P01','55P03'].includes(e.code))throw e}
      }
      await delay(250)
    }
    throw Error('Timed out draining browser test schema '+schema)
  }finally{client.release(true)}
}

// Next dev can retain watchers and install exception handlers. Exit only after cleanup.
run().then(()=>{
  console.log(liveSarvam?'Live Sarvam browser check and schema cleanup passed':'Desktop and 360px checkout, tracking and schema cleanup passed')
  process.exit(0)
},error=>{console.error(error);process.exit(1)})
