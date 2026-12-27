import { chat } from './chat.ts'
import {sarvamEnabled,synthesize,transcribe} from '@twiggy/genie'
import { preferences } from './preferences.ts'
import { streamOrder } from './events.ts'
import { mountMcp } from './mcp.ts'
import { activeOrders,commerceRoutes } from './commerce.ts'
import express, { type ErrorRequestHandler, type RequestHandler } from 'express'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import { fromNodeHeaders,toNodeHandler } from 'better-auth/node'
import type { Pool } from 'pg'
import { Address, EmptyBody, EvalProfile, ProfilePatch, ResourceId, isReplyLanguage } from '@twiggy/contracts'
import { createAuth, resolveActor } from './auth.ts'
import { ownerSql, validOrigin, type Actor } from './identity.ts'
import { editProfile, homeProfile, issueToken, provisionEvaluation, readProfile } from './store.ts'

export function createApp(pool:Pool, origin:string, secret:string) {
  const app = express()
  const auth = createAuth(pool,origin,secret)
  const host = new URL(origin).host
  app.disable('x-powered-by')
  app.set('case sensitive routing',true)
  app.use(helmet())
  mountMcp(app,pool,origin)
  app.get('/healthz',(_req,res)=>{res.json({ok:true})})
  app.get('/readyz',async (_req,res)=>{await pool.query('SELECT 1');res.json({ok:true})})
  app.use('/api',(req,res,next)=>{
    res.set('Cache-Control','no-store')
    const write = !['GET','HEAD'].includes(req.method)
    const publicEval = req.path === '/eval/token'
    const needsOrigin = write && !publicEval && (!req.headers.authorization || req.path.startsWith('/auth/'))
    if (req.headers.host?.toLowerCase() !== host || !validOrigin(req.headers.origin,origin,needsOrigin)) {
      res.status(403).json({error:'UNTRUSTED_ORIGIN'})
      return
    }
    next()
  })
  // Better Auth owns its request stream. Mount before Express's JSON parser.
  const handleAuth = toNodeHandler(auth)
  const loginLimit = rateLimit({windowMs:60000,limit:30})
  app.post(['/api/auth/sign-up/email','/api/auth/sign-in/email','/api/auth/sign-out'],loginLimit,handleAuth)
  app.get('/api/auth/get-session',handleAuth)
  app.use('/api',rateLimit({windowMs:60000,limit:1200}),express.json({limit:'16kb'}))
  // Resolve one browser session for the initial view. Cart quotes remain separately revalidated.
  app.get('/api/home',async(req,res)=>{
    res.set('Cache-Control','private, no-store')
    if(req.headers.authorization!==undefined){res.sendStatus(403);return}
    if(!req.headers.cookie){res.json(null);return}
    const session=await auth.api.getSession({headers:fromNodeHeaders(req.headers)})
    if(!session){res.json(null);return}
    const {id,name,email}=session.user
    const [initial,addresses,orders]=await Promise.all([
      homeProfile(pool,id),pool.query(ownerSql.addresses,[id]),activeOrders(pool,id)
    ])
    const pin=addresses.rows.find(row=>row.city===initial.profile?.city)
    res.json({user:{id,name,email},...initial,pin,orders,voice:sarvamEnabled()})
  })
  app.post('/api/eval/token',rateLimit({windowMs:60000,limit:120}),async (req,res)=>{
    if (!req.is('application/json')) {res.sendStatus(415);return}
    const parsed = EvalProfile.safeParse(req.body)
    if (!parsed.success) {res.status(400).json({error:'INVALID_PROFILE'});return}
    res.status(200).json(await provisionEvaluation(pool,parsed.data))
  })

  const identify:RequestHandler = async (req,res,next)=>{
    const actor = await resolveActor(req,auth,pool)
    if (!actor) {
      res.set('WWW-Authenticate','Bearer').status(401).json({error:'UNAUTHENTICATED'})
      return
    }
    res.locals.actor = actor
    next()
  }
  const sessionOnly:RequestHandler = (_req,res,next)=>{
    if (res.locals.actor.method !== 'session') {res.status(403).json({error:'SESSION_REQUIRED'});return}
    next()
  }
  app.use('/api',identify,rateLimit({windowMs:60000,limit:300,
    keyGenerator:(_req,res)=>(res.locals.actor as Actor).userId}))
  app.post('/api/chat',chat(pool,origin,secret))
  app.get('/api/profile',async (_req,res)=>{
    const profile = await readProfile(pool,res.locals.actor.userId)
    if (!profile) {res.status(404).json({error:'PROFILE_REQUIRED'});return}
    res.json(profile)
  })
  app.use('/api',commerceRoutes(pool,streamOrder(pool,auth)))
  // Commerce bearers cannot loosen profile restrictions or mint other credentials.
  app.use('/api',sessionOnly)
  app.get('/api/voice',(_req,res)=>{res.set('Cache-Control','no-store').json({enabled:sarvamEnabled()})})
  app.use('/api/voice',rateLimit({windowMs:60000,limit:10,keyGenerator:(_req,res)=>(res.locals.actor as Actor).userId}))
  const formats=['audio/webm','audio/mp4','audio/ogg','audio/wav']
  app.post('/api/voice/listen',express.raw({type:formats,limit:'1mb'}),async(req,res)=>{
    res.set('Cache-Control','no-store')
    if(!sarvamEnabled()){res.sendStatus(503);return}
    const type=req.is(formats)
    if(!type||!Buffer.isBuffer(req.body)||!req.body.length){res.sendStatus(400);return}
    try{res.json({text:await transcribe(new Blob([new Uint8Array(req.body)],{type}))})}
    catch{res.sendStatus(502)}
  })
  app.post('/api/voice/read',async(req,res)=>{
    res.set('Cache-Control','no-store')
    if(!sarvamEnabled()){res.sendStatus(503);return}
    const text=req.body?.text
    if(typeof text!=='string'||!text.trim()||text.length>1200){res.sendStatus(400);return}
    const language=req.body?.language??'en-IN'
    if(!isReplyLanguage(language)){res.sendStatus(400);return}
    try{res.type('audio/wav').send(await synthesize(text,language))}
    catch{res.sendStatus(502)}
  })
  app.use('/api/preferences',preferences(pool))
  app.patch('/api/profile',async (req,res)=>{
    const input = ProfilePatch.safeParse(req.body)
    if (!input.success) {res.sendStatus(400);return}
    const profile = await editProfile(pool,res.locals.actor.userId,input.data)
    if (!profile) {res.status(400).json({error:'CITY_AND_DIET_REQUIRED'});return}
    res.json(profile)
  })
  app.get('/api/addresses',async (_req,res)=>{
    res.json((await pool.query(ownerSql.addresses,[res.locals.actor.userId])).rows)
  })
  app.post('/api/addresses',async (req,res)=>{
    const input = Address.safeParse(req.body)
    if (!input.success) {res.sendStatus(400);return}
    const {city,address,lat,lng} = input.data
    const result = await pool.query(
      `INSERT INTO addresses(user_id,city,address,lat,lng) VALUES($1,$2,$3,$4,$5)
       RETURNING id,city,address,lat,lng,estimated,version`,[res.locals.actor.userId,city,address,lat,lng])
    res.status(201).json(result.rows[0])
  })
  app.get('/api/tokens',async (_req,res)=>{
    res.json((await pool.query(ownerSql.tokens,[res.locals.actor.userId])).rows)
  })
  app.post('/api/tokens',async (req,res)=>{
    if (!EmptyBody.safeParse(req.body ?? {}).success) {res.sendStatus(400);return}
    res.status(201).json(await issueToken(pool,res.locals.actor.userId))
  })
  function owned(query:string,mode:'read'|'update'|'delete'): RequestHandler {
    return async (req,res)=>{
      const id = ResourceId.safeParse(req.params.id)
      if (!id.success) {res.sendStatus(404);return}
      const args:unknown[] = [res.locals.actor.userId,id.data]
      if (mode==='update') {
        const input = Address.safeParse(req.body)
        if (!input.success) {res.sendStatus(400);return}
        const {city,address,lat,lng} = input.data
        args.push(city,address,lat,lng)
      }
      const result = await pool.query(query,args)
      if (!result.rows.length) {res.sendStatus(404);return}
      if (mode==='delete') {res.status(204).end();return}
      res.json(result.rows[0])
    }
  }
  app.get('/api/addresses/:id',owned(ownerSql.address,'read'))
  app.put('/api/addresses/:id',owned(ownerSql.update,'update'))
  app.delete('/api/addresses/:id',owned(ownerSql.archive,'delete'))
  app.delete('/api/tokens/:id',owned(ownerSql.revoke,'delete'))
  const errors:ErrorRequestHandler = (err,_req,res,next)=>{
    if (res.headersSent) {next(err);return}
    const status = [400,413,415].includes(err.status) ? err.status : 500
    res.status(status).json({error:status===500?'INTERNAL_ERROR':'INVALID_REQUEST'})
  }
  app.use(errors)
  return app
}
