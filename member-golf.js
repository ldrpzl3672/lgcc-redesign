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
      const rows = result(await db.from('golf_guest_requests').select('play_date,guest_names,member_count,status,staff_note')
        .eq('host_id', person.id).order('created_at', { ascending: false }).limit(20));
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
        guests.textContent = row.guest_names.join(', ');
        entry.append(heading, guests);
        if (row.staff_note) {
          const note = document.createElement('p');
          note.textContent = row.staff_note;
          entry.append(note);
        }
        history.append(entry);
      }
      status.textContent = '';
      const form = content.querySelector('form');
      form.elements.date.min = form.elements.date.value = clubDate();
      submit(form, async () => {
        const names = form.elements.guests.value.split('\n').map(name => name.trim()).filter(Boolean);
        const memberCount = Number(form.elements.members.value);
        const total = memberCount + names.length;
        if (!names.length || total < 3 || total > 5 || names.some(name => name.length > 80)) {
          throw new Error('Enter at least one guest and 3–5 total players. Use up to 80 characters per guest name.');
        }
        result(await db.from('golf_guest_requests').insert({
          host_id: person.id, play_date: form.elements.date.value, guest_names: names, member_count: memberCount
        }));
      }, guests);
    }
  }
}
