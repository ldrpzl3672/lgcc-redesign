import React,{useEffect,useState} from 'react';
import {Text,TextInput,View} from 'react-native';
import {club} from './club-api';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {approvedGolfGuests,managePlayingGroup,travelModes} from './golf-data';
import {useMemberTask} from './useMemberTask';

const modes={...travelModes,share:'Share a cart'};

export default function PlayingGroupScreen({profile,active,onBack}) {
  const [group,setGroup]=useState(null);
  const [guests,setGuests]=useState([]);
  const [code,setCode]=useState('');
  const [travel,setTravel]=useState('walking');
  const {busy,message,run}=useMemberTask();

  async function change(action,value=null,mode=null) {
    const record=await managePlayingGroup(club,action,value,mode);
    setGroup(record);
    if(record?.host) setGuests(await approvedGolfGuests(club,profile.id));
  }
  useEffect(()=>{run(()=>change('read'));},[profile.id]);

  return <>
    <MemberHeader title="Playing group" back="‹ Golf" onBack={onBack} disabled={busy} message={message} />
    {group ? <>
      <MemberCard title="On the course">
        <Text style={s.heading} selectable>Join code {group.code}</Text>
        <Text style={s.detail}>Share this code with members joining your group.</Text>
        {group.players.map((player,i)=><Text key={i} style={s.detail}>
          {player.name}{player.guest?' · Guest':''} · {travelModes[player.travel]}
        </Text>)}
      </MemberCard>
      {group.host&&guests.length>0&&<MemberCard title="Approved guests today">
        {guests.map(request=>{
          const names=request.group_guest_names??request.guest_names;
          if(!names.length) return null;
          return <View key={request.id} style={s.card}>
            <Text style={s.heading}>{names.join(', ')}</Text>
            <MemberButton label="Check in walking" disabled={busy} onPress={()=>run(()=>change('guests',request.id,'walking'))} />
            {names.length===1&&<MemberButton label="Share my cart" disabled={busy} outline onPress={()=>run(()=>change('guests',request.id,'share'))} />}
          </View>;
        })}
      </MemberCard>}
    </>:active ? (
      <MemberButton label="Start playing group" disabled={busy} onPress={()=>run(()=>change('start'))} />
    ):<MemberCard title="Join a group already playing">
      <TextInput accessibilityLabel="Join code" placeholder="Join code" style={s.input}
        value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} maxLength={10} editable={!busy} />
      <View style={s.row}>
        {Object.entries(modes).map(([id,label])=><MemberButton key={id} label={label} onPress={()=>setTravel(id)}
          selected={travel===id} outline={travel!==id} disabled={busy} />)}
      </View>
      <MemberButton label="Join group and sign in" disabled={busy||code.trim().length!==10}
        onPress={()=>run(()=>change('join',code.trim(),travel))} />
    </MemberCard>}
    <MemberButton label="Refresh group" outline disabled={busy} onPress={()=>run(()=>change('read'))} />
  </>;
}
