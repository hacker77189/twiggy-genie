// This check runs before dependencies are installed, both locally and in CI.
import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {posix,resolve} from 'node:path'
import {parseEnv} from 'node:util'
import nextConfig from '../apps/web/next.config.mjs'

process.chdir(resolve(import.meta.dirname,'..'))
const read=file=>readFileSync(file,'utf8')
const git=execFileSync('git',['ls-files','--cached','--others','--exclude-standard','-z'],{encoding:'utf8'})
const files=new Set(git.split('\0').filter(Boolean))
const failures=[]
const local=existsSync('.env')?parseEnv(read('.env')):{}
const keys=['BETTER_AUTH_SECRET','SARVAM_API_KEY','OPENAI_API_KEY','DATABASE_URL']
const template=parseEnv(read('.env.example'))
const secrets=keys.filter(key=>key!=='DATABASE_URL'||local[key]!==template[key]||
  !/^postgres(?:ql)?:\/\/[^/]*@(?:localhost|127\.0\.0\.1)[:/]/.test(template[key]??''))
  .map(key=>local[key]).filter(value=>value&&value.length>=16)
const generated=/(^|\/)(?:\.env(?!\.example$)|\.local\/|\.next\/|\.vercel\/|node_modules\/|\.pnpm-store\/|twiggy_genie_v1\/)|\.(?:zip|tsbuildinfo|log|pem|key)$/i
for(const file of files){
  if(!existsSync(file)||generated.test(file)){
    failures.push('Missing or private file in Git selection: '+file)
    continue
  }
  if(!/\.(?:tsx?|mjs|js|css|sql|json|md|ya?ml|example)$/.test(file))continue
  const source=read(file)
  if(secrets.some(secret=>source.includes(secret))||/twg_[\w-]{43}\b|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/.test(source)){
    failures.push('Possible credential in '+file)
  }
  if(!/\.(?:tsx?|mjs|js)$/.test(file))continue
  for(const [,ref] of source.matchAll(/(?:\bfrom\s*|\bimport\s*(?:\(\s*)?)['"](\.{1,2}\/[^'"]+)['"]/g)){
    const target=posix.join(posix.dirname(file),ref)
    if(!['','.ts','.tsx','/index.ts','/index.tsx'].some(ext=>files.has(target+ext)))
      failures.push('Unresolved local import in '+file+': '+ref)
  }
}
for(const f of ['.env.example','README.md','ARCHITECTURE.md','pnpm-lock.yaml','pnpm-workspace.yaml',
  'apps/web/app/page.tsx','apps/web/pages/api/[...route].ts','apps/server/src/mcp.ts']){
  if(!files.has(f))failures.push('Missing release file: '+f)
}
const routes=await nextConfig.rewrites()
for(const path of ['/mcp','/readyz','/healthz']){
  if(!routes.some(r=>r.source===path&&r.destination==='/api'+path))failures.push('Missing rewrite for '+path)
}
if(failures.length){
  for(const message of failures)console.error(message)
  process.exitCode=1
}else console.log('Checked '+files.size+' Git candidates, local imports and Next.js rewrites.')
