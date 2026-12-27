import {createCipheriv,createDecipheriv,createHmac,randomBytes,randomUUID} from 'node:crypto'
import type {RequestHandler} from 'express'
import type {Pool} from 'pg'
import {ChatTurn} from '@twiggy/contracts'
import {turn,extract,Rejected,sarvamEnabled,translateReply,type State} from '@twiggy/genie'
import {localize} from './localize.ts'
import {newCredential} from './identity.ts'
import {remote} from './remote.ts'
import {usual} from './preferences.ts'
import {encodeFrame} from './frame.ts'

type Frame={event:string,data:Record<string,unknown>}
function seal(key:Buffer,state:State) {
  const iv=randomBytes(12)
  const cipher=createCipheriv('aes-256-gcm',key,iv)
  const data=Buffer.concat([cipher.update(JSON.stringify(state)),cipher.final()])
  return Buffer.concat([iv,cipher.getAuthTag(),data]).toString('base64')
}
function open(key:Buffer,value?:string):State {
  if(!value) return {}
  const buf=Buffer.from(value,'base64')
  const cipher=createDecipheriv('aes-256-gcm',key,buf.subarray(0,12))
  cipher.setAuthTag(buf.subarray(12,28))
  return JSON.parse(Buffer.concat([cipher.update(buf.subarray(28)),cipher.final()]).toString())
}

export function chat(pool:Pool,origin:string,secret:string):RequestHandler {
  return async(req,res,next)=>{
    const input=ChatTurn.safeParse(req.body)
    if(!input.success){res.status(400).json({error:'INVALID_INPUT'});return}
    const owner:string=res.locals.actor.userId
    const {conversation_id:id,turn_id:tid,text}=input.data
    const lease=randomUUID()
    const key=createHmac('sha256',secret).update(JSON.stringify(['genie',owner,id])).digest()
    const mac=(s:string)=>createHmac('sha256',key).update(s).digest('hex')
    const language=input.data.language??'en-IN'
    const fingerprint=mac(language==='en-IN'?text:JSON.stringify([language,text]))
    const {token,hash}=newCredential()
    const frames:Frame[]=[]
    const send=({event,data}:Frame)=>{
      if(!res.destroyed) res.write(encodeFrame(event,data))
    }
    const emit=(event:string,data:Record<string,unknown>)=>{
      frames.push({event,data})
      if(event==='tool_start'||event==='tool_result') send({event,data})
    }
    const start=()=>{
      res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'})
      res.flushHeaders()
    }
    // A database lease releases the pool connection while the SDK calls this origin.
    const {rows:[row]}=await pool.query(`INSERT INTO conversations AS existing(id,user_id,state)
      VALUES($1,$2,jsonb_build_object('lease',$3::text,'until',now()+interval '90 seconds'))
      ON CONFLICT (id) DO UPDATE SET state=existing.state||excluded.state
      WHERE existing.user_id=excluded.user_id AND (existing.state->>'until' IS NULL
        OR (existing.state->>'until')::timestamptz<now())
      RETURNING state`,[id,owner,lease])
    if(!row){
      const found=await pool.query('SELECT 1 FROM conversations WHERE id=$1 AND user_id=$2',[id,owner])
      res.status(found.rowCount?409:404).json({error:found.rowCount?'TURN_BUSY':'NOT_FOUND'})
      return
    }
    let saved=false
    let issued=false
    try {
      // This statement starts after acquiring the lease, so it sees any completed retry.
      // A replay must never mint another MCP credential.
      const {rows:[old]}=await pool.query(`WITH prior AS (
        SELECT messages FROM turns WHERE conversation_id=$1 AND client_turn_id=$2
      ), issued AS (
        INSERT INTO access_tokens(digest,user_id,scopes,expires_at)
        SELECT $3,$4,ARRAY['genie',$5::text],now()+interval '55 seconds'
        WHERE NOT EXISTS(SELECT 1 FROM prior)
      ) SELECT messages FROM prior`,[id,tid,hash,owner,id])
      if(old){
        await pool.query("UPDATE conversations SET state=state-'lease'-'until' WHERE id=$1 AND user_id=$2 AND state->>'lease'=$3",[id,owner,lease])
        saved=true
        if(old.messages.fingerprint!==fingerprint){res.status(409).json({error:'TURN_CONFLICT'});return}
        start()
        for(const frame of old.messages.frames) send(frame)
        res.end()
        return
      }
      issued=true
      const state=open(key,row.state.sealed)
      const signal=AbortSignal.timeout(45000)
      const client=remote(origin,token,id,signal)
      start()
      try {
        const useAI=sarvamEnabled() || (process.env.OPENAI_API_KEY && process.env.GENIE_MODE!=='local')
        await turn(state,text,mac('turn:'+tid),client.invoke,emit,
          useAI?(s,context)=>extract(s,signal,context):undefined,()=>usual(pool,owner))
      } catch(e) {
        delete state.pending
        if(e instanceof Rejected) emit('error',{code:e.code,message:e.message})
        else emit('error',{code:'TURN_FAILED',message:'Check your cart and order status before retrying. Manual shopping is available.'})
      } finally {await client.close()}
      if(sarvamEnabled())await localize(frames,language,translateReply,signal)
      const ordered=[...frames.filter(f=>f.event.startsWith('tool_')),...frames.filter(f=>!f.event.startsWith('tool_'))]
      const done=await pool.query(`WITH revoked AS (
        DELETE FROM access_tokens WHERE digest=$7 AND user_id=$2
      ), updated AS (
        UPDATE conversations SET state=jsonb_build_object('sealed',$4::text),version=version+1
        WHERE id=$1 AND user_id=$2 AND state->>'lease'=$3 RETURNING id)
        INSERT INTO turns(conversation_id,client_turn_id,messages) SELECT id,$5,$6::jsonb FROM updated`,
        [id,owner,lease,seal(key,state),tid,{fingerprint,frames:ordered},hash])
      issued=false
      if(!done.rowCount) throw new Error('Conversation lease expired')
      saved=true
      for(const frame of frames) if(!frame.event.startsWith('tool_')) send(frame)
      res.end()
    } catch(e) {
      if(res.headersSent){send({event:'error',data:{code:'RELOAD_REQUIRED'}});res.end()}
      else next(e)
    } finally {
      if(issued) await pool.query('DELETE FROM access_tokens WHERE digest=$1 AND user_id=$2',[hash,owner]).catch(()=>{})
      if(!saved) await pool.query(`UPDATE conversations SET state=state-'lease'-'until'
        WHERE id=$1 AND user_id=$2 AND state->>'lease'=$3`,[id,owner,lease]).catch(()=>{})
    }
  }
}
