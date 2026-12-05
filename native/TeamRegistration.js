import React,{useEffect,useState} from 'react';
import {Text,TextInput,View} from 'react-native';
import {club} from './club-api';
import {MemberButton,MemberCard,memberStyles as s} from './MemberControls';
import {cancellationAvailable,manageClubTeam,memberEventStatus,registrationWindowOpen} from './member-events-data';
import {useMemberTask} from './useMemberTask';

export default function TeamRegistration({event}) {
  const [team,setTeam]=useState(undefined);
  const [entry,setEntry]=useState(null);
  const [text,setText]=useState('');
  const [confirm,setConfirm]=useState(false);
  const {busy,message,run}=useMemberTask();
  const open=registrationWindowOpen(event);
  const min=event.team_min??2;
  const max=event.team_max??5;
  const canLeave=team&&(team.status==='pending'?Date.parse(event.start_date)>Date.now():team.captain&&cancellationAvailable(event));

  function change(action,value){
    run(async()=>{
      setTeam(await manageClubTeam(club,event.id,action,value));
      setEntry(null);
      setText('');
      setConfirm(false);
    });
  }
  useEffect(()=>{change('read');},[event.id]);

  return <MemberCard title="Team registration">
    {!!message&&<Text style={s.message} accessibilityRole="alert">{message}</Text>}
    {team===undefined?<Text style={s.detail}>{busy?'Loading team…':'Unable to load team.'}</Text>:team?<>
      <Text style={s.heading}>{team.name} · {memberEventStatus[team.status]??'Building team'}</Text>
      <Text style={s.detail}>{team.players.join(', ')} · {team.players.length} players</Text>
      {!!team.code&&<Text selectable style={s.heading}>Join code {team.code}</Text>}
      {open&&team.captain&&team.status==='pending'&&<>
        <Text style={s.detail}>Share the code with members joining your team. Submit when you have {min}–{max} players.</Text>
        <MemberButton label="Submit team" onPress={()=>change('submit')} disabled={busy||team.players.length<min||team.players.length>max} />
      </>}
      {canLeave&&(confirm?<View style={s.row}>
        <MemberButton label={team.captain?'Confirm team cancellation':'Confirm leave team'} onPress={()=>change('leave')} disabled={busy} />
        <MemberButton label="Keep team" onPress={()=>setConfirm(false)} disabled={busy} outline />
      </View>:<MemberButton label={team.captain?'Cancel team':'Leave team'} onPress={()=>setConfirm(true)} disabled={busy} outline />)}
    </>:open?<>
      <Text style={s.detail}>{min}–{max} players per team.</Text>
      {!entry?<View style={s.row}>
        <MemberButton label="Create team" onPress={()=>setEntry('create')} disabled={busy} />
        <MemberButton label="Join team" onPress={()=>setEntry('join')} disabled={busy} outline />
      </View>:<>
        <TextInput value={text} onChangeText={setText} style={s.input} editable={!busy} autoCorrect={false}
          accessibilityLabel={entry==='create'?'Team name':'Join code'} placeholder={entry==='create'?'Team name':'Join code'}
          maxLength={entry==='create'?100:10} autoCapitalize={entry==='join'?'characters':'words'} />
        <MemberButton label={entry==='create'?'Create team':'Join team'} onPress={()=>change(entry,text.trim())} disabled={busy||!text.trim()} />
        <MemberButton label="Back" onPress={()=>{setEntry(null);setText('');}} disabled={busy} outline />
      </>}
    </>:<Text style={s.detail}>Team registration is closed.</Text>}
    <MemberButton label="Refresh team" onPress={()=>change('read')} disabled={busy} outline />
  </MemberCard>;
}
