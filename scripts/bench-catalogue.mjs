import {createServer} from 'node:http'
import {once} from 'node:events'
import {readSource} from '../packages/db/src/catalogue.ts'
import * as current from '../packages/commerce/src/catalogue.ts'
import {before,compare,report} from './compare.mjs'

const variants={before:await before('packages/commerce/src/catalogue.ts'),after:current}
const {restaurants,dishes}=readSource()
const venues=new Map(restaurants.map(({description,...r})=>[r.id,r]))
const cases=Array.from(new Set(restaurants.map(r=>r.city)),city=>{
  const rows=dishes.map(dish=>({dish,restaurant:venues.get(dish.restaurant_id)})).filter(r=>r.restaurant.city===city)
  const {lat,lng}=rows[0].restaurant
  return {rows,profile:{city,diet:'veg',allergens:['peanut'],budget:500,pin:{lat,lng,estimated:false}}}
})
const filters=[{query:'masala dosa'},{query:'paneer'},{query:'D0001'},{query:'biryani'},{cuisine:'Chinese'},{spice_min:2,max_eta_minutes:40}]
const basket={id:'bench',version:1,rules:{},restaurant:null,lines:[]}
function search(side,i){
  const {rows,profile}=cases[i%cases.length]
  return variants[side].search(profile,basket,rows,filters[Math.floor(i/cases.length)%filters.length])
}
// Only the catalogue service and JSON transport are timed. No database or model here.
const server=createServer((req,res)=>{
  const [,side,index]=req.url.split('/')
  if(!['before','after'].includes(side)||!/^\d{1,4}$/.test(index)){res.writeHead(400).end();return}
  res.setHeader('Content-Type','application/json')
  res.end(JSON.stringify(search(side,Number(index))))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
try{
  const origin='http://127.0.0.1:'+server.address().port
  const count=filters.length*cases.length
  for(let i=0;i<count;i++)for(const side of Object.keys(variants))search(side,i)
  report('catalogue',await compare(10*count,async(side,index,time)=>{
    const i=Math.max(0,index)
    const direct=await time('search',async()=>search(side,i))
    const http=await time('loopback search',async()=>(await fetch(origin+'/'+side+'/'+i)).json())
    return {direct,http}
  }))
}finally{server.close();server.closeAllConnections()}
