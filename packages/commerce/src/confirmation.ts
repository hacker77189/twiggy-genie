import { createHash, createHmac, randomBytes } from 'node:crypto'
import { fail } from './policy.ts'

export const digest=(value:string)=>createHash('sha256').update(value).digest('hex')
export const opaqueId=()=>randomBytes(32).toString('base64url')

// The private preview UUID stays server-side. Retrying the first call returns
// the same challenge without persisting either raw credential.
export function challenge(previewId:string,confirmation:string) {
  return createHmac('sha256',previewId).update(confirmation).digest('base64url')
}

export function approvalStep(stage:string,totalPaise:number,expired:boolean,
  storedDigest:string|null,provided?:string) {
  if (stage==='consumed') fail('ALREADY_PLACED')
  if (stage==='void') fail('INVALID_CONFIRMATION')
  if (expired) fail('PREVIEW_EXPIRED')
  if (stage==='pending' && !provided) return totalPaise>200000?'challenge':'place'
  if (stage==='extra' && totalPaise>200000 && storedDigest) {
    if (!provided) return 'repeat'
    if (digest(provided)===storedDigest) return 'place'
  }
  return fail('INVALID_CONFIRMATION')
}
