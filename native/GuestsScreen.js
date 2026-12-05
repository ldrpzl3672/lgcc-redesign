import React,{useEffect,useState} from 'react';
import {Text,TextInput,View} from 'react-native';
import {club} from './club-api';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {clubDay,createGuestRequest,memberGuestRequests} from './member-events-data';
import {useMemberTask} from './useMemberTask';

const dateLabel=new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'UTC'});
const guestStatus={pending:'Awaiting Pro Shop review',approved:'Approved',declined:'Declined'};
const dayName=day=>dateLabel.format(new Date(day+'T12:00:00Z'));

export default function GuestsScreen({profile,onBack}) {
  const [editing,setEditing]=useState(false);
  const [requests,setRequests]=useState(null);
  const [names,setNames]=useState(['']);
  const [members,setMembers]=useState(2);
  const [day,setDay]=useState(clubDay);
  const [dateEntry,setDateEntry]=useState(day);
  const {busy,message,run,setMessage}=useMemberTask();

  async function load() {
    setRequests(await memberGuestRequests(club,profile.id));
  }

  useEffect(()=>{run(load);},[profile.id]);

  function start() {
    setNames(['']);
    setMembers(2);
    const today=clubDay();
    setDay(today);
    setDateEntry(today);
    setMessage('');
    setEditing(true);
  }

  function moveDate(days) {
    const date = new Date(day+'T12:00:00Z');
    date.setUTCDate(date.getUTCDate()+days);
    const next=date.toISOString().slice(0,10);
    setDay(next);
    setDateEntry(next);
  }

  function submit() {
    run(async()=>{
      const parsed=new Date(dateEntry+'T12:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dateEntry)||Number.isNaN(parsed.valueOf())||
        parsed.toISOString().slice(0,10)!==dateEntry||dateEntry<clubDay()) {
        throw new Error('Use a valid play date today or later.');
      }
      await createGuestRequest(club,profile.id,dateEntry,members,names);
      setEditing(false);
      await load();
    },'Guest request sent to the Pro Shop.');
  }

  return <>
    <MemberHeader title={editing?'Register guests':'Guests'} back={editing?'‹ Guests':'‹ Home'}
      onBack={editing?()=>{setMessage('');setEditing(false);}:onBack} disabled={busy} message={message} />
    {editing ? <>
      <MemberCard title="Play date">
        <View style={s.row}>
          <MemberButton label="‹" accessibilityLabel="Previous day" onPress={()=>moveDate(-1)} disabled={busy||day<=clubDay()} outline />
          <Text style={s.heading}>{dayName(day)}</Text>
          <MemberButton label="›" accessibilityLabel="Next day" onPress={()=>moveDate(1)} disabled={busy} outline />
        </View>
        <Text style={s.detail}>Or enter a date as YYYY-MM-DD.</Text>
        <TextInput style={s.input} accessibilityLabel="Play date, year month day"
          placeholder={clubDay()} autoCorrect={false} autoCapitalize="none" maxLength={10}
          value={dateEntry} editable={!busy} onChangeText={setDateEntry} />
      </MemberCard>
      <MemberCard title="Members playing, including you">
        <View style={s.row}>
          {[1,2,3,4].map(count=><MemberButton key={count} label={String(count)} accessibilityLabel={count+' members'}
            onPress={()=>setMembers(count)} outline={members!==count} selected={members===count} disabled={busy} />)}
        </View>
      </MemberCard>
      <MemberCard title="Guest names">
        {names.map((name,i)=><TextInput key={i} style={s.input} accessibilityLabel={'Guest '+(i+1)}
          placeholder={'Guest '+(i+1)} value={name} editable={!busy} maxLength={80}
          onChangeText={text=>setNames(current=>current.map((value,index)=>index===i?text:value))} />)}
        <MemberButton label="Add guest" onPress={()=>setNames(current=>[...current,''])} disabled={busy||names.length>=4} outline />
        <Text style={s.detail}>Groups need 3–5 total players.</Text>
      </MemberCard>
      <MemberButton label="Send to Pro Shop" onPress={submit} disabled={busy} />
    </> : <>
      <MemberButton label="Register guests" onPress={start} disabled={busy} />
      <MemberButton label="Refresh requests" onPress={()=>run(load)} disabled={busy} outline />
      <Text style={s.heading} accessibilityRole="header">My guest requests</Text>
      {requests?.length===0&&<Text style={s.detail}>No guest requests yet.</Text>}
      {requests?.map(request=><MemberCard key={request.id} title={dayName(request.play_date)+' · '+guestStatus[request.status]}>
        <Text style={s.detail}>{request.guest_names.join(', ')}</Text>
        {!!request.member_count && <Text style={s.detail}>{request.member_count} {request.member_count===1?'member':'members'} playing</Text>}
        {!!request.staff_note && <Text style={s.detail}>{request.staff_note}</Text>}
      </MemberCard>)}
    </>}
  </>;
}
