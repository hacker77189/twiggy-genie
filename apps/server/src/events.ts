import {setTimeout as sleep} from 'node:timers/promises'
import type {RequestHandler} from 'express'
import type {Pool} from 'pg'
import {ResourceId} from '@twiggy/contracts'
import {orderEvents} from '@twiggy/commerce'
import {createAuth,resolveActor} from './auth.ts'

export function streamOrder(pool:Pool,auth:ReturnType<typeof createAuth>):RequestHandler {
  return async (req,res,next)=>{
    const owner:string=res.locals.actor.userId
    const id=ResourceId.safeParse(req.params.id)
    let cursor=req.get('Last-Event-ID')??''
    if(!id.success || Object.keys(req.query).length || (cursor && !/^[0-9]{1,19}$/.test(cursor))) {
      res.status(400).json({error:'INVALID_INPUT'})
      return
    }
    const until=Date.now()+20000
    try {
      while(!res.destroyed) {
        if(res.headersSent && (await resolveActor(req,auth,pool))?.userId!==owner) break
        const {status,rows}=await orderEvents(pool,owner,id.data)
        if(res.destroyed) return
        if(!res.headersSent) {
          res.set({'Content-Type':'text/event-stream','Cache-Control':'private, no-cache, no-store, no-transform',
            'X-Accel-Buffering':'no'})
          res.write('retry: 1500\n\n')
        }
        const previous=rows.findIndex(e=>e.id===cursor)
        if(cursor && previous<0) res.write('event: reset\ndata: {"refetch":true}\n\n')
        for(const event of rows.slice(previous+1)) {
          const data={order_id:id.data,status:event.status,at:event.at,simulation:true}
          res.write('id: '+event.id+'\nevent: order.status\ndata: '+JSON.stringify(data)+'\n\n')
          cursor=event.id
        }
        if(status==='CANCELLED'||status==='DELIVERED') {
          res.write('event: terminal\ndata: {}\n\n')
          break
        }
        if(Date.now()>=until) break
        res.write(': heartbeat\n\n')
        await sleep(2000)
      }
      res.end()
    } catch(error) {
      if(res.headersSent) res.end()
      else next(error)
    }
  }
}
