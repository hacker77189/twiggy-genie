import {Router} from 'express'
import type {Pool} from 'pg'
import {rooms,CommerceError,groupSnapshot} from '@twiggy/commerce'
import {CreateRoom,JoinRoom,ResourceId,EmptyBody} from '@twiggy/contracts'

function id(value:unknown){
  const result=ResourceId.safeParse(value)
  if(!result.success)throw new CommerceError('INVALID_INPUT')
  return result.data
}
export function groupRoutes(pool:Pool){
  const r=Router()
  r.get('/',async(_req,res)=>{res.json(await rooms(pool,res.locals.actor.userId).list())})
  r.post('/',async(req,res)=>{
    const body=CreateRoom.safeParse(req.body)
    if(!body.success)throw new CommerceError('INVALID_INPUT')
    res.status(201).json(await rooms(pool,res.locals.actor.userId).create(body.data.restaurant_id))
  })
  r.post('/join',async(req,res)=>{
    const body=JoinRoom.safeParse(req.body)
    if(!body.success)throw new CommerceError('INVALID_INPUT')
    res.json(await rooms(pool,res.locals.actor.userId).join(body.data.token))
  })
  r.get('/restaurants',async(req,res)=>{
    const query=String(req.query.query??'').trim().slice(0,100)
    const {rows}=await pool.query(`SELECT r.id,r.name FROM restaurants r
      JOIN profiles p ON p.city=r.city WHERE p.user_id=$1 AND r.is_open
      AND (strpos(lower(r.name),lower($2))>0 OR r.id=upper($2)) ORDER BY r.id`,[res.locals.actor.userId,query])
    res.json({restaurants:rows})
  })
  r.get('/:room/snapshot',async(req,res)=>{
    res.json(await groupSnapshot(pool,res.locals.actor.userId,id(req.params.room)))
  })
  r.get('/:room',async(req,res)=>{res.json(await rooms(pool,res.locals.actor.userId).details(id(req.params.room)))})
  r.post('/:room/invites',async(req,res)=>{
    if(!EmptyBody.safeParse(req.body??{}).success)throw new CommerceError('INVALID_INPUT')
    res.status(201).json(await rooms(pool,res.locals.actor.userId).invite(id(req.params.room)))
  })
  r.delete('/:room/invites/:key',async(req,res)=>{
    await rooms(pool,res.locals.actor.userId).revoke(id(req.params.room),id(req.params.key))
    res.status(204).end()
  })
  r.delete('/:room/members/:key',async(req,res)=>{
    res.json(await rooms(pool,res.locals.actor.userId).remove(id(req.params.room),id(req.params.key)))
  })
  return r
}
