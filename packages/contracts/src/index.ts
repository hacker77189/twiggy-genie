import { z } from 'zod'
import { cities, allergens, diets, vegTypes, statuses, toPaise, replyLanguages } from './constants.ts'
export * from './constants.ts'

const text = z.string().trim().min(1).max(256)
const id = z.uuid()
const rid = z.string().regex(/^R\d{3}$/)
const did = z.string().regex(/^D\d{4}$/)
const positive = z.int().positive().max(2147483647)
const money = z.number().refine(value => {
  try { toPaise(value); return true } catch { return false }
}, 'Expected non-negative INR with at most two decimal places')
const city = z.enum(cities)
const diet = z.enum(diets)
const allergyList = z.array(z.enum(allergens)).max(allergens.length)
  .refine(items => new Set(items).size === items.length, 'Duplicate allergen')
const spice = z.int().min(0).max(5)
const rating = z.number().min(0).max(5)
const coords = { lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) }

export const EvalProfile = z.strictObject({
  city: text.transform((v, ctx) => {
    const match = cities.find(c => c.toLowerCase() === v.toLowerCase())
    if (match) return match
    ctx.addIssue({code:"custom", message:"Unsupported city"})
    return z.NEVER
  }),
  diet: text.toLowerCase().pipe(diet),
  allergens: z.array(text.toLowerCase().transform(v => v.replace(/[ -]+/g,'_')))
    .pipe(allergyList).default([]),
  budget: money.default(500)
})
export type Profile = z.output<typeof EvalProfile>
export const EvalToken = z.strictObject({ token: text })
export const Address = z.strictObject({ city, address: text, ...coords })
export const Restaurant = z.strictObject({
  id: rid, name: text, city, cuisine: text, description: z.string(),
  ...coords, rating, open_hours: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d-(?:[01]\d|2[0-3]):[0-5]\d$/),
  is_open: z.boolean(), price_band: z.int().min(1).max(4)
})
export const Dish = z.strictObject({
  id: did, restaurant_id: rid, name: text, veg_type: z.enum(vegTypes),
  jain_friendly: z.boolean(), spice_level: spice, allergens: allergyList,
  price: money, prep_minutes: positive, rating
}).refine(d => !d.jain_friendly || d.veg_type === 'veg', 'Jain requires veg')
export type DishRow = z.infer<typeof Dish>
export type RestaurantRow = z.infer<typeof Restaurant>

const limits = {
  address_id:id.optional(),
  diet: diet.optional(), allergens: allergyList.optional(), max_total: money.optional(),
  max_eta_minutes: positive.optional(), spice_min: spice.optional(), spice_max: spice.optional()
}
function ordered(v: {spice_min?: number, spice_max?: number}) {
  return (v.spice_min ?? 0) <= (v.spice_max ?? 5)
}
export const Constraints = z.strictObject(limits).refine(ordered)
const filters = { ...limits, query: text.optional(), veg_only: z.boolean().optional(),
  rank:z.enum(['relevance','cheapest','fastest','rating']).optional(),
  max_price: money.optional(), min_rating: rating.optional(), quantity: positive.optional() }
const edit = { expected_version: positive.optional(), constraints: Constraints.optional() }
const mutation = { request_id: text.optional() }
const line = z.strictObject({ dish_id: did, name: text, quantity: positive, unit_price: money })
const delivery = z.strictObject({
  distance_km:z.number().nonnegative(), travel_minutes:z.int().nonnegative(),
  prep_minutes:positive, eta_minutes:positive, estimated_location:z.boolean()
}).nullable()
const cart = z.strictObject({ restaurant_id:rid.nullable(), delivery, reasons:z.array(text),
  requires_extra_confirmation:z.boolean(), cart_id: id, version: positive, lines: z.array(line),
  total: money, eta_minutes: positive.nullable(), constraints: Constraints, checkout_eligible: z.boolean() })
