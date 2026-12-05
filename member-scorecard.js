export const LGCC_PARS = Object.freeze([4,3,4,3,5,5,4,4,4,4,3,4,3,5,5,4,4,4]);

export function canSubmit(players) {
  const played = players[0].strokes.map(score => score !== null);
  return played.some(Boolean) && players.every(player => player.strokes.every((score,i) => (score !== null) === played[i]));
}

const make = (tag,text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
};

function action(text, onClick) {
  const button = make('button',text);
  button.type = 'button';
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
    const status = make('p');
    status.setAttribute('role','status');
    const content = make('div');
    panel.append(goBack,make('h2',title),status,content);
    openPage(panel);
    return {panel,goBack,status,content};
  }

  async function history(person, golf) {
    const {content,status} = page('Golf history', '← Golf', golf);
    content.append(action('New scorecard',() => setup(person,golf)));
    status.textContent = 'Loading…';
    try {
      const rows = result(await db.from('member_golf_scorecards').select('id,parent_id,holes,played_on,submitted')
        .eq('person_id',person.id).order('updated_at',{ascending:false}).limit(30));
      status.textContent = '';
      if (!rows.length) content.append(make('p','No scorecards yet.'));
      const list = make('div');
      list.className = 'lg-history';
      for (const row of rows) {
        const title = row.played_on + ' · ' + (row.parent_id ? 'Extra holes' : row.holes + ' holes') + ' · ' + (row.submitted ? 'Submitted' : 'Resume');
        list.append(action(title, async () => {
          status.textContent = 'Loading scorecard…';
          try {
            const card = result(await db.from('member_golf_scorecards').select('*').eq('id',row.id).single());
            if (card.submitted) review(person,golf,card);
            else play(person,golf,card);
          } catch (error) { status.textContent = error.message; }
        }));
      }
      content.append(list);
    } catch (error) { status.textContent = error.message; }
  }

  function setup(person,golf) {
    const {content,status,goBack} = page('New golf scorecard','← Golf',golf);
    const layout = make('label','Round length');
    const holes = make('select');
    holes.add(new Option('18 holes','18'));
    holes.add(new Option('9 holes','9'));
    layout.append(holes);
    content.append(layout,make('p',[person.first_name,person.last_name].filter(Boolean).join(' ')));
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
    content.append(names,add);
    let id;
    const start = action('Start scorecard', async () => {
      const players = [[person.first_name,person.last_name].filter(Boolean).join(' '), ...inputs.map(input => input.value)]
        .map(name => name.trim()).filter(Boolean);
      start.disabled = goBack.disabled = true;
      try {
        id ??= crypto.randomUUID();
        await startCard(person,golf,Number(holes.value),players,id);
      } catch (error) {
        status.textContent = error.message;
        start.disabled = goBack.disabled = false;
      }
    });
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
      const heading = make('h3','Hole ' + hole + ' · Par ' + par);
      const entry = make('div');
      for (const player of players) {
        const row = make('div');
        row.className = 'lg-score-entry';
        const stroke = player.strokes[hole-1];
        const change = value => {
          player.strokes[hole-1] = value;
          render();
        };
        const minus = action('−', () => change(Math.max(1,stroke-1)));
        const plus = action('+', () => change(Math.min(30,stroke+1)));
        const score = action(stroke ?? 'Set par', () => change(par));
        const clear = action('Clear', () => change(null));
        for (const [control,label] of [[minus,'Subtract stroke'],[plus,'Add stroke'],[score,'Set score to par'],[clear,'Clear score']]) {
          control.setAttribute('aria-label',label + ' for ' + player.name);
        }
        minus.disabled = stroke == null || stroke === 1;
        plus.disabled = stroke == null || stroke === 30;
        clear.disabled = stroke == null;
        row.append(make('strong',player.name),minus,score,plus,clear);
        entry.append(row);
      }
      const nav = make('div');
      nav.className = 'lg-score-nav';
      const previous = action('← Previous', () => move(hole-1));
      const next = action('Next →', () => move(hole+1));
      previous.disabled = hole === 1;
      next.disabled = hole === card.holes;
      nav.append(previous,next,action('Verify round', () => operation(async () => {
        await save(hole);
        review(person,golf,card);
      })));
      content.append(heading,entry,nav,scoreTable(players,card.holes));
    }

    function move(destination) {
      return operation(async () => {
        await save(destination);
        hole = destination;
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
    content.append(edit,submit);
  }

  async function update(card,players,hole,submitted) {
    const row = result(await db.from('member_golf_scorecards').update({
      players,current_hole:hole,submitted,revision:card.revision+1
    }).eq('id',card.id).eq('revision',card.revision).select('*').maybeSingle());
    if (!row) throw new Error('This scorecard changed on another device. Reopen it from Golf history.');
    return row;
  }

  return {history,setup};
}

function scoreTable(players,holes) {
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
      header.append(column);
    }
    const body = table.createTBody();
    row(body,'Par',segment,segment.reduce((sum,v)=>sum+v,0));
    for (const player of players) {
      const values = player.strokes.slice(offset,offset+9);
      row(body,player.name,values,total(values),segment);
    }
    const scroll = make('div');
    scroll.className = 'lg-score-scroll';
    scroll.append(table);
    group.append(scroll);
  }
  for (const player of players) group.append(make('p',player.name + ' · Total ' + total(player.strokes)));
  return group;
}

function total(scores) {
  return scores.some(score => score != null) ? scores.reduce((sum,score)=>sum+(score??0),0) : '—';
}

function row(body,label,values,sum,pars) {
  const line = body.insertRow();
  const name = make('th',label);
  name.scope = 'row';
  line.append(name);
  for (const [i,value] of values.entries()) {
    const cell = line.insertCell();
    const score = make('span',value ?? '—');
    if (pars && value != null) {
      const diff = value-pars[i];
      score.className = diff < -1 ? 'eagle' : diff === -1 ? 'birdie' : diff === 1 ? 'bogey' : diff > 1 ? 'double-bogey' : '';
    }
    cell.append(score);
  }
  line.insertCell().textContent = sum;
}
