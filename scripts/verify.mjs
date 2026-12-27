// Standalone verification for Node 24 on a machine with npm registry access.
// Default to disposable PostgreSQL. --neon explicitly selects a pinned development branch.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createRequire } from 'node:module'

process.chdir(resolve(import.meta.dirname,'..'))
const tools = resolve('.local/verification')
mkdirSync(tools,{recursive:true})
if (!existsSync(join(tools,'package.json'))) writeFileSync(join(tools,'package.json'),JSON.stringify({private:true}))
const release=process.argv.includes('--release')
if(release&&process.argv.length!==3)throw Error('Run --release on its own')
const neon = release || process.argv.includes('--neon')
const liveSarvam=process.argv.includes('--sarvam')
if(liveSarvam&&(!neon||process.argv.some(s=>s.startsWith('--phase')||s==='--web-only')))
  throw Error('Use --neon --sarvam on its own')
const phase10=release||process.argv.includes('--phase10')
const phase9 = phase10 || process.argv.includes('--phase9')
const phase8 = liveSarvam || phase9 || process.argv.includes('--phase8')
const webOnly=process.argv.includes('--web-only')
if(phase9 && !phase10 && webOnly)throw Error('Run --neon --phase9 without --web-only')
if(webOnly && (!phase8 || !neon)) throw Error('Use --neon --phase8 --web-only')
const phase7 = phase8 || process.argv.includes('--phase7')
const phase6 = phase7 || process.argv.includes('--phase6')
const phase5 = phase6 || process.argv.includes('--phase5')
const phase4 = phase5 || process.argv.includes('--phase4')
const phase3 = phase4 || process.argv.includes('--phase3')
if (phase3 && !neon) throw new Error('Use --neon --phase3')
const report = resolve(phase10 && webOnly ? '.local/phase10-web-results.json' : phase10 ? '.local/phase10-results.json' : phase9 ? '.local/phase9-results.json' : webOnly ? '.local/phase8-web-results.json' : phase8 ? '.local/phase8-results.json' : phase7 ? '.local/phase7-results.json' : phase6 ? '.local/phase6-results.json' : phase5 ? '.local/phase5-results.json' : phase4 ? '.local/phase4-results.json' : phase3 ? '.local/phase3-results.json' : neon ? '.local/neon-results.json' : '.local/phase-1-2-results.json')
const results = {started:new Date().toISOString(), target:neon?'neon-development':'temporary', node:process.version, checks:{}, complete:false}
const resultPath=release?resolve('.local/release-results.json'):liveSarvam?resolve('.local/phase10-5-results.json'):report
const save = () => writeFileSync(resultPath,JSON.stringify(results,null,2)+'\n')
const env = {...process.env, npm_config_cache:join(tools,'npm-cache'), NODE_ENV:'test', DATABASE_URL:'', BETTER_AUTH_SECRET:''}
const npm = process.platform === 'win32'
  ? [process.execPath,join(dirname(process.execPath),'node_modules/npm/bin/npm-cli.js')] : ['npm']
const pnpm = join(tools,'node_modules/pnpm/bin/pnpm.cjs')
function run([command,...args],overrides={}) {
  return new Promise((done,reject)=>{
    const compiler=args.at(-1)==='typecheck'
    const child=spawn(command,args,{env:{...env,...overrides},stdio:compiler?['inherit','pipe','inherit']:'inherit'})
    let diagnostics=''
    if (compiler) {
      child.stdout.setEncoding('utf8')
      child.stdout.on('data',chunk=>{
        process.stdout.write(chunk)
        diagnostics+=chunk
      })
    }
    child.on('error',reject)
    child.on('close',code=>{
      // Wait for stdout to drain before recording the compiler result.
      try {
        if (compiler) writeFileSync(resolve('.local/typecheck.txt'),diagnostics)
      } catch (error) { return reject(error) }
      if (code===0) done()
      else reject(new Error('Exit '+code))
    })
  })
}
async function check(name, work) {
  console.log('\n--- '+name+' ---')
  results.checks[name]='running'
  save()
  try { await work(); results.checks[name]='passed' }
  catch (e) { results.checks[name]='failed'; console.error(name,e.message) }
  save()
}
const install = pkg => run([...npm,'install','--prefix',tools,'--no-audit','--no-fund',
  '--fetch-retries=1','--fetch-timeout=20000',pkg])
