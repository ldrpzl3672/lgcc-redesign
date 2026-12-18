import { LGCC_PARS, canSubmit, prefillScoreHole, relativeToPar } from './native/golf-rules.js';

const make = (tag,text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
};

function action(text, onClick) {
  const button = make('button',text);
  button.type = 'button';
  button.className = 'lg-action';
  button.onclick = onClick;
  return button;
}

function result({data,error}) {
  if (error) throw error;
  return data;
}

export function createMemberScorecards(db, openPage, closePage) {
  function page(title, backLabel, back) {
    const panel = make('section');
    panel.className = 'member-account lg-scorecard';
    const goBack = action(backLabel, () => {
      closePage(panel);
      return back();
    });
    goBack.classList.add('lg-back');
    const hero = make('div');
    hero.className = 'lg-golf-hero';
    hero.append(goBack,make('h2',title));
    const status = make('p');
    status.setAttribute('role','status');
    const content = make('div');
    content.className = 'lg-score-content';
    panel.append(hero,status,content);
    openPage(panel);
    return {panel,goBack,status,content};
  }

  async function history(person, golf) {
    const {content,status} = page('Golf history', '← Home', golf);
    const create = action('New scorecard',() => setup(person,golf));
    create.classList.add('lg-primary');
    content.append(create);
    status.textContent = 'Loading…';
    try {
      const rows = result(await db.from('member_golf_scorecards').select('id,parent_id,holes,played_on,submitted')
        .eq('person_id',person.id).order('updated_at',{ascending:false}).limit(30));
      status.textContent = '';
      if (!rows.length) content.append(make('p','No scorecards yet.'));
      const list = make('div');
      list.className = 'lg-history';
      for (const row of rows) {
        const date = new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeZone:'America/Chicago'}).format(new Date(row.played_on + 'T18:00:00Z'));
        const line = action('', async () => {
          status.textContent = 'Loading scorecard…';
          try {
            const card = result(await db.from('member_golf_scorecards').select('*').eq('id',row.id).single());
            if (card.submitted) review(person,golf,card);
            else play(person,golf,card);
          } catch (error) { status.textContent = error.message; }
        });
        const label = make('span');
        label.append(make('strong',date),make('small',row.parent_id ? 'Extra holes' : row.holes + ' holes'));
        const chip = make('span',row.submitted ? 'View card ›' : 'Resume ›');
        chip.className = 'lg-history-chip';
        line.classList.add('lg-history-row');
        line.append(label,chip);
        const remove = action('Delete', async () => {
          const message = row.parent_id
            ? 'Permanently delete this extra-holes scorecard?'
            : 'Permanently delete this scorecard and any extra holes? Shared links will stop working.';
          if (!window.confirm(message)) return;
          remove.disabled = line.disabled = true;
          try {
            result(await db.rpc('delete_owned_golf_scorecard', {p_card:row.id}));
            await history(person,golf);
          } catch (error) {
            status.textContent = error.message || 'Could not delete the scorecard.';
            remove.disabled = line.disabled = false;
          }
        });
        remove.setAttribute('aria-label','Delete ' + (row.parent_id ? 'extra holes' : row.holes + '-hole scorecard') + ' from ' + date);
        const entry = make('div');
        entry.className = 'lg-history-entry';
        entry.append(line,remove);
        list.append(entry);
      }
      content.append(list);
    } catch (error) { status.textContent = error.message; }
  }

  async function setup(person,golf) {
    const {panel,content,status,goBack} = page('Play / Keep Score','← Home',golf);
    panel.classList.add('lg-score-setup');
    content.append(make('p','Sign in on the paper sheet before playing. Choose who you want to score below.'));

    const length = make('fieldset');
    length.className = 'lg-score-surface lg-setup-length';
    length.append(make('legend','Round length'));
    const options = make('div');
    options.className = 'lg-round-length-options';
    for (const count of [9,18]) {
      const label = make('label');
      label.className = 'lg-selection-card';
      const radio = make('input');
      radio.type = 'radio';
      radio.name = 'round-length';
      radio.value = count;
      radio.checked = count === 18;
      label.append(radio,make('span',count + ' holes'));
      options.append(label);
    }
    length.append(options);
    content.append(length);

    const ownName = [person.first_name,person.last_name].filter(Boolean).join(' ');
    const selected = new Map([[person.id, ownName]]);
    const cards = [];
    const roster = make('section');
    roster.className = 'lg-score-surface lg-setup-players';
    const selection = make('p');
    selection.setAttribute('aria-live','polite');
    const groups = make('div');
    groups.className = 'lg-player-names';
    const own = playerCard({id:person.id,name:ownName},ownName + ' (you)');
    const guestCard = make('details');
    guestCard.className = 'lg-roster-letter';
    const guestBody = make('div');
    const guests = make('form');
    guests.className = 'lg-player-names';
    const nameLabel = make('label','Guest name');
    const guestName = make('input');
    guestName.type = 'text';
    guestName.maxLength = 80;
    guestName.autocomplete = 'off';
    nameLabel.append(guestName);
    const addGuest = action('Add guest to scorecard', () => guests.requestSubmit());
    const selectedCards = make('div');
    selectedCards.className = 'lg-player-names lg-selected-players';
    guests.append(make('p','Guests register and pay at the Pro Shop.'),nameLabel,addGuest);
    guests.onsubmit = event => {
      event.preventDefault();
      saveGuest();
    };
    guestBody.append(guests);
    guestCard.append(make('summary','Add Guest'),guestBody);
    const memberCard = make('details');
    memberCard.className = 'lg-roster-letter';
    memberCard.append(make('summary','Add Member'),groups);
    roster.append(make('h3','Players'),own,selectedCards,guestCard,memberCard,selection);
    content.append(roster);

    function saveGuest() {
      const name = guestName.value.trim();
      if (!name) {
        guestName.focus();
        return false;
      }
      if (selected.size >= 5) {
        status.textContent = 'Remove a player before adding another guest.';
        return false;
      }
      selected.set(Symbol(name), name);
      guestName.value = '';
      guestCard.open = false;
      status.textContent = '';
      updateSelection();
      return true;
    }

    let id;
    const start = action('Start scorecard', async () => {
      if (start.disabled || (selected.size < 5 && guestName.value.trim() && !saveGuest()) || !selected.size) return;
      start.disabled = goBack.disabled = historyButton.disabled = true;
      updateSelection();
      for (const {check} of cards) check.disabled = true;
      for (const radio of options.querySelectorAll('input')) radio.disabled = true;
      try {
        const holes = Number(options.querySelector(':checked').value);
        id ??= crypto.randomUUID();
        await startCard(person,golf,holes,[...selected.values()],id);
      } catch (error) {
        status.textContent = error.message || 'Could not start the scorecard.';
        goBack.disabled = historyButton.disabled = false;
        for (const radio of options.querySelectorAll('input')) radio.disabled = false;
        updateSelection();
      }
    });
    start.classList.add('lg-primary');
    const historyButton = action('Scorecards & Golf History →', () => history(person,golf));
    guestName.oninput = updateSelection;
    content.append(start,historyButton);
    updateSelection();

    function playerCard(player,labelText) {
      const label = make('label');
      const check = make('input');
      check.type = 'checkbox';
      check.checked = selected.has(player.id);
      check.onchange = () => {
        if (check.checked && selected.size < 5) selected.set(player.id,player.name);
        else if (!check.checked) selected.delete(player.id);
        updateSelection();
      };
      cards.push({check,id:player.id});
      label.className = 'lg-selection-card';
      label.append(check,make('span',labelText));
      return label;
    }

    function updateSelection() {
      const locked = goBack.disabled;
      const full = selected.size >= 5;
      start.disabled = locked || (!selected.size && !guestName.value.trim());
      guestName.disabled = locked || full;
      addGuest.disabled = locked || full;
      for (const {check,id} of cards) {
        check.checked = selected.has(id);
        check.disabled = locked || (full && !check.checked);
      }
      selectedCards.replaceChildren();
      for (const [id,name] of selected) {
        if (id === person.id) continue;
        const type = typeof id === 'symbol' ? 'Guest' : 'Member';
        const row = make('div');
        row.className = 'lg-selected-player';
        const label = make('div');
        label.append(make('strong',name),make('small',type));
        const remove = action('Remove', () => {
          selected.delete(id);
          status.textContent = '';
          updateSelection();
        });
        remove.disabled = locked;
        remove.setAttribute('aria-label','Remove ' + name);
        row.append(label,remove);
        selectedCards.append(row);
      }
      selection.textContent = selected.size + ' of 5 selected' +
        (full ? ' · Remove a player to add someone else.' : '');
    }

    groups.textContent = 'Loading players…';
    try {
      const members = result(await db.rpc('scorecard_player_roster'));
      if (!panel.isConnected) return;
      const letters = new Map();
      for (const player of members || []) {
        if (player.id === person.id) continue;
        const initial = player.last_name?.trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').charAt(0).toUpperCase();
        const letter = /^[A-Z]$/.test(initial) ? initial : 'Other';
        if (!letters.has(letter)) letters.set(letter,[]);
        letters.get(letter).push(player);
      }
      groups.replaceChildren();
      for (const letter of [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ','Other']) {
        const players = letters.get(letter);
        if (!players) continue;
        const disclosure = make('details');
        disclosure.className = 'lg-roster-letter';
        const list = make('div');
        for (const player of players) list.append(playerCard(player,player.name));
        disclosure.append(make('summary',letter + ' (' + players.length + ')'),list);
        groups.append(disclosure);
      }
      if (!letters.size) groups.textContent = 'No other players found.';
      updateSelection();
    } catch {
      if (panel.isConnected) groups.textContent = 'Could not load other players. Reopen this page to try again.';
    }
  }

  async function startCard(person,golf,holes,names,id,parentId=null) {
    const players = names.map(name => ({name,strokes:Array(holes).fill(null)}));
    const created = await db.from('member_golf_scorecards').insert({id,person_id:person.id,holes,players,parent_id:parentId}).select('*').single();
    let card;
    if (created.error?.code === '23505') {
      const existing = db.from('member_golf_scorecards').select('*');
      card = result(await (parentId ? existing.eq('parent_id',parentId) : existing.eq('id',id)).single());
    } else card = result(created);
    if (card.submitted) review(person,golf,card);
    else play(person,golf,card);
  }

  function play(person,golf,initialCard) {
    let card = initialCard;
    let hole = card.current_hole;
    let players = structuredClone(card.players);
    players = prefillScoreHole(players,hole);
    const {panel,content,status,goBack} = page('Golf scorecard','← Golf history', () => history(person,golf));
    const discard = action('Exit without saving', () => history(person,golf));
    discard.hidden = true;
    panel.append(discard);
    goBack.onclick = () => operation(async () => {
      await save(hole);
      history(person,golf);
    });

    function render() {
      content.replaceChildren();
      const par = LGCC_PARS[hole-1];
      const heading = make('div');
      heading.className = 'lg-hole-heading';
      const left = action('‹', () => move(hole-1));
      const right = action('›', () => move(hole+1));
      left.setAttribute('aria-label','Previous hole');
      right.setAttribute('aria-label','Next hole');
      left.disabled = hole === 1;
      right.disabled = hole === card.holes;
      const holeLabel = make('div');
      const parLabel = make('span','Par ' + par);
      parLabel.className = 'lg-par';
      holeLabel.append(make('h3','Hole ' + hole),parLabel);
      heading.append(left,holeLabel,right);

      const entry = make('section');
      entry.className = 'lg-score-surface lg-entry-surface';
      const grid = make('div');
      const refreshGrid = () => {
        const positions = [...grid.querySelectorAll('.lg-score-scroll')].map(node => node.scrollLeft);
        grid.replaceChildren(scoreTable(players,card.holes,hole));
        grid.querySelectorAll('.lg-score-scroll').forEach((node,i) => {
          if (positions[i] != null) node.scrollLeft = positions[i];
          else if (hole > i*9 && hole <= (i+1)*9) {
            const active = node.querySelector('.lg-current-hole');
            if (active) node.scrollLeft = Math.max(0,active.offsetLeft - node.clientWidth/2);
          }
        });
      };
      for (const player of players) {
        const row = make('div');
        row.className = 'lg-score-entry';
        const change = value => {
          player.strokes[hole-1] = value;
          refreshRow();
          refreshGrid();
        };
        const minus = action('−', () => change(Math.max(1,(player.strokes[hole-1] ?? par)-1)));
        const plus = action('+', () => change(Math.min(30,(player.strokes[hole-1] ?? par)+1)));
        const score = make('output');
        score.setAttribute('aria-label','Score for ' + player.name);
        score.classList.add('lg-score-value');
        const clear = action('×', () => change(null));
        clear.classList.add('lg-score-clear');
        for (const [control,label] of [[minus,'Subtract stroke'],[plus,'Add stroke'],[clear,'Clear score']]) {
          control.setAttribute('aria-label',label + ' for ' + player.name);
        }
        function refreshRow() {
          const stroke = player.strokes[hole-1];
          score.textContent = stroke ?? '—';
          score.classList.toggle('lg-score-entered',stroke != null);
          minus.disabled = stroke === 1;
          plus.disabled = stroke === 30;
          clear.disabled = stroke == null;
        }
        refreshRow();
        row.append(make('strong',player.name),minus,score,plus,clear);
        entry.append(row);
      }
      const verify = action('Verify round', () => operation(async () => {
        await save(hole);
        review(person,golf,card);
      }));
      verify.classList.add('lg-primary');
      content.append(heading,entry,verify,grid);
      refreshGrid();
    }

    function move(destination) {
      return operation(async () => {
        await save(destination);
        hole = destination;
        players = prefillScoreHole(players,hole);
        render();
      });
    }

    async function save(destination) {
      card = await update(card,players,destination,false);
      players = structuredClone(card.players);
    }

    async function operation(work) {
      const controls = [...panel.querySelectorAll('button:not(:disabled)')];
      controls.forEach(button => { button.disabled = true; });
      status.textContent = 'Saving…';
      try {
        await work();
        status.textContent = '';
      } catch (error) {
        status.textContent = error.message;
        discard.hidden = false;
      }
      finally { controls.forEach(button => { button.disabled = false; }); }
    }

    render();
  }

  function review(person,golf,card) {
    const {content,status,goBack} = page(card.submitted ? 'Completed scorecard' : 'Verify round','← Golf history', () => history(person,golf));
    if (card.parent_id) content.append(make('p','Extra holes'));
    content.append(scoreTable(card.players,card.holes));
    const played = card.players[0].strokes.filter(score => score != null).length;
    content.append(make('p',played + ' of ' + card.holes + ' holes scored'));
    if (card.submitted) {
      const nextId = crypto.randomUUID();
      const continueButton = action('Continue playing', async () => {
        continueButton.disabled = goBack.disabled = true;
        try { await startCard(person,golf,9,card.players.map(player => player.name),nextId,card.id); }
        catch (error) {
          status.textContent = error.message;
          continueButton.disabled = goBack.disabled = false;
        }
      });
      continueButton.classList.add('lg-primary');
      content.append(continueButton);
      return;
    }
    const edit = action('Edit scores', () => play(person,golf,card));
    const submit = action('Submit scorecard', async () => {
      submit.disabled = edit.disabled = goBack.disabled = true;
      try { review(person,golf,await update(card,card.players,card.current_hole,true)); }
      catch (error) {
        status.textContent = error.message;
        submit.disabled = edit.disabled = goBack.disabled = false;
      }
    });
    submit.disabled = !canSubmit(card.players);
    if (submit.disabled) content.append(make('p','Enter a score for every player on each hole you played before submitting.'));
    else if (played < card.holes) content.append(make('p','Submitting will finish this card with the holes shown above.'));
    const actions = make('div');
    actions.className = 'lg-review-actions';
    submit.classList.add('lg-primary');
    actions.append(edit,submit);
    content.append(actions);
  }

  async function update(card,players,hole,submitted) {
    const row = result(await db.from('member_golf_scorecards').update({
      players,current_hole:hole,submitted,revision:card.revision+1
    }).eq('id',card.id).eq('revision',card.revision).select('*').maybeSingle());
    if (!row) throw new Error('This scorecard changed on another device. Reopen it from Golf history.');
    return row;
  }

  async function sharedScore(id, back) {
    const {content,status} = page('Your shared scorecard','← Notifications',back);
    const display = make('div');
    const refresh = action('Refresh scores', load);
    content.append(display,refresh);
    await load();

    async function load() {
      refresh.disabled = true;
      status.textContent = 'Loading scores…';
      try {
        const score = result(await db.rpc('read_shared_golf_score',{p_card:id}));
        if (!score) throw new Error('This scorecard is unavailable for your account.');
        status.textContent = score.submitted ? 'Completed round' : 'Round in progress';
        display.replaceChildren(scoreTable([score.player],score.holes));
      } catch (error) {
        status.textContent = error.message;
      } finally {
        refresh.disabled = false;
      }
    }
  }

  return {history,setup,sharedScore};
}

