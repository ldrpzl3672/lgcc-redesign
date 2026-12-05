import React, {useEffect,useRef,useState} from 'react';
import {Pressable,ScrollView,StyleSheet,Text,TextInput,View} from 'react-native';
import {randomUUID} from 'expo-crypto';
import PlayingGroupScreen from './PlayingGroupScreen';
import {club} from './club-api';
import {canSubmit,LGCC_PARS,prefillScoreHole,relativeToPar,scoreTotal} from './golf-rules';
import {golfOverview,leaveCourse,readScorecard,saveScorecard,signInForGolf,startScorecard,travelModes} from './golf-data';

const green = '#19382d';
const gold = '#d8bd82';
const dateLabel = new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'America/Chicago'});

export default function GolfScreen({profile,onBack}) {
  const [view,setView] = useState('Golf');
  const [overview,setOverview] = useState(null);
  const [travel,setTravel] = useState('walking');
  const [length,setLength] = useState(18);
  const [names,setNames] = useState([]);
  const [card,setCard] = useState(null);
  const [players,setPlayers] = useState([]);
  const [hole,setHole] = useState(1);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState('');
  const lock = useRef(false);
  const draftId = useRef(null);

  async function run(work) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    try { await work(); }
    catch (error) { setMessage(error.message || 'Unable to complete this action.'); }
    finally { lock.current=false;setBusy(false); }
  }

  async function load() {
    const updated = await golfOverview(club,profile.id);
    setOverview(updated);
  }

  useEffect(()=>{run(load);},[profile.id]);

  function showCard(row) {
    setCard(row);
    setHole(row.current_hole);
    setPlayers(row.submitted ? row.players : prefillScoreHole(row.players,row.current_hole));
    setView(row.submitted?'Completed scorecard':'Scorecard');
  }

  async function createCard(parent=null) {
    const request = draftId.current ??= randomUUID();
    const startingNames = parent?.players.map(player=>player.name) ??
      [[profile.firstName,profile.lastName].filter(Boolean).join(' '),...names].map(name=>name.trim()).filter(Boolean);
    const row = await startScorecard(club,profile.id,request,parent?9:length,startingNames,parent?.id);
    draftId.current = null;
    showCard(row);
  }

  function newCard() {
    setNames([]);
    setLength(18);
    setMessage('');
    draftId.current=null;
    setView('New scorecard');
  }

  function record(playerIndex,delta) {
    setPlayers(current=>current.map((player,index)=>{
      if (index!==playerIndex) return player;
      const strokes=[...player.strokes];
      strokes[hole-1]=delta==null?null:Math.max(1,Math.min(30,(strokes[hole-1]??LGCC_PARS[hole-1])+delta));
      return {...player,strokes};
    }));
  }

  async function save(destination=hole) {
    const row = await saveScorecard(club,card,players,destination,false);
    setCard(row);
    return row;
  }

  function move(destination) {
    run(async()=>{
      const row = await save(destination);
      setHole(destination);
      setPlayers(prefillScoreHole(row.players,destination));
    });
  }

  function history() {
    setView('Golf history');
    run(load);
  }

  function back() {
    if (view==='Golf') onBack();
    else if (view==='Scorecard') {
      run(async()=>{await save();setView('Golf history');await load();});
    } else if (view==='Verify round') showCard(card);
    else if (view==='Golf history') {
      setView('Golf');
      run(load);
    } else history();
  }

  if(view==='Playing group')return <PlayingGroupScreen profile={profile} active={!!overview?.active} onBack={()=>{
    setView('Golf');
    run(load);
  }} />;

  const scored = players[0]?.strokes.filter(stroke=>stroke!=null).length ?? 0;
  return <>
    <Button label={view==='Golf'?'‹ Home':view==='Golf history'?'‹ Golf':view==='Verify round'?'‹ Scorecard':'‹ Golf history'}
      onPress={back} disabled={busy} secondary />
    <Text style={styles.heading} accessibilityRole="header">{view}</Text>
    {!!message && <Text accessibilityRole="alert" style={styles.error}>{message}</Text>}
    {view==='Golf' && <>
      {overview?.active ? <View style={styles.card}>
        <Text style={styles.subheading}>Currently playing</Text>
        <Text style={styles.detail}>{travelModes[overview.active.cart_type]}</Text>
        <Button label="Finish round / leave course" onPress={()=>run(async()=>{await leaveCourse(club,overview.active.id);await load();})} disabled={busy} secondary />
      </View> : overview?.open ? <View style={styles.card}>
        <Text style={styles.subheading}>Sign in to play</Text>
        <View style={styles.group}>
          {Object.entries(travelModes).map(([key,label])=><Button key={key} label={label} onPress={()=>setTravel(key)}
            selected={travel===key} secondary={travel!==key} disabled={busy} />)}
        </View>
        <Button label="Finish Golf Sign-In" disabled={busy} onPress={()=>run(async()=>{
          await signInForGolf(club,profile.id,randomUUID(),travel);
          await load();
        })} />
      </View> : <Text style={styles.detail}>{overview?'Golf sign-in is available when the course is open.':'Checking course status…'}</Text>}
      {!!overview?.active && <Button label="New scorecard" onPress={newCard} disabled={busy} />}
      <Button label="Playing group ›" disabled={busy||!overview} onPress={()=>setView('Playing group')} />
      <Button label="Scorecards & Golf History ›" onPress={history} disabled={busy} />
      <Button label="Refresh Golf" onPress={()=>run(load)} disabled={busy} secondary />
    </>}
    {view==='Golf history' && <>
      <Button label="New scorecard" onPress={newCard} disabled={busy} />
      {!overview?.history.length && <Text style={styles.detail}>{busy?'Loading scorecards…':'No scorecards yet.'}</Text>}
      {overview?.history.map(row=><Pressable key={row.id} accessibilityRole="button" style={styles.card} disabled={busy}
        onPress={()=>run(async()=>showCard(await readScorecard(club,row.id)))}>
        <Text style={styles.subheading}>{dateLabel.format(new Date(row.played_on+'T18:00:00Z'))}</Text>
        <Text style={styles.detail}>{row.parent_id?'Extra holes':row.holes+' holes'} · {row.submitted?'View scorecard ›':'Resume ›'}</Text>
      </Pressable>)}
    </>}
    {view==='New scorecard' && <>
      <View style={styles.card}>
        <Text style={styles.subheading}>Round length</Text>
        <View style={styles.group}>
          {[9,18].map(size=><Button key={size} label={size+' holes'} selected={size===length} secondary={size!==length}
            disabled={busy} onPress={()=>setLength(size)} />)}
        </View>
        <Text style={styles.subheading}>Players</Text>
        <Text style={styles.detail}>{profile.firstName} {profile.lastName}</Text>
        {names.map((name,index)=><TextInput key={index} accessibilityLabel={'Player '+(index+2)} placeholder={'Player '+(index+2)}
          style={styles.input} value={name} maxLength={80} editable={!busy}
          onChangeText={value=>setNames(current=>current.map((item,i)=>i===index?value:item))} />)}
        <Button label="Add player" onPress={()=>setNames(current=>[...current,''])} disabled={busy||names.length>=4} secondary />
      </View>
      <Button label="Start scorecard" onPress={()=>run(()=>createCard())} disabled={busy} />
    </>}
    {view==='Scorecard' && card && <>
      <View style={[styles.group,styles.holeHeader]}>
        <Button label="‹" accessibilityLabel="Previous hole" onPress={()=>move(hole-1)} disabled={busy||hole===1} secondary />
        <View style={styles.holeTitle}>
          <Text style={styles.holeNumber}>Hole {hole}</Text>
          <Text style={styles.par}>Par {LGCC_PARS[hole-1]}</Text>
        </View>
        <Button label="›" accessibilityLabel="Next hole" onPress={()=>move(hole+1)} disabled={busy||hole===card.holes} secondary />
      </View>
      <View style={styles.card}>
        {players.map((player,index)=>{
          const strokes = player.strokes[hole-1];
          return <View key={index} style={styles.player}>
            <Text style={[styles.subheading,styles.playerName]}>{player.name}</Text>
            <Button label="−" accessibilityLabel={'Subtract stroke for '+player.name} onPress={()=>record(index,-1)} disabled={busy||strokes===1} secondary />
            <Text style={styles.score} accessibilityLabel={'Score for '+player.name}>{strokes??'—'}</Text>
            <Button label="+" accessibilityLabel={'Add stroke for '+player.name} onPress={()=>record(index,1)} disabled={busy||strokes===30} secondary />
            <Button label="×" accessibilityLabel={'Clear score for '+player.name} onPress={()=>record(index,null)} disabled={busy||strokes==null} secondary />
          </View>;
        })}
      </View>
      <Button label="Verify round" disabled={busy} onPress={()=>run(async()=>{await save();setView('Verify round');})} />
      {!!message && <Button label="Exit without saving" onPress={history} disabled={busy} secondary />}
      <ScoreGrid players={players} holes={card.holes} currentHole={hole} />
    </>}
    {['Verify round','Completed scorecard'].includes(view) && card && <>
      <Text style={styles.detail}>{scored} of {card.holes} holes scored</Text>
      <ScoreGrid players={card.submitted?players.slice(0,1):players} holes={card.holes} />
      {card.submitted ? <Button label="Continue playing" disabled={busy} onPress={()=>run(()=>createCard(card))} /> : <>
        <Button label="Edit scores" onPress={()=>showCard(card)} disabled={busy} secondary />
        {!canSubmit(players) && <Text style={styles.detail}>Enter a score for every player on each hole played.</Text>}
        <Button label="Submit scorecard" disabled={busy||!canSubmit(players)}
          onPress={()=>run(async()=>showCard(await saveScorecard(club,card,players,hole,true)))} />
      </>}
    </>}
  </>;
}

