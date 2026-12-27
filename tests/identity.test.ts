import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { bearerDigest, cityPins, newCredential, ownerSql, validOrigin } from '../apps/server/src/identity.ts'
import { cities } from '../packages/contracts/src/constants.ts'

test('distinct opaque tokens with no raw token in the stored credential',()=>{
  const a = newCredential()
  const b = newCredential()
  assert.notEqual(a.token,b.token)
  assert.notEqual(a.hash,a.token)
  assert.equal(bearerDigest('Bearer '+a.token),a.hash)
  assert.equal(bearerDigest('bearer '+b.token),b.hash)
  for (const value of [undefined,'Basic '+a.token,'Bearer '+a.token+' abc','Bearer ','Bearer '+a.token+', '+b.token]) {
    assert.equal(bearerDigest(value),null)
  }
})
test('browser mutations require the exact trusted origin',()=>{
  const origin='https://example.org'
  assert(validOrigin(origin,origin,true))
  assert(!validOrigin(undefined,origin,true))
  assert(!validOrigin(origin+'.invalid',origin,false))
  assert(!validOrigin('null',origin,true))
  assert(validOrigin(undefined,origin,false))
  assert.deepEqual(Object.keys(cityPins).sort(),[...cities].sort())
})

// Run the same owner predicates as production on minimal SQLite fixtures.
// PostgreSQL array and transaction semantics are covered separately by test:auth.
function fixtures() {
  const db = new DatabaseSync(':memory:')
  db.function('now',()=>100)
  db.function('ANY',scope=>scope)
  db.exec(`
    CREATE TABLE addresses(id,user_id,city,address,lat,lng,estimated,version,archived_at);
    INSERT INTO addresses VALUES ('a1','alice','Pune','A',1,2,0,1,NULL),('b1','bob','Delhi','B',3,4,0,1,NULL);
    CREATE TABLE carts(id,user_id,state,shared,version,restaurant_id);
    INSERT INTO carts VALUES ('ca','alice','active',0,1,NULL),('cb','bob','active',0,1,NULL);
    CREATE TABLE orders(id,user_id,status,total_paise);
    INSERT INTO orders VALUES ('o1','alice','PLACED',100);
    CREATE TABLE access_tokens(id,user_id,created_at,expires_at,revoked_at,scopes);
    INSERT INTO access_tokens VALUES ('key1','alice',0,150,NULL,'commerce'),('key2','bob',0,50,NULL,'commerce'),('genie','alice',1,150,NULL,'genie');
  `)
  return db
}
test('a foreign address is invisible and immutable',()=>{
  const db=fixtures()
  const rows=db.prepare(ownerSql.addresses).all({'1':'bob'})
  assert.deepEqual(rows.map(r=>r.id),['b1'])
  const foreign={'1':'bob','2':'a1'}
  assert.equal(db.prepare(ownerSql.address).get(foreign),undefined)
  assert.equal(db.prepare(ownerSql.update).get({...foreign,'3':'Pune','4':'changed','5':1,'6':2}),undefined)
  assert.equal(db.prepare(ownerSql.archive).get(foreign),undefined)
  const own={'1':'alice','2':'a1'}
  assert.equal(db.prepare(ownerSql.address).get(own)?.address,'A')
  assert.equal(db.prepare(ownerSql.update).get({...own,'3':'Pune','4':'changed','5':1,'6':2})?.version,2)
  assert.equal(db.prepare(ownerSql.archive).get(own)?.id,'a1')
  assert.equal(db.prepare(ownerSql.address).get(own),undefined)
  db.close()
})
test('personal cart and order access stay scoped to one actor',()=>{
  const db=fixtures()
  assert.equal(db.prepare(ownerSql.cart).get({'1':'bob'})?.id,'cb')
  assert.equal(db.prepare(ownerSql.cart).get({'1':'alice'})?.id,'ca')
  assert.equal(db.prepare(ownerSql.order).get({'1':'bob','2':'o1'}),undefined)
  assert.equal(db.prepare(ownerSql.order).get({'1':'alice','2':'o1'})?.id,'o1')
  db.close()
})
test('expired tokens are hidden and only owners can revoke active credentials',()=>{
  const db=fixtures()
  assert.equal(db.prepare(ownerSql.tokens).all({'1':'bob'}).length,0)
  assert.equal(db.prepare(ownerSql.revoke).get({'1':'bob','2':'key1'}),undefined)
  assert.equal(db.prepare(ownerSql.tokens).get({'1':'alice'})?.id,'key1')
  assert.equal(db.prepare(ownerSql.revoke).get({'1':'alice','2':'key1'})?.id,'key1')
  assert.equal(db.prepare(ownerSql.tokens).all({'1':'alice'}).length,0)
  db.close()
})
