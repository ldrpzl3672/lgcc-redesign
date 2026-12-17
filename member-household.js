import {addMemberAccessFields, addMembershipLevelFields, membershipLevel, openDirectoryMemberAccess} from './member-access.js';
import {openMemberInvitations} from './member-invitations.js?v=mobile-cards';

export function openMembershipHousehold(db, membership, {openEditor, closeEditor, reload, canEdit, canManageAdmin}) {
  const page = document.createElement('section');
  page.className = 'full-editor membership-household-editor';
  page.innerHTML = `<button type="button" data-back>‹ Membership directory</button>
    <h3>Membership details</h3>
    <fieldset class="household-fields" aria-label="Household details">
      <label>Membership number<input data-number readonly></label>
      <label>Household name<input data-name required></label>
      <div data-household-level></div>
      <label class="closed-toggle"><input type="checkbox" data-active> Active membership</label>
      <p data-household-status role="status"></p>
    </fieldset>
    <div class="household-members">
      <div class="lgcc-card household-roster-card" role="region" aria-labelledby="household-roster-title">
        <h4 class="icon-heading" id="household-roster-title">
          <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="7" r="4"/><path d="M2 21v-3a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v3M17 3a4 4 0 0 1 0 8m1 3a5 5 0 0 1 4 5v2"/></svg>
          Household members
        </h4>
        <div class="membership-results" data-roster></div>
        <p data-roster-status role="status">Loading household members…</p>
      </div>
      <details class="board-post household-new-member" hidden>
        <summary>New household member</summary>
        <form>
          <label>First name<input name="first" required></label>
          <label>Last name<input name="last" required></label>
          <label>Relationship<select name="relationship"><option value="primary">Primary</option><option value="spouse">Spouse</option><option value="dependent">Dependent</option><option value="other">Other</option></select></label>
          <label class="closed-toggle"><input type="checkbox" name="eligible" checked> Eligible for app account</label>
          <div data-new-member-access></div>
          <p data-new-member-status role="status"></p>
          <button type="submit">Save household member</button>
        </form>
      </details>
      <button type="button" class="member-tile" data-invite hidden>Prepare member setup email ›</button>
    </div>`;

  const back = page.querySelector('[data-back]');
  const fields = page.querySelector('.household-fields');
  const name = page.querySelector('[data-name]');
  const active = page.querySelector('[data-active]');
  const levels = page.querySelector('[data-household-level]');
  const householdStatus = page.querySelector('[data-household-status]');
  const roster = page.querySelector('[data-roster]');
  const rosterStatus = page.querySelector('[data-roster-status]');
  const add = page.querySelector('.household-new-member');
  const form = add.querySelector('form');
  const addFields = form.querySelector('[data-new-member-access]');
  const addStatus = form.querySelector('[data-new-member-status]');
  const saveMember = form.querySelector('[type=submit]');
  const invite = page.querySelector('[data-invite]');
  let dirty = false;
  let readLevel;
  let readNewAccess;

  page.querySelector('[data-number]').value = membership.membership_number;
  fields.disabled = !canEdit;
  add.hidden = !canEdit;
  syncHousehold();
  if (canEdit) resetNewAccess();

  back.onclick = () => {
    closeEditor(page);
    if (dirty) void reload();
  };
  invite.onclick = () => openMemberInvitations(db, openEditor, closeEditor, {
    membershipNumber: membership.membership_number
  });

  name.onchange = () => {
    const nextName = name.value.trim();
    if (!nextName) {
      name.value = membership.household_name ?? '';
      householdStatus.textContent = 'Enter a household name.';
      return;
    }
    name.value = nextName;
    void saveHouseholdField('household_name', nextName);
  };
  name.onkeydown = event => {
    if (event.key === 'Enter') {
      event.preventDefault();
      name.blur();
    }
  };
  active.onchange = () => void saveHouseholdField('active', active.checked);
  levels.onchange = () => {
    const level = readLevel();
    if (level) void saveHouseholdField('membership_type', level);
  };

  form.onsubmit = async event => {
    event.preventDefault();
    if (!canEdit || saveMember.disabled) return;
    const values = form.elements;
    const access = readNewAccess();
    const level = access.level === membershipLevel(membership.membership_type) ? null : access.level;
    addStatus.textContent = 'Saving household member…';
    rosterStatus.textContent = '';
    setSaving(true);
    try {
      const {error} = await db.rpc('add_directory_member',{
        p_membership: membership.id, p_first: values.first.value.trim(), p_last: values.last.value.trim(),
        p_relationship: values.relationship.value, p_eligible: values.eligible.checked,
        p_level: level, p_grant: access.grant
      });
      if (error) throw error;
      if (level) {
        membership.membership_type = level;
        dirty = true;
        syncHousehold();
      }
      form.reset();
      resetNewAccess();
      addStatus.textContent = '';
      add.open = false;
      await refreshRoster();
    } catch (error) {
      addStatus.textContent = error.message || 'Could not save the household member.';
    } finally {
      setSaving(false);
    }
  };

  openEditor(page);
  void refreshRoster();

  function syncHousehold() {
    name.value = membership.household_name ?? '';
    active.checked = membership.active;
    levels.replaceChildren();
    readLevel = addMembershipLevelFields(levels, membership.membership_type);
    invite.hidden = !canEdit || !membership.active;
  }

  function resetNewAccess() {
    addFields.replaceChildren();
    readNewAccess = addMemberAccessFields(addFields, {level:membership.membership_type, canManageAdmin});
  }

  function setSaving(saving) {
    fields.disabled = !canEdit || saving;
    back.disabled = invite.disabled = saveMember.disabled = saving;
    for (const button of roster.querySelectorAll('button')) button.disabled = saving;
  }

  async function saveHouseholdField(field, value) {
    if (!canEdit || fields.disabled || membership[field] === value) return;
    setSaving(true);
    householdStatus.textContent = 'Saving…';
    try {
      const {error} = await db.from('memberships').update({[field]:value})
        .eq('id',membership.id).select('id').single();
      if (error) throw error;
      membership[field] = value;
      dirty = true;
      if (field === 'membership_type') resetNewAccess();
      householdStatus.textContent = 'Saved.';
    } catch (error) {
      householdStatus.textContent = error.message || 'Could not save the household change.';
    } finally {
      syncHousehold();
      setSaving(false);
    }
  }

  async function refreshRoster() {
    const {data, error} = await db.from('people').select('id,first_name,last_name,membership_role,account_status')
      .eq('membership_id',membership.id);
    roster.replaceChildren();
    if (error) {
      rosterStatus.textContent = error.message;
      return;
    }
    rosterStatus.textContent = data?.length ? '' : 'No household members yet.';
    for (const person of data || []) {
      const row = document.createElement(canEdit ? 'button' : 'p');
      row.textContent = person.first_name + ' ' + person.last_name + ' · ' + person.membership_role + ' · ' + person.account_status;
      if (canEdit) {
        row.type = 'button';
        row.className = 'member-tile';
        row.textContent += ' · Edit access ›';
        row.onclick = () => openDirectoryMemberAccess(db,person,canManageAdmin,openEditor,closeEditor,() => void reload());
      }
      roster.append(row);
    }
  }
}
