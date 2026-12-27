import { createHash } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { sql } from 'drizzle-orm'
import { run } from './index.ts'

const dir = new URL('../migrations/',import.meta.url)
export const migrate: Parameters<typeof run>[0] = async db => {
  await db.transaction(async tx => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(761120)`)
    await tx.execute(sql`CREATE TABLE IF NOT EXISTS twiggy_migrations (
      name text PRIMARY KEY, checksum text NOT NULL, applied_at timestamptz DEFAULT now())`)
    for (const name of readdirSync(dir).filter(n => /^\d+_.*\.sql$/.test(n)).sort()) {
      const ddl = readFileSync(new URL(name,dir),'utf8').replaceAll('\r\n','\n')
      const checksum = createHash('sha256').update(ddl).digest('hex')
      const [previous] = (await tx.execute(sql`SELECT checksum FROM twiggy_migrations WHERE name=${name}`)).rows
      if (previous) {
        if (previous.checksum !== checksum) throw new Error('Applied migration changed: '+name)
        continue
      }
      await tx.execute(sql.raw(ddl))
      await tx.execute(sql`INSERT INTO twiggy_migrations(name,checksum) VALUES(${name},${checksum})`)
    }
  })
}
if (import.meta.main) {
  await run(migrate)
  console.log('Migrations committed')
}
