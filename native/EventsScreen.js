import React,{useEffect,useState} from 'react';
import {Pressable,Text,View} from 'react-native';
import TeamRegistration from './TeamRegistration';
import {club} from './club-api';
import {clubEventDate} from './club-display';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {
  cancellationAvailable,changeMemberSignup,listLgaEvents,listLgaNotices,memberEvent,memberEventStatus,memberSignup,registrationAvailable
} from './member-events-data';
import {useMemberTask} from './useMemberTask';

const money=new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});

export default function EventsScreen({profile,onBack,lga=false,events,refresh}) {
  const [selected,setSelected]=useState(null);
  const [event,setEvent]=useState(null);
  const [signup,setSignup]=useState(null);
  const [confirming,setConfirming]=useState(false);
  const [notices,setNotices]=useState(null);
  const [lgaEvents,setLgaEvents]=useState(null);
  const {busy,message,run,setMessage}=useMemberTask();
  const title=lga?'LGA':'Club calendar';

  async function refreshList() {
    if (!lga) return refresh();
    const [messages,upcoming]=await Promise.all([listLgaNotices(club),listLgaEvents(club)]);
    setNotices(messages);
    setLgaEvents(upcoming);
  }

  useEffect(()=>{if(lga)run(refreshList);},[lga]);

  function showDetails(id) {
    setSelected(id);
    setEvent(null);
    setSignup(null);
    setConfirming(false);
    run(async()=>{
      const [details,registration]=await Promise.all([memberEvent(club,id),memberSignup(club,id,profile.id)]);
      setEvent(details);
      setSignup(registration?.status??null);
      if(!details)throw new Error('This event is unavailable.');
    });
  }

  function updateRegistration(cancel) {
    run(async()=>{
      setSignup(await changeMemberSignup(club,selected,cancel));
      setConfirming(false);
    });
  }

  return <>
    <MemberHeader title={selected?(event?.name??'Club event'):title} back={selected?'‹ '+title:'‹ Home'}
      onBack={selected?()=>{setSelected(null);setMessage('');}:onBack} disabled={busy} message={message} />
    {selected ? event && <>
      <MemberCard>
        <Text style={s.heading}>{clubEventDate.format(new Date(event.start_date))} CT</Text>
        {!!event.location_note&&<Text style={s.detail}>{event.location_note}</Text>}
        {!!event.description&&<Text style={s.detail}>{event.description}</Text>}
        {event.entry_fee!=null&&<Text style={s.detail}>Entry fee {money.format(event.entry_fee)} · Paid outside the app.</Text>}
        {!!event.entry_fee_note&&<Text style={s.detail}>{event.entry_fee_note}</Text>}
      </MemberCard>
      {event.team_based&&event.registration_required?<TeamRegistration key={event.id} event={event} />:<MemberCard title="Registration">
        {!!signup&&<Text style={s.heading}>{memberEventStatus[signup]}</Text>}
        {!event.registration_required ? <Text style={s.detail}>No registration required.</Text> :
          ['registered','waitlisted'].includes(signup) ? (
            cancellationAvailable(event) && (confirming ? <View style={s.row}>
              <MemberButton label="Confirm cancellation" onPress={()=>updateRegistration(true)} disabled={busy} />
              <MemberButton label="Keep registration" onPress={()=>setConfirming(false)} disabled={busy} outline />
            </View> : <MemberButton label="Cancel registration" onPress={()=>setConfirming(true)} disabled={busy} outline />)
          ) : registrationAvailable(event) ? (
            <MemberButton label="Register" onPress={()=>updateRegistration(false)} disabled={busy} />
          ) : <Text style={s.detail}>Registration is closed.</Text>}
      </MemberCard>}
    </> : <>
      <MemberButton label={lga?'Refresh LGA':'Refresh calendar'} onPress={()=>run(refreshList)} disabled={busy} outline />
      {lga && <>
        <Text style={s.heading} accessibilityRole="header">Notices</Text>
        {notices?.length===0&&<Text style={s.detail}>No published LGA notices.</Text>}
        {notices?.map(notice=><MemberCard key={notice.id} title={notice.title}><Text style={s.detail}>{notice.message}</Text></MemberCard>)}
      </>}
      <Text style={s.heading} accessibilityRole="header">Upcoming events</Text>
      {(lga?lgaEvents:events)?.length===0&&<Text style={s.detail}>No upcoming events.</Text>}
      {(lga?lgaEvents:events)?.map(row=><Pressable accessibilityRole="button" style={s.card} key={row.id}
        onPress={()=>showDetails(row.id)} disabled={busy}>
        <Text style={s.heading}>{row.name} ›</Text>
        <Text style={s.detail}>{clubEventDate.format(new Date(row.start_date))} CT</Text>
        {!!row.location_note&&<Text style={s.detail}>{row.location_note}</Text>}
      </Pressable>)}
    </>}
  </>;
}
