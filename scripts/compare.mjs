import assert from 'node:assert/strict'
import {registerHooks,stripTypeScriptTypes} from 'node:module'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {relative,resolve,sep} from 'node:path'
import {mkdirSync,writeFileSync} from 'node:fs'

// Fixed pre-optimization revision. Load the two versions side by side, without a checkout.
export const revision='a606471d347dadb1470534660c7c0776843494ce'
const root=resolve(import.meta.dirname,'..')
const pathOf=url=>relative(root,fileURLToPath(url)).split(sep).join('/')
export async function before(entry){
  const hook=registerHooks({
    resolve(spec,ctx,next){
      const result=next(spec,ctx)
      if(ctx.parentURL?.endsWith('?before')&&result.url.startsWith('file:')&&result.url.endsWith('.ts')
        &&/^(apps\/server\/src|packages\/[\w-]+\/src)\//.test(pathOf(result.url))){
        return {...result,url:result.url+'?before'}
      }
      return result
    },
    load(url,ctx,next){
      if(!url.endsWith('?before'))return next(url,ctx)
      const source=execFileSync('git',['show',revision+':'+pathOf(url)],{cwd:root,encoding:'utf8'})
      return {shortCircuit:true,format:'module',source:stripTypeScriptTypes(source)}
    }
  })
  try{return await import(new URL('../'+entry+'?before',import.meta.url).href)}
  finally{hook.deregister()}
}

export async function compare(n,run){
  const samples={before:{},after:{}}
  for(let i=-1;i<n;i++){
    const results={}
    for(const side of i%2===0?['before','after']:['after','before']){
      results[side]=await run(side,i,async (name,operation)=>{
        const start=performance.now()
        const value=await operation()
        if(i>=0)(samples[side][name]??=[]).push(performance.now()-start)
        return value
      })
    }
    assert.deepEqual(results.after,results.before,'Output mismatch on comparison '+i)
  }
  return samples
}
export function report(mode,samples,queries){
  const pct=(a,p)=>[...a].sort((x,y)=>x-y)[Math.ceil(a.length*p)-1]
  const rows=Object.entries(samples.before).map(([name,a])=>{
    const b=samples.after[name]
    assert.equal(a.length,b.length)
    const med=pct(a,.5),after=pct(b,.5)
    return {name,n:a.length,beforeMs:+med.toFixed(3),afterMs:+after.toFixed(3),
      reductionPct:+(100*(1-after/med)).toFixed(1),beforeP95:+pct(a,.95).toFixed(3),afterP95:+pct(b,.95).toFixed(3)}
  })
  console.table(rows)
  const dir=resolve(root,'.local','latency')
  mkdirSync(dir,{recursive:true})
  const path=resolve(dir,mode+'-'+Date.now()+'.json')
  writeFileSync(path,JSON.stringify({mode,revision,node:process.version,rows,samples,queries},null,2))
  console.log('Matched outputs. Timings saved to',path)
}
