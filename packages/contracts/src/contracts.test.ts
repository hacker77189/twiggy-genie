import { test, expect } from 'vitest'
import { EvalProfile, ProfilePatch, tools, Dish, Constraints } from './index.ts'

test('profile normalization respects zero budget and all diets', () => {
  const p = {city:'bengaluru', diet:'Eggetarian', allergens:['Tree Nut']}
  expect(EvalProfile.parse(p)).toEqual({city:'Bengaluru',diet:'eggetarian',allergens:['tree_nut'],budget:500})
  expect(EvalProfile.parse({...p,budget:0}).budget).toBe(0)
  for (const change of [{city:'unknown'},{budget:-1},{budget:0.009},{allergens:['unknown']},{user_id:'other'}])
    expect(EvalProfile.safeParse({...p,...change}).success).toBe(false)
})
test('eight tools never accept an actor override', () => {
  expect(Object.keys(tools)).toHaveLength(8)
  for (const tool of Object.values(tools)) expect(tool.input.safeParse({user_id:'other'}).success).toBe(false)
  expect(tools.view_cart.input.parse({})).toEqual({})
  expect(tools.place_order.input.safeParse({}).success).toBe(false)
  expect(tools.place_order.input.safeParse({confirmation_id:' '}).success).toBe(false)
})
test('bounded filters and valid cart edits', () => {
  expect(Constraints.safeParse({spice_min:4,spice_max:1}).success).toBe(false)
  const edit = tools.add_to_cart.input
  expect(edit.parse({dish_id:'D0001'})).toMatchObject({quantity:1,operation:'add'})
  for (const change of [{quantity:0},{quantity:1.3},{operation:'replace'},{replace_dish_id:'D0002'}])
    expect(edit.safeParse({dish_id:'D0001',...change}).success).toBe(false)
})
test('zero spice is valid and nonveg cannot be Jain', () => {
  const d = {id:'D0001',name:'fixture',restaurant_id:'R001',veg_type:'veg',jain_friendly:true,
    allergens:[],spice_level:0,price:100,prep_minutes:15,rating:4}
  expect(Dish.parse(d)).toEqual(d)
  expect(Dish.safeParse({...d,veg_type:'nonveg'}).success).toBe(false)
})

test('partial profile changes never reset omitted fields or accept identity overrides',()=>{
  expect(ProfilePatch.parse({budget:0})).toEqual({budget:0})
  expect(ProfilePatch.parse({diet:'JAIN'})).toEqual({diet:'jain'})
  expect(ProfilePatch.parse({allergens:['Tree Nut']})).toEqual({allergens:['tree_nut']})
  for (const change of [{},{user_id:'another',budget:100},{allergens:['egg','egg']},{budget:-1}])
    expect(ProfilePatch.safeParse(change).success).toBe(false)
})
