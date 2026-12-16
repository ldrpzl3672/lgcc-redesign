import { parseCsvRows } from './csv-rows.js';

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
  if (!recipients.length || recipients.length > 1000) throw new Error('Use a file with 1–1000 primary members.');
  return recipients;
}


export function openMemberInvitations(db, openEditor, closeEditor, { membershipNumber = '' } = {}) {
  const panel = document.createElement('section');
  panel.className = 'full-editor member-setup-editor';
  panel.innerHTML = `<div class="member-setup-heading">
      <button type="button" data-back>‹ Membership</button>
      <h3>Member setup emails</h3>
      <p>Send a one-time link so a primary member can set their password. Links expire after seven days.</p>
      <p class="member-setup-quota" data-quota hidden></p>
    </div>
    <fieldset class="member-setup-controls" aria-label="Send setup emails" data-controls disabled>
      <form class="lgcc-card member-setup-card" data-single>
        <h4>Send one invitation</h4>
        <div class="member-setup-fields">
          <label>Membership number<input name="number" maxlength="40" required></label>
          <label>Primary member email<input name="email" type="email" maxlength="254" autocomplete="off" required></label>
        </div>
        <label class="member-setup-check"><input type="checkbox" name="resend"> Replace an existing setup link</label>
        <button type="submit">Send setup email</button>
      </form>
      <details class="lgcc-card member-setup-card member-setup-bulk">
        <summary>Bulk invitations</summary>
        <div class="member-setup-bulk-body">
          <label class="member-setup-check"><input type="checkbox" data-bulk-resend> Replace existing setup links</label>
          <button type="button" data-pending>Send to members awaiting setup</button>
          <form data-batch>
            <label>Setup email CSV<input name="csv" type="file" accept=".csv,text/csv" aria-describedby="member-setup-csv-hint" required></label>
            <p id="member-setup-csv-hint">Include the membership_number and email columns.</p>
            <button type="submit">Send setup emails from CSV</button>
          </form>
        </div>
      </details>
    </fieldset>
    <p role="status" data-status>Checking the club email connection…</p>
    <div class="member-setup-results" data-results></div>`;
  const single = panel.querySelector('[data-single]');
  const batch = panel.querySelector('[data-batch]');
  const quota = panel.querySelector('[data-quota]');
  const status = panel.querySelector('[data-status]');
  const results = panel.querySelector('[data-results]');
  const controls = panel.querySelector('[data-controls]');
  const back = panel.querySelector('[data-back]');
  const pending = panel.querySelector('[data-pending]');
  const bulkResend = panel.querySelector('[data-bulk-resend]');
  single.elements.number.value = membershipNumber;
  back.onclick = () => closeEditor(panel);
  openEditor(panel);
  void checkConnection();
  if (membershipNumber) void prefillEmail();

  async function prefillEmail() {
    try {
      const { data } = await db.rpc('list_pending_member_setup', { p_include_prepared: true });
      const member = data?.find(row => row.number === membershipNumber);
      if (member && single.elements.number.value === membershipNumber && !single.elements.email.value) {
        single.elements.email.value = member.email;
      }
    } catch {
      // The office can still enter the address manually.
    }
  }

  async function call(body) {
    const { data, error } = await db.functions.invoke('member-setup-email', { body });
    if (error) {
      const response = await error.context?.json?.().catch(() => null);
      const failure = new Error(response?.message || 'Could not reach the email service.');
      failure.status = error.context?.status;
      failure.code = response?.code;
      throw failure;
    }
    return data;
  }

  async function checkConnection() {
    try {
      const connection = await call({ action: 'status' });
      controls.disabled = !connection?.configured;
      quota.hidden = !connection?.dailyLimit;
      if (!quota.hidden) quota.textContent = 'Up to ' + connection.dailyLimit + ' invitations per rolling 24 hours.';
      status.textContent = connection?.configured ? '' : 'The club email sender needs to be connected before invitations can be sent.';
    } catch (error) { status.textContent = error.message; }
  }

  single.onsubmit = event => {
    event.preventDefault();
    void processEmails(async () => [{ number: single.elements.number.value.trim(), email: single.elements.email.value.trim() }], single.elements.resend.checked);
  };
  batch.onsubmit = event => {
    event.preventDefault();
    void processEmails(async () => {
      const file = batch.elements.csv.files[0];
      if (!file || file.size > 256000) throw new Error('Choose a CSV smaller than 256 KB.');
      return parseInvitationCsv(await file.text());
    }, bulkResend.checked);
  };
  pending.onclick = () => {
    void processEmails(async replaceExisting => {
      const { data, error } = await db.rpc('list_pending_member_setup', { p_include_prepared: replaceExisting });
      if (error) throw error;
      return data;
    }, bulkResend.checked);
  };

  async function processEmails(getRecipients, replaceExisting) {
    if (controls.disabled) return;
    controls.disabled = back.disabled = true;
    results.replaceChildren();
    status.textContent = 'Finding recipients…';
    try {
      const recipients = await getRecipients(replaceExisting);
      if (!recipients?.length) {
        status.textContent = 'No memberships are waiting for a setup email in this selection.';
        return;
      }
      const totals = { accepted: 0, skipped: 0, failed: 0 };
      for (const [index, recipient] of recipients.entries()) {
        if (index) await new Promise(resolve => setTimeout(resolve, 550));
        status.textContent = 'Sending ' + (index + 1) + ' of ' + recipients.length + '…';
        const body = { action: 'send', number: recipient.number, email: recipient.email, resend: replaceExisting };
        const line = document.createElement('p');
        try {
          let outcome;
          try {
            outcome = await call(body);
          } catch (error) {
            if (error.status !== 429 || error.code === 'daily_limit') throw error;
            await new Promise(resolve => setTimeout(resolve, 1500));
            outcome = await call(body);
          }
          if (outcome.state === 'accepted') {
            totals.accepted++;
            line.textContent = 'Member #' + recipient.number + ' · Sent to email provider';
          } else {
            totals.skipped++;
            line.textContent = 'Member #' + recipient.number + ' · ' + (outcome.state === 'sent'
              ? 'A setup email was already sent.' : 'Select the replacement option to send a new link.');
          }
        } catch (error) {
          if (error.code === 'daily_limit') {
            status.textContent = totals.accepted + ' accepted · ' + totals.skipped + ' skipped · '
              + totals.failed + ' failed · ' + (recipients.length - index) + ' deferred. ' + error.message;
            return;
          }
          totals.failed++;
          line.textContent = 'Member #' + recipient.number + ' · ' + error.message;
        }
        results.append(line);
      }
      status.textContent = totals.accepted + ' accepted by email provider · ' + totals.skipped + ' skipped · ' + totals.failed + ' failed';
    } catch (error) {
      status.textContent = error.message;
    } finally {
      controls.disabled = back.disabled = false;
    }
  }
}
