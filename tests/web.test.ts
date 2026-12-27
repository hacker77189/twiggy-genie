import {test} from 'node:test'
import assert from 'node:assert/strict'
import {stream,rupees,remaining} from '../apps/web/lib/wire.ts'
import {localQuery,restrictions} from '../packages/genie/src/language.ts'
import {readSpeech,voiceLevel} from '../apps/web/lib/voice.ts'

test('Genie animates during actual playback, pauses on buffering and resets on stop or finish',async t=>{
  const saved=Object.getOwnPropertyDescriptor(globalThis,'Audio')
  t.after(()=>{
    if(saved)Object.defineProperty(globalThis,'Audio',saved)
    else Reflect.deleteProperty(globalThis,'Audio')
  })
  t.mock.method(globalThis,'fetch',async()=>new Response(new Blob(['sample'])))
  let audio:FakeAudio
  class FakeAudio{
    onplaying?:()=>void
    onwaiting?:()=>void
    onended?:()=>void
    constructor(){audio=this}
    async play(){}
    pause(){}
  }
  Object.defineProperty(globalThis,'Audio',{value:FakeAudio,configurable:true})
  for(const interrupt of [true,false]){
    const states:boolean[]=[]
    const controller=new AbortController()
    await readSpeech('Hello','en-IN',controller.signal,v=>states.push(v))
    assert.deepEqual(states,[])
    audio!.onplaying?.()
    audio!.onwaiting?.()
    audio!.onplaying?.()
    if(interrupt)controller.abort()
    else audio!.onended?.()
    assert.deepEqual(states,[true,false,true,false])
  }
})

test('listening meter suppresses silence, reacts to speech and bounds peaks',()=>{
  assert.equal(voiceLevel(new Uint8Array()),0)
  assert.equal(voiceLevel(Uint8Array.of(128,129,127)),0)
  const quiet=voiceLevel(Uint8Array.of(124,132))
  assert(quiet>0&&quiet<voiceLevel(Uint8Array.of(116,140)))
  assert.equal(voiceLevel(Uint8Array.of(0,255)),1)
})

test('stream parser preserves UTF-8, event order and literal catalogue strings across byte splits',async()=>{
  const bytes=new TextEncoder().encode(': comment\r\n\r\nevent: text\r\ndata: {"text":"₹300 <script>"}\r\n\r\nevent: receipt\ndata: {"total":300}\n\n')
  const events:unknown[]=[]
  await stream(new ReadableStream({start(c){for(const byte of bytes)c.enqueue(Uint8Array.of(byte));c.close()}}),
    (name,data)=>events.push([name,data]))
  assert.deepEqual(events,[['text',{text:'₹300 <script>'}],['receipt',{total:300}]])
})
test('truncated UTF-8 cannot become a successful stream',async()=>{
  const body=new ReadableStream<Uint8Array>({start(c){c.enqueue(Uint8Array.of(0xe2,0x82));c.close()}})
  await assert.rejects(stream(body,()=>assert.fail()),TypeError)
})
test('incomplete stream does not synthesize a receipt',async()=>{
  const body=new ReadableStream({start(c){c.enqueue(new TextEncoder().encode('event: receipt\ndata: {'));c.close()}})
  await assert.rejects(stream(body,()=>assert.fail()),/interrupted/)
})
test('ticket formats Indian prices and never presents an expired confirmation as active',()=>{
  assert.equal(rupees(1250),'₹1,250')
  assert.equal(rupees(100000.5),'₹1,00,000.5')
  assert.equal(remaining(new Date(60001).toISOString(),0),'1:01')
  assert.equal(remaining(new Date(60001).toISOString(),60001),'')
  assert.equal(remaining('invalid',0),'')
})
test('example prompts retain constraints without searching for filler words',()=>{
  for(const s of ['Show spicy food under ₹300','Find a Jain lunch','Show dishes within 30 minutes']){
    assert.deepEqual(localQuery(s),{})
    assert(Object.keys(restrictions(s)).length)
  }
  assert.deepEqual(localQuery('Show food within my budget'),{})
})
