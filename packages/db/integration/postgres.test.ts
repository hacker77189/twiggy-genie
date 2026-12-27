import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { drizzle } from 'drizzle-orm/node-postgres'
import { connect } from '../src/index.ts'
import { migrate } from '../src/migrate.ts'
import { seed } from '../src/seed.ts'
import { verify } from '../src/verify.ts'

test('isolated migration, idempotent seed, full round trip and constraints', async () => {
  const {pool} = connect()
  const namespace = 'twiggy_test_'+randomUUID().replaceAll('-','')
  try {
    const client = await pool.connect()
    try {
      await client.query('CREATE SCHEMA '+namespace)
      try {
        await client.query('SET search_path TO '+namespace)
        assert.equal((await client.query('SELECT current_schema() AS name')).rows[0].name, namespace)
        const db = drizzle(client)
        await migrate(db)
        await migrate(db)
        await seed(db)
        await seed(db)
        await verify(db)
        await assert.rejects(client.query("UPDATE dishes SET spice_level=6 WHERE id='D0001'"),{code:'23514'})
        await assert.rejects(client.query("UPDATE dishes SET restaurant_id='R999' WHERE id='D0001'"),{code:'23503'})
        await assert.rejects(client.query("UPDATE dishes SET price_paise=-1 WHERE id='D0001'"),{code:'23514'})
        await verify(db)
      } finally {
        await client.query('DROP SCHEMA '+namespace+' CASCADE')
      }
    } finally { client.release(true) }
  } finally { await pool.end() }
})