const task = name => check(name,()=>run([process.execPath,pnpm,'run',name]))
function developmentUrl() {
  const raw = parseEnv(readFileSync('.env','utf8')).DATABASE_URL
  if (!URL.canParse(raw)) throw new Error('Missing or invalid DATABASE_URL')
  const url = new URL(raw)
  const pin = readFileSync('.local/neon-development.sha256','utf8').trim()
  const target = createHash('sha256').update(url.hostname+url.pathname).digest('hex')
  if (target !== pin || !url.hostname.endsWith('.neon.tech') || url.hostname.includes('-pooler') ||
      !['postgres:','postgresql:'].includes(url.protocol) || (url.port && url.port!=='5432') ||
      !url.password || url.password.includes('*') || url.searchParams.get('sslmode')!=='require' ||
      url.searchParams.get('channel_binding')!=='require' || url.searchParams.size!==2) {
    throw new Error('Expected the pinned direct development URL with SSL and channel binding')
  }
  return raw
}

async function checkNeon() {
  env.DATABASE_URL=developmentUrl()
  await check('authenticated Neon session',()=>run([process.execPath,'packages/db/src/probe.ts']))
  if (results.checks['authenticated Neon session']!=='passed') return
  if(liveSarvam){
    if(Object.values(results.checks).every(s=>s==='passed'))
      await check('test:web',()=>run([process.execPath,'--env-file=.env','apps/web/tests/browser.mjs','--sarvam']))
    return
  }
  for (const name of (release ? ['db:verify'] : phase9 ? ['db:migrate','db:verify'] : phase3 ? ['db:verify'] : ['db:migrate','db:seed','db:verify'])) {
    await task(name)
    if (results.checks[name]!=='passed') return
  }
  if(phase10)env.TWIGGY_GROUP_TEST='1'
  if(webOnly){await task('test:web');return}
  await task('test:db')
  await task('test:auth')
  if (phase3) await task('test:commerce')
  if (phase4) await task('test:mcp')
  if (phase7) await task('test:genie')
  if (phase8) await task('test:web')
}
async function temporaryPostgres() {
  const require = createRequire(join(tools,'package.json'))
  const {default:EmbeddedPostgres} = await import(pathToFileURL(require.resolve('embedded-postgres')).href)
  const probe = createServer()
  await new Promise((ok,fail)=>probe.once('error',fail).listen(0,'127.0.0.1',ok))
  const {port}=probe.address()
  await new Promise(ok=>probe.close(ok))
  const password=randomBytes(24).toString('hex')
  const databaseDir=mkdtempSync(join(tmpdir(),'twiggy-test-'))
  const pg=new EmbeddedPostgres({databaseDir,port,user:'postgres',password,
    persistent:false,authMethod:'scram-sha-256',postgresFlags:['-c','listen_addresses=127.0.0.1']})
  await pg.initialise()
  await pg.start()
  env.DATABASE_URL='postgresql://postgres:'+password+'@127.0.0.1:'+port+'/postgres'
  try {
    for (const name of ['db:migrate','db:seed','db:verify','test:db','test:auth']) await task(name)
  } finally { await pg.stop() }
}
await check('source audit',()=>run([process.execPath,'packages/db/src/check.ts']))
await check('offline tests',()=>run([process.execPath,'--test','--test-concurrency=1','tests/*.test.ts','tests/*.test.mjs']))
if(release){
  env.GENIE_MODE='local'
  env.SARVAM_API_KEY=''
  env.OPENAI_API_KEY=''
  await check('release files',()=>run([process.execPath,'scripts/check-release.mjs']))
  await check('offline evaluation',()=>run([process.execPath,'apps/server/eval/run.mjs','offline']))
}
if (neon) await check('development target',async()=>{developmentUrl()})
if (!neon || results.checks['development target']==='passed') {
  await check('pnpm bootstrap',async()=>{if (!existsSync(pnpm)) await install('pnpm@11.7.0')})
}
if (results.checks['pnpm bootstrap']==='passed') {
  await check('workspace install',()=>run([process.execPath,pnpm,'install','--frozen-lockfile']))
  if (results.checks['workspace install']==='passed') {
    await task('typecheck')
    if (phase8) {
      await task('typecheck:web')
      await check('build',()=>run([process.execPath,pnpm,'run','build'],{NODE_ENV:'production',NEXT_TELEMETRY_DISABLED:'1'}))
    }
    await check('contracts',()=>run([process.execPath,pnpm,'run','test:contracts']))
    if (neon) await checkNeon()
    else await check('temporary PostgreSQL',async()=>{
      await install('embedded-postgres')
      await temporaryPostgres()
    })
  }
}
results.complete=results.checks[phase8?'test:web':phase7?'test:genie':phase4?'test:mcp':phase3?'test:commerce':'test:auth']==='passed' && Object.values(results.checks).every(s=>s==='passed')
save()
console.log('Results:', resultPath)
if (!results.complete) process.exitCode=1
