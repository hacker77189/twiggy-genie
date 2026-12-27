export type { Pool, PoolClient } from 'pg'
import { Pool } from 'pg'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'

export function connect(testSchema?:string) {
  if (testSchema && !/^twiggy_test_[a-f0-9]{32}$/.test(testSchema)) throw new Error('Invalid test schema')
  const connectionString = process.env.DATABASE_URL
  if (!connectionString) throw new Error('Set DATABASE_URL in .env or the environment')
  const pool = new Pool({connectionString, options:testSchema ? '-c search_path='+testSchema : undefined,
    enableChannelBinding:true, connectionTimeoutMillis:15000})
  return {pool, db:drizzle(pool)}
}

export async function run(job: (db: NodePgDatabase) => Promise<void>) {
  const {pool,db} = connect()
  try { await job(db) } finally { await pool.end() }
}
