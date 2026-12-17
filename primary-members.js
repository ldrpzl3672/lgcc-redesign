import { parseCsvRows } from './csv-rows.js';
import { addMemberAccessFields, membershipLevel } from './member-access.js';

const columns = ['membership_number','first_name','last_name','email','cell_phone'];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

const headings = {
  membership_number: ['membernumber','membershipnumber','memberno','membershipno','memberid','membershipid','accountnumber','accountno'],
  first_name: ['firstname','givenname'],
  last_name: ['lastname','surname','familyname'],
  full_name: ['name','membername','fullname','primarymember','primarymembername','memberfullname','customer','customername','displayname'],
  email: ['email','emailaddress','memberemail','primaryemail'],
  cell_phone: ['phone','phonenumber','cell','cellphone','cellphonenumber','mobile','mobilephone','mobilephonenumber','telephone','mainphone','primaryphone'],
  membership_type: ['membershiptype','membershiplevel','membertype','membership']
};

const maxImportRows = 500;
let excelLibrary;

function formatMemberNumber(number) {
  return /^[0-9]{1,3}$/.test(number) ? number.padStart(4,'0') : number;
}

function getExcelLibrary() {
  excelLibrary ??= new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.mini.min.js';
    script.integrity = 'sha384-NG/W3xvO3ynQEcDQYIOcZTXRtwUs83cLv1FIl9PuqWPDuNhsMRF6wutlNLFwlb71';
    script.crossOrigin = 'anonymous';
    script.onload = () => window.XLSX ? resolve(window.XLSX) : reject(new Error('Excel support could not load. Try a CSV file.'));
    script.onerror = () => {
      script.remove();
      reject(new Error('Excel support could not load. Try again or use a CSV file.'));
    };
    document.head.append(script);
  }).catch(error => {
    excelLibrary = null;
    throw error;
  });
  return excelLibrary;
}

export async function readPrimaryMemberFile(file) {
  if (/\.csv$/i.test(file.name)) return parsePrimaryMembers(await file.text());
  if (!/\.xlsx$/i.test(file.name)) throw new Error('Choose an Excel (.xlsx) or CSV file.');
  const xlsx = await getExcelLibrary();
  const workbook = xlsx.read(await file.arrayBuffer(), { sheetRows: maxImportRows + 2, sheets: 0 });
  const sheet = workbook.Sheets[workbook.SheetNames[0]];
  if (!sheet) throw new Error('The Excel file has no worksheet to import.');
  // Read formatted text so Excel's zero-padded member numbers stay intact.
  const rows = xlsx.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false, blankrows: true });
  return parsePrimaryMemberRows(rows);
}

function splitName(value) {
  const name = value.trim().replace(/\s+/g, ' ');
  const comma = name.indexOf(',');
  if (comma >= 0) return [name.slice(comma + 1).trim(), name.slice(0, comma).trim()];
  const splitAt = name.lastIndexOf(' ');
  return splitAt < 0 ? [name, ''] : [name.slice(0, splitAt), name.slice(splitAt + 1)];
}

export function parsePrimaryMembers(source) {
  return parsePrimaryMemberRows(parseCsvRows(source));
}

