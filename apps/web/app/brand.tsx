export function GenieFace({talking}:{talking:boolean}){
  return <svg className="genieFace" data-talking={talking} viewBox="0 0 80 80" aria-hidden="true">
    <circle cx="40" cy="43" r="35" fill="#f3eaf5"/>
    <g className="genieHead" fill="var(--plum)">
      <path d="M27 24C14 10 34-2 49 5c9 4 5 15-2 13 9-8-8-10-5 6Z"/>
      <path d="M28 20q10-6 20-1l1 7H28Z" fill="#ffc65b"/>
      <path d="M11 48C7 13 62 7 68 39q3 15 6 18-4 2-8 1C60 80 20 79 14 58l-8-1Z"/>
      <path fill="#ffd3af" d="M18 48Q35 43 39 31q8 11 23 13v8c0 24-44 24-44 0Z"/>
      <path d="M17 53q-10-4-5 7 3 4 8 0m43-7q10-4 5 7-3 4-8 0" fill="#ffc65b"/>
      <g fill="#ee9186"><ellipse cx="24" cy="56" rx="4" ry="2.5"/><ellipse cx="56" cy="56" rx="4" ry="2.5"/></g>
      <g className="genieEyes">
        {[30,50].map(x=><g key={x}><ellipse cx={x} cy="50" rx="3" ry="4.5"/><circle cx={x+1} cy="48" r="1" fill="white"/></g>)}
      </g>
      <path className="genieSmile" d="M35 58q5 6 10 0" stroke="var(--plum)" strokeWidth="2.5" strokeLinecap="round" fill="none"/>
      <g className="genieMouth"><path d="M34 57h12c0 10-12 10-12 0Z"/><ellipse cx="40" cy="62" rx="3" ry="1.5" fill="#ff9a99"/></g>
      <path fill="#ffc65b" d="M60 14q1 8 8 9-7 1-8 9-1-8-8-9 7-1 8-9Z"/>
    </g>
  </svg>
}

export function Bowl({size=56}:{size?:number}){
  return <svg width={size} height={size} viewBox="0 0 80 72" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round" strokeLinejoin="round">
    <path d="M9 33h62c-2 16-12 27-31 27S12 49 9 33ZM27 59l-2 6h30l-2-6M14 42h52"/>
    <path d="M30 25c6-8-8-9 0-17m11 17c7-10-9-11 0-21m11 21c7-8-7-10 0-17M21 29 7 11M61 29l12-18"/>
    <path d="M32 49q8 8 16 0"/>
  </svg>
}
export function Brand(){
  return <span className="brand inline-flex items-center gap-2"><Bowl size={40}/>Twiggy<span>Genie</span></span>
}
export function EmptyArt(){
  return <svg className="art" aria-hidden="true" width="196" height="123" viewBox="0 0 196 123" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <g transform="translate(41,5) rotate(-7,58,58)">
      <path fill="currentColor" d="M11 56h102c-4 28-19 44-51 44S15 84 11 56Z"/>
      <path fill="#efe6f0" d="M15 56q5-15 21-17 11-14 26-8 16-7 27 8 13 3 18 17Z"/>
      <path fill="var(--leaf)" stroke="var(--leaf)" d="M80 36q-1-16 16-20 0 16-16 20ZM78 34q-13-7-10-17 11 1 10 17Z"/>
      <path d="M18 56q4-16 21-18 9-13 24-7 17-7 27 8 13 2 17 17M27 51l4-3m11-3 3-2m8-5 4 2m9-1 4-2m6 8 3 3m12 0 4 3m-44 0 5-2M15 68h94m-72 27-4 9h56l-4-9M38 39 10 10q-4-5-7-1t3 8l26 25M86 36l27-22q7-6 10-1t-2 8L94 42"/>
      <path stroke="white" d="M20 65h84M50 76v2m24-2v2m-18 4q6 7 12 0"/>
      <path d="M55 23c4-6-6-8 1-15m8 14c6-7-7-9 0-19"/>
    </g>
    <path d="M15 54q9 0 9-11 0 11 9 11-9 0-9 11 0-11-9-11Zm147 21q11 0 11-14 0 14 11 14-11 0-11 14 0-14-11-14ZM22 89l8-5m-2 14 6-7m117-77 3-7m5 11 8-5"/>
  </svg>
}
