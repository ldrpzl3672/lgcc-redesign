const clubZone = 'America/Chicago';
const centralDate = new Intl.DateTimeFormat('en-US', {dateStyle:'medium',timeStyle:'short',timeZone:clubZone});
const centralInput = new Intl.DateTimeFormat('sv-SE', {
  timeZone:clubZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit'
});

export const registrationLabels = {registered:'Registered',waitlisted:'Waitlisted',cancelled:'Cancelled'};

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
  const eventColumns = 'id,name,description,start_date,location_note,entry_fee,entry_fee_note,status,registration_required,registration_open_date,registration_close_date,team_based,allow_cancellation';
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
      const [sessionResult, eventResult] = await Promise.all([
        db.auth.getSession(),
        db.from('club_events').select(eventColumns).eq('id',id).in('audience',['public','members'])
          .not('status','in','(draft,cancelled)').maybeSingle()
      ]);
      if (sessionResult.error) throw sessionResult.error;
      if (eventResult.error) throw eventResult.error;
      const event = eventResult.data;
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
      if (event.team_based) {
        addText(content,'Contact the club to register a team.');
        return;
      }

      const now = Date.now();
      const open = ['scheduled','open'].includes(event.status) && now < Date.parse(event.start_date)
        && (!event.registration_open_date || now >= Date.parse(event.registration_open_date))
        && (!event.registration_close_date || now < Date.parse(event.registration_close_date));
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
        db.from('event_registrations').select('status').eq('event_id',id).eq('person_id',person.id).maybeSingle()
      ]);
      if (membership.error) throw membership.error;
      if (signup.error) throw signup.error;
      if (!membership.data) {
        addText(content,'An active linked membership is required.');
        return;
      }

      const state = signup.data?.status;
      if (state) addText(content,'Your registration · ' + registrationLabels[state]);
      if (state === 'registered' || state === 'waitlisted') {
        if (event.allow_cancellation && now < Date.parse(event.start_date) && event.status !== 'completed') {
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
        const {data,error} = await db.rpc('change_club_registration',{p_event:id,p_cancel:cancel});
        if (error) throw error;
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
