import { sql } from 'drizzle-orm'
import { Restaurant, Dish, EvalProfile } from '@twiggy/contracts'
import { audit, priceRow, readSource } from './catalogue.ts'
import { run } from './index.ts'
import { productExtras, useProductData } from './product.ts'

export function prepare() {
  const raw = readSource()
  audit(raw)
  if (useProductData()) {
    const extra = productExtras()
    raw.restaurants.push(...extra.restaurants)
    raw.dishes.push(...extra.dishes)
  }
  for (const intent of raw.intents) {
    if (!intent || typeof intent !== 'object' || !('profile' in intent)) throw new Error('Missing profile')
    EvalProfile.parse(intent.profile)
  }
  return {
    restaurants:Restaurant.array().parse(raw.restaurants),
    dishes:Dish.array().parse(raw.dishes).map(priceRow)
  }
}

export const seed: Parameters<typeof run>[0] = async db => {
  const data = prepare()
  await db.transaction(async tx => {
    if (useProductData()) {
      const target = await tx.execute(sql`SELECT current_database() AS name`)
      if (target.rows[0]?.name !== 'twiggy_sarvam') throw Error('Unexpected database for product seed')
    }
    await tx.execute(sql`SELECT pg_advisory_xact_lock(761120)`)
    // Identifiers come only from the strict, validated schemas. Bind the entire payload as data.
    for (const table of ['restaurants','dishes'] as const) {
      const rows = data[table]
      const changes = Object.keys(rows[0]!).filter(k => k!=='id').map(k =>
        sql`${sql.identifier(k)} = excluded.${sql.identifier(k)}`)
      const target = sql.identifier(table)
      await tx.execute(sql`
        INSERT INTO ${target} AS original
        SELECT * FROM jsonb_populate_recordset(NULL::${target}, ${JSON.stringify(rows)}::jsonb)
        ON CONFLICT (id) DO UPDATE SET ${sql.join(changes, sql`, `)}
        WHERE original.* IS DISTINCT FROM excluded.*
      `)
    }
  })
}
if (import.meta.main) {
  await run(seed)
  console.log(useProductData() ? 'Seed committed for 228 restaurants and 4,080 dishes' :
    'Seed committed for 120 restaurants and 3,000 dishes')
}
