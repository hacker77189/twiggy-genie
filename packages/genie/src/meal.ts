const clock=new Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Kolkata',hour:'2-digit',hourCycle:'h23'})
export function meal(now=new Date()){
  const hour=Number(clock.format(now))
  if(hour>=5&&hour<11)return {name:'breakfast',food:/dosa|idli|vada\b|upma|poha|paratha/i}
  if(hour>=11&&hour<16)return {name:'lunch',food:/rice|biryani|thali|dal|curry|bowl/i}
  if(hour>=16&&hour<19)return {name:'evening snack',food:/pav|puri|chaat|dabeli|samosa|roll/i}
  return {name:'dinner',food:/curry|biryani|paneer|dal|noodles|roti/i}
}
export function forMeal<T extends {matches:{name:string}[]}>(restaurants:T[],now=new Date()){
  const {food}=meal(now)
  return restaurants.find(r=>r.matches.some(d=>food.test(d.name)))??restaurants[0]
}
