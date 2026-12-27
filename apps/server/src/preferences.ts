import type {Pool} from 'pg'
import {Router} from 'express'
import {MemorySettings} from '@twiggy/contracts'

const favourite=`
    SELECT i.dish_id,(array_agg(i.name ORDER BY o.created_at DESC,o.id))[1] AS name,
      (array_agg(i.quantity ORDER BY o.created_at DESC,o.id))[1] AS quantity
    FROM orders o JOIN order_items i ON i.order_id=o.id
    LEFT JOIN meal_preferences p ON p.user_id=o.user_id
    WHERE o.user_id=$1 AND o.status='DELIVERED' AND coalesce(p.enabled,true)
      AND o.created_at>coalesce(p.remember_after,'-infinity'::timestamptz)
    GROUP BY i.dish_id ORDER BY count(DISTINCT o.id) DESC,max(o.created_at) DESC,i.dish_id LIMIT 1`

export async function usual(pool:Pool,owner:string){
  const {rows:[dish]}=await pool.query<{dish_id:string,name:string,quantity:number}>(favourite,[owner])
  return dish
}

export function preferences(pool:Pool){
  const router=Router()
  router.get('/',async(_req,res)=>{
    const owner:string=res.locals.actor.userId
    const {rows:[settings]}=await pool.query(`SELECT
      coalesce((SELECT enabled FROM meal_preferences WHERE user_id=$1),true) AS enabled,
      (SELECT row_to_json(f) FROM (${favourite}) f) AS usual`,[owner])
    res.json(settings)
  })
  router.patch('/',async(req,res)=>{
    const body=MemorySettings.safeParse(req.body)
    if(!body.success){res.status(400).json({error:'INVALID_INPUT'});return}
    const {enabled,reset}=body.data
    const {rows:[row]}=await pool.query(`INSERT INTO meal_preferences(user_id,enabled,remember_after)
      VALUES($1,$2,CASE WHEN $3 OR NOT $2 THEN clock_timestamp() ELSE '-infinity'::timestamptz END)
      ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled,
      remember_after=CASE WHEN $3 OR NOT excluded.enabled OR NOT meal_preferences.enabled
        THEN clock_timestamp() ELSE meal_preferences.remember_after END RETURNING enabled`,
      [res.locals.actor.userId,enabled,reset??false])
    res.json(row)
  })
  return router
}
