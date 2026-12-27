import {useEffect,useState,type FormEvent} from 'react'
import {LocateFixed,LogOut,LoaderCircle} from 'lucide-react'
import {cities,allergens} from '@twiggy/contracts'
import {api,label,diets,type Profile,type Pin,type User} from '../lib/api'

export function Account({user,profile,pin,reload}:{user:User|null,profile:Profile|null,pin?:Pin,reload:()=>Promise<void>}){
  const [memory,setMemory]=useState<{enabled:boolean,usual:{name:string}|null}>()
  const [reset,setReset]=useState(false)
  useEffect(()=>{
    if(user)void api<NonNullable<typeof memory>>('preferences').then(setMemory)
      .catch(()=>setError('Could not load memory settings. Check the database migration.'))
  },[user])
  const [signup,setSignup]=useState(false)
  const [saving,setSaving]=useState(false)
  const [error,setError]=useState('')
  const [city,setCity]=useState(profile?.city??cities[0])
  const [coords,setCoords]=useState([String(pin?.lat??''),String(pin?.lng??'')])
  function locate(){
    if(!navigator.geolocation){setError('Enter the delivery coordinates below.');return}
    navigator.geolocation.getCurrentPosition(({coords:c})=>{setCoords([c.latitude.toFixed(6),c.longitude.toFixed(6)]);setError('')},
      ()=>setError('Location unavailable. Enter your latitude and longitude below.'),{timeout:10000})
  }
  async function submit(e:FormEvent<HTMLFormElement>){
    e.preventDefault();setSaving(true);setError('')
    const data=new FormData(e.currentTarget)
    try{
      if(!user) {
        await api('auth/'+(signup?'sign-up':'sign-in')+'/email',{email:data.get('email'),password:data.get('password'),
          ...(signup?{name:data.get('name')}:{})})
      } else {
        const address={city,address:String(data.get('address')).trim(),lat:Number(coords[0]),lng:Number(coords[1])}
        await api(pin?'addresses/'+pin.id:'addresses',address,pin?'PUT':'POST')
        if(memory)await api('preferences',{enabled:memory.enabled,reset},'PATCH')
        await api('profile',{city,diet:data.get('diet'),allergens:data.getAll('allergens'),budget:Number(data.get('budget'))},'PATCH')
      }
      await reload()
    }catch(e){setError(e instanceof Error?e.message:'Please check your details and retry.')}
    finally{setSaving(false)}
  }
  return <form className="account grid gap-4" onSubmit={submit}>
    <h2 id="account-title">{user?profile?'Delivery profile':'Where should we deliver?':signup?'Create an account':'Welcome back'}</h2>
    {!user?<>{signup&&<label>Name<input required name="name" autoComplete="name" maxLength={100}/></label>}
      <label>Email<input type="email" required name="email" autoComplete="email"/></label>
      <label>Password<input required type="password" minLength={10} maxLength={128} name="password" autoComplete={signup?'new-password':'current-password'}/></label>
      {signup&&<small>Use at least 10 characters.</small>}</>:<>
      <p>{user.name} · {user.email}</p>
      <label>City<select name="city" value={city} onChange={e=>{setCity(e.target.value as Profile['city']);setCoords(['',''])}}>
        {cities.map(c=><option key={c}>{c}</option>)}</select></label>
      <label>Delivery address<input name="address" maxLength={256} required defaultValue={pin?.address} placeholder="Flat, building, street and area"/></label>
      <button type="button" className="outline" onClick={locate}><LocateFixed/>Use my location for ETA</button>
      <div className="grid grid-cols-2 gap-3">{['Latitude','Longitude'].map((title,i)=>
        <label key={title}>{title}<input type="number" step="any" required min={i?-180:-90} max={i?180:90} value={coords[i]} onChange={e=>setCoords(coords.map((v,j)=>i===j?e.target.value:v))}/></label>)}</div>
      <label>Diet<select name="diet" defaultValue={profile?.diet??'veg'}>{Object.entries(diets).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
      <fieldset><legend>Allergens to avoid</legend><div className="flex flex-wrap gap-2">{allergens.map(a=>
        <label className="chip" key={a}><input name="allergens" type="checkbox" defaultChecked={profile?.allergens.includes(a)} value={a}/>{label(a)}</label>)}</div></fieldset>
      {memory&&<fieldset className="memory"><legend>Meal memory</legend>
        <label><input type="checkbox" checked={memory.enabled} onChange={e=>setMemory({...memory,enabled:e.target.checked})}/>Remember dishes from delivered orders</label>
        <p>{memory.enabled&&!reset?(memory.usual?'Your usual · '+memory.usual.name:'Say “my usual” after a delivery.'):'Saving will forget past favourites. Order history stays intact.'}</p>
        {memory.enabled&&<button type="button" onClick={()=>setReset(!reset)}>{reset?'Undo reset':'Reset favourites'}</button>}
      </fieldset>}
      <label>Default budget (₹)<input name="budget" type="number" required min={0} max={21474836} step=".01" defaultValue={profile?.budget??500}/></label>
    </>}
    {error&&<p role="alert" className="danger">{error}</p>}
    <button disabled={saving} className="primary">{saving&&<LoaderCircle className="spin"/>}{user?'Save profile':signup?'Create account':'Sign in'}</button>
    {user?<button type="button" onClick={async()=>{try{await api('auth/sign-out',{});location.reload()}catch{setError('Sign-out failed. Please retry.')}}}><LogOut/>Sign out</button>
      :<button type="button" onClick={()=>{setSignup(!signup);setError('')}}>{signup?'Already registered? Sign in':'New here? Create an account'}</button>}
  </form>
}
