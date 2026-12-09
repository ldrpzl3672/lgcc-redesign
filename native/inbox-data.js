export const inboxAreas = {pickup:'Dining',guests:'Guests',calendar:'Club calendar'};
export const inboxDate = new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Chicago'});

function value({data,error}) {
  if (error) throw error;
  return data;
}

export async function memberInbox(db,personId) {
  return value(await db.from('member_inbox').select('id,kind,title,message,created_at,read_at,source_id')
    .eq('person_id',personId).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(40));
}

export async function markInboxRead(db,personId,id) {
  let update=db.from('member_inbox').update({read_at:new Date().toISOString()}).eq('person_id',personId).is('read_at',null);
  if (id) update=update.eq('id',id);
  value(await update);
}
