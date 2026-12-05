const departments = [
  ['pro_shop','Pro Shop'],['restaurant','Restaurant'],['pool','Pool'],
  ['lga','LGA']
];
const departmentName = key => departments.find(([id])=>id===key)?.[1] ?? key;
const element = (tag,text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
};

export function connectStaffSignup(db) {
  const auth = document.querySelector('#auth');
  const signup = element('section');
  signup.id='staff-signup';
  signup.hidden=true;
  signup.className='full-editor';
  signup.innerHTML=`<button type="button" data-back>← Staff sign-in</button><h2>Create staff login</h2>
    <form><label>Email<input name="email" type="email" autocomplete="username" required></label>
    <label>Password<input name="password" type="password" autocomplete="new-password" minlength="8" required></label>
    <button type="submit">Create login</button><p role="status"></p></form>`;
  auth.after(signup);
  const create = auth.querySelector('[data-staff-create]');
  create.onclick=()=>{auth.hidden=true;signup.hidden=false;};
  signup.querySelector('[data-back]').onclick=()=>{signup.hidden=true;auth.hidden=false;};
  const form=signup.querySelector('form');
  form.onsubmit=async event=>{
    event.preventDefault();
    const status=form.querySelector('[role=status]');
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      const {data,error}=await db.auth.signUp({
        email:form.elements.email.value.trim(),password:form.elements.password.value,
        options:{emailRedirectTo:new URL('admin.html?view=staff-access',location.href).href}
      });
      if(error) throw error;
      form.reset();
      if(data.session) location.href='admin.html?view=staff-access';
      else status.textContent='Check your email to confirm the login, then return to Staff access.';
    } catch(error){status.textContent=error.message||'Unable to create the login.';}
    finally {submit.disabled=false;}
  };
}

export async function showStaffAccess(db,controls,userId) {
  const panel=element('section');
  panel.className='full-editor';
  panel.innerHTML=`<a class="restaurant-back" href="admin.html">← Administration home</a><h3>Request staff access</h3>
    <form><label>First name<input name="first" maxlength="80" autocomplete="given-name" required></label>
    <label>Last name<input name="last" maxlength="80" autocomplete="family-name" required></label>
    <label>Department<select name="department" required><option value="">Choose a department</option></select></label>
    <button type="submit">Submit request</button><p role="status"></p></form>
    <h3>My requests</h3><div data-requests></div>`;
  controls.append(panel);
  const form=panel.querySelector('form');
  for(const [id,label] of departments) form.elements.department.add(new Option(label,id));
  const initial=new URLSearchParams(location.search).get('department');
  if(departments.some(([id])=>id===initial))form.elements.department.value=initial;
  const status=form.querySelector('[role=status]');
  const list=panel.querySelector('[data-requests]');
  form.onsubmit=async event=>{
    event.preventDefault();
    const submit=form.querySelector('[type=submit]');
    submit.disabled=true;
    try {
      const {error}=await db.rpc('request_staff_access',{
        p_first:form.elements.first.value.trim(),p_last:form.elements.last.value.trim(),p_department:form.elements.department.value
      });
      if(error) throw error;
      status.textContent='Request sent. A club administrator will review it.';
      await load();
    } catch(error){status.textContent=error.message||'Unable to request access.';}
    finally{submit.disabled=false;}
  };
  await load();

  async function load() {
    const {data,error}=await db.from('staff_access_requests').select('id,department_key,status,note')
      .eq('user_id',userId).order('created_at',{ascending:false}).limit(20);
    if(error){list.textContent=error.message;return;}
    list.replaceChildren();
    if(!data.length)list.textContent='No staff access requests yet.';
    for(const row of data){
      const card=element('article');
      card.className='board-post';
      card.append(element('strong',departmentName(row.department_key)+' · '+row.status));
      if(row.note)card.append(element('p',row.note));
      if(row.status==='approved'){
        const link=element('a','Open '+departmentName(row.department_key));
        link.href='admin.html?department='+encodeURIComponent(row.department_key);
        const paragraph=element('p');
        paragraph.append(link);
        card.append(paragraph);
      }
      list.append(card);
    }
  }
}

export async function staffAccessQueue(db,controls,openEditor,closeEditor,refresh) {
  const panel=element('section');
  panel.append(element('h3','Staff access requests'));
  controls.append(panel);
  const {data,error}=await db.from('staff_access_requests').select('id,first_name,last_name,email,department_key')
    .eq('status','pending').order('created_at').limit(30);
  if(error){panel.append(element('p',error.message));return;}
  if(!data.length){panel.append(element('p','No staff access requests awaiting review.'));return;}
  for(const row of data){
    const button=element('button',row.first_name+' '+row.last_name+' · '+departmentName(row.department_key)+' ›');
    button.type='button';
    button.className='member-tile';
    button.onclick=()=>{
      const editor=element('section');
      editor.className='full-editor';
      editor.innerHTML='<h3>Review staff access</h3><p data-applicant></p><label>Decision note<textarea maxlength="500" rows="3"></textarea></label><p role="status"></p><div class="choices"><button type="button" data-approve>Approve staff access</button><button type="button" data-decline>Decline</button><button type="button" data-back>Back</button></div>';
      editor.querySelector('[data-applicant]').textContent=row.first_name+' '+row.last_name+' · '+row.email+' · '+departmentName(row.department_key);
      editor.querySelector('[data-back]').onclick=()=>closeEditor(editor);
      for(const [control,approve] of [['[data-approve]',true],['[data-decline]',false]]){
        editor.querySelector(control).onclick=async()=>{
          const buttons=[...editor.querySelectorAll('button')];
          buttons.forEach(button=>{button.disabled=true;});
          try {
            const {data,error}=await db.rpc('review_staff_access',{
              p_id:row.id,p_approve:approve,p_note:editor.querySelector('textarea').value.trim()
            });
            if(error) throw error;
            if(!data)throw new Error('This request has already been reviewed.');
            await refresh();
          } catch(error) {
            editor.querySelector('[role=status]').textContent=error.message||'Unable to review the request.';
            buttons.forEach(button=>{button.disabled=false;});
          }
        };
      }
      openEditor(editor);
    };
    panel.append(button);
  }
}
