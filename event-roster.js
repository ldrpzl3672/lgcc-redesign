const label = {registered:'Registered',waitlisted:'Waitlisted',pending:'Building team',cancelled:'Cancelled'};
const dateFormat = new Intl.DateTimeFormat('en-US',{dateStyle:'medium',timeStyle:'short',timeZone:'America/Chicago'});

function el(tag,text) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  return node;
}

export async function showEventRoster(db,event,openEditor,closeEditor) {
  const panel=el('section');
  panel.className='full-editor';
  panel.innerHTML='<button type="button" data-back>← Event editor</button><h3></h3><p data-date></p><p data-count></p><label>Find an entry<input type="search" data-search autocomplete="off"></label><button type="button" data-refresh>Refresh roster</button><p role="status"></p><div data-entries></div>';
  panel.querySelector('h3').textContent=event.name+' roster';
  const back=panel.querySelector('[data-back]');
  const refresh=panel.querySelector('[data-refresh]');
  const query=panel.querySelector('[data-search]');
  const status=panel.querySelector('[role=status]');
  const entries=panel.querySelector('[data-entries]');
  let roster;
  let busy=false;
  back.onclick=()=>closeEditor(panel);
  refresh.onclick=()=>load();
  query.oninput=render;
  openEditor(panel);
  await load();

  async function load() {
    if(busy) return;
    busy=true;
    lockButtons(true);
    try {
      const {data,error}=await db.rpc('staff_event_roster',{p_event:event.id});
      if(error) throw error;
      roster=data;
      status.textContent='';
      render();
    } catch(error) {status.textContent=error.message||'Unable to load the roster.';}
    finally {busy=false;lockButtons(false);}
  }

  function render() {
    if(!roster)return;
    const noun=roster.team_based?'teams':'entries';
    const ready=roster.entries.filter(entry=>entry.status==='registered');
    const waiting=roster.entries.filter(entry=>entry.status==='waitlisted');
    const checked=ready.flatMap(entry=>entry.players).filter(player=>player.checked_in).length;
    panel.querySelector('[data-date]').textContent=dateFormat.format(new Date(roster.start_date))+' CT';
    panel.querySelector('[data-count]').textContent=ready.length+' registered '+noun+' · '+waiting.length+' waitlisted · '+checked+' checked in';
    const term=query.value.trim().toLowerCase();
    const visible=roster.entries.filter(entry=>[entry.label,...entry.players.map(player=>player.name)].some(name=>name.toLowerCase().includes(term)));
    entries.replaceChildren();
    if(!visible.length) entries.append(el('p',term?'No matching entries.':'No registrations yet.'));
    const attendanceOpen=!['draft','cancelled','completed'].includes(roster.status);
    const cancellationOpen=Date.parse(roster.start_date)>Date.now()&&!['cancelled','completed'].includes(roster.status);
    for(const entry of visible){
      const row=el('article');
      row.className='board-post';
      row.append(el('strong',entry.label+' · '+label[entry.status]));
      if(entry.status==='registered'&&attendanceOpen){
        for(const player of entry.players){
          const line=el('div');
          line.className='roster-player';
          if(roster.team_based)line.append(el('span',player.name));
          if(player.checked_in)line.append(el('span','Checked in'));
          const control=button(player.checked_in?'Undo check-in':'Check in',()=>mutate('set_event_attendance',{
            p_event:event.id,p_person:player.id,p_checked:!player.checked_in
          }));
          control.setAttribute('aria-label',(player.checked_in?'Undo check-in for ':'Check in ')+player.name);
          line.append(control);
          row.append(line);
        }
      } else if(roster.team_based&&entry.players.length) row.append(el('p',entry.players.map(player=>player.name).join(', ')));
      if(cancellationOpen&&entry.status!=='cancelled'){
        const cancel=button(roster.team_based?'Cancel team entry':'Cancel entry',()=>confirmCancellation(row,entry,cancel));
        row.append(cancel);
      }
      entries.append(row);
    }
  }

  function confirmCancellation(row,entry,original) {
    original.hidden=true;
    const confirmation=el('div');
    confirmation.className='choices';
    confirmation.append(
      button('Confirm cancellation',()=>mutate('cancel_event_roster_entry',{p_event:event.id,p_entry:entry.id})),
      button('Keep entry',()=>{confirmation.remove();original.hidden=false;})
    );
    row.append(confirmation);
  }

  function button(text,action) {
    const control=el('button',text);
    control.type='button';
    control.onclick=action;
    return control;
  }

  function lockButtons(disabled) {
    for(const control of panel.querySelectorAll('button,[data-search]'))control.disabled=disabled;
  }

  async function mutate(name,args) {
    if(busy)return;
    busy=true;
    lockButtons(true);
    try {
      const {error}=await db.rpc(name,args);
      if(error)throw error;
    } catch(error) {
      status.textContent=error.message||'Unable to update the roster.';
      return;
    } finally {busy=false;lockButtons(false);}
    await load();
  }
}