const receipt = z.strictObject({order_id: id, status: z.enum(statuses), total: money})
const expiry = z.iso.datetime({offset:true})
export const ToolError = z.strictObject({ok: z.literal(false), error: z.strictObject({
  code: z.enum(['DIET_CONFLICT','ALLERGEN_CONFLICT','RESTAURANT_CLOSED','OVER_BUDGET',
    'ETA_EXCEEDED','CART_CHANGED','PREVIEW_EXPIRED','INVALID_CONFIRMATION','ALREADY_PLACED',
    'ORDER_NOT_FOUND','NOT_FOUND','INVALID_INPUT','CONFLICT','CANNOT_CANCEL','FORBIDDEN',
    'INTERNAL_ERROR','EMPTY_CART','PROFILE_REQUIRED','CITY_MISMATCH','SPICE_CONFLICT','ADDRESS_REQUIRED','RESTAURANT_CONFLICT']),
  message: text, recoverable: z.boolean(), next_action: text.optional()
})})
// MCP requires a top-level object. The domain union below enforces the two exclusive outcomes.
export const PlacementWire = z.strictObject({
  order_id:id.optional(),status:z.enum(statuses).optional(),total:money,
  code:z.literal('ADDITIONAL_CONFIRMATION_REQUIRED').optional(),
  additional_confirmation_id:text.optional(),expires_at:expiry.optional()
})
export const tools = {
  search_restaurants: {
    input: z.strictObject({...filters, city: city.optional(), cuisine: text.optional(), cursor: text.optional()}).refine(ordered),
    output: z.strictObject({restaurants: z.array(Restaurant.omit({description:true}).extend({
      matches: z.array(Dish), match_count: z.int().nonnegative(), delivery, eta_minutes: positive.nullable()
    })), next_cursor: text.nullable(), reasons:z.array(text)})
  },
  get_menu: {
    input: z.strictObject({restaurant_id: rid, ...filters}).refine(ordered),
    output: z.strictObject({restaurant: Restaurant.omit({description:true}),
      dishes: z.array(Dish.safeExtend({eligible:z.boolean(), reasons:z.array(text), delivery}))})
  },
  add_to_cart: {
    input: z.strictObject({dish_id: did, ...edit, ...mutation, quantity: positive.default(1),
      operation: z.enum(['add','set','remove','replace']).default('add'), replace_dish_id: did.optional()
    }).refine(v => v.operation === 'replace'
      ? !!v.replace_dish_id && v.replace_dish_id !== v.dish_id : !v.replace_dish_id),
    output: cart
  },
  view_cart: { input: z.strictObject({}), output: cart },
  preview_order: {
    input: z.strictObject(edit),
    output: z.strictObject({confirmation_id:text, expires_at: expiry, items:z.array(line).min(1),
      total: money, delivery_summary:text, requires_extra_confirmation:z.boolean()})
  },
  place_order: {
    input: z.strictObject({confirmation_id:text, additional_confirmation_id:text.optional(), ...mutation}),
    output: z.union([receipt, z.strictObject({code:z.literal('ADDITIONAL_CONFIRMATION_REQUIRED'),
      additional_confirmation_id:text, expires_at:expiry, total:money})])
  },
  track_order: {
    input:z.strictObject({order_id:id}),
    output:receipt.extend({eta_minutes:z.int().nonnegative(), timeline:z.array(z.strictObject({
      status:z.enum(statuses), at:expiry
    }))})
  },
  cancel_order: {
    input:z.strictObject({order_id:id, reason:text.optional(), ...mutation}),
    output:z.strictObject({order_id:id, status:z.literal('CANCELLED'), cancelled_at:expiry})
  }
} as const
export type ToolName = keyof typeof tools
export type ToolInput<K extends ToolName> = z.output<(typeof tools)[K]['input']>
export type ToolResult<K extends ToolName> = z.output<(typeof tools)[K]['output']> | z.output<typeof ToolError>

// PATCH must preserve omitted values, including allergens and an explicit zero budget.
export const ProfilePatch = z.strictObject({
  city: EvalProfile.shape.city.optional(),
  diet: EvalProfile.shape.diet.optional(),
  allergens: z.array(text.toLowerCase().transform(v => v.replace(/[ -]+/g,'_'))).pipe(allergyList).optional(),
  budget: money.optional()
}).refine(v => Object.keys(v).length > 0)
export const ResourceId = z.uuid()
export const EmptyBody = z.strictObject({})

export const ChatTurn=z.strictObject({
  conversation_id:z.uuid(),turn_id:z.uuid(),text:z.string().trim().min(1).max(1600),
  language:z.enum(replyLanguages).optional()
})
export const CreateRoom=z.strictObject({restaurant_id:rid})
export const JoinRoom=z.strictObject({token:z.string().regex(/^[A-Za-z0-9_-]{43}$/)})
export const MemorySettings=z.strictObject({enabled:z.boolean(),reset:z.boolean().optional()})
