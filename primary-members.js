import { parseCsvRows } from './csv-rows.js';
import { addMemberAccessFields, membershipLevel } from './member-access.js';

const columns = ['membership_number','first_name','last_name','email','cell_phone','membership_type'];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

export function parsePrimaryMembers(source) {
  const rows = parseCsvRows(source);
  const headers = rows.shift()?.map(header => header.toLowerCase()) ?? [];
  if (headers.length !== columns.length || columns.some(column => !headers.includes(column))) {
    throw new Error('Use the primary member CSV template headers.');
  }
  const numbers = new Set();
  const emails = new Set();
  const members = [];
  for (const [index, cells] of rows.entries()) {
    if (!cells.some(Boolean)) continue;
    if (cells.length !== headers.length) throw new Error('Check the columns on row ' + (index + 2) + '.');
    const row = Object.fromEntries(headers.map((key, i) => [key, cells[i]]));
    const { membership_number: number, email, first_name, last_name, cell_phone: phone } = row;
    const level = membershipLevel(row.membership_type);
    if (!number || !first_name || !last_name || !email) throw new Error('Enter a number, first name, last name and email on row ' + (index + 2) + '.');
    if (numbers.has(number.toLowerCase()) || emails.has(email.toLowerCase())) {
      throw new Error('A member number or email is repeated on row ' + (index + 2) + '.');
    }
    numbers.add(number.toLowerCase());
    emails.add(email.toLowerCase());
    members.push({ number, first_name, last_name, email, phone, level });
  }
  if (!members.length || members.length > 250) throw new Error('Use a CSV with 1–250 primary members.');
  return members;
}

export function openPrimaryMembers(db, openEditor, closeEditor, canManageAdmin, importMode, onSaved) {
  const page = element('section');
  page.className = 'full-editor';
  const back = element('button', '‹ Membership directory');
  back.type = 'button';
  back.onclick = () => closeEditor(page);
  const title = element('h3', importMode ? 'Import primary members' : 'Add primary member');
  const form = element('form');
  const status = element('p');
  status.setAttribute('role', 'status');
  const save = element('button', importMode ? 'Import members' : 'Create member');
  save.type = 'submit';
  const records = element('div');
  const setup = element('a','Open Member setup emails');
  setup.href = './admin?department=membership&view=setup-emails';
  setup.hidden = true;
  page.append(back,title,form,status,setup);
  let selections = [];

  if (importMode) {
    const template = element('a','Download CSV template');
    template.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(columns.join(',')+'\r\n');
    template.download = 'LGCC-primary-members.csv';
    const label = element('label','Member CSV');
    const file = element('input');
    file.type = 'file';
    file.accept = '.csv,text/csv';
    label.append(file);
    form.append(template,label,element('p','Keep member numbers as text to preserve leading zeros. Open a member’s row to review their access before importing.'),records);
    save.disabled = true;
    file.onchange = async () => {
      selections = [];
      records.replaceChildren();
      save.disabled = true;
      status.textContent = '';
      try {
        const source = file.files[0];
        if (!source) return;
        if (source.size > 256000) throw new Error('Use a CSV smaller than 256 KB.');
        const members = parsePrimaryMembers(await source.text());
        if (file.files[0] !== source) return;
        selections = members.map(member => {
          const details = element('details');
          details.className = 'board-post';
          details.append(element('summary',member.first_name+' '+member.last_name+' · #'+member.number),
            element('p', [member.email,member.phone].filter(Boolean).join(' · ')));
          records.append(details);
          const access = addMemberAccessFields(details,{level:member.level,canManageAdmin});
          return { member, access, details };
        });
        status.textContent = members.length + ' members ready for review.';
        save.disabled = false;
      } catch (error) { status.textContent = error.message; }
    };
  } else {
    form.innerHTML = '<label>First name<input name="first_name" maxlength="80" required></label><label>Last name<input name="last_name" maxlength="80" required></label><label>Member number<input name="number" maxlength="40" required></label><label>Email address<input name="email" type="email" maxlength="254" required></label><label>Cell phone<input name="phone" type="tel" maxlength="40"></label>';
    form.append(records);
    const access = addMemberAccessFields(records,{canManageAdmin});
    selections = [{access}];
  }

  form.append(save);
  form.onsubmit = async event => {
    event.preventDefault();
    const missing = selections.find(row => !row.access().level);
    if (!selections.length || missing) {
      if (missing?.details) {
        missing.details.open = true;
        missing.details.scrollIntoView({block:'nearest'});
      }
      status.textContent = 'Choose a membership type for each member.';
      return;
    }
    const rows = selections.map(row => {
      const { level,grant } = row.access();
      const person = row.member || Object.fromEntries(new FormData(form));
      return { ...person,level,permissions:grant };
    });
    save.disabled = back.disabled = true;
    const fileInput = form.querySelector('input[type="file"]');
    if (fileInput) fileInput.disabled = true;
    status.textContent = importMode ? 'Importing members…' : 'Creating member…';
    try {
      const { data,error } = importMode
        ? await db.rpc('import_primary_members',{p_members:rows})
        : await db.rpc('create_primary_member',{p_member:rows[0]});
      if (error) throw error;
      form.hidden = true;
      status.textContent = importMode ? data.length+' members added. Their usernames are ready for setup emails.'
        : 'Member created. Their username is '+data.username+'.';
      setup.hidden = false;
      back.onclick = onSaved;
    } catch (error) {
      status.textContent = error.message || 'Could not save the member records.';
      save.disabled = false;
      if (fileInput) fileInput.disabled = false;
    } finally { back.disabled = false; }
  };
  openEditor(page);
}
