import { setTimeout as sleep } from 'node:timers/promises'
import { connect } from '@twiggy/db'
import { advanceDue } from '@twiggy/commerce'

const {pool}=connect()
let stopping=false
for(const signal of ['SIGINT','SIGTERM'] as const) process.once(signal,()=>{stopping=true})
pool.on('error',()=>console.error('Worker connection interrupted'))
try {
  while(!stopping) {
    try {
      const processed=await advanceDue(pool)
      if(process.argv.includes('--once')) break
      if(processed<16) await sleep(1000)
    } catch {
      console.error('Order simulation batch failed')
      if(process.argv.includes('--once')) {process.exitCode=1;break}
      await sleep(3000)
    }
  }
} finally {await pool.end()}
