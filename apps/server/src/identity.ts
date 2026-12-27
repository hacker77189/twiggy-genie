import { createHash, randomBytes } from 'node:crypto'

export type Actor = Readonly<{ userId: string, method: 'session' | 'bearer' }>

export const cityPins = {
  Bengaluru:[12.9716,77.5946], Mumbai:[19.076,72.8777], Delhi:[28.6139,77.209],
  Hyderabad:[17.385,78.4867], Chennai:[13.0827,80.2707], Pune:[18.5204,73.8567]
} as const

export function digest(token:string) {
  return createHash('sha256').update(token).digest('hex')
}

export function newCredential() {
  const token = 'twg_' + randomBytes(32).toString('base64url')
  return {token, hash:digest(token)}
}

export function bearerDigest(header:string | undefined) {
  const raw = /^Bearer (twg_[A-Za-z0-9_-]{43})$/i.exec(header ?? '')?.[1]
  return raw ? digest(raw) : null
}

export function validOrigin(origin:string | undefined, allowed:string, required:boolean) {
  return origin === allowed || (origin === undefined && !required)
}

// The owner is always parameter one and comes from the authenticated principal.
const addressFields = 'id,city,address,lat,lng,estimated,version'
export const ownerSql = {
  token: `SELECT user_id FROM access_tokens WHERE digest=$1 AND revoked_at IS NULL
    AND expires_at > now() AND 'commerce'=ANY(scopes)`,
  revoke: `UPDATE access_tokens SET revoked_at=now()
    WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL RETURNING id`,
  tokens: `SELECT id,created_at,expires_at FROM access_tokens
    WHERE user_id=$1 AND revoked_at IS NULL AND expires_at > now() AND 'commerce'=ANY(scopes) ORDER BY created_at`,
  addresses: `SELECT ${addressFields} FROM addresses WHERE user_id=$1 AND archived_at IS NULL ORDER BY id`,
  address: `SELECT ${addressFields} FROM addresses WHERE user_id=$1 AND id=$2 AND archived_at IS NULL`,
  update: `UPDATE addresses SET city=$3,address=$4,lat=$5,lng=$6,estimated=false,version=version+1
    WHERE user_id=$1 AND id=$2 AND archived_at IS NULL RETURNING ${addressFields}`,
  archive: `UPDATE addresses SET archived_at=now(),version=version+1
    WHERE user_id=$1 AND id=$2 AND archived_at IS NULL RETURNING id`,
  profile: `SELECT city,diet,to_json(allergens) AS allergens,budget_paise,version FROM profiles WHERE user_id=$1`,
  cart: `SELECT id,version,restaurant_id FROM carts WHERE user_id=$1 AND state='active' AND NOT shared`,
  order: `SELECT id,status,total_paise FROM orders WHERE user_id=$1 AND id=$2`
} as const
