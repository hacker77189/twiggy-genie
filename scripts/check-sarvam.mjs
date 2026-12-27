import {sarvamEnabled,synthesize,transcribe,translateReply} from '../packages/genie/src/sarvam.ts'
import assert from 'node:assert/strict'

if(!sarvamEnabled()){
  console.error('Set SARVAM_API_KEY in .env and remove GENIE_MODE=local before the live check.')
  process.exit(1)
}
// Four paid calls. No database access, user audio or checkout.
const {extract}=await import('../packages/genie/src/provider.ts')
const intent=await extract('Mujhe veg dosa dikhao, peanut allergy hai.',AbortSignal.timeout(20000))
assert.equal(intent.action,'browse')
assert.match(intent.query??'',/dosa/i)
assert.ok(intent.limits?.allergens?.includes('peanut'))
assert.equal(intent.limits?.diet,'veg')
console.log('Sarvam chat passed Hinglish, vegetarian and peanut checks')
const hindi=await translateReply('Please show me two masala dosas.','hi-IN')
assert.match(hindi,/[\u0900-\u097f]/u)
console.log('Mayura Hindi reply:',hindi)
const audio=await synthesize(hindi,'hi-IN')
assert.equal(audio.subarray(0,4).toString(),'RIFF')
console.log('Bulbul returned WAV audio')
const transcript=await transcribe(new Blob([new Uint8Array(audio)],{type:'audio/wav'}))
assert.match(transcript,/dos[ae]|dhos[ae]|[दड]ोस[ाे]/i)
console.log('Saaras transcribed the sample request:',transcript)
