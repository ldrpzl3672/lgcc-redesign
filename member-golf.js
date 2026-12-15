import { buildGroupSignIn, guestFeeReminder } from './golf-group-checkin.js?v=player-cards';
import { approvedGuestGroup, changeGuestGroup, createGuestRequest, memberGuestRequests } from './native/member-events-data.js';
import { createMemberScorecards } from './member-scorecard.js?v=resume-setup';
import { clubDate, travelModes } from './golf-operations.js';

export function connectMemberGolf(db, openPage, closePage) {
  const scorecards = createMemberScorecards(db, openPage, closePage);
  for (const name of ['Golf', 'Guests']) {
    document.querySelector('[data-page="' + name + '"]').onclick = () => show(name);
  }

  return {sharedScore: scorecards.sharedScore, resumeGolf: () => show('Golf',true)};

  function setGolfView(value) {
    const url = new URL(location.href);
    url.searchParams.delete('login');
    if (value) url.searchParams.set('golf', value);
    else url.searchParams.delete('golf');
    history.replaceState(history.state, '', url);
  }

  async function show(name, restore = false) {
    const resumeSetup = restore && new URLSearchParams(location.search).get('golf') === 'score-setup';
    setGolfView(name === 'Golf' ? (resumeSetup ? 'score-setup' : 'play') : null);
    const page = document.createElement('section');
    if (name === 'Golf') {
      page.className = 'member-account lg-scorecard golf-check-in-page';
      page.innerHTML = '<div class="lg-golf-hero"><button type="button" class="lg-action lg-back" data-back>← Home</button><h2></h2></div><p role="status">Loading…</p><div class="lg-score-content" data-content></div>';
    } else {
      page.className = 'member-account';
      page.innerHTML = '<button type="button" data-back>← Home</button><h2></h2><p role="status">Loading…</p><div data-content></div>';
    }
    page.querySelector('h2').textContent = name === 'Guests' ? 'Guest registration' : 'Golf sign-in';
    page.querySelector('[data-back]').onclick = () => {setGolfView(null);closePage(page);};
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

      const membership = result(await db.from('memberships').select('id,membership_type').eq('id', person.membership_id).eq('active', true).maybeSingle());
      if (!membership) {
        status.textContent = 'Your membership is inactive or unavailable. Contact the club office.';
        return;
      }
      const tier = membership.membership_type?.trim().toLowerCase().replace(/ membership$/, '');
      if (tier === 'dining') {
        status.textContent = 'Dining Membership does not include member golf access.';
        return;
      }
      if (tier === 'social') {
        status.textContent = 'Please arrange your Social Membership round through the Pro Shop.';
        return;
      }
      if (name === 'Golf') await golf(resumeSetup);
      else await guests();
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

    async function golf(restoreSetup = false) {
      const today = clubDate();
      const rows = result(await db.from('golf_checkins').select('id,cart_type,created_at,ended_at')
        .eq('person_id', person.id).eq('played_on', today).order('created_at', { ascending: false }));
      const current = rows.find(row => !row.ended_at);
      content.replaceChildren();
      if (current) {
        status.textContent = '';
        const form = document.createElement('form');
        form.className = 'lg-score-surface golf-round-card';
        form.innerHTML = '<h3>Currently playing</h3><p data-travel></p><button type="submit" class="lg-action lg-primary">Finish round / leave course</button>';
        form.querySelector('[data-travel]').textContent = travelModes[current.cart_type];
        const score = document.createElement('button');
        score.type = 'button';
        score.className = 'lg-action';
        score.textContent = 'Set up scorecard';
        score.onclick = () => openScoreSetup(score);
        form.append(score);
        content.append(form);
        if (restoreSetup) {
          await openScoreSetup(score);
          if (!page.isConnected) return;
        }
        submit(form, async () => {
          result(await db.from('golf_checkins').update({ ended_at: new Date().toISOString() })
            .eq('id', current.id).is('ended_at', null));
        }, () => golf());
      } else {
        if (restoreSetup) setGolfView('play');
        const course = result(await db.from('facility_status').select('status,weather_delays').eq('facility','course').maybeSingle());
        const open = ['open', 'holes_closed'].includes(course?.status) && !course.weather_delays?.length;
        status.textContent = open ? '' : 'Golf sign-in is available when the course is open.';
        if (open) {
          content.append(buildGroupSignIn(db, {
            host: {id: person.id, name: person.first_name + ' ' + person.last_name},
            onGuestRegistration: () => show('Guests'),
            onDone: async group => {
              await golf();
              promptScore(group);
            },
          }));
        }
      }
      const finished = rows.filter(row => row.ended_at).length;
      const historyButton = document.createElement('button');
      historyButton.type = 'button';
      historyButton.textContent = 'Scorecards & Golf History →';
      historyButton.className = 'lg-action golf-round-link';
      historyButton.onclick = () => scorecards.history(person, () => show('Golf'));
      content.append(historyButton);
      const guestsLink = document.createElement('button');
      guestsLink.type = 'button';
      guestsLink.className = 'lg-action golf-round-link';
      guestsLink.textContent = 'Guest registration →';
      guestsLink.onclick = () => show('Guests');
      content.append(guestsLink);
      if (finished) {
        const history = document.createElement('p');
        history.textContent = 'Rounds finished today: ' + finished;
        content.append(history);
      }
    }

    async function openScoreSetup(button) {
      button.disabled = true;
      try {
        const group = result(await db.rpc('active_golf_scoring_group'));
        if (!page.isConnected) return;
        launchScoreSetup(group);
      } catch(error) {
        status.textContent = error.message || 'Could not restore the scorecard setup.';
      } finally {
        button.disabled = false;
      }
    }

    function launchScoreSetup(group) {
      setGolfView('score-setup');
      scorecards.setup(person, () => show('Golf'), group, () => setGolfView('play'));
    }

    function promptScore(group) {
      if (!page.isConnected) return;
      const prompt = document.createElement('section');
      prompt.className = 'lg-score-surface golf-round-card golf-score-prompt';
      const heading = document.createElement('h3');
      heading.textContent = 'Keep score?';
      const start = document.createElement('button');
      start.type = 'button';
      start.className = 'lg-action lg-primary';
      start.textContent = 'Start scorecard';
      start.onclick = () => launchScoreSetup(group);
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'lg-action';
      skip.textContent = 'Skip';
      skip.onclick = () => prompt.remove();
      prompt.append(heading);
      if (group.hasGuests) {
        const reminder = document.createElement('p');
        reminder.className = 'golf-fee-note';
        reminder.textContent = guestFeeReminder;
        prompt.append(reminder);
      }
      const actions = document.createElement('div');
      actions.className = 'golf-round-actions';
      actions.append(start, skip);
      prompt.append(actions);
      content.prepend(prompt);
      start.focus({preventScroll:true});
      prompt.scrollIntoView({block:'nearest'});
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