export function parsePrimaryMemberRows(rows) {
  const [headers = [], ...dataRows] = rows;
  const labels = headers.map(value => String(value ?? '').toLowerCase().replace(/#/g, 'number').replace(/[^a-z0-9]/g, ''));
  const indexes = Object.fromEntries(Object.entries(headings).map(([key, aliases]) => [
    key, labels.findIndex(label => aliases.includes(label))
  ]));
  if (indexes.membership_number < 0 || indexes.email < 0
      || (indexes.full_name < 0 && (indexes.first_name < 0 || indexes.last_name < 0))) {
    throw new Error('The first row needs Member Number, Email, and Member Name (or First Name and Last Name) columns.');
  }
  const members = [];
  for (const [index, cells] of dataRows.entries()) {
    if (!cells.some(cell => String(cell ?? '').trim())) continue;
    const get = key => String(cells[indexes[key]] ?? '').trim();
    const [given, family] = splitName(get('full_name'));
    members.push({
      number: formatMemberNumber(get('membership_number')),
      first_name: get('first_name') || given,
      last_name: get('last_name') || family,
      email: get('email'),
      phone: get('cell_phone'),
      level: membershipLevel(get('membership_type')),
      sourceRow: index + 2
    });
  }
  if (!members.length || members.length > maxImportRows) {
    throw new Error('Use a roster with 1–' + maxImportRows + ' primary members.');
  }
  return members;
}

async function existingMemberNumbers(db) {
  const numbers = new Set();
  const pageSize = 500;
  for (let start = 0; ; start += pageSize) {
    const { data, error } = await db.from('memberships').select('membership_number').is('removed_at',null)
      .order('id').range(start, start + pageSize - 1);
    if (error) throw error;
    for (const row of data) numbers.add(row.membership_number.toLowerCase());
    if (data.length < pageSize) return numbers;
  }
}

function validRosterMember(member) {
  return member.number.length > 0 && member.number.length <= 40
    && member.first_name.length > 0 && member.first_name.length <= 80
    && member.last_name.length > 0 && member.last_name.length <= 80
    && member.email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(member.email)
    && member.phone.length <= 40;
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
  page.classList.toggle('primary-import', importMode);
  const setup = element('a','Open Member setup emails');
  setup.href = './admin?department=membership&view=setup-emails';
  setup.hidden = true;
  page.append(back,title,form,status,setup);
  let selections = [];

  if (importMode) {
    const template = element('a','Download CSV template');
    template.href = 'data:text/csv;charset=utf-8,' + encodeURIComponent(columns.join(',')+'\r\n');
    template.download = 'LGCC-primary-members.csv';
    const label = element('label','Club roster file');
    const file = element('input');
    file.type = 'file';
    file.accept = '.xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv';
    label.append(file);
    const review = element('div');
    review.hidden = true;
    review.className = 'primary-import-review';
    const tools = element('div');
    tools.className = 'primary-import-tools';
    tools.innerHTML = '<label>Find a member<input type="search" data-find-member placeholder="Name or member number"></label><label class="closed-toggle"><input type="checkbox" data-missing-level> Needs membership type</label>';
    const fillFull = element('button','Set blank membership types to Full');
    fillFull.type = 'button';
    fillFull.disabled = true;
    tools.append(fillFull);
    const progress = element('p');
    progress.setAttribute('role','status');
    const skipped = element('details');
    skipped.hidden = true;
    const empty = element('p','No members match this filter.');
    empty.hidden = true;
    review.append(tools,progress,skipped,records,empty);
    form.append(label,element('p','Choose an Excel (.xlsx) or CSV file. Excel imports the first worksheet. Keep member numbers as text and check names that were split into two fields. Membership type is optional in the file.'),template,review);
    const find = tools.querySelector('[data-find-member]');
    const onlyMissing = tools.querySelector('[data-missing-level]');
    const numberCounts = new Map();
    const emailCounts = new Map();
    let existing = new Set();

    function updateReview() {
      const query = find.value.toLowerCase().trim();
      let ready = 0;
      let blank = 0;
      let visible = 0;
      numberCounts.clear();
      emailCounts.clear();
      for (const row of selections) {
        for (const [value, counts] of [[row.member.number,numberCounts],[row.member.email,emailCounts]]) {
          const key = value.toLowerCase();
          if (key) counts.set(key,(counts.get(key) || 0)+1);
        }
      }
      for (const {member,access,details,summary} of selections) {
        const level = access().level;
        if (!level) blank++;
        const duplicate = numberCounts.get(member.number.toLowerCase()) > 1 || emailCounts.get(member.email.toLowerCase()) > 1;
        const alreadyExists = existing.has(member.number.toLowerCase());
        const valid = validRosterMember(member) && !duplicate && !alreadyExists;
        if (level && valid) ready++;
        const identity = [member.first_name,member.last_name,member.number && '#' + member.number].filter(Boolean).join(' ');
        const label = !valid ? (alreadyExists ? 'Already in directory' : duplicate ? 'Check duplicate' : 'Check member details')
          : level ? level[0].toUpperCase()+level.slice(1) : 'Choose membership type';
        summary.textContent = (identity || 'Spreadsheet row ' + member.sourceRow) + ' · ' + label;
        details.hidden = (Boolean(query) && !identity.toLowerCase().includes(query)) || (onlyMissing.checked && Boolean(level));
        if (!details.hidden) visible++;
      }
      progress.textContent = ready + ' of ' + selections.length + ' new members ready to import.';
      empty.hidden = visible > 0 || selections.length === 0;
      save.disabled = !selections.length;
      fillFull.disabled = blank === 0;
    }

    fillFull.onclick = () => {
      if (save.disabled) return;
      for (const { access,details } of selections) {
        if (!access().level) details.querySelector('input[name="member-level"][value="full"]').checked = true;
      }
      updateReview();
    };
    find.oninput = onlyMissing.onchange = updateReview;
    records.addEventListener('change', updateReview);

    file.onchange = async () => {
      selections = [];
      records.replaceChildren();
      skipped.replaceChildren();
      skipped.hidden = review.hidden = true;
      save.disabled = true;
      find.value = '';
      onlyMissing.checked = false;
      const source = file.files[0];
      status.textContent = '';
      if (!source) return;
      status.textContent = 'Reading roster…';
      try {
        if (source.size > 2 * 1024 * 1024) throw new Error('Use a roster file smaller than 2 MB.');
        const members = await readPrimaryMemberFile(source);
        if (file.files[0] !== source) return;
        const currentNumbers = await existingMemberNumbers(db);
        if (file.files[0] !== source) return;
        existing = currentNumbers;
        const alreadyInDirectory = [];
        for (const member of members) {
          if (existing.has(member.number.toLowerCase())) {
            alreadyInDirectory.push(member.number);
            continue;
          }
          const details = element('details');
          details.className = 'board-post primary-import-member';
          const summary = element('summary');
          const fields = element('div');
          fields.className = 'primary-import-fields';
          for (const [key,caption,limit] of [
            ['first_name','First name',80],['last_name','Last name',80],['number','Member number',40],
            ['email','Email',254],['phone','Phone',40]
          ]) {
            const label = element('label',caption);
            const input = element('input');
            input.type = 'text';
            input.value = member[key];
            input.maxLength = limit;
            if (key === 'email' || key === 'phone') input.inputMode = key === 'email' ? 'email' : 'tel';
            input.onchange = () => {
              const value = input.value.trim();
              member[key] = key === 'number' ? formatMemberNumber(value) : value;
              if (key === 'number') input.value = member[key];
            };
            label.append(input);
            fields.append(label);
          }
          details.append(summary,fields);
          const access = addMemberAccessFields(details,{level:member.level,canManageAdmin});
          records.append(details);
          selections.push({
            member,access,summary,details,
            hasIssue: () => !validRosterMember(member) || existing.has(member.number.toLowerCase())
              || numberCounts.get(member.number.toLowerCase()) > 1 || emailCounts.get(member.email.toLowerCase()) > 1,
            reveal: () => { find.value = ''; onlyMissing.checked = false; updateReview(); }
          });
        }
        if (alreadyInDirectory.length) {
          skipped.append(element('summary',alreadyInDirectory.length + ' rows skipped because the member number is already in the directory'),
            element('p',alreadyInDirectory.map(number=>'#'+number).join(', ')));
          skipped.hidden = false;
        }
        review.hidden = false;
        updateReview();
        status.textContent = '';
      } catch (error) {
        if (file.files[0] === source) status.textContent = error.message;
      }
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
    const missing = selections.find(row => !row.access().level || row.hasIssue?.());
    if (!selections.length || missing) {
      if (missing?.details) {
        missing.reveal();
        missing.details.open = true;
        missing.details.scrollIntoView({block:'nearest'});
      }
      status.textContent = missing?.hasIssue?.()
        ? 'Check the member details or duplicate number/email on spreadsheet row ' + missing.member.sourceRow + '.'
        : 'Choose a membership type for each member.';
      return;
    }
    const rows = selections.map(row => {
      const { level,grant } = row.access();
      const person = row.member || Object.fromEntries(new FormData(form));
      const { sourceRow, ...details } = person;
      return { ...details,level,permissions:grant };
    });
    save.disabled = back.disabled = true;
    const fileInput = form.querySelector('input[type="file"]');
    if (fileInput) form.querySelectorAll('input').forEach(input => {
      if (!input.disabled) { input.dataset.importLocked = ''; input.disabled = true; }
    });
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
      if (fileInput) form.querySelectorAll('[data-import-locked]').forEach(input => {
        input.disabled = false; delete input.dataset.importLocked;
      });
    } finally { back.disabled = false; }
  };
  openEditor(page);
}