function ScoreGrid({players,holes,currentHole}) {
  const halves = holes===18?[0,9]:[0];
  return <>
    {halves.map(offset=>{
      const pars = LGCC_PARS.slice(offset,offset+9);
      const rows = [pars,...players.map(player=>player.strokes.slice(offset,offset+9))];
      const names = ['Hole','Par',...players.map(player=>player.name)];
      const label = offset?'IN':'OUT';
      return <View key={offset} style={styles.card}>
        <Text style={styles.subheading}>{label}</Text>
        <View style={styles.table}>
          <View>{names.map((name,i)=><Text key={i} numberOfLines={1} style={styles.nameCell}>{name}</Text>)}</View>
          <ScrollView horizontal style={styles.scoreScroll}>
            <View>
              <View style={styles.group}>
                {pars.map((_,i)=><Text key={i} style={[styles.cell,currentHole===offset+i+1&&styles.current]}>{offset+i+1}</Text>)}
                <Text style={styles.cell}>{label}</Text>
              </View>
              {rows.map((row,index)=><View key={index} style={styles.group}>
                {row.map((score,i)=>{
                  const diff = index&&score!=null?score-pars[i]:0;
                  return <View key={i} style={[styles.cell,currentHole===offset+i+1&&styles.current]}>
                    <Text style={[styles.mark,diff<0?styles.birdie:diff>0?styles.bogey:null,Math.abs(diff)>1&&styles.double]}>{score??'—'}</Text>
                  </View>;
                })}
                <Text style={styles.cell}>{scoreTotal(row)}</Text>
              </View>)}
            </View>
          </ScrollView>
        </View>
      </View>;
    })}
    {players.map((player,i)=>{
      const relative = relativeToPar(player.strokes);
      return <Text key={i} style={styles.detail}>{player.name} · Total {scoreTotal(player.strokes)}{relative?' · '+relative:''}</Text>;
    })}
  </>;
}