function scoreTable(players,holes,currentHole=null) {
  const group = make('div');
  group.className = 'lg-score-tables';
  for (let offset=0;offset<holes;offset+=9) {
    const table = make('table');
    const segment = LGCC_PARS.slice(offset,offset+9);
    const segmentName = offset ? 'IN' : 'OUT';
    table.append(make('caption',segmentName));
    const header = table.createTHead().insertRow();
    for (const label of ['Hole',...segment.map((_,i)=>offset+i+1),segmentName]) {
      const column = make('th',label);
      column.scope = 'col';
      if (label===currentHole) column.className = 'lg-current-hole';
      header.append(column);
    }
    const body = table.createTBody();
    const highlight = currentHole == null ? -1 : currentHole-offset-1;
    row(body,'Par',segment,segment.reduce((sum,v)=>sum+v,0),null,highlight);
    for (const player of players) {
      const values = player.strokes.slice(offset,offset+9);
      row(body,player.name,values,total(values),segment,highlight);
    }
    const scroll = make('div');
    scroll.className = 'lg-score-scroll';
    scroll.append(table);
    group.append(scroll);
  }
  const totals = make('div');
  totals.className = 'lg-totals';
  for (const player of players) {
    const line = make('div');
    const versusPar = relativeToPar(player.strokes);
    line.append(make('strong',player.name),make('span','Total ' + total(player.strokes) + (versusPar ? ' · ' + versusPar : '')));
    totals.append(line);
  }
  group.append(totals);
  return group;
}

function total(scores) {
  return scores.some(score => score != null) ? scores.reduce((sum,score)=>sum+(score??0),0) : '—';
}

function row(body,label,values,sum,pars,highlight) {
  const line = body.insertRow();
  const name = make('th',label);
  name.scope = 'row';
  line.append(name);
  for (const [i,value] of values.entries()) {
    const cell = line.insertCell();
    if (i===highlight) cell.className = 'lg-current-hole';
    const score = make('span',value ?? '—');
    if (pars && value != null) {
      const diff = value-pars[i];
      score.className = diff < -1 ? 'eagle' : diff === -1 ? 'birdie' : diff === 1 ? 'bogey' : diff > 1 ? 'double-bogey' : '';
    }
    cell.append(score);
  }
  line.insertCell().textContent = sum;
}
