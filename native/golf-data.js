export const travelModes = {walking:'Walking',club_cart:'Club cart',personal_cart:'Personal cart'};
const scorecards = db => db.from('member_golf_scorecards');
const checkins = db => db.from('golf_checkins');
const clubDate = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Chicago',year:'numeric',month:'2-digit',day:'2-digit'});

function dataOf({data,error}) {
  if (error) throw error;
  return data;
}

export async function golfOverview(db, personId) {
  const day = clubDate.format(new Date());
  const [rounds,facility,history] = (await Promise.all([
    checkins(db).select('id,cart_type,ended_at').eq('person_id',personId).eq('played_on',day).order('created_at',{ascending:false}),
    db.from('facility_status').select('status,weather_delays').eq('facility','course').maybeSingle(),
    scorecards(db).select('id,parent_id,holes,played_on,submitted').eq('person_id',personId)
      .order('updated_at',{ascending:false}).limit(30)
  ])).map(dataOf);
  return {
    active:rounds.find(row=>!row.ended_at) ?? null,
    open:['open','holes_closed'].includes(facility?.status)&&!facility.weather_delays?.length,
    history
  };
}

export async function signInForGolf(db,personId,id,travel) {
  const result = await checkins(db).insert({id,person_id:personId,cart_type:travel,cart_id:travel==='walking'?null:id});
  if (result.error?.code !== '23505') dataOf(result);
}

export async function leaveCourse(db,id) {
  dataOf(await checkins(db).update({ended_at:new Date().toISOString()}).eq('id',id).is('ended_at',null));
}

export async function readScorecard(db,id) {
  return dataOf(await scorecards(db).select('*').eq('id',id).single());
}

export async function startScorecard(db,personId,id,holes,names,parentId=null) {
  const players = names.map(name=>({name,strokes:Array(holes).fill(null)}));
  const response = await scorecards(db).insert({id,person_id:personId,holes,players,parent_id:parentId}).select('*').single();
  if (response.error?.code === '23505') {
    return dataOf(await scorecards(db).select('*').eq(parentId?'parent_id':'id',parentId??id).single());
  }
  return dataOf(response);
}

export async function saveScorecard(db,card,players,hole,submitted) {
  const row = dataOf(await scorecards(db).update({
    players,current_hole:hole,submitted,revision:card.revision+1
  }).eq('id',card.id).eq('revision',card.revision).select('*').maybeSingle());
  if (!row) throw new Error('This scorecard changed on another device. Reopen it from Golf history.');
  return row;
}

export async function managePlayingGroup(db,action='read',value=null,travel=null) {
  return dataOf(await db.rpc('golf_playing_group',{p_action:action,p_value:value,p_travel:travel}));
}

export async function approvedGolfGuests(db,personId) {
  return dataOf(await db.from('golf_guest_requests')
    .select('id,guest_names,group_guest_names').eq('host_id',personId)
    .eq('play_date',clubDate.format(new Date())).eq('status','approved'));
}
