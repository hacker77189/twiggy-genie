import {spokenLanguage,type ReplyLanguage} from '../../contracts/src/constants.ts'

export function sarvamEnabled(){
  return process.env.GENIE_MODE!=='local' && !!process.env.SARVAM_API_KEY?.trim()
}

async function request(path:string,body:FormData|Record<string,unknown>,signal?:AbortSignal){
  if(!sarvamEnabled())throw Error('Sarvam is disabled')
  const timeout=AbortSignal.timeout(18000)
  const headers:Record<string,string>={'api-subscription-key':process.env.SARVAM_API_KEY!.trim()}
  if(!(body instanceof FormData))headers['Content-Type']='application/json'
  const response=await fetch('https://api.sarvam.ai/'+path,{
    method:'POST',headers,redirect:'error',signal:signal?AbortSignal.any([timeout,signal]):timeout,
    body:body instanceof FormData?body:JSON.stringify(body)
  })
  if(!response.ok)throw Error('Sarvam '+path+' returned HTTP '+response.status)
  return await response.json() as Record<string,unknown>
}

export type PlanningTool={name:'search_restaurants'|'get_menu'|'clarify',description:string,parameters:object}
export async function planWithSarvam(system:string,text:string,tools:PlanningTool[],signal:AbortSignal){
  const result=await request('v2/chat/completions',{
    model:'sarvam-105b-conversations',max_tokens:1024,
    messages:[{role:'system',content:system},{role:'user',content:text}],
    tools:tools.map(fn=>({type:'function',function:fn})),tool_choice:'required'
  },signal)
  const first=(result.choices as {message?:{tool_calls?:unknown},finish_reason?:string}[]|undefined)?.[0]
  const calls=first?.message?.tool_calls
  if(first?.finish_reason!=='tool_calls'||!Array.isArray(calls)||calls.length!==1)
    throw Error('Incomplete Sarvam tool selection')
  const fn=calls[0]?.function
  const tool=tools.find(t=>t.name===fn?.name)
  if(!tool||calls[0]?.type!=='function'||typeof fn.arguments!=='string'||fn.arguments.length>4096)
    throw Error('Invalid Sarvam tool selection')
  return {name:tool.name,args:JSON.parse(fn.arguments) as unknown}
}

export async function transcribe(audio:Blob){
  const data=new FormData()
  data.set('model','saaras:v4')
  data.set('mode','codemix')
  data.set('file',audio,'voice.'+audio.type.split('/')[1])
  const {transcript}=await request('speech-to-text',data)
  if(typeof transcript!=='string'||!transcript.trim()||transcript.length>1600)throw Error('Invalid transcript')
  return transcript.trim()
}

export async function synthesize(text:string,language:ReplyLanguage='en-IN'){
  const {audios}=await request('text-to-speech',{model:'bulbul:v3',speaker:'priya',pace:0.92,
    target_language_code:providerCode(language),text})
  if(!Array.isArray(audios)||typeof audios[0]!=='string'||!audios[0])throw Error('Missing audio')
  return Buffer.from(audios[0],'base64')
}
function providerCode(language:ReplyLanguage){
  return language==='or-IN'?'od-IN':spokenLanguage(language)
}

const scripts:Record<Exclude<ReplyLanguage,'en-IN'|'hi-Latn'>,RegExp>={
  'hi-IN':/\p{Script=Devanagari}/u,'mr-IN':/\p{Script=Devanagari}/u,
  'ta-IN':/\p{Script=Tamil}/u,'te-IN':/\p{Script=Telugu}/u,'kn-IN':/\p{Script=Kannada}/u,
  'bn-IN':/\p{Script=Bengali}/u,'gu-IN':/\p{Script=Gujarati}/u,'ml-IN':/\p{Script=Malayalam}/u,
  'pa-IN':/\p{Script=Gurmukhi}/u,'or-IN':/\p{Script=Oriya}/u
}
export async function translateReply(text:string,language:ReplyLanguage,signal?:AbortSignal){
  if(language==='en-IN'||!sarvamEnabled())return text
  const mixed=language==='hi-Latn'
  const base={source_language_code:'en-IN',target_language_code:providerCode(language),
    input:text,numerals_format:'international'}
  const result=await request('translate',{
    ...base,model:'mayura:v1',mode:mixed?'code-mixed':'formal',
    output_script:mixed?'roman':'fully-native'
  },signal)
  let translated=result.translated_text
  if(!mixed&&typeof translated==='string'&&!scripts[language].test(translated)){
    // Short English prompts can be echoed unchanged. Try the second model once.
    translated=(await request('translate',{...base,model:'sarvam-translate:v1',mode:'formal'},signal)).translated_text
  }
  const numbers=(s:string)=>JSON.stringify(s.replaceAll(',','').match(/\d+(?:\.\d+)?/g))
  if(typeof translated!=='string'||!translated.trim()||translated.length>1200||numbers(text)!==numbers(translated)||
    (!mixed&&!scripts[language].test(translated))){
    throw Error('Invalid translation')
  }
  return translated.trim()
}
