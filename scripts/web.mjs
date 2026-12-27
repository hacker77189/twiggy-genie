import {spawn} from 'node:child_process'
import {existsSync} from 'node:fs'

if(existsSync('.env'))process.loadEnvFile('.env')
const mode=process.argv[2]
if(mode!=='dev'&&mode!=='start')throw Error('Expected dev or start')
// Keep env-file flags out of Next's child NODE_OPTIONS on Windows.
const child=spawn(process.execPath,['apps/web/node_modules/next/dist/bin/next',mode,'apps/web',
  ...(mode==='dev'?['--webpack']:[]),...process.argv.slice(3)],{stdio:'inherit'})
child.once('exit',code=>{process.exitCode=code??1})
