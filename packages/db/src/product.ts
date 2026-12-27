import {allergens, cities, type vegTypes} from '../../contracts/src/constants.ts'

// Fictional recipes and locations for demos. Keep numeric slots stable across reseeds.
type Recipe = [name:string, price:number, minutes:number, spice:number,
  contains:(typeof allergens)[number][], diet?:(typeof vegTypes)[number] | 'jain']
type Kitchen = [brand:string,cuisine:string,hours:string,band:number,menu:Recipe[]]
const kitchens:Kitchen[]=[
  ['Tiffin Morning','South Indian','06:30-21:30',1,[
    ['Mini Idli Sambar',89,8,2,[]],['Ghee Podi Dosa',149,12,3,['dairy']],
    ['Ragi Dosa',129,12,1,[]],['Peanut Chutney Dosa',119,12,2,['peanut']],
    ['Onion Uttapam',139,14,2,[]],['Medu Vada Pair',85,8,2,[]],
    ['Ven Pongal',109,8,1,['dairy','tree_nut']],['Lemon Rice',99,8,1,['peanut']],
    ['Jain Plain Idli',79,7,0,[],'jain'],['Filter Coffee',55,5,0,['dairy']]
  ]],
  ['Copper Tawa','North Indian','11:00-23:00',2,[
    ['Paneer Lababdar',269,18,2,['dairy','tree_nut']],['Dal Makhani',189,14,1,['dairy']],
    ['Kadai Mushroom',239,17,3,[]],['Chole Kulche',159,12,2,['gluten']],
    ['Jain Palak Paneer',249,18,1,['dairy'],'jain'],['Jain Dal Rice',149,12,1,[],'jain'],
    ['Rajma Chawal',169,10,2,[]],['Garlic Naan',69,8,1,['gluten','dairy']],
    ['Tandoori Roti',35,6,0,['gluten']],['Sweet Lassi',89,6,0,['dairy'],'jain']
  ]],
  ['Dum Stories','Biryani','11:30-23:45',3,[
    ['Vegetable Dum Biryani',199,16,2,['dairy']],['Paneer Tikka Biryani',249,18,3,['dairy']],
    ['Egg Dum Biryani',219,16,2,['egg','dairy'],'egg'],['Chicken Dum Biryani',289,20,3,['dairy'],'nonveg'],
    ['Mutton Biryani',399,24,3,['dairy'],'nonveg'],['Prawn Biryani',369,21,4,['shellfish','dairy'],'nonveg'],
    ['Chicken 65',249,16,4,['egg'],'nonveg'],['Mirchi Ka Salan',129,10,4,['peanut']],
    ['Cucumber Raita',59,5,0,['dairy']],['Double Ka Meetha',119,9,0,['dairy','gluten','tree_nut']]
  ]],
  ['Gully Break','Street Food','10:00-22:00',1,[
    ['Vada Pav',49,7,3,['gluten','peanut']],['Misal Pav',119,10,4,['gluten']],
    ['Dahi Papdi Chaat',99,8,1,['dairy','gluten']],['Sev Puri',89,7,2,['gluten']],
    ['Jain Raw Banana Tikki',99,12,1,[],'jain'],['Pav Bhaji',159,14,3,['dairy','gluten']],
    ['Kanda Poha',75,7,1,['peanut']],['Corn Bhel',89,6,2,['peanut']],
    ['Masala Chai',35,5,1,['dairy']],['Nimbu Pani',49,4,0,[],'jain']
  ]],
  ['Wok Lantern','Chinese','12:00-23:30',2,[
    ['Veg Hakka Noodles',179,13,2,['soy','gluten']],['Schezwan Fried Rice',189,14,4,['soy','gluten']],
    ['Chilli Paneer',239,16,3,['soy','gluten','dairy']],['Veg Manchurian',189,13,3,['soy','gluten']],
    ['Egg Fried Rice',199,14,2,['soy','gluten','egg'],'egg'],['Chilli Chicken',259,17,4,['soy','gluten'],'nonveg'],
    ['Kung Pao Chicken',289,18,3,['peanut','soy','gluten'],'nonveg'],['Garlic Prawns',329,19,3,['shellfish','soy','gluten'],'nonveg'],
    ['Steamed Veg Momos',149,14,2,['soy','gluten']],['Hot and Sour Soup',129,10,3,['soy','gluten']]
  ]],
  ['Orchard Bowl','Healthy','07:00-21:00',2,[
    ['Jain Fruit Bowl',139,6,0,[],'jain'],['Sprouted Moong Salad',149,8,1,[]],
    ['Tofu Millet Bowl',229,14,2,['soy']],['Grilled Chicken Salad',269,17,2,[],'nonveg'],
    ['Boiled Egg Salad',169,10,1,['egg'],'egg'],['Paneer Quinoa Bowl',239,14,2,['dairy']],
    ['Chickpea Wrap',159,10,2,['gluten']],['Peanut Butter Banana Shake',169,6,0,['peanut','dairy']],
    ['Mango Yogurt',119,5,0,['dairy'],'jain'],['Almond Date Smoothie',179,6,0,['tree_nut']]
  ]]
]
const areas:Record<(typeof cities)[number],[string,number,number][]>={
  Bengaluru:[['MG Road',12.975,77.609],['Indiranagar',12.978,77.641],['Koramangala',12.935,77.624]],
  Mumbai:[['Dadar',19.018,72.843],['Bandra',19.06,72.837],['Andheri',19.119,72.846]],
  Delhi:[['Connaught Place',28.632,77.219],['Karol Bagh',28.652,77.19],['Saket',28.524,77.206]],
  Hyderabad:[['Abids',17.389,78.476],['Banjara Hills',17.415,78.435],['Madhapur',17.448,78.391]],
  Chennai:[['Egmore',13.073,80.26],['T Nagar',13.042,80.234],['Adyar',13.006,80.257]],
  Pune:[['Shivajinagar',18.531,73.847],['Kothrud',18.507,73.807],['Viman Nagar',18.568,73.914]]
}

export function productExtras(){
  const restaurants=[], dishes=[]
  for(const [c,city] of cities.entries()){
    for(const [a,[area,lat,lng]] of areas[city].entries()){
      for(const [k,[brand,cuisine,open_hours,price_band,menu]] of kitchens.entries()){
        const slot=c*18+a*6+k
        const id='R'+(121+slot)
        restaurants.push({id,city,name:brand+' - '+area,cuisine,description:'Demo kitchen in '+area+', '+city,
          lat:lat+(k-2)*0.002,lng:lng+(2-k)*0.003,rating:(38+slot%11)/10,
          open_hours,is_open:slot%13!==12,price_band})
        for(const [i,[name,base,minutes,spice_level,contains,diet='veg']] of menu.entries()){
          dishes.push({id:'D'+(3001+slot*10+i),restaurant_id:id,name,veg_type:diet==='jain'?'veg':diet,
            jain_friendly:diet==='jain',allergens:[...contains],spice_level,price:base+5*((a+c)%4),
            prep_minutes:minutes+slot%4,rating:(37+(slot+i*3)%13)/10})
        }
      }
    }
  }
  return {restaurants,dishes}
}

export function useProductData(){
  if(!process.env.TWIGGY_CATALOGUE)return false
  if(process.env.TWIGGY_CATALOGUE!=='sarvam')throw Error('Unknown catalogue')
  const target=new URL(process.env.DATABASE_URL??'')
  if(target.pathname!=='/twiggy_sarvam'||target.searchParams.has('dbname')||target.searchParams.has('database'))
    throw Error('Use a separate twiggy_sarvam database')
  return true
}
