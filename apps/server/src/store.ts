import { randomUUID } from 'node:crypto'
import type { Pool, PoolClient } from 'pg'
import { toPaise, type Profile } from '@twiggy/contracts'
import { cityPins, newCredential, ownerSql } from './identity.ts'

async function transaction<T>(pool:Pool, work:(client:PoolClient)=>Promise<T>) {
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (err) {
    await client.query('ROLLBACK')
    throw err
  } finally { client.release() }
}

export async function issueToken(db:Pool | PoolClient, owner:string) {
  const {token,hash} = newCredential()
  const result = await db.query(
    `INSERT INTO access_tokens(user_id,digest,scopes,expires_at)
     VALUES($1,$2,ARRAY['commerce'],now()+interval '24 hours') RETURNING id,expires_at`,[owner,hash])
  return {token,id:result.rows[0].id as string,expires_at:result.rows[0].expires_at as Date}
}

async function saveProfile(client:PoolClient, id:string, profile:Profile) {
  await client.query(
    `INSERT INTO profiles(user_id,city,diet,allergens,budget_paise) VALUES($1,$2,$3,$4,$5)
     ON CONFLICT(user_id) DO UPDATE SET city=excluded.city,diet=excluded.diet,
       allergens=excluded.allergens,budget_paise=excluded.budget_paise,version=profiles.version+1`,
    [id,profile.city,profile.diet,profile.allergens,toPaise(profile.budget)])
}

export async function provisionEvaluation(pool:Pool, profile:Profile) {
  return transaction(pool,async client => {
    const id = randomUUID()
    // The user insert also fires the personal cart trigger in migration 002.
    await client.query("INSERT INTO users(id,name,email,is_eval) VALUES($1,'Evaluation',$2,true)",
      [id,id+'@evaluation.invalid'])
    await saveProfile(client,id,profile)
    const [lat,lng] = cityPins[profile.city]
    await client.query(
      'INSERT INTO addresses(user_id,city,lat,lng,estimated) VALUES($1,$2,$3,$4,true)',
      [id,profile.city,lat,lng])
    const {token} = await issueToken(client,id)
    return {token}
  })
}

export async function readProfile(db:Pool | PoolClient, id:string, lock=false) {
  const result = await db.query(ownerSql.profile+(lock?' FOR UPDATE':''),[id])
  const row = result.rows[0]
  if (!row) return null
  return {city:row.city, diet:row.diet, allergens:row.allergens,
    budget:row.budget_paise/100, version:row.version} as Profile & {version:number}
}

export async function editProfile(pool:Pool, id:string, patch:Partial<Profile>) {
  return transaction(pool,async client => {
    await client.query('SELECT id FROM users WHERE id=$1 FOR UPDATE',[id])
    const old = await readProfile(client,id,true)
    if (!old && (!patch.city || !patch.diet)) return null
    const profile = {budget:500,allergens:[],...old,...patch} as Profile
    await saveProfile(client,id,profile)
    return readProfile(client,id)
  })
}
