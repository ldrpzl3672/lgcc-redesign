export const statusLabels = {
  placed:'Placed', preparing:'Preparing', ready:'Ready for pickup',
  picked_up:'Picked up', cancelled:'Cancelled'
};

export const currency = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
export const money = cents => currency.format(cents/100);
export const orderTime = new Intl.DateTimeFormat('en-US',{dateStyle:'short',timeStyle:'short',timeZone:'America/Chicago'});
const centralDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});

function value({data,error}) {
  if (error) throw error;
  return data;
}

export async function pickupMenu(db, day=centralDate.format(new Date())) {
  const [specials,menu,facility] = (await Promise.all([
    db.from('restaurant_specials').select('title,description,price').eq('published',true).eq('special_date',day),
    db.from('restaurant_menu').select('id,name,category,description,price,available').eq('published',true).order('category').order('name'),
    db.from('restaurant_schedule_status').select('status').maybeSingle()
  ])).map(value);
  return {specials,menu,open:facility?.status==='open'};
}

export async function loadMemberPickupOrders(db,personId) {
  return value(await db.from('restaurant_pickup_orders').select('id,items,total_cents,status,created_at')
    .eq('person_id',personId).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(25));
}

export async function placePickupOrder(db,requestId,items) {
  return value(await db.rpc('place_restaurant_pickup',{p_request:requestId,p_items:items.map(({id,quantity,price_cents})=>({id,quantity,price_cents}))}));
}

export function pickupQuantity(items) {
  return items.reduce((sum,item)=>sum+item.quantity,0);
}

export function pickupTotal(items) {
  return items.reduce((sum,item)=>sum+item.quantity*item.price_cents,0);
}

export function priceInCents(item) {
  if (item.price==null || item.price==='') return null;
  const cents = Math.round(Number(item.price)*100);
  return Number.isFinite(cents)&&cents>=0?cents:null;
}

export function addPickupItem(items,item) {
  const prior = items.find(line=>line.id===item.id);
  const price_cents = priceInCents(item);
  if (!item.available || price_cents==null) throw new Error('This item is currently unavailable.');
  if (pickupQuantity(items)>=30 || (prior?.quantity??0)>=20 || (!prior&&items.length>=20)) {
    throw new Error('The cart limit is 30 items, with up to 20 of one item and 20 different items.');
  }
  return prior ? items.map(line=>line.id===item.id?{...line,quantity:line.quantity+1}:line)
    : [...items,{id:item.id,name:item.name,price_cents,quantity:1}];
}
