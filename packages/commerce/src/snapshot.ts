import type {Pool} from '@twiggy/db'
import {Constraints,tools} from '@twiggy/contracts'
import {fail,type Profile,type Restaurant,type Dish} from './policy.ts'
import {combined} from './shared.ts'
import {quote,type Basket} from './cart.ts'
import {menu} from './catalogue.ts'

// A single statement gets a consistent MVCC snapshot without BEGIN/COMMIT.
// Mutations and checkout deliberately use the row-locking path in context.ts.
type ReadOptions={all?:boolean,menuId?:string,address?:string,details?:boolean}
type Snapshot={
  id:string,version:number,restaurant_id:string|null,host:string,constraints:unknown
  profile:Omit<Profile,'pin'>|null,pins:NonNullable<Profile['pin']>[]
  people:Pick<Profile,'diet'|'allergens'>[]
  kitchens:{restaurant:Restaurant,dishes:{dish:Dish,quantity:number|null}[]}[]
  members:unknown[],items:unknown[],invites:unknown[]
}
const personal=`SELECT c.*,c.user_id AS host FROM carts c
  WHERE c.user_id=$1 AND c.state='active' AND NOT c.shared AND $2::uuid IS NULL`
const shared=`SELECT c.*,g.host_id AS host FROM groups g
  JOIN memberships m ON m.group_id=g.id AND m.user_id=$1
  JOIN carts c ON c.id=g.cart_id AND c.shared AND c.state='active'
  WHERE g.id=$2`
const details=`,
  array_to_json(ARRAY(SELECT json_build_object('key',member_key,'role',role,'me',user_id=$1)
    FROM memberships WHERE group_id=$2 ORDER BY role,member_key)) AS members,
  array_to_json(ARRAY(SELECT json_build_object('dish_id',i.dish_id,'quantity',i.quantity,'key',m.member_key)
    FROM cart_items i JOIN memberships m ON m.user_id=i.contributor_id AND m.group_id=$2
    WHERE i.cart_id=c.id)) AS items,
  array_to_json(ARRAY(SELECT json_build_object('id',id,'expires_at',expires_at)
    FROM invites WHERE group_id=$2 AND c.host=$1 AND used_at IS NULL
    AND revoked_at IS NULL AND expires_at>now() ORDER BY expires_at)) AS invites`

export async function readSnapshot(pool:Pool,owner:string,room:string|undefined,options:ReadOptions={}){
  const {rows:[s]}=await pool.query<Snapshot>(`
    WITH selected AS (${room?shared:personal}),
    quantities AS (
      SELECT dish_id,sum(quantity)::int AS quantity FROM cart_items i
      JOIN selected sc ON sc.id=i.cart_id WHERE sc.shared OR i.contributor_id=$1 GROUP BY dish_id
    )
    SELECT c.id,c.version,c.restaurant_id,c.host,c.constraints,
      CASE WHEN p.user_id IS NOT NULL THEN json_build_object('city',p.city,'diet',p.diet,
        'allergens',p.allergens,'budget',p.budget_paise/100.0) END AS profile,
      array_to_json(ARRAY(SELECT json_build_object('lat',a.lat,'lng',a.lng,'estimated',a.estimated)
        FROM addresses a WHERE a.user_id=c.host AND a.city=p.city AND a.archived_at IS NULL
        AND (coalesce($3::uuid,(c.constraints->>'address_id')::uuid) IS NULL
          OR a.id=coalesce($3::uuid,(c.constraints->>'address_id')::uuid)) LIMIT 2)) AS pins,
      array_to_json(ARRAY(SELECT json_build_object('diet',u.diet,'allergens',u.allergens)
        FROM memberships m JOIN profiles u ON u.user_id=m.user_id
        WHERE m.group_id=$2 ORDER BY m.member_key)) AS people,
      array_to_json(ARRAY(SELECT json_build_object('restaurant',to_jsonb(r)-'description','dishes',
        json_agg(json_build_object('dish',(to_jsonb(d)-'price_paise') ||
          jsonb_build_object('price',d.price_paise/100.0),'quantity',q.quantity) ORDER BY d.id))
        FROM dishes d JOIN restaurants r ON r.id=d.restaurant_id
        LEFT JOIN quantities q ON q.dish_id=d.id
        WHERE q.dish_id IS NOT NULL OR (c.shared AND r.id=c.restaurant_id)
          OR (NOT c.shared AND r.city=p.city AND ($4::boolean OR r.id=$5))
        GROUP BY r.id)) AS kitchens
      ${options.details?details:''}
    FROM selected c LEFT JOIN profiles p ON p.user_id=c.host`,
    [owner,room??null,options.address??null,!!options.all,options.menuId??null])
  if(!s)fail('NOT_FOUND')
  if(room&&options.address&&owner!==s.host)fail('FORBIDDEN')
  if(!s.profile)fail('PROFILE_REQUIRED')
  if(options.address&&!s.pins.length)fail('ADDRESS_REQUIRED')
  const base={...s.profile,pin:s.pins.length===1?s.pins[0]!:null}
  const profile=room?combined(base,s.people):base
  const rows=s.kitchens.flatMap(({restaurant,dishes})=>dishes.map(d=>({...d,restaurant})))
    .sort((a,b)=>a.dish.id.localeCompare(b.dish.id))
  const restaurant=s.kitchens.find(k=>k.restaurant.id===s.restaurant_id)?.restaurant??null
  if(s.restaurant_id&&!restaurant)fail('CONFLICT')
  if(room&&options.menuId&&options.menuId!==s.restaurant_id)fail('RESTAURANT_CONFLICT')
  const basket:Basket={id:s.id,version:s.version,rules:Constraints.parse(s.constraints),restaurant,
    lines:rows.flatMap(({quantity,dish})=>quantity===null?[]:[{quantity,dish}])}
  return {profile,basket,rows,info:{members:s.members,items:s.items,invites:s.invites,version:s.version}}
}

export async function groupSnapshot(pool:Pool,owner:string,room:string){
  if(!owner||!room)fail('FORBIDDEN')
  const {profile,basket,rows,info}=await readSnapshot(pool,owner,room,{details:true})
  if(!basket.restaurant)fail('NOT_FOUND')
  const dishes=rows.filter(r=>r.restaurant.id===basket.restaurant!.id)
  return {info,cart:tools.view_cart.output.parse(quote(profile,basket)),
    menu:tools.get_menu.output.parse(menu(profile,basket,dishes,{}))}
}
