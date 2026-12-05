// The website receives Supabase verification and recovery links for both clients.
export const accountRedirect = 'https://lgcc-preview.pages.dev/';

function value({data,error}) {
  if(error) throw error;
  return data;
}

export async function createMemberLogin(db,email,password) {
  return value(await db.auth.signUp({
    email:email.trim(),password,options:{emailRedirectTo:accountRedirect}
  }));
}

export async function requestMemberReset(db,email) {
  return value(await db.auth.resetPasswordForEmail(email.trim(),{redirectTo:accountRedirect}));
}

export async function getMemberLinkStatus(db,userId) {
  const [profile,claims]=(await Promise.all([
    db.from('people').select('membership_id,active,account_status').eq('user_id',userId).maybeSingle(),
    db.from('account_claims').select('status').eq('user_id',userId).order('created_at',{ascending:false}).limit(1)
  ])).map(value);
  return {linked:!!profile?.membership_id,blocked:profile&&(!profile.active||['disabled','locked'].includes(profile.account_status)),status:claims[0]?.status??null};
}

export async function submitMemberClaim(db,userId,name,number) {
  const requested_name=name.trim();
  const requested_membership_number=number.trim();
  if(!requested_name||requested_name.length>150||!requested_membership_number||requested_membership_number.length>40){
    throw new Error('Enter your full name and membership number.');
  }
  const response=await db.from('account_claims').insert({user_id:userId,requested_name,requested_membership_number});
  if(response.error?.code!=='23505') value(response);
}
