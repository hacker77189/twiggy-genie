import type {NextApiRequest,NextApiResponse} from 'next'
import {connect} from '@twiggy/db'
import {createApp} from '../../../server/src/app.ts'

export const config={api:{bodyParser:false,externalResolver:true,responseLimit:false}}
export const maxDuration=60
let app:ReturnType<typeof createApp>|undefined

// Let Express own the request body, query parser, cookies and streaming response.
export default async function handler(req:NextApiRequest,res:NextApiResponse){
  const origin=process.env.APP_ORIGIN || (process.env.NODE_ENV==='development'?'http://localhost:3000':'')
  if(!origin || !process.env.BETTER_AUTH_SECRET) {
    res.status(503).json({error:'SERVER_NOT_CONFIGURED'})
    return
  }
  const testSchema=process.env.NODE_ENV==='development'?process.env.TWIGGY_TEST_SCHEMA:undefined
  if(!app){
    app=createApp(connect(testSchema).pool,origin,process.env.BETTER_AUTH_SECRET)
    if(process.env.VERCEL==='1') app.set('trust proxy',1)
  }
  // Local Next.js synthesizes this header even with no upstream proxy.
  if(process.env.VERCEL!=='1') delete req.headers['x-forwarded-for']
  const [path,query]= (req.url??'/').split('?')
  if(path && /^\/api\/(mcp|healthz|readyz)$/.test(path)) req.url=path.slice(4)+(query?'?'+query:'')
  Reflect.deleteProperty(req,'query')
  await new Promise<void>((resolve,reject)=>{
    const finish=()=>resolve()
    res.once('close',finish)
    res.once('finish',finish)
    try {app!(req,res)} catch(e){reject(e)}
  })
}
