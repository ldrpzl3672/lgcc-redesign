import {parseCsvRows} from './csv-rows.js';

const rosterFields=['membership_number','first_name','last_name','membership_role'];
const menuFields=['name','category','price'];

export const parseRosterCsv=source=>parseRecords(source,rosterFields,['household_name','email']);
export const parseMenuCsv=source=>parseRecords(source,menuFields,['description']);

function parseRecords(source,required,optional) {
  const rows=parseCsvRows(source);
  const columns=[...required,...optional];
  const header=rows.shift()?.map(name=>name.toLowerCase())??[];
  if(new Set(header).size!==header.length||required.some(key=>!header.includes(key))||header.some(key=>!columns.includes(key))) {
    throw new Error('Use the template headers. Optional column: '+optional.join(', ')+'.');
  }
  const records=[];
  for(const [i,cells] of rows.entries()){
    if(!cells.some(Boolean))continue;
    if(cells.length!==header.length)throw new Error('CSV record '+(i+2)+' has the wrong number of columns.');
    records.push(Object.fromEntries(header.map((key,index)=>[key,cells[index]])));
  }
  if(records.length<1||records.length>250)throw new Error('Use a file with 1–250 entries.');
  return records;
}

export function openMembershipImport(db,openEditor,closeEditor,refresh) {
  return openImport(db,openEditor,closeEditor,refresh,{
    back:'‹ Membership',title:'Import membership roster',template:'LGCC-roster-template',
    explanation:'Upload a CSV with one person per row. Existing records are kept. To prepare setup emails afterward, include the primary member’s address in the optional email column and reuse this CSV in Member setup emails.',
    columns:[...rosterFields,'household_name','email'],parse:parseRosterCsv,rpc:'import_membership_roster',noun:'person',plural:'people',
    summary:row=>[row.first+' '+row.last,'Member #'+row.number+' · '+row.role],
    added:row=>row.household_action==='new'?'New household and person':'Add person'
  });
}

export function openMenuImport(db,openEditor,closeEditor,refresh) {
  return openImport(db,openEditor,closeEditor,refresh,{
    back:'‹ Menu Management',title:'Import restaurant menu',template:'LGCC-menu-template',
    explanation:'Use existing menu category names. Imported items stay unpublished until reviewed in Menu Management.',
    columns:[...menuFields,'description'],parse:parseMenuCsv,rpc:'import_restaurant_menu',noun:'item',plural:'items',
    summary:row=>[row.name,row.category+(row.price==null?'':' · $'+Number(row.price).toFixed(2))],
    added:()=>'Add unpublished item'
  });
}

function element(tag,text) {
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  return node;
}

function openImport(db,openEditor,closeEditor,refresh,config) {
  const panel=element('section');
  panel.className='full-editor';
  panel.innerHTML='<button type="button" data-back></button><h3></h3><p data-explanation></p><p><a data-template>Download CSV template</a></p><label>Choose CSV<input type="file" accept=".csv,text/csv" data-file></label><button type="button" data-preview disabled>Preview import</button><p role="status"></p><div data-plan></div><div data-actions></div>';
  const file=panel.querySelector('[data-file]');
  const preview=panel.querySelector('[data-preview]');
  const status=panel.querySelector('[role=status]');
  const results=panel.querySelector('[data-plan]');
  const actions=panel.querySelector('[data-actions]');
  const back=panel.querySelector('[data-back]');
  const template=panel.querySelector('[data-template]');
  back.textContent=config.back;
  panel.querySelector('h3').textContent=config.title;
  panel.querySelector('[data-explanation]').textContent=config.explanation;
  template.download=config.template+'.csv';
  template.href='data:text/csv;charset=utf-8,'+encodeURIComponent(config.columns.join(',')+'\r\n');
  let imported=false;
  back.onclick=()=>{closeEditor(panel);if(imported)refresh();};
  file.onchange=()=>{
    preview.disabled=!file.files.length;
    status.textContent='';
    results.replaceChildren();
    actions.replaceChildren();
  };
  preview.onclick=async()=>{
    results.replaceChildren();
    actions.replaceChildren();
    const source=file.files[0];
    if(!source)return;
    preview.disabled=file.disabled=true;
    try {
      if(source.size>256000)throw new Error('Use a CSV smaller than 256 KB.');
      const rows=config.parse(await source.text());
      await request(rows);
    } catch(error){status.textContent=error.message||'Unable to read the roster.';preview.disabled=!file.files.length;file.disabled=false;}
  };
  openEditor(panel);

  async function request(rows,expected=null) {
    preview.disabled=file.disabled=back.disabled=true;
    status.textContent=expected?'Importing…':'Checking roster…';
    try {
      const {data,error}=await db.rpc(config.rpc,{p_rows:rows,p_expected:expected});
      if(error)throw error;
      render(rows,data,expected!==null);
    } catch(error) {
      status.textContent=error.message||'Unable to process the roster.';
      if(expected)actions.replaceChildren();
    } finally {
      preview.disabled=!file.files.length;
      file.disabled=back.disabled=false;
    }
  }

  function render(rows,plan,applied) {
    const counts={add:0,keep:0,fix:0};
    for(const row of plan)counts[row.action]++;
    status.textContent=applied?counts.add+' '+(counts.add===1?config.noun:config.plural)+' added · '+counts.keep+' kept':
      counts.add+' to add · '+counts.keep+' already present · '+counts.fix+' to fix';
    results.replaceChildren();
    actions.replaceChildren();
    if(applied){imported=true;return;}
    for(const row of plan) {
      const card=element('article');
      card.className='board-post';
      const [name,details]=config.summary(row);
      card.append(element('strong','Record '+row.row+' · '+name),
        element('p',details+' · '+({add:config.added(row),keep:'Keep existing',fix:'Fix row'})[row.action]));
      if(row.detail)card.append(element('p',row.detail));
      results.append(card);
    }
    if(!counts.fix&&counts.add) {
      const apply=element('button','Import '+counts.add+' '+(counts.add===1?config.noun:config.plural));
      apply.type='button';
      apply.onclick=()=>{
        apply.disabled=true;
        request(rows,plan);
      };
      actions.append(apply);
    }
  }
}
