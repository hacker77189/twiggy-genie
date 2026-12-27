// Translate food and edit phrases only. Consent is checked against the original, complete turn.
const hindi:Record<string,string>={
  'के':'ke','अंदर':'andar','में':'mein','रुपये':'rs','रुपए':'rs','से':'se','कम':'kam',
  'कुछ':'kuch','तीखा':'teekha','मसालेदार':'masaledar','मूंगफली':'peanut','मूँगफली':'peanut',
  'बिल्कुल':'bilkul','बिलकुल':'bilkul','नहीं':'nahi','नही':'nahi','बिना':'bina','दूध':'milk',
  'अंडा':'egg','अंडे':'egg','सोया':'soy','शाकाहारी':'vegetarian','जैन':'jain','पनीर':'paneer',
  'बिरयानी':'biryani','चिकन':'chicken','डोसा':'dosa','मसाला':'masala','इडली':'idli',
  'एक':'ek','दो':'do','तीन':'teen','चार':'chaar','कर':'kar','हटा':'hata','इसे':'isko',
  'मिनट':'minute','दिखाओ':'dikhao','बताओ':'batao','चाहिए':'chahiye','मुझे':'mujhe',
  'हाँ':'haan','हां':'haan','पर':'par','लेकिन':'lekin','ऑर्डर':'order','खाना':'khana','लाओ':'lao'
}
// Exact follow-ups only. No translated or inferred text can authorize checkout.
const followUps=new Map<string,string>([
  ...['ise jodo','isko add karo','add kar do','इसे जोड़ो','इसे जोड़ें','इसे ऐड करो','हे जोडा','இதைச் சேர்','దీన్ని జోడించు',
    'ಇದನ್ನು ಸೇರಿಸಿ','এটা যোগ করো','આ ઉમેરો','ഇത് ചേർക്കൂ','ਇਹ ਜੋੜੋ','ଏହା ଯୋଡନ୍ତୁ'].map((s):[string,string]=>[s.normalize('NFC'),'add it']),
  ...['cart dikhao','कार्ट दिखाओ','कार्ट दाखवा','கார்ட்டைக் காட்டு','కార్ట్ చూపించు','ಕಾರ್ಟ್ ತೋರಿಸಿ','কার্ট দেখাও']
    .map((s):[string,string]=>[s.normalize('NFC'),'view cart']),
  ...['चेकआउट','चेक आउट','बिल दिखाओ','bill dikhao','बिल दाखवा','பில் காட்டு','బిల్లు చూపించు','ಬಿಲ್ ತೋರಿಸಿ','বিল দেখাও']
    .map((s):[string,string]=>[s.normalize('NFC'),'checkout'])
])
export function normalizeFood(raw:string){
  const command=followUps.get(raw.normalize('NFC').replace(/।$/u,''))
  if(command)return command
  const digits=raw.replace(/[०-९]/g,d=>String(d.charCodeAt(0)-2406))
  const s=digits.replace(/[\u0900-\u097f]+/g,w=>hindi[w]??w).replace(/\s+/g,' ').trim()
  const n=s.match(/^(?:isko |ise |quantity )?(ek|do|teen|chaar|\d+) kar do$/)
  if(n)return 'make it '+(({ek:'1',do:'2',teen:'3',chaar:'4'} as Record<string,string>)[n[1]!]??n[1])
  if(/^(?:haan[, ]+ *(?:par|lekin) )?(?:ek|one) (?:hata|nikal) do$/.test(s))return 'remove one'
  const remove=s.match(/^(?:haan[, ]+ *(?:par|lekin) )?(.+?) (?:hata|hatao|nikal) do$/)
  if(remove)return 'remove '+remove[1]
  return s.replace(/\b(?:teekha|tikha) (?:bilkul )?(?:nahi|nahin)\b/g,'not spicy')
    .replace(/(?:₹|rs\.?\s*)?(\d+)\s*(?:rs\.?\s*)?ke (?:andar|andhar)\b/g,'up to $1')
    .replace(/(?:₹|rs\.?\s*)?(\d+)\s*(?:rs\.?\s*)?se kam\b/g,'under $1')
    .replace(/(\d+)\s*minutes? (?:mein|me)\b/g,'in $1 minutes')
    .replace(/\b(peanuts?|moongfali|mungfali|soy|soya|eggs?|milk|dairy|gluten|nuts?|shellfish|tree nuts?) (?:bilkul )?(?:nahi|nahin|mat dalna)\b/g,'no $1')
    .replace(/\bbina\b/g,'without').replace(/\b(?:kam teekha|kam tikha)\b/g,'mild')
    .replace(/\b(?:teekha|tikha|masaledar)\b/g,'spicy')
    .replace(/\b(?:dikhao|batao|suggest karo)\b/g,'show')
    .replace(/\b(?:kuch|mujhe|chahiye|lao|khana|kar do|karo)\b/g,' ')
    .replace(/\s+/g,' ').trim()
}
