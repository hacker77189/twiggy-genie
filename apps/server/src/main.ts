import { connect } from '@twiggy/db'
import { createApp } from './app.ts'

const port = Number(process.env.PORT ?? 3000)
const origin = process.env.APP_ORIGIN ?? 'http://localhost:'+port
const {pool} = connect()
const app = createApp(pool,origin,process.env.BETTER_AUTH_SECRET ?? '')
const server = app.listen(port,'0.0.0.0',()=>console.log('Twiggy listening on '+origin))
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  server.close(()=>{void pool.end()})
})
