import assert from 'node:assert/strict'
import test from 'node:test'
import {schedule} from '../packages/commerce/src/schedule.ts'

test('simulation honors every deadline without rounding early',()=>{
  for(const [i,status] of ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY'].entries()) {
    assert.deepEqual(schedule(status,-0.001).events,[])
    assert.equal(schedule(status,0).events.length,1)
    assert.equal(schedule(status,0).next,[15,30,35,null][i])
  }
})
test('restart catches up at the original offsets and preserves the next deadline',()=>{
  assert.deepEqual(schedule('PLACED',44999),{events:[
    {status:'ACCEPTED',seconds:0},{status:'PREPARING',seconds:15}],next:45})
  assert.deepEqual(schedule('PLACED',80000).events.map(e=>e.seconds),[0,15,45,80])
  assert.equal(schedule('PLACED',80000).next,null)
  assert.deepEqual(schedule('ACCEPTED',30000).events.map(e=>e.status),['PREPARING','OUT_FOR_DELIVERY'])
})
test('terminal, unknown and unscheduled orders stay unchanged',()=>{
  for(const status of ['DELIVERED','CANCELLED','unknown']) assert.deepEqual(schedule(status,90000).events,[])
  assert.deepEqual(schedule('PLACED',null).events,[])
})
