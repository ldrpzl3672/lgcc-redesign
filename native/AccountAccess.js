import React,{useEffect,useState} from 'react';
import {KeyboardAvoidingView,ScrollView,Text,TextInput,View} from 'react-native';
import {club} from './club-api';
import {createMemberLogin,getMemberLinkStatus,requestMemberReset,submitMemberClaim} from './account-data';
import {MemberButton,MemberCard,MemberHeader,memberStyles as s} from './MemberControls';
import {useMemberTask} from './useMemberTask';

export function AccountAccess({initialMessage}) {
  const [view,setView]=useState('Member sign-in');
  const [email,setEmail]=useState('');
  const [password,setPassword]=useState('');
  const [sent,setSent]=useState(false);
  const {busy,message,run,setMessage}=useMemberTask();
  const creating=view==='Create account';
  const recovering=view==='Reset password';
  const signingIn=!creating&&!recovering;

  function show(next) {
    setPassword('');
    setMessage('');
    setSent(false);
    setView(next);
  }

  function submit() {
    if(!email.trim()||(!recovering&&(!password||(creating&&password.length<8))))return;
    run(async()=>{
      if(recovering){
        await requestMemberReset(club,email);
        setSent(true);
      }else if(creating){
        const account=await createMemberLogin(club,email,password);
        setPassword('');
        if(!account.session)setSent(true);
      }else{
        try{
          const {error}=await club.auth.signInWithPassword({email:email.trim(),password});
          if(error)throw error;
        }finally{setPassword('');}
      }
    });
  }

  return <KeyboardAvoidingView style={{flex:1,backgroundColor:'#f8f5eb'}} behavior="padding">
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{padding:14,gap:12}}>
      {!signingIn&&<MemberButton label="‹ Sign in" onPress={()=>show('Member sign-in')} disabled={busy} outline />}
      <Text style={s.title} accessibilityRole="header">{view}</Text>
      {!!(message||(signingIn&&initialMessage))&&<Text style={s.message} accessibilityRole="alert">{message||initialMessage}</Text>}
      {sent?<MemberCard title="Check your email">
        <Text style={s.detail}>{recovering?
          'If the address has an LGCC login, you’ll receive a reset link. Open it to set your new password, then sign in here.':
          'Open the confirmation link in your email. Then return here to sign in and request membership verification.'}</Text>
        <MemberButton label="Back to sign in" onPress={()=>show('Member sign-in')} />
      </MemberCard>:<>
        <Text style={s.detail}>{creating?'Use your own email and choose a password for LGCC.':recovering?
          'Use the email address on your LGCC login.':'Use the same login as the LGCC website.'}</Text>
        <Text style={s.heading}>Email</Text>
        <TextInput accessibilityLabel="Email" style={s.input} value={email} onChangeText={setEmail}
          autoCorrect={false} autoCapitalize="none" keyboardType="email-address" textContentType="username" editable={!busy} />
        {!recovering&&<>
          <Text style={s.heading}>Password</Text>
          <TextInput accessibilityLabel="Password" style={s.input} value={password} onChangeText={setPassword}
            secureTextEntry textContentType={creating?'newPassword':'password'} editable={!busy}
            returnKeyType="go" onSubmitEditing={submit} />
          {creating&&<Text style={s.detail}>Use at least 8 characters.</Text>}
        </>}
        <MemberButton label={busy?'Please wait…':recovering?'Send reset link':creating?'Create account':'Sign in'}
          onPress={submit} disabled={busy||!email.trim()||(!recovering&&(!password||(creating&&password.length<8)))} />
        {signingIn&&<View style={s.row}>
          <MemberButton label="Create account" onPress={()=>show('Create account')} disabled={busy} outline />
          <MemberButton label="Forgot password?" onPress={()=>show('Reset password')} disabled={busy} outline />
        </View>}
      </>}
    </ScrollView>
  </KeyboardAvoidingView>;
}

export function MemberVerification({userId,refresh,onSignOut}) {
  const [link,setLink]=useState(null);
  const [name,setName]=useState('');
  const [number,setNumber]=useState('');
  const {busy,message,run}=useMemberTask();

  async function load() {
    setLink(await getMemberLinkStatus(club,userId));
    await refresh();
  }

  useEffect(()=>{run(async()=>setLink(await getMemberLinkStatus(club,userId)));},[userId]);

  return <>
    <MemberHeader title="Membership verification" back="‹ Sign out" onBack={onSignOut} disabled={busy} message={message} />
    {!link?<Text style={s.detail}>{busy?'Checking membership…':'Membership details are unavailable.'}</Text>:
      link.linked||link.blocked?<MemberCard title="Membership access unavailable">
        <Text style={s.detail}>Contact the club office if your membership or account needs to be reactivated.</Text>
      </MemberCard>:link.status==='pending'?<MemberCard title="Request pending">
        <Text style={s.detail}>The club office is reviewing your request. Refresh after it’s approved.</Text>
      </MemberCard>:<MemberCard title="Link your membership">
        {link.status==='declined'&&<Text style={s.message}>The last request was declined. Check your details before submitting again.</Text>}
        {link.status==='approved'&&<Text style={s.message}>If your approved request is still unlinked, contact the club office.</Text>}
        <TextInput accessibilityLabel="Full name" placeholder="Full name" value={name} maxLength={150}
          autoComplete="name" style={s.input} editable={!busy} onChangeText={setName} />
        <TextInput accessibilityLabel="Membership number" placeholder="Membership number" value={number} maxLength={40}
          autoCorrect={false} autoCapitalize="characters" style={s.input} editable={!busy} onChangeText={setNumber} />
        <MemberButton label="Request membership verification" disabled={busy||!name.trim()||!number.trim()}
          onPress={()=>run(async()=>{await submitMemberClaim(club,userId,name,number);await load();})} />
      </MemberCard>}
    <MemberButton label="Refresh membership" onPress={()=>run(load)} disabled={busy} outline />
  </>;
}
