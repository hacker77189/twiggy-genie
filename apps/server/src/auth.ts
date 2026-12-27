import { betterAuth } from 'better-auth'
import { fromNodeHeaders } from 'better-auth/node'
import type { Pool } from 'pg'
import type { Request } from 'express'
import { bearerDigest, ownerSql, type Actor } from './identity.ts'

export function createAuth(pool:Pool, origin:string, secret:string) {
  if (Buffer.byteLength(secret)<32) throw new Error('Set a random BETTER_AUTH_SECRET of at least 32 bytes')
  const url = new URL(origin)
  if (url.origin !== origin || (url.protocol !== 'https:' &&
    !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname) && process.env.NODE_ENV !== 'production'))) {
    throw new Error('APP_ORIGIN must be a bare HTTPS origin or local development origin')
  }
  const dates = {createdAt:'created_at', updatedAt:'updated_at'}
  return betterAuth({
    database:pool, secret, baseURL:origin, trustedOrigins:[origin],
    emailAndPassword:{enabled:true, minPasswordLength:10, maxPasswordLength:128},
    user:{modelName:'users',fields:{...dates,emailVerified:'email_verified'}},
    session:{modelName:'sessions',fields:{...dates,userId:'user_id',expiresAt:'expires_at',
      ipAddress:'ip_address',userAgent:'user_agent'}, cookieCache:{enabled:false}},
    account:{modelName:'accounts',fields:{...dates,userId:'user_id',accountId:'account_id',
      providerId:'provider_id',accessToken:'access_token',refreshToken:'refresh_token',
      idToken:'id_token',accessTokenExpiresAt:'access_token_expires_at',refreshTokenExpiresAt:'refresh_token_expires_at'}},
    verification:{modelName:'verifications',fields:{...dates,expiresAt:'expires_at'}},
    advanced:{useSecureCookies:url.protocol==='https:',defaultCookieAttributes:{httpOnly:true,sameSite:'lax'},
      ipAddress:{ipAddressHeaders:[]}}
  })
}

// MCP and REST both reject invalid bearer credentials without falling back to cookies.
export async function authenticateBearer(pool:Pool, header?:string): Promise<Actor|null> {
  const hash = bearerDigest(header)
  if (!hash) return null
  const [row] = (await pool.query<{user_id:string}>(ownerSql.token,[hash])).rows
  return row ? {userId:row.user_id,method:'bearer'} : null
}

export async function resolveActor(req:Request, auth:ReturnType<typeof createAuth>, pool:Pool): Promise<Actor|null> {
  if (req.headers.authorization !== undefined) return authenticateBearer(pool,req.headers.authorization)
  const session = await auth.api.getSession({headers:fromNodeHeaders(req.headers)})
  return session ? {userId:session.user.id,method:'session'} : null
}
