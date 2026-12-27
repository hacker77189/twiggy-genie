import type {ReplyLanguage} from '@twiggy/contracts'

type Frame={event:string,data:Record<string,unknown>}
type Translate=(text:string,language:ReplyLanguage,signal:AbortSignal)=>Promise<string>

// Only controller copy leaves this boundary. Never translate a tool result, address,
// menu, credential, or user message. Retain original text for chips and audit.
export async function localize(frames:Frame[],language:ReplyLanguage,translate:Translate,signal:AbortSignal){
  if(language==='en-IN')return
  const deadline=AbortSignal.any([signal,AbortSignal.timeout(4500)])
  const additions:Frame[]=[]
  for(const {event,data} of frames){
    if(event==='receipt'&&typeof data.total==='number')
      additions.push({event:'text',data:{text:'Order placed for '+data.total+' rupees.'}})
    if(event==='order'&&typeof data.status==='string'&&/^[A-Z_]+$/.test(data.status))
      additions.push({event:'text',data:{text:'Order status: '+data.status.toLowerCase().replaceAll('_',' ')+'.'}})
    if(event==='preview'&&typeof data.total==='number')
      additions.push({event:'text',data:{text:'Your ticket total is '+data.total+' rupees.'}})
    if(event==='blocked')additions.push({event:'text',data:{text:'Nothing was added. Check the restrictions on your ticket.'}})
  }
  frames.push(...additions)
  await Promise.all(frames.map(async({event,data})=>{
    if((event!=='text'&&event!=='clarification')||typeof data.text!=='string')return
    try{
      data.localized=await translate(data.text,language,deadline)
      data.language=language
    }catch{
      // A provider failure must never undo a successful checkout or trigger a retry.
      data.language='en-IN'
    }
  }))
}
