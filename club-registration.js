import {cancellationAvailable,changeMemberSignup,memberEvent,manageClubTeam,memberEventStatus,memberSignup,registrationWindowOpen} from './native/member-events-data.js';

const clubZone = 'America/Chicago';
const centralDate = new Intl.DateTimeFormat('en-US', {dateStyle:'medium',timeStyle:'short',timeZone:clubZone});
const centralInput = new Intl.DateTimeFormat('sv-SE', {
  timeZone:clubZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
});

export {memberEventStatus as registrationLabels};
const registrationLabels = memberEventStatus;

export function centralInputValue(value) {
  return value ? centralInput.format(new Date(value)).replace(' ','T') : '';
}

export function centralTimestamp(local, existing) {
  if (!local) return null;
  if (existing && centralInputValue(existing) === local) return existing;
  const naive = Date.parse(local + 'Z');
  for (const offset of [5,6]) {
    const date = new Date(naive + offset * 3600000);
    if (centralInputValue(date) === local) return date.toISOString();
  }
  throw new Error('Choose a valid Central time. The selected time may fall in the daylight saving change.');
}

export function connectMemberCalendar(db, openPage, closePage) {
  document.addEventListener('click', event => {
    const button = event.target.closest('button[data-club-event]');
    if (button) details(button.dataset.clubEvent, button.closest('#monthCalendar'));
  });

  async function details(id, month) {
    const page = document.createElement('section');
    page.className = 'member-account';
    page.innerHTML = '<button type="button" data-back>← Club calendar</button><h2>Club event</h2><p role="status">Loading…</p><div data-details></div>';
    page.querySelector('[data-back]').onclick = () => {
      closePage(page);
      if (month) openPage(month);
    };
    openPage(page);
    const content = page.querySelector('[data-details]');
    const status = page.querySelector('[role=status]');

    async function load() {
      const [sessionResult,event] = await Promise.all([
        db.auth.getSession(),
        memberEvent(db,id)
      ]);
      if (sessionResult.error) throw sessionResult.error;
      const session = sessionResult.data.session;
      content.replaceChildren();
      if (!event) {
        status.textContent = 'This event is unavailable.';
        return;
      }
      page.querySelector('h2').textContent = event.name;
      addText(content, centralDate.format(new Date(event.start_date)) + ' CT');
      for (const info of [event.location_note,event.description,event.entry_fee_note]) {
        if (info) addText(content,info);
      }
      if (event.entry_fee != null) addText(content, 'Entry fee ' + new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'}).format(event.entry_fee) + ' · Paid outside the app.');
      status.textContent = '';
      if (!event.registration_required) {
        addText(content,'No registration required.');
        return;
      }
      const open = registrationWindowOpen(event);
      if (!session) {
        if (open) {
          addText(content,'Sign in with your member account to register.');
          addButton('Member login', () => {
            closePage(page);
            document.querySelector('#login').click();
          });
        } else addText(content,'Registration is closed.');
        return;
      }

      const profile = await db.from('people').select('id,active,account_eligible,account_status,membership_id').eq('user_id',session.user.id).maybeSingle();
      if (profile.error) throw profile.error;
      const person = profile.data;
      if (!person?.active || !person.account_eligible || person.account_status !== 'active' || !person.membership_id) {
        addText(content,'An active linked membership is required.');
        return;
      }
      const [membership, signup] = await Promise.all([
        db.from('memberships').select('id').eq('id',person.membership_id).eq('active',true).maybeSingle(),
        event.team_based ? null : memberSignup(db,id,person.id)
      ]);
      if (membership.error) throw membership.error;
      if (!membership.data) {
        addText(content,'An active linked membership is required.');
        return;
      }

      if (event.team_based) {
        await renderTeam(event,await manageClubTeam(db,id),open);
        return;
      }

      const state = signup?.status;
      if (state) addText(content,'Your registration · ' + registrationLabels[state]);
      if (state === 'registered' || state === 'waitlisted') {
        if (cancellationAvailable(event)) {
          const cancel = addButton('Cancel registration', () => {
            cancel.hidden = true;
            const confirm = addButton('Confirm cancellation', () => change(true));
            const keep = addButton('Keep registration', () => { confirm.remove();keep.remove();cancel.hidden=false; });
          });
        }
      } else if (open) {
        addButton('Register', () => change(false));
      } else addText(content,'Registration is closed.');
    }

    async function renderTeam(event,team,open) {
      const min = event.team_min??2;
      const max = event.team_max??5;
      const heading = document.createElement('h3');
      heading.textContent = 'Team registration';
      content.append(heading);
      if (team) {
        addText(content,team.name+' · '+(registrationLabels[team.status]??'Building team'));
        addText(content,team.players.join(', '));
        if(team.code) addText(content,'Join code '+team.code);
        if(open&&team.captain&&team.status==='pending'){
          addText(content,'Share the code with members joining your team. Submit when you have '+min+'–'+max+' players.');
          const submit=addButton('Submit team',()=>changeTeam('submit'));
          submit.disabled=team.players.length<min||team.players.length>max;
        }
        if(team.status==='pending'?Date.parse(event.start_date)>Date.now():team.captain&&cancellationAvailable(event)){
          const leave=addButton(team.captain?'Cancel team':'Leave team',()=>{
            leave.hidden=true;
            const confirm=addButton(team.captain?'Confirm team cancellation':'Confirm leave team',()=>changeTeam('leave'));
            const keep=addButton('Keep team',()=>{confirm.remove();keep.remove();leave.hidden=false;});
          });
        }
      } else if (open) {
        addText(content,min+'–'+max+' players per team.');
        for(const [action,label,field,maxLength] of [['create','Create team','Team name',100],['join','Join team','Join code',10]]){
          addButton(label,()=>{
            content.querySelector('[data-team-form]')?.remove();
            const form=document.createElement('form');
            form.dataset.teamForm='';
            form.className='lg-team-form';
            const input=document.createElement('input');
            input.setAttribute('aria-label',field);
            input.placeholder=field;
            input.required=true;
            input.maxLength=maxLength;
            const submit=document.createElement('button');
            submit.type='submit';
            submit.textContent=label;
            form.append(input,submit);
            form.onsubmit=async event=>{event.preventDefault();await changeTeam(action,input.value.trim());};
            content.append(form);
          });
        }
      } else addText(content,'Team registration is closed.');
      addButton('Refresh team',()=>changeTeam('read'));
    }

    async function changeTeam(action,text=null) {
      const controls=[...content.querySelectorAll('button:not(:disabled),input:not(:disabled)')];
      controls.forEach(control=>{control.disabled=true;});
      try {
        if(action!=='read') await manageClubTeam(db,id,action,text);
        await load();
      } catch(error) {status.textContent=error.message||'Unable to update the team.';}
      finally {controls.forEach(control=>{control.disabled=false;});}
    }

    function addButton(label, action) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = label;
      button.onclick = action;
      content.append(button);
      return button;
    }

    async function change(cancel) {
      const controls = [...content.querySelectorAll('button')];
      controls.forEach(control => { control.disabled = true; });
      try {
        const data = await changeMemberSignup(db,id,cancel);
        await load();
        status.textContent = registrationLabels[data];
      } catch (error) {
        status.textContent = error.message || 'Unable to update registration.';
      } finally {
        controls.forEach(control => { control.disabled = false; });
      }
    }

    try { await load(); }
    catch (error) { status.textContent = error.message || 'Unable to load this event.'; }
  }
}

function addText(parent, text) {
  const paragraph = document.createElement('p');
  paragraph.textContent = text;
  parent.append(paragraph);
}
