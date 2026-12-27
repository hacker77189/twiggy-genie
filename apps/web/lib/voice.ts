export function voiceLevel(samples:Uint8Array){
  let sum=0
  for(const sample of samples)sum+=((sample-128)/128)**2
  return Math.min(1,Math.max(0,Math.sqrt(sum/(samples.length||1))-.008)*8)
}

// Reuse the recorder's stream. Never connect the microphone to the speakers.
function monitor(stream:MediaStream,level:(value:number)=>void){
  let context:AudioContext|undefined,frame=0
  const close=()=>{
    cancelAnimationFrame(frame)
    if(context&&context.state!=='closed')void context.close().catch(()=>{})
  }
  try{
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return ()=>{}
    const audio=context=new AudioContext()
    const analyser=audio.createAnalyser()
    analyser.fftSize=1024
    audio.createMediaStreamSource(stream).connect(analyser)
    const samples=new Uint8Array(analyser.fftSize)
    let last=0
    function tick(now:number){
      if(audio.state==='running'&&now-last>=50){
        last=now
        analyser.getByteTimeDomainData(samples)
        level(voiceLevel(samples))
      }
      frame=requestAnimationFrame(tick)
    }
    frame=requestAnimationFrame(tick)
  }catch{close()}
  return close
}

export async function recordSpeech(signal:AbortSignal,onStart:(stop:()=>void)=>void,onUpload:()=>void,level?:(value:number)=>void){
  const stream=await navigator.mediaDevices.getUserMedia({audio:true})
  let stopMeter:(()=>void)|undefined
  const release=()=>{
    stopMeter?.()
    stopMeter=undefined
    stream.getTracks().forEach(t=>t.stop())
  }
  try{
    signal.throwIfAborted()
    const mimeType=['audio/webm','audio/mp4','audio/ogg'].find(t=>MediaRecorder.isTypeSupported(t))
    if(!mimeType)throw Error('Unsupported audio')
    const recorder=new MediaRecorder(stream,{mimeType,audioBitsPerSecond:64000})
    const chunks:Blob[]=[]
    const stop=()=>{if(recorder.state==='recording')recorder.stop()}
    const audio=await new Promise<Blob>((resolve,reject)=>{
      recorder.ondataavailable=e=>chunks.push(e.data)
      recorder.onerror=()=>reject(Error('Recording failed'))
      recorder.onstop=()=>resolve(new Blob(chunks,{type:mimeType}))
      recorder.start()
      if(level)stopMeter=monitor(stream,level)
      signal.addEventListener('abort',stop,{once:true})
      const timer=setTimeout(stop,25000)
      recorder.addEventListener('stop',()=>clearTimeout(timer))
      onStart(stop)
    })
    release()
    signal.throwIfAborted()
    onUpload()
    const result=await fetch('/api/voice/listen',{method:'POST',body:audio,signal})
    if(!result.ok)throw Error('Speech unavailable')
    return (await result.json()).text as string
  }finally{release()}
}

export async function readSpeech(text:string,language:string,signal:AbortSignal,onPlaying:(playing:boolean)=>void){
  const result=await fetch('/api/voice/read',{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({text,language}),signal})
  if(!result.ok)throw Error('Voice unavailable')
  const blob=await result.blob()
  signal.throwIfAborted()
  const url=URL.createObjectURL(blob)
  const audio=new Audio(url)
  const release=()=>{
    signal.removeEventListener('abort',release)
    audio.onplaying=audio.onpause=audio.onwaiting=audio.onended=audio.onerror=null
    audio.pause()
    onPlaying(false)
    URL.revokeObjectURL(url)
  }
  audio.onplaying=()=>onPlaying(true)
  audio.onpause=audio.onwaiting=()=>onPlaying(false)
  audio.onerror=release
  signal.addEventListener('abort',release,{once:true})
  audio.onended=release
  try{await audio.play()}catch(e){release();throw e}
}
