import test from 'node:test'
import assert from 'node:assert/strict'
import { approvalStep, challenge, digest, opaqueId } from '../packages/commerce/src/confirmation.ts'

test('confirmation secrets are per preview, stable on challenge retry and never interchangeable',()=>{
  const key=opaqueId()
  const original=opaqueId()
  const extra=challenge(key,original)
  assert.notEqual(extra,original)
  assert.notEqual(extra,challenge(opaqueId(),original))
  assert.notEqual(extra,challenge(key,opaqueId()))
  assert.equal(extra,challenge(key,original))
  assert.equal(digest(extra).length,64)
  assert.notEqual(digest(extra),extra)
})
test('only totals above INR 2000 require a fresh second approval',()=>{
  assert.equal(approvalStep('pending',200000,false,null),'place')
  assert.equal(approvalStep('pending',200001,false,null),'challenge')
  const proof=opaqueId()
  assert.equal(approvalStep('extra',200001,false,digest(proof)),'repeat')
  assert.equal(approvalStep('extra',200001,false,digest(proof),proof),'place')
  assert.throws(()=>approvalStep('extra',200001,false,digest(proof),'wrong'),{code:'INVALID_CONFIRMATION'})
  assert.throws(()=>approvalStep('pending',200001,false,null,proof),{code:'INVALID_CONFIRMATION'})
})
test('void, expired, consumed or unknown preview stages never authorize an order',()=>{
  for (const stage of ['pending','extra']) {
    assert.throws(()=>approvalStep(stage,300000,true,digest('x'),'x'),{code:'PREVIEW_EXPIRED'})
  }
  for(const stage of ['void','consumed','other']) {
    assert.throws(()=>approvalStep(stage,500,false,null))
  }
})
