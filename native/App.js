import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, AppState, Image, KeyboardAvoidingView,
  Pressable, RefreshControl, ScrollView, StatusBar, StyleSheet, Text, TextInput, View
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import ActivityScreen from './ActivityScreen';
import EventsScreen from './EventsScreen';
import InboxScreen from './InboxScreen';
import GuestsScreen from './GuestsScreen';
import DiningScreen from './DiningScreen';
import GolfScreen from './GolfScreen';
import { club, getClubSnapshot, getMemberProfile } from './club-api';
import { clubEventDate, facilities, formatFacility } from './club-display';

const green = '#19382d';
const gold = '#d8bd82';
const cream = '#f8f5eb';
const muted = '#536258';
const icon = require('./assets/club-icon.png');

export default function App() {
  return <SafeAreaProvider><MemberApp /></SafeAreaProvider>;
}

function MemberApp() {
  const [auth, setAuth] = useState({ready:false,userId:null,message:''});
  const [profileResult,setProfileResult] = useState(null);
  const [snapshot,setSnapshot] = useState(null);
  const [dataError,setDataError] = useState('');
  const [refreshing,setRefreshing] = useState(false);
  const [screen,setScreen] = useState('Home');
  const request = useRef(0);
  const userId = auth.userId;

  useEffect(() => {
    let alive = true;
    let observedAuth = false;
    const {data:{subscription}} = club.auth.onAuthStateChange((event,session) => {
      if (!alive) return;
      observedAuth = true;
      setAuth({ready:true,userId:session?.user.id ?? null,message:''});
    });
    club.auth.getSession().then(({data,error}) => {
      if (alive && !observedAuth) setAuth({ready:true,userId:data.session?.user.id ?? null,message:error?.message ?? ''});
    }).catch(error => {
      if (alive && !observedAuth) setAuth({ready:true,userId:null,message:error.message});
    });
    return () => {
      alive=false;
      subscription.unsubscribe();
      club.auth.stopAutoRefresh();
    };
  }, []);

  const refresh = useCallback(async () => {
    const version = ++request.current;
    if (!userId) {
      setProfileResult(null);
      setSnapshot(null);
      setDataError('');
      setRefreshing(false);
      return;
    }
    setRefreshing(true);
    setDataError('');
    try {
      const profile = await getMemberProfile(userId);
      if (version !== request.current) return;
      setProfileResult({userId,profile});
      if (!profile) {
        setSnapshot(null);
        return;
      }
      const payload = await getClubSnapshot();
      if (version === request.current) setSnapshot({userId,...payload});
    } catch (error) {
      if (version === request.current) setDataError(error.message || 'Club information could not be loaded.');
    } finally {
      if (version === request.current) setRefreshing(false);
    }
  }, [userId]);

  useEffect(() => {
    setScreen('Home');
    refresh();
    return () => { request.current++; };
  }, [refresh]);

  useEffect(() => {
    const onState = state => {
      if (state === 'active') {
        club.auth.startAutoRefresh();
        if (userId) refresh();
      } else club.auth.stopAutoRefresh();
    };
    if (AppState.currentState !== 'active') club.auth.stopAutoRefresh();
    else club.auth.startAutoRefresh();
    const listener = AppState.addEventListener('change',onState);
    return () => listener.remove();
  }, [refresh,userId]);

  const profileLoaded = !!userId && profileResult?.userId === userId;
  const profile = profileLoaded ? profileResult.profile : null;
  const data = snapshot?.userId === userId ? snapshot : null;
  const signOut = async () => {
    const {error} = await club.auth.signOut({scope:'local'});
    if (error) setDataError(error.message);
  };
  const showHome = () => setScreen('Home');
  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar barStyle="light-content" />
      <View style={styles.header}>
        <Image source={icon} style={styles.logo} accessibilityIgnoresInvertColors />
        <View style={styles.headerText}>
          <Text style={styles.wordmark}>LGCC</Text>
          <Text style={styles.clubName}>LEBANON GOLF & COUNTRY CLUB</Text>
        </View>
        {profile && screen==='Home' &&
          <Pressable accessibilityRole="button" style={styles.headerButton} onPress={() => setScreen('Account')}>
            <Text style={styles.headerButtonText}>My account</Text>
          </Pressable>}
      </View>

      {!auth.ready ? <View style={styles.center}><ActivityIndicator color={green} /></View> :
        !userId ? <Login initialMessage={auth.message} /> :
          <ScrollView
            style={styles.body}
            contentContainerStyle={styles.page}
            refreshControl={screen==='Home'?<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={green} />:undefined}
            keyboardShouldPersistTaps="handled"
          >
            {!!dataError && <Notice message={dataError} action="Try again" onPress={refresh} />}
            {!profileLoaded ? (
              refreshing ? <ActivityIndicator color={green} /> :
                <Action label="Sign out" onPress={signOut} secondary />
            ) : !profile ? (
              <Notice title="Membership required" message="An active, linked LGCC membership is required. Contact the club office to verify your membership."
                action="Sign out" onPress={signOut} />
            ) : screen === 'Golf' ? (
              <GolfScreen profile={profile} onBack={showHome} />
            ) : screen === 'Dining' ? (
              <DiningScreen profile={profile} onBack={showHome} />
            ) : screen === 'Guests' ? (
              <GuestsScreen profile={profile} onBack={showHome} />
            ) : screen === 'Inbox' ? (
              <InboxScreen profile={profile} onBack={showHome} onOpen={kind=>setScreen({pickup:'Dining',guests:'Guests',calendar:'Calendar'}[kind])} />
            ) : screen === 'Calendar' || screen === 'LGA' ? (
              <EventsScreen key={screen} profile={profile} onBack={showHome} lga={screen==='LGA'} events={data?.events} refresh={refresh} />
            ) : screen === 'Activity' ? (
              <ActivityScreen profile={profile} onBack={()=>setScreen('Account')} />
            ) : screen === 'Account' ? (
              <>
                <Action label="‹ Home" onPress={showHome} secondary />
                <Text style={styles.heading} accessibilityRole="header">My account</Text>
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>{profile.firstName} {profile.lastName}</Text>
                  <Text style={styles.detail}>Member #{profile.memberNumber}</Text>
                </View>
                <Action label="Member Activity ›" onPress={()=>setScreen('Activity')} />
                <Action label="Sign out" onPress={signOut} secondary />
              </>
            ) : (
              <>
                <View style={styles.welcome}>
                  <Text style={styles.welcomeTitle}>Welcome, {profile.firstName}</Text>
                  <Text style={styles.welcomeMember}>Member #{profile.memberNumber}</Text>
                </View>
                <Text style={styles.heading} accessibilityRole="header">Club status</Text>
                <View style={styles.statusGrid}>
                  {facilities.map(([key,label]) => {
                    const {text,tone} = data ? formatFacility(data.facilities.find(row=>row.facility===key)) : {text:'Checking…',tone:'neutral'};
                    return (
                      <View key={key} style={styles.statusCard}>
                        <Text style={styles.detail}>{label}</Text>
                        <Text style={[styles.cardTitle, styles[tone]]}>{text}</Text>
                      </View>
                    );
                  })}
                </View>
                <Action label="Golf ›" onPress={() => setScreen('Golf')} />
                <Action label="Dining ›" onPress={() => setScreen('Dining')} />
                <View style={styles.homeActions}>
                  <Action label="Guests ›" onPress={()=>setScreen('Guests')} />
                  <Action label="LGA ›" onPress={()=>setScreen('LGA')} />
                </View>
                <Action label="Notifications ›" onPress={()=>setScreen('Inbox')} secondary />
                <Action label="Club calendar ›" onPress={() => setScreen('Calendar')} />
                {data?.events.slice(0,2).map(event => <EventRow key={event.id} event={event} />)}
              </>
            )}
          </ScrollView>}
    </SafeAreaView>
  );
}