function Button({label,onPress,secondary=false,disabled=false,selected,accessibilityLabel}) {
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel}
    accessibilityState={{disabled,selected}} onPress={onPress} disabled={disabled}
    style={({pressed})=>[styles.button,secondary&&styles.secondary,(pressed||disabled)&&styles.dim]}>
    <Text style={[styles.label,secondary&&styles.secondaryLabel]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  heading:{fontSize:27,fontFamily:'Georgia',fontWeight:'600',color:green},
  subheading:{fontSize:15,fontWeight:'700',color:green},
  detail:{fontSize:14,color:'#536258'},
  error:{fontSize:14,color:'#9d2d2d'},
  card:{padding:10,gap:8,borderWidth:1,borderColor:'#dddcd0',backgroundColor:'#fffef9',borderRadius:12},
  group:{flexDirection:'row',flexWrap:'nowrap',gap:5,alignItems:'center'},
  player:{flexDirection:'row',alignItems:'center',gap:4},
  playerName:{flex:1,flexShrink:1},
  holeHeader:{backgroundColor:green,borderRadius:12,padding:8},
  holeTitle:{flex:1,alignItems:'center'},
  holeNumber:{fontFamily:'Georgia',fontSize:25,color:'#fffaf0'},
  par:{fontSize:14,fontWeight:'700',color:gold},
  score:{minWidth:42,textAlign:'center',fontSize:23,fontWeight:'700',color:green},
  button:{minHeight:44,minWidth:44,paddingHorizontal:8,paddingVertical:6,justifyContent:'center',backgroundColor:green,borderRadius:9},
  secondary:{backgroundColor:'#fffef9',borderWidth:1,borderColor:'#c4d0c7'},
  label:{color:'#fffaf0',fontSize:14,fontWeight:'650',textAlign:'center'},
  secondaryLabel:{color:green},dim:{opacity:.55},
  input:{minHeight:44,borderWidth:1,borderColor:'#c4d0c7',borderRadius:9,padding:8,color:green,fontSize:16},
  table:{flexDirection:'row'},
  nameCell:{height:32,width:75,textAlignVertical:'center',lineHeight:32,color:green,fontWeight:'650'},
  scoreScroll:{flex:1},
  cell:{width:34,height:32,justifyContent:'center',alignItems:'center',textAlign:'center',lineHeight:32,color:green},
  current:{backgroundColor:'#f4ead2'},
  mark:{minWidth:21,textAlign:'center',color:green,fontVariant:['tabular-nums']},
  birdie:{color:'#176439',borderColor:'#176439',borderWidth:1,borderRadius:20},
  bogey:{color:'#934713',borderColor:'#934713',borderWidth:1},
  double:{borderWidth:2}
});
