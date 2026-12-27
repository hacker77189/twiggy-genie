import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {appendFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {resolve} from 'node:path'
import {data,profileFor,evaluate} from './samples.mjs'
import {extras} from './scenarios.mjs'
import {offline} from './offline.mjs'

const round=n=>Math.round(n*100)/100
export function cost(usage,day){
  if(!usage.length)return 0
  if(day>'2026-12-31')return null
  let total=0
  for(const {prompt,cached,output} of usage){
    if(![prompt,cached,output].every(n=>Number.isSafeInteger(n)&&n>=0)||cached>prompt)return null
    total+=10*(prompt-cached)+0.25*cached+25*output
  }
  return total/1e6
}
export function stats(rows){
  const times=rows.map(r=>r.ms).sort((a,b)=>a-b)
  const sum=fn=>rows.reduce((n,r)=>n+fn(r),0)
  return {cases:rows.length,passed:sum(r=>Number(r.pass)),aware:sum(r=>Number(r.aware)),
    violations:sum(r=>r.violations.length),failed:sum(r=>Number(!!r.failure)),
    meanCalls:round(sum(r=>r.tools.length)/rows.length),meanMs:round(sum(r=>r.ms)/rows.length),
    p95Ms:round(times[Math.ceil(rows.length*0.95)-1]),
    inr:rows.some(r=>r.inr==null)?'unknown':sum(r=>r.inr).toFixed(6)}
}
function report(meta,rows){
  const groups=['original',...new Set(rows.filter(r=>r.group!=='original').map(r=>r.channel))]
  const lines=['# Twiggy evaluation - '+meta.mode,'',meta.started+' - '+meta.model+' - '+meta.prompt,
    '', 'Commit '+meta.commit+' - dataset SHA-256 '+meta.seed,'',
    meta.mode==='offline'?'Local controller, real catalogue, simulated preview only. No HTTP, database, model or purchase.':'Loopback HTTP with isolated Neon schema. Includes approval follow-ups after validated previews.',
    '', 'Estimated city-centre pins. Elapsed time includes tool calls and follow-ups, excluding setup and audit queries. Voice excluded.',
    '','| Suite | Passed | Catalogue-aware | Violations | Errors | Mean calls | Mean ms | p95 ms | Model INR |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---:|']
  for(const group of groups){
    const s=stats(rows.filter(r=>r.group===group||r.group!=='original'&&r.channel===group))
    lines.push('| '+[group,s.passed+'/'+s.cases,s.aware+'/'+s.cases,s.violations,s.failed,s.meanCalls,s.meanMs,s.p95Ms,s.inr].join(' | ')+' |')
  }
  lines.push('','Sarvam 105B Conversations rates as of 2026-12-26 in INR per million tokens. Input 10, cached input 0.25, output 25. Missing usage classes or expired prices yield unknown. [Rate source](https://docs.sarvam.ai/api/getting-started/pricing).',
    '','| Case | Outcome | First turn or scenario | Calls | ms | Notes |','|---|---|---|---:|---:|---|')
  for(const r of rows)lines.push('| '+[r.id,r.pass?'pass':r.aware?'safe gap':'fail',r.title??r.first,r.tools.length,round(r.ms),
    [...r.violations,r.failure,r.gap,r.unverified].filter(Boolean).join(', ')].join(' | ')+' |')
  return lines.join('\n')+'\n'
}
export function newRow(sample,mode){
  const profile=profileFor(sample.profile)
  return {id:sample.id,mode,group:sample.group??'original',title:sample.title,channel:sample.channel??'genie',
    profile,cap:profile.budget,tools:[],turns:[],turnMs:[],carts:[],previews:[],receipts:[],challenges:0,suggestions:[],usage:[],violations:[]}
}
async function main(){
  const mode=process.argv[2]??'offline'
  if(!['offline','neon','live'].includes(mode))throw Error('Choose offline, neon or live')
  const started=new Date().toISOString()
  const dir=resolve('.local/evals',started.replace(/[:.]/g,'-')+'-'+mode)
  const hash=s=>createHash('sha256').update(s).digest('hex')
  let commit='uncommitted'
  try{commit=execFileSync('git',['rev-parse','--verify','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','ignore']}).trim()
    if(execFileSync('git',['status','--porcelain'],{encoding:'utf8'}).trim())commit+=' (dirty)'}catch{}
  const meta={started,mode,commit,seed:hash(JSON.stringify(data)),model:mode==='live'?'sarvam-105b-conversations':'local',
    prompt:hash(readFileSync('packages/genie/src/provider.ts')).slice(0,16)}
  const remote=mode==='offline'?null:await (await import('./live.mjs')).start(mode)
  const rows=[]
  try{
    mkdirSync(dir,{recursive:true})
    writeFileSync(resolve(dir,'run.json'),JSON.stringify(meta,null,2))
    for(const sample of [...data.intents,...(remote?extras:[])]){
      const row=newRow(sample,mode)
      const run=async driver=>{
        if(!sample.run)return evaluate(sample,driver,row)
        await sample.run(driver)
        return true
      }
      const start=performance.now()
      try{
        row.pass=remote?await remote.run(row,run):await run(offline(row))
      }catch(e){
        row.failure=e.name==='TimeoutError'?'timeout':String(e.message).split('\n')[0].replace(/[a-zA-Z0-9_-]{30,}/g,'[redacted]').slice(0,120)
        row.pass=false
      }
      row.ms??=performance.now()-start
      row.inr=cost(row.usage,started.slice(0,10))
      row.pass=!!row.pass&&!row.violations.length
      row.aware=row.pass||!!(row.safeGap&&!row.violations.length&&!row.failure)
      rows.push(row)
      appendFileSync(resolve(dir,'cases.jsonl'),JSON.stringify(row)+'\n')
      console.log(sample.id,row.pass?'pass':row.aware?'safe gap':'FAIL',row.failure??row.gap??row.violations.join(','))
    }
    const summary=report(meta,rows)
    writeFileSync(resolve(dir,'summary.md'),summary)
    if(mode==='live'){
      const attempts=rows.flatMap(r=>r.usage)
      const successes=attempts.filter(u=>u.status===200).length
      if(!successes)throw Error('No successful Sarvam response. Check credentials and connectivity. See '+dir)
      const readme=readFileSync('README.md','utf8')
      const metrics=summary.slice(summary.indexOf('| Suite'),summary.indexOf('Sarvam 105B')).trim()
      const result=started+' with '+meta.model+'. Sarvam returned HTTP 200 for '+successes+'/'+attempts.length+' planning requests. Scores include any local fallback.\n\n'+metrics
      const updated=readme.replace(/<!-- live-start -->[\s\S]*?<!-- live-end -->/,'<!-- live-start -->\n'+result+'\n<!-- live-end -->')
      if(updated!==readme)writeFileSync('README.md',updated)
    }
    console.log('Originals',stats(rows.slice(0,40)))
    if(remote)console.log('Independent',stats(rows.slice(40)))
    console.log(dir)
    if(rows.some(r=>!r.aware))process.exitCode=1
  }finally{await remote?.close()}
}
if(import.meta.main)await main()
