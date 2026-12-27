import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client'
import {tools,ToolError,type ToolName} from '@twiggy/contracts'
import {Rejected,type Invoke} from '@twiggy/genie'

export function remote(origin:string,token:string,conversation:string,signal:AbortSignal) {
  const client=new Client({name:'twiggy-genie',version:'0.7.0'},
    {versionNegotiation:{mode:{pin:'2026-07-28'}}})
  const transport=new StreamableHTTPClientTransport(new URL('/mcp',origin),{
    requestInit:{headers:{Authorization:'Bearer '+token,'X-Genie-Conversation':conversation},
      redirect:'error',signal}
  })
  let ready=false
  const close=()=>client.close().catch(()=>{})
  signal.addEventListener('abort',()=>{void close()},{once:true})
  async function call<K extends ToolName>(name:K,raw:Record<string,unknown>){
    signal.throwIfAborted()
    const args=tools[name].input.safeParse(raw)
    if(!args.success) throw new Rejected('INVALID_INPUT','Please clarify your quantity or food preferences.')
    if(!ready){await client.connect(transport);ready=true}
    signal.throwIfAborted()
    const result=await client.callTool({name,arguments:args.data})
    if(result.isError) {
      const {error}=ToolError.parse(result.structuredContent)
      throw new Rejected(error.code,error.message)
    }
    return tools[name].output.parse(result.structuredContent) as ReturnType<(typeof tools)[K]['output']['parse']>
  }
  const invoke:Invoke=call
  return {invoke,close}
}
