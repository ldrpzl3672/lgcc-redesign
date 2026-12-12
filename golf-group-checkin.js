import { travelModes } from './golf-operations.js';
import { approvedGolfGuests } from './native/golf-data.js';

const modes = { walking: 'Walking', club_cart: 'Club cart', personal_cart: 'My cart', share: 'Share cart' };
const playerKey = player => player.person_id || JSON.stringify([player.request_id, player.guest_name]);
export const guestFeeReminder = 'Stop at the Pro Shop to pay guest fees before teeing off.';

export function buildGroupSignIn(db, {host, staff, onDone, onGuestRegistration}) {
  const form = document.createElement('form');
  form.className = 'lg-score-surface golf-sign-in';
  form.innerHTML = '<div data-players></div><p class="golf-fee-note" data-fee hidden></p><p role="status"></p><button type="submit" class="lg-action lg-primary golf-ready">Ready to Play</button>';
  const roster = form.querySelector('[data-players]');
  const feedback = form.querySelector('[role=status]');
  const save = form.querySelector('[type=submit]');
  const fee = form.querySelector('[data-fee]');
  const slots = Array(5).fill(null);
  if (host) slots[0] = {person_id:host.id, name:host.name, travel:'walking'};
  let pickerIndex = null;
  let busy = false;

  function button(label, action, className) {
    const node = document.createElement('button');
    node.type = 'button';
    node.textContent = label;
    node.className = className;
    node.onclick = action;
    return node;
  }

  function choose(index, player) {
    slots[index] = {...player, travel:'walking'};
    pickerIndex = null;
    draw();
    roster.querySelectorAll('.golf-player-row')[index]?.querySelector('select')?.focus();
  }

  function picker(index) {
    const panel = document.createElement('div');
    panel.className = 'golf-player-picker';
    const label = document.createElement('label');
    label.textContent = 'Find a member';
    const search = document.createElement('input');
    search.type = 'search';
    search.autocomplete = 'off';
    search.maxLength = 80;
    label.append(search);
    const results = document.createElement('div');
    results.setAttribute('aria-live','polite');
    const guestResults = document.createElement('div');
    const guest = button('Add as guest', showGuests, 'golf-pick-action');
    const actions = document.createElement('div');
    actions.className = 'golf-picker-actions';
    if (index > 0 && slots[0]) actions.append(guest);
    actions.append(button('Cancel', () => {
      pickerIndex = null;
      draw();
      roster.querySelectorAll('.golf-player-row')[index]?.querySelector('button')?.focus();
    }, 'golf-pick-action'));
    panel.append(label,results,actions,guestResults);

    let lookup;
    search.oninput = () => {
      clearTimeout(lookup);
      results.replaceChildren();
      const term = search.value.trim();
      if (term.length < 2) return;
      lookup = setTimeout(async () => {
        const {data,error} = await db.rpc('find_golf_players',{p_search:term});
        if (!panel.isConnected || search.value.trim() !== term || busy) return;
        if (error) {
          results.textContent = 'Member search is unavailable.';
          return;
        }
        const available = data.filter(person => !slots.some(p => p?.person_id === person.id));
        if (!available.length) results.textContent = 'No available members match.';
        for (const person of available) {
          results.append(button(person.name, () => choose(index,{person_id:person.id,name:person.name}), 'golf-lookup-result'));
        }
      }, 250);
    };

    async function showGuests() {
      guest.disabled = true;
      guestResults.textContent = 'Loading approved guests…';
      try {
        const approvals = await approvedGolfGuests(db, slots[0].person_id);
        if (!panel.isConnected || busy) return;
        guestResults.replaceChildren();
        for (const approval of approvals) {
          for (const name of approval.group_guest_names ?? approval.guest_names) {
            const player = {name, guest_name:name, request_id:approval.id};
            if (slots.some(p => p && playerKey(p) === playerKey(player))) continue;
            guestResults.append(button(name, () => choose(index,player), 'golf-lookup-result'));
          }
        }
        if (!guestResults.children.length) {
          guestResults.textContent = 'No approved guests are available for this host today.';
          if (onGuestRegistration) guestResults.append(button('Guest registration',onGuestRegistration,'golf-pick-action'));
        }
      } catch {
        guestResults.textContent = 'Approved guests could not be loaded.';
        guest.disabled = false;
      }
    }
    return panel;
  }

  function draw() {
    roster.replaceChildren();
    for (const [index,player] of slots.entries()) {
      const row = document.createElement('div');
      row.className = 'golf-player-row';
      if (!player) {
        const text = index === 0 ? 'Select the group host' : 'Add player';
        const add = button(text, () => { pickerIndex = index; draw(); }, 'golf-add-player');
        add.setAttribute('aria-label',index === 0 ? text : 'Add player ' + (index + 1));
        add.setAttribute('aria-expanded',String(pickerIndex === index));
        add.disabled = index > 0 && !slots[0];
        row.append(add);
        if (pickerIndex === index) row.append(picker(index));
        roster.append(row);
        continue;
      }

      row.classList.add('golf-player-card');
      const heading = document.createElement('div');
      heading.className = 'golf-player-heading';
      const title = document.createElement('strong');
      title.textContent = player.name + (player.guest_name ? ' · Guest' : '');
      heading.append(title);
      if (index > 0 || staff) {
        const remove = button('', () => {
          slots[index] = null;
          if (index === 0) for (let i = 1; i < slots.length; i++) if (slots[i]?.guest_name) slots[i] = null;
          pickerIndex = null;
          draw();
        }, 'golf-remove-player');
        remove.setAttribute('aria-label', 'Remove ' + player.name);
        remove.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 7h16m-10 4v6m4-6v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>';
        heading.append(remove);
      }
      const travelLabel = document.createElement('label');
      travelLabel.className = 'golf-player-field';
      travelLabel.textContent = 'Travel';
      const travel = document.createElement('select');
      travel.setAttribute('aria-label',player.name + ' travel');
      for (const [value, label] of Object.entries(modes)) {
        if (value === 'share' && slots.filter(Boolean).length < 2) continue;
        travel.add(new Option(label,value));
      }
      if (![...travel.options].some(option => option.value === player.travel)) player.travel = 'walking';
      travel.value = player.travel;
      travel.onchange = () => {
        player.travel = travel.value;
        if (player.travel !== 'share') player.driver = '';
        syncDrivers();
      };
      travelLabel.append(travel);
      const driverField = document.createElement('label');
      driverField.className = 'golf-player-field';
      driverField.setAttribute('data-cart-driver','');
      driverField.hidden = true;
      row.append(heading,travelLabel,driverField);
      roster.append(row);
    }
    syncDrivers();
    fee.hidden = !slots.some(p => p?.guest_name);
    fee.textContent = fee.hidden ? '' : guestFeeReminder;
    save.disabled = !slots[0];
  }

  function syncDrivers() {
    for (const [index,row] of [...roster.children].entries()) {
      const field = row.querySelector('[data-cart-driver]');
      if (!field) continue;
      const player = slots[index];
      if (player.travel !== 'share') {
        field.hidden = true;
        field.replaceChildren();
        continue;
      }
      field.hidden = false;
      let driver = field.querySelector('select');
      if (!driver) {
        driver = document.createElement('select');
        driver.setAttribute('aria-label', player.name + ' cart driver');
        driver.onchange = () => { player.driver = driver.value; };
        field.textContent = 'Who’s driving?';
        field.append(driver);
      }
      driver.replaceChildren(new Option('Choose a cart driver',''));
      for (const candidate of slots.filter(p => p && ['club_cart','personal_cart'].includes(p.travel))) {
        driver.add(new Option(candidate.name + ' · ' + travelModes[candidate.travel],playerKey(candidate)));
      }
      driver.value = [...driver.options].some(option => option.value === player.driver) ? player.driver : '';
      player.driver = driver.value;
    }
  }

  form.onsubmit = async event => {
    event.preventDefault();
    if (busy || !slots[0]) return;
    const selected = slots.filter(Boolean);
    const players = selected.map(p => ({
      person_id:p.person_id, request_id:p.request_id, guest_name:p.guest_name, travel:p.travel,
      driver:p.travel === 'share' ? selected.findIndex(driver => playerKey(driver) === p.driver) + 1 : undefined,
    }));
    busy = true;
    const controls = [...form.elements].filter(control => !control.disabled);
    controls.forEach(control => { control.disabled = true; });
    feedback.textContent = 'Signing in players…';
    try {
      const {data,error} = await db.rpc('finish_golf_group_sign_in',{p_host:slots[0].person_id,p_players:players});
      if (error) throw error;
      await onDone({...data,hasGuests:selected.some(p => p.guest_name)});
    } catch(error) {
      feedback.textContent = error.message || 'Unable to finish sign-in.';
    } finally {
      busy = false;
      controls.forEach(control => { control.disabled = false; });
    }
  };
  draw();
  return form;
}
