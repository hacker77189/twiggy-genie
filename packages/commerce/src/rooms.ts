import type {Pool,PoolClient} from '@twiggy/db'
import {active,context,transaction} from './context.ts'
import {fail} from './policy.ts'
import {quote} from './cart.ts'
import {digest,opaqueId} from './confirmation.ts'

async function eligible(c:PoolClient,actor:string){
  const {rows:[profile]}=await c.query(`SELECT p.city FROM profiles p JOIN users u ON u.id=p.user_id
    WHERE p.user_id=$1 AND NOT u.is_eval FOR SHARE OF p`,[actor])
  if(!profile)fail('FORBIDDEN')
  return profile.city
}

async function invalidate(c:PoolClient,id:string,room:string){
  await c.query('UPDATE groups SET revision=revision+1 WHERE id=$1',[room])
  await c.query('UPDATE carts SET version=version+1 WHERE id=$1',[id])
  await c.query("UPDATE previews SET stage='void' WHERE cart_id=$1 AND stage IN ('pending','extra')",[id])
}

export function rooms(pool:Pool,actor:string){
  if(!actor)fail('FORBIDDEN')
  return {
    async list(){
      return (await pool.query(`SELECT g.id,r.name,r.id AS restaurant_id,m.role FROM memberships m
        JOIN groups g ON g.id=m.group_id JOIN carts c ON c.id=g.cart_id JOIN restaurants r ON r.id=c.restaurant_id
        WHERE m.user_id=$1 AND c.state='active' ORDER BY r.name,g.id`,[actor])).rows
    },
    create(restaurant:string){
      return transaction(pool,true,async c=>{
        const city=await eligible(c,actor)
        const {rows:[venue]}=await c.query('SELECT city,is_open FROM restaurants WHERE id=$1 FOR SHARE',[restaurant])
        if(!venue||venue.city!==city)fail('NOT_FOUND')
        if(!venue.is_open)fail('RESTAURANT_CLOSED')
        const {rows:[cart]}=await c.query('INSERT INTO carts(user_id,restaurant_id,shared) VALUES($1,$2,true) RETURNING id',[actor,restaurant])
        const {rows:[group]}=await c.query('INSERT INTO groups(host_id,cart_id) VALUES($1,$2) RETURNING id',[actor,cart.id])
        await c.query("INSERT INTO memberships(group_id,user_id,role) VALUES($1,$2,'host')",[group.id,actor])
        return group
      })
    },
    details(room:string){
      return transaction(pool,false,async c=>{
        const cart=await active(c,actor,false,room)
        const members=await c.query(`SELECT member_key AS key,role,user_id=$2 AS me FROM memberships
          WHERE group_id=$1 ORDER BY role,member_key`,[room,actor])
        const items=await c.query(`SELECT i.dish_id,i.quantity,m.member_key AS key FROM cart_items i
          JOIN memberships m ON m.group_id=$1 AND m.user_id=i.contributor_id WHERE i.cart_id=$2`,[room,cart.id])
        const invites=actor===cart.host?(await c.query(`SELECT id,expires_at FROM invites WHERE group_id=$1
          AND used_at IS NULL AND revoked_at IS NULL AND expires_at>now() ORDER BY expires_at`,[room])).rows:[]
        return {version:cart.version,members:members.rows,items:items.rows,invites}
      })
    },
    invite(room:string){
      return transaction(pool,true,async c=>{
        const cart=await active(c,actor,true,room)
        if(cart.host!==actor)fail('FORBIDDEN')
        const token=opaqueId()
        const {rows:[row]}=await c.query(`INSERT INTO invites(digest,group_id,expires_at)
          VALUES($1,$2,clock_timestamp()+interval '15 minutes') RETURNING id,expires_at`,[digest(token),room])
        return {...row,token}
      })
    },
    revoke(room:string,id:string){
      return transaction(pool,true,async c=>{
        const cart=await active(c,actor,true,room)
        if(cart.host!==actor)fail('FORBIDDEN')
        const result=await c.query(`UPDATE invites SET revoked_at=now() WHERE group_id=$1 AND id=$2
          AND used_at IS NULL AND revoked_at IS NULL`,[room,id])
        if(!result.rowCount)fail('NOT_FOUND')
      })
    },
    join(token:string){
      return transaction(pool,true,async c=>{
        const hash=digest(token)
        const {rows:[g]}=await c.query('SELECT g.id,g.host_id FROM groups g JOIN invites i ON i.group_id=g.id WHERE i.digest=$1',[hash])
        if(!g)fail('NOT_FOUND')
        const cart=await active(c,g.host_id,true,g.id)
        const claimed=await c.query(`UPDATE invites SET used_at=clock_timestamp() WHERE digest=$1 AND
          used_at IS NULL AND revoked_at IS NULL AND expires_at>clock_timestamp()`,[hash])
        if(!claimed.rowCount)fail('NOT_FOUND')
        const city=await eligible(c,actor)
        const inserted=await c.query(`INSERT INTO memberships(group_id,user_id,role) VALUES($1,$2,'member')
          ON CONFLICT DO NOTHING`,[g.id,actor])
        if(!inserted.rowCount)fail('CONFLICT')
        const {profile,basket}=await context(c,actor,cart,{write:true})
        if(!basket.restaurant||city!==profile.city||city!==basket.restaurant.city)fail('CITY_MISMATCH')
        if(!basket.restaurant.is_open)fail('RESTAURANT_CLOSED')
        if(quote(profile,basket).reasons.length)fail('CONFLICT')
        await invalidate(c,cart.id,g.id)
        return {id:g.id}
      })
    },
    remove(room:string,key:string){
      return transaction(pool,true,async c=>{
        const cart=await active(c,actor,true,room)
        const {rows:[member]}=await c.query(`DELETE FROM memberships WHERE group_id=$1 AND member_key=$2
          AND role='member' AND ($3 OR user_id=$4) RETURNING user_id`,[room,key,cart.host===actor,actor])
        if(!member)fail('NOT_FOUND')
        await c.query('DELETE FROM cart_items WHERE cart_id=$1 AND contributor_id=$2',[cart.id,member.user_id])
        await invalidate(c,cart.id,room)
        const {profile,basket}=await context(c,actor,cart,{write:true})
        return {needs_review:quote(profile,basket).reasons.length>0}
      })
    }
  }
}
