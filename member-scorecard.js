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
    const {content,status} = page('Golf history', '← Golf', golf);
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
        list.append(line);
      }
      content.append(list);
    } catch (error) { status.textContent = error.message; }
  }

  function setup(person,golf,round,onStart=()=>{}) {
    const draftKey = round ? 'lgcc-score-setup:' + person.id + ':' + round.id : null;
    let draft;
    try { if (draftKey) draft = JSON.parse(sessionStorage.getItem(draftKey)); } catch {}
    function rememberSetup() {
      if (!draftKey) return;
      try {
        sessionStorage.setItem(draftKey, JSON.stringify({holes:Number(options.querySelector(':checked').value),players:[...names.querySelectorAll(':checked')].map(input=>input.value)}));
      } catch {}
    }
    const when = new Intl.DateTimeFormat('en-US',{
      timeZone:'America/Chicago', dateStyle:'medium', timeStyle:'short',
    }).format(new Date());
    const {panel,content,status,goBack} = page(when,'← Golf',golf);
    panel.classList.add('lg-score-setup');

    const lengthCard = make('fieldset');
    lengthCard.className = 'lg-score-surface lg-setup-length';
    lengthCard.append(make('legend','Round length'));
    const options = make('div');
    options.className = 'lg-round-length-options';
    for (const count of [9,18]) {
      const label = make('label');
      label.className = 'lg-selection-card';
      const radio = make('input');
      radio.type = 'radio';
      radio.name = 'round-length';
      radio.value = count;
      radio.checked = count === (draft?.holes === 9 ? 9 : 18);
      radio.onchange = rememberSetup;
      label.append(radio,make('span',count + ' holes'));
      options.append(label);
    }
    lengthCard.append(options);
    content.append(lengthCard);

    const setupCard = make('section');
    setupCard.className = 'lg-score-surface lg-setup-players';
    const group = make('p',[person.first_name,person.last_name].filter(Boolean).join(' '));
    group.className = 'lg-setup-player';
    setupCard.append(make('h3','Players'));
    if (!round) setupCard.append(group);
    content.append(setupCard);
    const names = make('div');
    names.className = 'lg-player-names';
    const inputs = [];
    const add = action('Add player', () => {
      const label = make('label','Player ' + (inputs.length + 2));
      const field = make('input');
      field.type = 'text';
      field.autocomplete = 'off';
      field.maxLength = 80;
      label.append(field);
      inputs.push(field);
      names.append(label);
      add.disabled = inputs.length >= 4;
    });
    setupCard.append(names);
    if (round) {
      for (const player of round.players) {
        const label = make('label');
        const check = make('input');
        check.type = 'checkbox';
        check.value = player.id;
        check.checked = Array.isArray(draft?.players) ? draft.players.includes(player.id) : true;
        check.onchange = rememberSetup;
        label.className = 'lg-selection-card';
        label.append(check, make('span',player.name));
        names.append(label);
      }
    } else setupCard.append(add);
    let id;
    const start = action('Start scorecard', async () => {
      const players = [[person.first_name,person.last_name].filter(Boolean).join(' '), ...inputs.map(input => input.value)]
        .map(name => name.trim()).filter(Boolean);
      start.disabled = goBack.disabled = true;
      try {
        const holes = Number(options.querySelector(':checked').value);
        id ??= crypto.randomUUID();
        if (round) {
          const selected = [...names.querySelectorAll(':checked')].map(input => input.value);
          if (!selected.length) throw new Error('Select at least one player to score.');
          const created = result(await db.rpc('start_group_golf_scorecard',{
            p_group: round.id, p_checkins: selected, p_holes: holes, p_card: id,
          }));
          const card = Array.isArray(created) ? created[0] : created;
          if (!card) throw new Error('Could not open the scorecard. Please try again.');
          if (draftKey) {try {sessionStorage.removeItem(draftKey);} catch {}}
          onStart();
          if (card.submitted) review(person,golf,card);
          else play(person,golf,card);
        } else {
          await startCard(person,golf,holes,players,id);
          onStart();
        }
      } catch (error) {
        status.textContent = error.message;
        start.disabled = goBack.disabled = false;
      }
    });
    start.classList.add('lg-primary');
    content.append(start);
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
