import { Router, type RequestHandler, type ErrorRequestHandler } from 'express'
import type { Pool } from 'pg'
import { commerce, CommerceError, orders } from '@twiggy/commerce'
import {groupRoutes} from './groups.ts'
import { cities, tools,ResourceId } from '@twiggy/contracts'

export async function activeOrders(pool:Pool,owner:string){
  const {rows}=await pool.query(`SELECT id AS order_id,total_paise/100.0::float8 AS total
    FROM orders WHERE user_id=$1 AND status NOT IN ('DELIVERED','CANCELLED')
    ORDER BY created_at DESC LIMIT 5`,[owner])
  return rows
}

function validated<T>(schema:{safeParse:(value:unknown)=>{success:true,data:T}|{success:false}},value:unknown):T {
  const parsed=schema.safeParse(value)
  if (!parsed.success) throw new CommerceError('INVALID_INPUT')
  return parsed.data
}

const numbers = new Set(['max_total','max_price','quantity','min_rating','spice_min','spice_max','max_eta_minutes'])
function filters(query:Record<string,unknown>) {
  const out:Record<string,unknown>=Object.create(null)
  for (const [key,value] of Object.entries(query)) {
    if (key==='allergens') {
      out[key]=(Array.isArray(value)?value:[value]).flatMap(v=>String(v).split(','))
        .map(a=>a.trim().toLowerCase().replace(/[ -]+/g,'_'))
    } else if (typeof value!=='string') throw new CommerceError('INVALID_INPUT')
    else if (numbers.has(key)) {
      if (!/^\d+(\.\d+)?$/.test(value)) throw new CommerceError('INVALID_INPUT')
      out[key]=Number(value)
    } else if (key==='veg_only' && ['true','false'].includes(value)) out[key]=value==='true'
    else if (key==='city') out[key]=cities.find(c=>c.toLowerCase()===value.trim().toLowerCase())??value
    else if (key==='diet') out[key]=value.trim().toLowerCase()
    else out[key]=value
  }
  return out
}

export function commerceRoutes(pool:Pool,events:RequestHandler) {
  const router=Router({caseSensitive:true})
  router.use((req,res,next)=>{
    const room=req.get('X-Twiggy-Group')
    if(room!==undefined){
      if(!ResourceId.safeParse(room).success)throw new CommerceError('INVALID_INPUT')
      res.locals.room=room
    }
    next()
  })
  router.use('/groups',(req,res,next)=>{
    if(res.locals.actor.method!=='session')throw new CommerceError('FORBIDDEN')
    next()
  },groupRoutes(pool))
  router.get('/restaurants',async (req,res)=>{
    res.json(await commerce(pool,res.locals.actor.userId,res.locals.room).search(filters(req.query)))
  })
  router.get('/restaurants/:id/menu',async (req,res)=>{
    const input=filters(req.query)
    if ('restaurant_id' in input) throw new CommerceError('INVALID_INPUT')
    res.json(await commerce(pool,res.locals.actor.userId,res.locals.room).menu({...input,restaurant_id:req.params.id}))
  })
  router.get('/cart',async (_req,res)=>{
    const cart=await commerce(pool,res.locals.actor.userId,res.locals.room).cart()
    res.json({...cart,id:cart.cart_id})
  })
  router.post('/cart/items',async (req,res)=>{
    res.json(await commerce(pool,res.locals.actor.userId,res.locals.room).edit(req.body))
  })
  router.use('/orders',(req,res,next)=>{
    if (req.method==='POST' && req.is('application/json')===false) {
      res.status(415).json({error:'JSON_REQUIRED'})
      return
    }
    next()
  })
  router.post('/orders/preview',async (req,res)=>{
    const input=validated(tools.preview_order.input,req.body??{})
    res.json(await orders(pool,res.locals.actor.userId,res.locals.room).preview(input))
  })
  router.post('/orders',async (req,res)=>{
    const input=validated(tools.place_order.input,req.body)
    res.json(await orders(pool,res.locals.actor.userId,res.locals.room).place(input))
  })
  router.get('/orders/:id/events',events)
  router.get('/orders',async (req,res)=>{
    if(Object.keys(req.query).length) throw new CommerceError('INVALID_INPUT')
    res.json(await activeOrders(pool,res.locals.actor.userId))
  })
  router.get('/orders/:id',async (req,res)=>{
    if (Object.keys(req.query).length) throw new CommerceError('INVALID_INPUT')
    const input=validated(tools.track_order.input,{order_id:req.params.id})
    res.json(await orders(pool,res.locals.actor.userId,res.locals.room).track(input))
  })
  const cancelBody=tools.cancel_order.input.omit({order_id:true})
  router.post('/orders/:id/cancel',async (req,res)=>{
    const body=validated(cancelBody,req.body??{})
    const input=validated(tools.cancel_order.input,{...body,order_id:req.params.id})
    res.json(await orders(pool,res.locals.actor.userId,res.locals.room).cancel(input))
  })
  const errors:ErrorRequestHandler=(error,_req,res,next)=>{
    if (!(error instanceof CommerceError)) return next(error)
    const {code,message}=error
    const status=code==='INVALID_INPUT'?400:['NOT_FOUND','ORDER_NOT_FOUND'].includes(code)?404:code==='FORBIDDEN'?403:
      ['CONFLICT','CART_CHANGED','RESTAURANT_CONFLICT','ALREADY_PLACED','CANNOT_CANCEL'].includes(code)?409:422
    res.status(status).json({ok:false,error:{code,message,recoverable:true}})
  }
  router.use(errors)
  return router
}
