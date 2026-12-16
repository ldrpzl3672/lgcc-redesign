import { parseCsvRows } from './csv-rows.js';

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function parseInvitationCsv(source) {
  const rows = parseCsvRows(source);
  const header = rows.shift()?.map(value => value.toLowerCase()) ?? [];
  const number = header.indexOf('membership_number');
  const email = header.indexOf('email');
  const role = header.indexOf('membership_role');
  if (number < 0 || email < 0 || new Set(header).size !== header.length) {
    throw new Error('The CSV must include membership_number and email columns.');
  }
  const recipients = [];
  const numbers = new Set();
  for (const [index, row] of rows.entries()) {
    if (!row.some(Boolean)) continue;
    if (row.length !== header.length) throw new Error('Check the number of columns on CSV record ' + (index + 2) + '.');
    if (role >= 0 && row[role].toLowerCase() !== 'primary') continue;
    if (!row[number] || !row[email]) throw new Error('Supply a member number and email on record ' + (index + 2) + '.');
    if (numbers.has(row[number].toLowerCase())) throw new Error('The same membership number appears more than once.');
    numbers.add(row[number].toLowerCase());
    recipients.push({ number: row[number], email: row[email] });
  }
  if (!recipients.length || recipients.length > 250) throw new Error('Use a file with 1–250 primary members.');
  return recipients;
}

function csvCell(value) {
  const safe = /^[=+@\-\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function openMemberInvitations(db, openEditor, closeEditor, { membershipNumber = '' } = {}) {
  const panel = element('section');
  panel.className = 'full-editor';
  panel.innerHTML = `<button type="button" data-back>‹ Membership</button>
    <h3>Member setup emails</h3>
    <p>Import the roster first. Prepare a seven-day, one-time setup link for each primary member. Preparing a replacement link expires the previous one.</p>
    <form>
      <label>Membership number<input name="number" maxlength="40" required></label>
      <label>Primary member email<input name="email" type="email" maxlength="254" required></label>
      <button type="submit">Prepare one email</button>
    </form>
    <form>
      <label>Setup email CSV<input name="csv" type="file" accept=".csv,text/csv" required></label>
      <p>Use columns membership_number and email, or the full roster CSV with an email column.</p>
      <button type="submit">Prepare emails from CSV</button>
    </form>
    <fieldset class="member-access-options">
      <legend>Members awaiting setup</legend>
      <label class="closed-toggle"><input type="checkbox" data-include-prepared> Include members with a current link and replace their previous link</label>
      <button type="button" data-pending>Prepare bulk setup emails</button>
    </fieldset>
    <p role="status"></p>
    <button type="button" data-export hidden>Download prepared emails CSV</button>
    <div data-results></div>`;
  const [single, batch] = panel.querySelectorAll('form');
  const status = panel.querySelector('[role="status"]');
  const results = panel.querySelector('[data-results]');
  const exportButton = panel.querySelector('[data-export]');
  const back = panel.querySelector('[data-back]');
  const pending = panel.querySelector('[data-pending]');
  single.elements.number.value = membershipNumber;
  let messages = [];
  back.onclick = () => closeEditor(panel);
  single.onsubmit = event => {
    event.preventDefault();
    prepare([{number: single.elements.number.value.trim(), email: single.elements.email.value.trim()}]);
  };
  batch.onsubmit = async event => {
    event.preventDefault();
    try {
      const file = batch.elements.csv.files[0];
      if (!file || file.size > 256000) throw new Error('Choose a CSV smaller than 256 KB.');
      await prepare(parseInvitationCsv(await file.text()));
    } catch (error) { status.textContent = error.message; }
  };
  pending.onclick = async () => {
    pending.disabled = true;
    status.textContent = 'Finding memberships awaiting setup…';
    try {
      const { data, error } = await db.rpc('list_pending_member_setup', {
        p_include_prepared: panel.querySelector('[data-include-prepared]').checked
      });
      if (error) throw error;
      if (!data?.length) {
        status.textContent = 'No memberships are waiting for a setup email in this selection.';
        return;
      }
      await prepare(data);
    } catch (error) {
      status.textContent = error.message || 'Could not load the pending membership list.';
    } finally {
      pending.disabled = false;
    }
  };
  exportButton.onclick = () => {
    const lines = [['email', 'username', 'subject', 'body', 'setup_link'], ...messages.map(message =>
      [message.email, message.username, message.subject, message.body, message.link])];
    const url = URL.createObjectURL(new Blob([lines.map(line => line.map(csvCell).join(',')).join('\r\n')], { type: 'text/csv' }));
    const download = element('a');
    download.href = url;
    download.download = 'LGCC-member-setup-emails.csv';
    download.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  async function prepare(recipients) {
    const buttons = [...panel.querySelectorAll('form button'), pending, back];
    buttons.forEach(button => { button.disabled = true; });
    results.replaceChildren();
    messages = [];
    exportButton.hidden = true;
    try {
      for (const recipient of recipients) {
        status.textContent = 'Preparing ' + recipient.number + '…';
        const token = hex(crypto.getRandomValues(new Uint8Array(32)));
        const hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token)));
        const { data: username, error } = await db.rpc('prepare_member_setup', {
          p_number: recipient.number, p_email: recipient.email, p_hash: hash
        });
        const card = element('article');
        card.className = 'board-post';
        card.append(element('strong', 'Member #' + recipient.number));
        if (error || !username) {
          card.append(element('p', error?.message || 'Could not prepare this email.'));
        } else {
          const link = new URL('./members', location.href);
          link.hash = 'member-setup=' + token;
          const subject = 'Set up your LGCC member account';
          const body = 'Your LGCC username is ' + username + '.\n\nUse this one-time link within seven days to choose your password:\n' + link.href;
          messages.push({ email: recipient.email, username, subject, body, link: link.href });
          const draft = element('a', 'Open email draft');
          draft.href = 'mailto:' + encodeURIComponent(recipient.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body);
          card.append(element('p', 'Username: ' + username), draft);
        }
        results.append(card);
      }
      status.textContent = messages.length + ' of ' + recipients.length + ' emails prepared. Open each draft or download the CSV for a mail merge.';
    } catch {
      status.textContent = 'Email preparation stopped. Any completed drafts are listed below.';
    } finally {
      exportButton.hidden = messages.length === 0;
      buttons.forEach(button => { button.disabled = false; });
    }
  }
  openEditor(panel);
}
