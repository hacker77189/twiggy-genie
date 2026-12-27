import test from 'node:test'
import assert from 'node:assert/strict'
import {planWithSarvam,transcribe,synthesize,translateReply} from '../packages/genie/src/sarvam.ts'
import {localize} from '../apps/server/src/localize.ts'

test('Sarvam transport enforces local mode, validates replies and limits credentials to the provider',async t=>{
  const env={...process.env}
  t.after(()=>{
    for(const key of ['GENIE_MODE','SARVAM_API_KEY']){
      if(env[key]===undefined)delete process.env[key]
      else process.env[key]=env[key]
    }
  })
  process.env.SARVAM_API_KEY='test-key'
  process.env.GENIE_MODE='local'
  const replies=[
    {choices:[{finish_reason:'tool_calls',message:{tool_calls:[{type:'function',function:{name:'search_restaurants',arguments:'{"action":"browse"}'}}]}}]},
    {transcript:'  veg dosa  '},{audios:['UklGRg==']},
    {choices:[{finish_reason:'length',message:{content:'{}'}}]},
    {transcript:''},{audios:[]},{translated_text:'Aapka total 343 rupees hai.'},
    {translated_text:'Aapka total 500 rupees hai.'},{audios:['UklGRg==']}
  ]
  const mock=t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    assert.equal(new URL(url).origin,'https://api.sarvam.ai')
    assert.equal(new Headers(init.headers).get('api-subscription-key'),'test-key')
    assert.equal(init.redirect,'error')
    if(url.endsWith('/translate')){
      const body=JSON.parse(String(init.body))
      assert.equal(body.target_language_code,'hi-IN')
      assert.equal(body.output_script,'roman')
    }
    if(url.endsWith('/chat/completions'))assert.equal(JSON.parse(String(init.body)).model,'sarvam-105b-conversations')
    if(url.endsWith('/text-to-speech')){
      const body=JSON.parse(String(init.body))
      assert.equal(body.speaker,'priya')
      assert.equal(body.pace,0.92)
      if(replies.length===1)assert.equal(body.target_language_code,'od-IN')
    }
    if(url.endsWith('/speech-to-text')){
      assert.ok(init.body instanceof FormData)
      assert.equal(init.body.get('mode'),'codemix')
    }
    return Response.json(replies.shift())
  })
  const speech=()=>transcribe(new Blob(['test'],{type:'audio/webm'}))
  const chat=()=>planWithSarvam('extract','veg dosa',[{name:'search_restaurants',description:'Search',parameters:{}}],AbortSignal.timeout(1000))
  await assert.rejects(chat(),/disabled/)
  await assert.rejects(speech(),/disabled/)
  assert.equal(mock.mock.callCount(),0)
  delete process.env.GENIE_MODE
  assert.deepEqual(await chat(),{name:'search_restaurants',args:{action:'browse'}})
  assert.equal(await speech(),'veg dosa')
  assert.equal((await synthesize('hello')).toString(),'RIFF')
  await assert.rejects(chat(),/Incomplete/)
  await assert.rejects(speech(),/Invalid transcript/)
  await assert.rejects(synthesize('hello'),/Missing audio/)
  assert.equal(await translateReply('Total 343 rupees','hi-Latn'),'Aapka total 343 rupees hai.')
  await assert.rejects(translateReply('Total 343 rupees','hi-Latn'),/Invalid translation/)
  await synthesize('ନମସ୍କାର','or-IN')
  assert.equal(replies.length,0)
  mock.mock.restore()
  const original='Say add it to update your cart.'
  const hindi='कार्ट में जोड़ने के लिए “इसे जोड़ें” कहें।'
  const outputs=[original,hindi,original,original]
  t.mock.method(globalThis,'fetch',async(_url:string,init:RequestInit)=>{
    const body=JSON.parse(String(init.body))
    assert.equal(body.target_language_code,'hi-IN')
    assert.equal(body.mode,'formal')
    if(outputs.length%2===0)assert.equal(body.output_script,'fully-native')
    else assert.equal(body.model,'sarvam-translate:v1')
    return Response.json({translated_text:outputs.shift()})
  })
  assert.equal(await translateReply(original,'hi-IN'),hindi)
  await assert.rejects(translateReply(original,'hi-IN'),/Invalid translation/)
  assert.equal(outputs.length,0)
})

test('native planner rejects unoffered, parallel, malformed and plain text tool responses',async t=>{
  const before=process.env.SARVAM_API_KEY,mode=process.env.GENIE_MODE
  t.after(()=>{
    if(before===undefined)delete process.env.SARVAM_API_KEY
    else process.env.SARVAM_API_KEY=before
    if(mode===undefined)delete process.env.GENIE_MODE
    else process.env.GENIE_MODE=mode
  })
  process.env.SARVAM_API_KEY='offline'
  delete process.env.GENIE_MODE
  const fn=(name:string,args='{}')=>({type:'function',function:{name,arguments:args}})
  const replies=[[fn('place_order')],[fn('cancel_order')],[fn('get_menu')],[fn('clarify'),fn('clarify')],[fn('clarify','{')],[]]
  t.mock.method(globalThis,'fetch',async()=>Response.json({choices:[{finish_reason:'tool_calls',message:{tool_calls:replies.shift()}}]}))
  while(replies.length)await assert.rejects(planWithSarvam('system','input',[{name:'clarify',description:'Ask',parameters:{}}],AbortSignal.timeout(500)))
})

test('localization exposes only controller copy, keeps original text and preserves successful receipts on failure',async()=>{
  const receipt={event:'receipt',data:{order_id:'private',total:343}}
  const tool={event:'tool_result',data:{output:{address:'private'}}}
  const frames:Parameters<typeof localize>[0]=[receipt,tool,{event:'clarification',data:{text:'Which dish?'}}]
  const calls:string[]=[]
  await localize(frames,'hi-IN',async text=>{
    calls.push(text)
    if(text==='Which dish?')return 'कौन सा व्यंजन?'
    throw Error('translation offline')
  },AbortSignal.timeout(5000))
  assert.deepEqual(calls,['Which dish?','Order placed for 343 rupees.'])
  assert.deepEqual(frames[0]?.data,{order_id:'private',total:343})
  assert.deepEqual(frames[2]?.data,{text:'Which dish?',localized:'कौन सा व्यंजन?',language:'hi-IN'})
  assert.deepEqual(frames[3]?.data,{text:'Order placed for 343 rupees.',language:'en-IN'})
})
