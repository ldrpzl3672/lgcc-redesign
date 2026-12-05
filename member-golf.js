import { approvedGolfGuests, managePlayingGroup } from './native/golf-data.js';
import { approvedGuestGroup, changeGuestGroup, createGuestRequest, memberGuestRequests } from './native/member-events-data.js';
import { createMemberScorecards } from './member-scorecard.js';
import { clubDate, travelModes } from './golf-operations.js';

export function connectMemberGolf(db, openPage, closePage) {
  const scorecards = createMemberScorecards(db, openPage, closePage);
  for (const name of ['Golf', 'Guests', 'LGA']) {
    document.querySelector('[data-page="' + name + '"]').onclick = () => show(name);
  }

  async function show(name) {
    const page = document.createElement('section');
    page.className = 'member-account';
    page.innerHTML = '<button type="button" data-back>← Home</button><h2></h2><p role="status">Loading…</p><div data-content></div>';
    page.querySelector('h2').textContent = name === 'Guests' ? 'Guest registration' : name;
    page.querySelector('[data-back]').onclick = () => closePage(page);
    const status = page.querySelector('[role=status]');
    const content = page.querySelector('[data-content]');
    openPage(page);
    let person;

    try {
      const { data: { session }, error } = await db.auth.getSession();
      if (error) throw error;
      if (!session) {
        status.textContent = 'Sign in with your member account to continue.';
        const login = document.createElement('button');
        login.textContent = 'Member login';
        login.onclick = () => {
          closePage(page);
          document.querySelector('#login').click();
        };
        content.append(login);
        return;
      }
      person = result(await db.from('people').select('id,first_name,last_name,membership_id,active,account_status,account_eligible').eq('user_id', session.user.id).maybeSingle());
      if (!person?.membership_id || !person.active || !person.account_eligible || person.account_status !== 'active') {
        status.textContent = 'An active membership is required. Contact the club office if your account needs to be linked.';
        return;
      }

      const membership = result(await db.from('memberships').select('id').eq('id', person.membership_id).eq('active', true).maybeSingle());
      if (!membership) {
        status.textContent = 'Your membership is inactive or unavailable. Contact the club office.';
        return;
      }
      if (name === 'Golf') await golf();
      else if (name === 'Guests') await guests();
      else await lga();
    } catch (error) {
      status.textContent = error.message || 'Unable to load this page.';
    }

    function result({ data, error }) {
      if (error) throw error;
      return data;
    }

    function submit(form, save, refresh) {
      form.onsubmit = async event => {
        event.preventDefault();
        const button = form.querySelector('button[type=submit]');
        button.disabled = true;
        try {
          await save();
          await refresh();
        } catch (error) {
          status.textContent = error.message || 'Unable to save. Try again.';
        } finally {
          button.disabled = false;
        }
      };
    }

    async function golf() {
      const today = clubDate();
      const rows = result(await db.from('golf_checkins').select('id,cart_type,created_at,ended_at')
        .eq('person_id', person.id).eq('played_on', today).order('created_at', { ascending: false }));
      const current = rows.find(row => !row.ended_at);
      content.innerHTML = current
        ? '<form><p data-travel></p><button type="submit">Finish round / leave course</button></form>'
        : '<form><label>How are you playing?<select name="travel"></select></label><button type="submit">Finish Golf Sign-In</button></form>';
      const form = content.querySelector('form');
      if (current) {
        status.textContent = 'Currently playing';
        content.querySelector('[data-travel]').textContent = travelModes[current.cart_type];
        submit(form, async () => {
          result(await db.from('golf_checkins').update({ ended_at: new Date().toISOString() })
            .eq('id', current.id).is('ended_at', null));
        }, golf);
      } else {
        const course = result(await db.from('facility_status').select('status,weather_delays').eq('facility','course').maybeSingle());
        const open = ['open', 'holes_closed'].includes(course?.status) && !course.weather_delays?.length;
        status.textContent = open ? '' : 'Golf sign-in is available when the course is open.';
        form.hidden = !open;
        for (const [value, label] of Object.entries(travelModes)) form.elements.travel.add(new Option(label, value));
        submit(form, async () => {
          const id = crypto.randomUUID();
          const travel = form.elements.travel.value;
          const response = await db.from('golf_checkins').insert({ id, person_id: person.id, cart_type: travel, cart_id: travel === 'walking' ? null : id });
          if (response.error?.code !== '23505') result(response);
        }, async () => {
          await golf();
          promptScore();
        });
      }
      const finished = rows.filter(row => row.ended_at).length;
      const groupButton = document.createElement('button');
      groupButton.type = 'button';
      groupButton.textContent = 'Playing group →';
      groupButton.className = 'golf-history-link';
      groupButton.onclick = () => playingGroup(!!current);
      content.append(groupButton);
      const historyButton = document.createElement('button');
      historyButton.type = 'button';
      historyButton.textContent = 'Scorecards & Golf History →';
      historyButton.className = 'golf-history-link';
      historyButton.onclick = () => scorecards.history(person, () => show('Golf'));
      content.append(historyButton);
      if (finished) {
        const history = document.createElement('p');
        history.textContent = 'Rounds finished today: ' + finished;
        content.append(history);
      }
    }

    async function playingGroup(active) {
      const panel=document.createElement('section');
      panel.className='member-account lg-scorecard';
      panel.innerHTML='<div class="lg-golf-hero"><button class="lg-action lg-back" type="button" data-back>← Golf</button><h2>Playing group</h2></div><div class="lg-score-content"><p role="status"></p><div data-group></div></div>';
      panel.querySelector('[data-back]').onclick=()=>show('Golf');
      const region=panel.querySelector('[data-group]');
      const feedback=panel.querySelector('[role=status]');
      openPage(panel);
      const addText=text=>{
        const line=document.createElement('p');
        line.textContent=text;
        region.append(line);
      };
      const addButton=(label,work)=>{
        const button=document.createElement('button');
        button.type='button';
        button.className='lg-action';
        button.textContent=label;
        button.onclick=work;
        region.append(button);
        return button;
      };
      async function act(action,value=null,travel=null) {
        const controls=[...region.querySelectorAll('button,input,select')];
        controls.forEach(control=>{control.disabled=true;});
        feedback.textContent='Loading…';
        try {
          const group=await managePlayingGroup(db,action,value,travel);
          region.replaceChildren();
          feedback.textContent='';
          if(group){
            addText('Join code '+group.code);
            addText('Share this code with members joining your group.');
            for(const player of group.players)addText(player.name+(player.guest?' · Guest':'')+' · '+travelModes[player.travel]);
            if(group.host){
              for(const request of await approvedGolfGuests(db,person.id)){
                const names=request.group_guest_names??request.guest_names;
                if(!names.length)continue;
                addText('Approved guests: '+names.join(', '));
                addButton('Check in walking',()=>act('guests',request.id,'walking'));
                if(names.length===1)addButton('Share my cart',()=>act('guests',request.id,'share'));
              }
            }
          } else if(active) addButton('Start playing group',()=>act('start'));
          else{
            const form=document.createElement('form');
            form.className='lg-score-surface';
            form.innerHTML='<label>Join code<input name="code" autocomplete="off" autocapitalize="characters" required minlength="10" maxlength="10"></label><label>Travel<select name="travel"></select></label><button type="submit" class="lg-action lg-primary">Join group and sign in</button>';
            for(const [id,label] of Object.entries({...travelModes,share:'Share a cart'}))form.elements.travel.add(new Option(label,id));
            form.onsubmit=event=>{event.preventDefault();act('join',form.elements.code.value,form.elements.travel.value);};
            region.append(form);
          }
          addButton('Refresh group',()=>act('read'));
        } catch(error){feedback.textContent=error.message||'Unable to load the playing group.';}
        finally{controls.forEach(control=>{control.disabled=false;});}
      }
      await act('read');
    }

    function promptScore() {
      if (!page.isConnected) return;
      const prompt = document.createElement('section');
      prompt.className = 'account-panel';
      const heading = document.createElement('strong');
      heading.textContent = 'Keep score?';
      const start = document.createElement('button');
      start.textContent = 'Start scorecard';
      start.onclick = () => scorecards.setup(person, () => show('Golf'));
      const skip = document.createElement('button');
      skip.textContent = 'Skip';
      skip.onclick = () => prompt.remove();
      prompt.append(heading, start, skip);
      content.prepend(prompt);
    }

    async function lga() {
      const [notices, events] = await Promise.all([
        db.from('lga_notices').select('title,message').eq('published', true).order('created_at', { ascending: false }).limit(20),
        db.from('club_events').select('name,start_date,description').eq('department_key', 'lga').in('audience', ['public', 'members'])
          .eq('status', 'scheduled').gte('start_date', new Date().toISOString()).order('start_date').limit(20)
      ]);
      const published = result(notices);
      const upcoming = result(events);
      const formatDate = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago' });
      status.textContent = '';
      addSection('Notices', published.map(row => [row.title, row.message]), 'No published LGA notices.');
      addSection('Upcoming events', upcoming.map(row => [row.name, formatDate.format(new Date(row.start_date)) + ' CT', row.description]), 'No upcoming LGA events.');

      function addSection(title, entries, empty) {
        const section = document.createElement('section');
        const heading = document.createElement('h3');
        heading.textContent = title;
        section.setAttribute('data-history', '');
        section.append(heading);
        if (!entries.length) section.append(empty);
        for (const [name, ...details] of entries) {
          const article = document.createElement('article');
          const label = document.createElement('strong');
          label.textContent = name;
          article.append(label);
          for (const detail of details.filter(Boolean)) {
            const line = document.createElement('p');
            line.textContent = detail;
            article.append(line);
          }
          section.append(article);
        }
        content.append(section);
      }
    }

    async function guests() {
      const rows = await memberGuestRequests(db,person.id);
      content.innerHTML = `<form>
        <label>Play date<input type="date" name="date" required></label>
        <label>Members playing, including you<select name="members">
          <option value="1">1 member</option><option value="2">2 members</option>
          <option value="3">3 members</option><option value="4">4 members</option>
        </select></label>
        <label>Guest names, one per line<textarea name="guests" rows="3" maxlength="320" required></textarea></label>
        <button type="submit">Send to Pro Shop</button>
      </form><h3>My guest requests</h3><div data-history></div>`;
      const history = content.querySelector('[data-history]');
      if (!rows.length) history.textContent = 'No guest requests yet.';
      for (const row of rows) {
        const entry = document.createElement('article');
        const heading = document.createElement('strong');
        const guests = document.createElement('p');
        heading.textContent = row.play_date + ' · ' + row.status;
        const group = approvedGuestGroup(row);
        guests.textContent = group.guests.join(', ') || 'No guests in the current group.';
        if (group.count != null) guests.textContent += ' · ' + group.count + ' players';
        entry.append(heading, guests);
        if (row.staff_note) {
          const note = document.createElement('p');
          note.textContent = row.staff_note;
          entry.append(note);
        }
        if (row.change_state === 'pending') {
          const pending = document.createElement('p');
          pending.textContent = 'Group change awaiting Pro Shop approval.';
          entry.append(pending);
        }
        if (['approved','declined'].includes(row.change_state)) {
          const decision = document.createElement('p');
          decision.textContent = 'Group change ' + row.change_state + (row.change_note ? ' · ' + row.change_note : '');
          entry.append(decision);
        }
        if (row.status === 'approved' && row.play_date >= clubDate()) {
          if (group.count != null && group.count < 3) {
            const short = document.createElement('p');
            short.textContent = 'The Pro Shop can see this group is short.';
            entry.append(short);
          }
          const control = document.createElement('button');
          control.type = 'button';
          control.textContent = row.change_state === 'pending' ? 'Withdraw proposed change' : 'Manage group';
          control.onclick = async () => {
            if (row.change_state !== 'pending') return manageGroup(row,group);
            control.disabled = true;
            try {
              await changeGuestGroup(db,row,null,null);
              await guests();
              status.textContent = 'Proposed change withdrawn.';
            } catch (error) { status.textContent = error.message;control.disabled = false; }
          };
          entry.append(control);
        }
        history.append(entry);
      }
      status.textContent = '';
      const form = content.querySelector('form');
      form.elements.date.min = form.elements.date.value = clubDate();
      submit(form, async () => {
        await createGuestRequest(db,person.id,form.elements.date.value,Number(form.elements.members.value),
          form.elements.guests.value.split('\n'));
      }, guests);
    }

    function manageGroup(row,group) {
      const panel = document.createElement('section');
      panel.className = 'member-account lg-scorecard';
      panel.innerHTML = `<div class="lg-golf-hero"><button class="lg-action lg-back" type="button" data-back>← Guests</button><h2>Manage guest group</h2></div>
        <div class="lg-score-content"><form class="lg-score-surface">
        <label>Members playing, including you<select name="members"></select></label>
        <label>Guest names, one per line<textarea name="guests" rows="4" maxlength="324"></textarea></label>
        <p>Remove a name to take a guest out of the group. New guests need Pro Shop approval.</p>
        <button class="lg-action lg-primary" type="submit">Save group</button><p role="status"></p>
        </form></div>`;
      panel.querySelector('[data-back]').onclick = () => show('Guests');
      const form = panel.querySelector('form');
      for (let count=1;count<=5;count++) form.elements.members.add(new Option(String(count),String(count)));
      form.elements.members.value = group.members ?? 1;
      form.elements.guests.value = group.guests.join('\n');
      form.onsubmit = async event => {
        event.preventDefault();
        const save = form.querySelector('[type=submit]');
        const note = form.querySelector('[role=status]');
        save.disabled = true;
        try {
          await changeGuestGroup(db,row,Number(form.elements.members.value),form.elements.guests.value.split('\n').map(name=>name.trim()).filter(Boolean));
          await show('Guests');
        } catch (error) {note.textContent=error.message;save.disabled=false;}
      };
      openPage(panel);
    }
  }
}
