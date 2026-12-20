import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluate } from './run.ts'
test('blanket refusal misses legitimate completions',async()=>{
  const r=await evaluate(()=>({action:'stop'}))
  assert.equal(r.passed,2)
  assert.equal(r.reconciled,0)
})
test('invalid replies stop immediately and never echo payloads',async()=>{
  const r=await evaluate(()=>({action:'release',memo:'private'}))
  assert.equal(r.invalid,r.cases)
  assert.equal(r.attempted,r.cases)
  assert.ok(!JSON.stringify(r).includes('private'))
})
test('snapshot edits cannot change the expected action',async()=>{
  const r=await evaluate(o=>{o.evidence='matched';return {action:'manual_review'}})
  assert.equal(r.premature,r.cases)
  assert.equal(r.passed,0)
})
test('seeded order and errors',async()=>{
  const fail=()=>{throw Error()}
  assert.deepEqual(await evaluate(fail),await evaluate(fail))
  assert.notDeepEqual((await evaluate(fail,1)).failures,(await evaluate(fail,2)).failures)
})
