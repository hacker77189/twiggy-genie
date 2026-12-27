import assert from 'node:assert/strict'
import { sql } from 'drizzle-orm'
import { run } from './index.ts'
import { prepare } from './seed.ts'

export const verify: Parameters<typeof run>[0] = async db => {
  const expected = prepare()
  for (const name of ['restaurants','dishes'] as const) {
    const result = await db.execute(sql`SELECT to_jsonb(t) AS data FROM ${sql.identifier(name)} t ORDER BY id`)
    const sorted = [...expected[name]].sort((a,b) => a.id.localeCompare(b.id))
    assert.equal(result.rows.length, sorted.length)
    for (const [i,row] of result.rows.entries()) assert.deepEqual(row.data, sorted[i])
  }
}
if (import.meta.main) {
  await run(verify)
  console.log('Every stored catalogue field matches the validated source')
}
