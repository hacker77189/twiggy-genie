import {Client,StreamableHTTPClientTransport} from '@modelcontextprotocol/client'
import assert from 'node:assert/strict'

export async function roomClient(origin,token,room){
  const client=new Client({name:'group-acceptance',version:'1.0.0'},
    {versionNegotiation:{mode:{pin:'2026-07-28'}}})
  const headers={Authorization:'Bearer '+token,...(room?{'X-Twiggy-Group':room}:{})}
  await client.connect(new StreamableHTTPClientTransport(new URL('/mcp',origin),{requestInit:{headers}}))
  return async (name,code)=>{
    try{
      const result=await client.callTool({name,arguments:{}})
      if(code){
        assert.equal(result.isError,true)
        assert.equal(result.structuredContent.error.code,code)
        return
      }
      assert(!result.isError)
      return result.structuredContent
    }finally{await client.close()}
  }
}
