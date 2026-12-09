import { travelModes } from './golf-operations.js';
import { approvedGolfGuests } from './native/golf-data.js';

const modes = {...travelModes, share: 'Ride with another player'};
const key = p => p.person_id || JSON.stringify([p.request_id, p.guest_name]);

export function buildGroupSignIn(db, {host, staff, onDone}) {
  const form = document.createElement('form');
  form.className = 'lg-score-surface';
  form.innerHTML = '<label>Find a member<input type="search" autocomplete="off" maxlength="80"></label><div data-results></div><div data-guests></div><h3>Players and carts</h3><div data-players></div><p role="status"></p><button type="submit">Finish Golf Sign-In</button>';
  const search = form.querySelector('input');
  const matches = form.querySelector('[data-results]');
  const guestBox = form.querySelector('[data-guests]');
  const roster = form.querySelector('[data-players]');
  const feedback = form.querySelector('[role=status]');
  const save = form.querySelector('[type=submit]');
  const selected = host ? [{person_id:host.id, name:host.name, travel:'walking'}] : [];
  let guests = [];
  let lookup;
  let pending = false;

  function addButton(parent, label, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'lg-action';
    button.textContent = label;
    button.onclick = action;
    parent.append(button);
  }

  async function refreshGuests() {
    const id = selected[0]?.person_id;
    guests = [];
    draw();
    if (!id) return;
    try {
      const approvals = await approvedGolfGuests(db,id);
      if (selected[0]?.person_id !== id || pending) return;
      guests = approvals.flatMap(approval => (approval.group_guest_names ?? approval.guest_names).map(name => ({
        name, guest_name:name, request_id:approval.id, travel:'walking',
      })));
      draw();
    } catch {
      feedback.textContent = 'Approved guests could not be loaded.';
    }
  }

  function draw() {
    guestBox.replaceChildren();
    roster.replaceChildren();
    for (const guest of guests) {
      if (selected.length >= 5 || selected.some(player=>key(player)===key(guest))) continue;
      addButton(guestBox,'Add approved guest: '+guest.name,()=>{selected.push(guest); draw();});
    }
    for (const [index,player] of selected.entries()) {
      const row = document.createElement('fieldset');
      const title = document.createElement('legend');
      title.textContent = player.name + (player.guest_name ? ' · Guest' : index===0 ? ' · Host' : '');
      const travel = document.createElement('select');
      travel.setAttribute('aria-label',player.name+' travel');
      for (const [value,label] of Object.entries(modes)) {
        if (index===0 && value==='share' && selected.length===1) continue;
        travel.add(new Option(label,value));
      }
      travel.value=player.travel;
      travel.onchange=()=>{player.travel=travel.value;draw();};
      row.append(title,travel);
      if (player.travel==='share') {
        const driver=document.createElement('select');
        driver.setAttribute('aria-label',player.name+' cart driver');
        driver.add(new Option('Choose a cart driver',''));
        for (const candidate of selected.filter(p=>p.travel==='club_cart'||p.travel==='personal_cart')) {
          driver.add(new Option(candidate.name,key(candidate)));
        }
        driver.value=player.driver || '';
        driver.onchange=()=>{player.driver=driver.value;};
        row.append(driver);
      }
      if (index>0 || staff) addButton(row,'Remove',()=>{
        selected.splice(index,1);
        if (index===0) {
          // Guest approvals belong to the selected host.
          for (let i=selected.length-1;i>=0;i--) if (selected[i].guest_name) selected.splice(i,1);
          refreshGuests();
        } else draw();
      });
      roster.append(row);
    }
    save.disabled=!selected.length;
    search.disabled=selected.length>=5;
    if (search.disabled) matches.replaceChildren();
  }

  search.oninput=()=>{
    clearTimeout(lookup);
    matches.replaceChildren();
    const term=search.value.trim();
    if (term.length<2) return;
    lookup=setTimeout(async()=>{
      const {data,error}=await db.rpc('find_golf_players',{p_search:term});
      if (pending || search.value.trim()!==term || selected.length>=5) return;
      if (error) { feedback.textContent='Member search is unavailable.'; return; }
      const available=data.filter(p=>!selected.some(player=>player.person_id===p.id));
      if (!available.length) matches.textContent='No available members match.';
      for (const person of available) addButton(matches,'Add '+person.name,()=>{
        const first=!selected.length;
        selected.push({person_id:person.id,name:person.name,travel:'walking'});
        search.value='';
        matches.replaceChildren();
        if (first) refreshGuests();
        else draw();
      });
    },250);
  };

  form.onsubmit=async event=>{
    event.preventDefault();
    if (pending || !selected.length) return;
    pending=true;
    const controls=[...form.elements].filter(control=>!control.disabled);
    controls.forEach(control=>control.disabled=true);
    feedback.textContent='Signing in players…';
    const players=selected.map(p=>({
      person_id:p.person_id, request_id:p.request_id, guest_name:p.guest_name, travel:p.travel,
      driver:p.travel==='share' ? selected.findIndex(driver=>key(driver)===p.driver)+1 : undefined,
    }));
    try {
      const {data,error}=await db.rpc('finish_golf_group_sign_in',{p_host:selected[0].person_id,p_players:players});
      if (error) throw error;
      await onDone(data);
    } catch(error) {
      feedback.textContent=error.message || 'Unable to finish sign-in.';
    } finally {
      pending=false;
      controls.forEach(control=>control.disabled=false);
    }
  };
  refreshGuests();
  return form;
}
