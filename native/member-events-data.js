const eventFields = 'id,name,department_key,description,start_date,location_note,entry_fee,entry_fee_note,status,registration_required,registration_open_date,registration_close_date,team_based,allow_cancellation';
const centralDay = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});

export const clubDay = () => centralDay.format(new Date());
export const memberEventStatus = {registered:'Registered',waitlisted:'Waitlisted',cancelled:'Cancelled'};

function result({data,error}) {
  if (error) throw error;
  return data;
}

export function registrationAvailable(event,now=Date.now()) {
  return event.registration_required && !event.team_based && ['scheduled','open'].includes(event.status)
    && now<Date.parse(event.start_date)
    && (!event.registration_open_date||now>=Date.parse(event.registration_open_date))
    && (!event.registration_close_date||now<Date.parse(event.registration_close_date));
}

export function cancellationAvailable(event,now=Date.now()) {
  return event.allow_cancellation && event.status!=='completed' && now<Date.parse(event.start_date);
}

export async function memberEvent(db,eventId) {
  return result(await db.from('club_events').select(eventFields).eq('id',eventId).in('audience',['public','members'])
    .not('status','in','(draft,cancelled)').maybeSingle());
}

export async function memberSignup(db,eventId,personId) {
  return result(await db.from('event_registrations').select('status')
    .eq('event_id',eventId).eq('person_id',personId).maybeSingle());
}

export async function changeMemberSignup(db,eventId,cancel) {
  return result(await db.rpc('change_club_registration',{p_event:eventId,p_cancel:cancel}));
}

export async function listLgaNotices(db) {
  return result(await db.from('lga_notices').select('id,title,message')
    .eq('published',true).order('created_at',{ascending:false}).limit(20));
}

export async function listLgaEvents(db) {
  return result(await db.from('club_events').select('id,name,start_date,location_note')
    .eq('department_key','lga').in('audience',['public','members']).in('status',['scheduled','open','closed'])
    .gte('start_date',new Date().toISOString()).order('start_date').limit(20));
}

export async function memberGuestRequests(db,personId) {
  return result(await db.from('golf_guest_requests').select('id,play_date,guest_names,member_count,status,staff_note')
    .eq('host_id',personId).order('created_at',{ascending:false}).limit(20));
}

export function guestNamesForRequest(names,memberCount) {
  const guests = names.map(name=>name.trim()).filter(Boolean);
  const count = guests.length+memberCount;
  if (!Number.isInteger(memberCount)||memberCount<1||memberCount>4||!guests.length||
    count<3||count>5||guests.some(name=>name.length>80)) {
    throw new Error('Enter at least one guest and 3–5 total players. Use up to 80 characters per guest name.');
  }
  return guests;
}

export async function createGuestRequest(db,personId,playDate,memberCount,names) {
  const guest_names = guestNamesForRequest(names,memberCount);
  return result(await db.from('golf_guest_requests').insert({
    host_id:personId,play_date:playDate,member_count:memberCount,guest_names
  }));
}
