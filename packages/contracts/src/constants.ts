export const cities = ['Bengaluru','Mumbai','Delhi','Hyderabad','Chennai','Pune'] as const
export const allergens = ['peanut','tree_nut','egg','soy','dairy','gluten','shellfish'] as const
export const diets = ['veg','jain','eggetarian','nonveg'] as const
export const vegTypes = ['veg','egg','nonveg'] as const
export const statuses = ['PLACED','ACCEPTED','PREPARING','OUT_FOR_DELIVERY','DELIVERED','CANCELLED'] as const

export function toPaise(inr: number) {
  const value = Math.round(inr * 100)
  if (!Number.isSafeInteger(value) || value < 0 || value / 100 !== inr || value > 2147483647)
    throw new RangeError('Invalid INR amount')
  return value
}
export const replyLanguages=['en-IN','hi-IN','hi-Latn','mr-IN','ta-IN','te-IN','kn-IN','bn-IN','gu-IN','ml-IN','pa-IN','or-IN'] as const
export type ReplyLanguage=typeof replyLanguages[number]
export const languageNames:Record<ReplyLanguage,string>={
  'en-IN':'English','hi-IN':'हिन्दी','hi-Latn':'Hinglish','mr-IN':'मराठी','ta-IN':'தமிழ்',
  'te-IN':'తెలుగు','kn-IN':'ಕನ್ನಡ','bn-IN':'বাংলা','gu-IN':'ગુજરાતી','ml-IN':'മലയാളം','pa-IN':'ਪੰਜਾਬੀ','or-IN':'ଓଡ଼ିଆ'
}
export const isReplyLanguage=(value:unknown):value is ReplyLanguage=>replyLanguages.some(code=>code===value)
export const spokenLanguage=(lang:ReplyLanguage)=>lang==='hi-Latn'?'hi-IN':lang
// Only the entire user turn can authorize checkout. Never match translated model output.
export const confirmsOrder=(text:string)=>/^(yes|yes please|yes, please|confirm|confirm order|place it|go ahead|haan|han|हाँ|हां|होय|ஆம்|అవును|ಹೌದು|হ্যাঁ|હા|അതെ|ਹਾਂ|ହଁ)$/u.test(
  text.normalize('NFC').trim().toLowerCase().replace(/[.!।]+$/u,'').replace(/\s+/g,' '))
