import { connect } from './index.ts'

const {pool} = connect()
try {
  const {rows:[session]} = await pool.query(`
    SELECT current_database() AS db, current_schema() AS schema_name,
      has_database_privilege(current_database(), 'CREATE') AS can_create_schema,
      has_schema_privilege('public','CREATE') AS can_create_tables,
      current_setting('transaction_read_only') AS read_only
  `)
  const target = new URL(process.env.DATABASE_URL!)
  if (session.db !== decodeURIComponent(target.pathname.slice(1)) ||
      session.schema_name !== 'public' || !session.can_create_schema ||
      !session.can_create_tables || session.read_only !== 'off') {
    throw new Error('Unexpected database, default schema or permissions')
  }
  console.log('Authenticated to the configured database with schema and table creation privileges')
} catch (error) {
  const code = error instanceof Error && 'code' in error ? error.code : 'CHECK_FAILED'
  console.error('Neon session check failed:',code)
  process.exitCode=1
} finally { await pool.end() }
