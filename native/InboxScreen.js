import React,{useEffect,useState} from 'react';
import {Linking,Text,View} from 'react-native';
import {club} from './club-api';
import {inboxAreas,inboxDate,markInboxRead,memberInbox} from './inbox-data';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {useMemberTask} from './useMemberTask';

export default function InboxScreen({profile,onBack,onOpen}) {
  const [messages,setMessages]=useState(null);
  const {busy,message,run}=useMemberTask();
  async function load() {setMessages(await memberInbox(club,profile.id));}
  useEffect(()=>{run(load);},[profile.id]);

  function read(id) {
    return run(async()=>{await markInboxRead(club,profile.id,id);await load();});
  }

  return <>
    <MemberHeader title="Notifications" onBack={onBack} disabled={busy} message={message} />
    <View style={s.row}>
      <MemberButton label="Refresh" onPress={()=>run(load)} disabled={busy} outline />
      {messages?.some(row=>!row.read_at)&&<MemberButton label="Mark all read" onPress={()=>read()} disabled={busy} outline />}
    </View>
    {messages?.length===0&&<Text style={s.detail}>No notifications yet.</Text>}
    {messages?.map(row=><MemberCard key={row.id} title={row.title}>
      <Text style={s.detail}>{inboxDate.format(new Date(row.created_at))} CT{row.read_at?'':' · New'}</Text>
      {!!row.message&&<Text style={s.detail}>{row.message}</Text>}
      <View style={s.row}>
        {row.kind==='golf_score' && row.source_id
          ? <MemberButton label="View scorecard ›" onPress={()=>Linking.openURL('https://lgcc-preview.pages.dev/members?scorecard='+encodeURIComponent(row.source_id))} disabled={busy} />
          : <MemberButton label={inboxAreas[row.kind]+' ›'} onPress={()=>onOpen(row.kind)} disabled={busy} />}
        {!row.read_at&&<MemberButton label="Mark read" onPress={()=>read(row.id)} disabled={busy} outline />}
      </View>
    </MemberCard>)}
  </>;
}