function Login({initialMessage}) {
  const [email,setEmail] = useState('');
  const [password,setPassword] = useState('');
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState(initialMessage);
  async function signIn() {
    if (busy || !email.trim() || !password) return;
    setBusy(true);
    setMessage('');
    try {
      const {error} = await club.auth.signInWithPassword({email:email.trim(),password});
      if (error) throw error;
    } catch (error) {
      setMessage(error.message || 'Unable to sign in.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  }
  return (
    <KeyboardAvoidingView style={styles.body} behavior="padding">
      <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
        <Text style={styles.heading} accessibilityRole="header">Member sign-in</Text>
        <Text style={styles.detail}>Use the same login as the LGCC website.</Text>
        <Text style={styles.label}>Email</Text>
        <TextInput accessibilityLabel="Email" style={styles.input} value={email} onChangeText={setEmail}
          autoCapitalize="none" autoCorrect={false} keyboardType="email-address" autoComplete="email"
          textContentType="username" editable={!busy} />
        <Text style={styles.label}>Password</Text>
        <TextInput accessibilityLabel="Password" style={styles.input} value={password} onChangeText={setPassword}
          secureTextEntry autoComplete="current-password" textContentType="password" editable={!busy}
          returnKeyType="go" onSubmitEditing={signIn} />
        {!!message && <Text accessibilityRole="alert" style={styles.red}>{message}</Text>}
        <Action label={busy?'Signing in…':'Sign in'} onPress={signIn} disabled={busy||!email.trim()||!password} />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function EventRow({event}) {
  return <View style={styles.card}>
    <Text style={styles.cardTitle}>{event.name}</Text>
    <Text style={styles.detail}>{clubEventDate.format(new Date(event.start_date))} CT</Text>
    {!!event.location_note && <Text style={styles.detail}>{event.location_note}</Text>}
  </View>;
}

function Notice({title,message,action,onPress}) {
  return <View style={styles.card}>
    {!!title && <Text style={styles.cardTitle} accessibilityRole="header">{title}</Text>}
    <Text style={styles.detail} accessibilityRole="alert">{message}</Text>
    {!!action && <Action label={action} onPress={onPress} secondary />}
  </View>;
}

function Action({label,onPress,secondary=false,disabled=false}) {
  return <Pressable accessibilityRole="button" accessibilityState={{disabled}} disabled={disabled} onPress={onPress}
    style={({pressed})=>[styles.action,secondary&&styles.secondary,(pressed||disabled)&&styles.dimmed]}>
    <Text style={[styles.actionLabel,secondary&&styles.secondaryLabel]}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  safe:{flex:1,backgroundColor:green},
  header:{minHeight:64,paddingHorizontal:14,paddingVertical:6,flexDirection:'row',alignItems:'center',gap:8},
  logo:{width:42,height:42,borderRadius:8},
  headerText:{flex:1},
  wordmark:{color:'#fffaf0',fontFamily:'Georgia',fontSize:25,fontWeight:'700'},
  clubName:{color:'#eee7d7',fontSize:9,letterSpacing:.7},
  headerButton:{minHeight:44,justifyContent:'center',paddingHorizontal:8},
  headerButtonText:{color:'#fffaf0',fontWeight:'650',fontSize:13},
  body:{flex:1,backgroundColor:cream},
  center:{flex:1,justifyContent:'center',backgroundColor:cream},
  page:{padding:14,gap:12},
  heading:{fontFamily:'Georgia',fontSize:26,fontWeight:'600',color:green},
  welcome:{padding:17,backgroundColor:green,borderRadius:14,gap:4},
  welcomeTitle:{fontFamily:'Georgia',fontSize:29,color:'#fffaf0'},
  welcomeMember:{color:gold,fontSize:14,fontWeight:'600'},
  homeActions:{flexDirection:'row',gap:8},
  statusGrid:{flexDirection:'row',flexWrap:'wrap',gap:8},
  statusCard:{flexBasis:'47%',flexGrow:1,minHeight:69,justifyContent:'center',gap:4,padding:10,borderRadius:12,backgroundColor:'#fffef9',borderColor:'#dddcd0',borderWidth:1},
  card:{gap:5,padding:12,borderRadius:12,backgroundColor:'#fffef9',borderColor:'#dddcd0',borderWidth:1},
  cardTitle:{color:green,fontSize:16,fontWeight:'650'},
  detail:{color:muted,fontSize:14,lineHeight:19},
  green:{color:'#216235'},gold:{color:'#775811'},red:{color:'#9d2d2d'},neutral:{color:muted},
  label:{fontWeight:'650',color:green,fontSize:14},
  input:{minHeight:47,borderWidth:1,borderColor:'#c4d0c7',borderRadius:9,paddingHorizontal:12,color:green,backgroundColor:'#fffef9',fontSize:17},
  action:{minHeight:46,justifyContent:'center',paddingHorizontal:12,paddingVertical:8,borderRadius:9,backgroundColor:green},
  actionLabel:{fontWeight:'650',fontSize:16,color:'#fffaf0'},
  secondary:{backgroundColor:'#fffef9',borderWidth:1,borderColor:'#c4d0c7'},
  secondaryLabel:{color:green},
  dimmed:{opacity:.6}
});
