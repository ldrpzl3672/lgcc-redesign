const levels = [
  ['full', 'Full Membership'],
  ['social', 'Social Membership'],
  ['dining', 'Dining Membership']
];
const adminAreas = [
  ['pro_shop', 'Pro Shop'],
  ['restaurant', 'Restaurant'],
  ['pool', 'Pool'],
  ['lga', 'LGA'],
  ['calendar', 'Club Calendar'],
  ['membership', 'Membership'],
  ['board', 'Board']
];

export function membershipLevel(value) {
  return value?.trim().toLowerCase().replace(/ membership$/, '') || '';
}

function checkboxGroup(title, options, selected, name) {
  const fieldset = document.createElement('fieldset');
  fieldset.className = 'member-access-options';
  const legend = document.createElement('legend');
  legend.textContent = title;
  fieldset.append(legend);
  const inputs = [];
  for (const [key, nameText] of options) {
    const label = document.createElement('label');
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.name = name;
    input.value = key;
    input.checked = selected.includes(key);
    inputs.push(input);
    label.append(input, nameText);
    fieldset.append(label);
  }
  return { fieldset, inputs };
}

export function addMembershipLevelFields(parent, currentLevel) {
  const initial = membershipLevel(currentLevel);
  const { fieldset, inputs } = checkboxGroup('Membership type for this household', levels, [initial], 'member-level');
  parent.append(fieldset);
  for (const input of inputs) {
    input.onchange = () => {
      if (input.checked) {
        for (const other of inputs) if (other !== input) other.checked = false;
      } else {
        const original = inputs.find(other => other.value === initial);
        if (original) original.checked = true;
      }
    };
  }
  return () => inputs.find(input => input.checked)?.value || null;
}

export function addMemberAccessFields(parent, { level, permissions = [], canManageAdmin }) {
  const selectedLevel = addMembershipLevelFields(parent, level);
  const { fieldset, inputs } = checkboxGroup('Admin access for this person', adminAreas, permissions, 'member-admin-area');
  parent.append(fieldset);
  if (!canManageAdmin) {
    fieldset.disabled = true;
    const hint = document.createElement('p');
    hint.textContent = 'A Super Admin can change admin access.';
    parent.append(hint);
  }

  return () => {
    const checked = inputs.filter(input => input.checked).map(input => input.value);
    return {
      level: selectedLevel(),
      grant: checked.filter(key => !permissions.includes(key)),
      revoke: permissions.filter(key => !checked.includes(key))
    };
  };
}

export function openDirectoryMemberAccess(db, person, canManageAdmin, openEditor, closeEditor, onSaved) {
  const panel = document.createElement('section');
  panel.className = 'full-editor';
  panel.innerHTML = '<button type="button" data-back>‹ Household members</button><h3></h3><form hidden><div data-fields></div><button type="submit">Save member access</button></form><p role="status">Loading member access…</p>';
  panel.querySelector('h3').textContent = person.first_name + ' ' + person.last_name;
  panel.querySelector('[data-back]').onclick = () => closeEditor(panel);
  openEditor(panel);
  void load();

  async function load() {
    const status = panel.querySelector('[role="status"]');
    const form = panel.querySelector('form');
    const { data, error } = await db.rpc('get_directory_member_access', { p_person: person.id });
    if (!data || error) {
      status.textContent = error?.message || 'Could not load member access.';
      return;
    }
    const selection = addMemberAccessFields(form.querySelector('[data-fields]'), { ...data, canManageAdmin });
    status.textContent = '';
    form.hidden = false;
    form.onsubmit = async event => {
      event.preventDefault();
      const button = form.querySelector('[type="submit"]');
      button.disabled = true;
      status.textContent = 'Saving…';
      try {
        const { level, grant, revoke } = selection();
        const { error: saveError } = await db.rpc('save_directory_member_access', {
          p_person: person.id, p_level: level === membershipLevel(data.level) ? null : level,
          p_grant: grant, p_revoke: revoke
        });
        if (saveError) throw saveError;
        status.textContent = 'Member access saved.';
        onSaved(level);
      } catch (error) {
        status.textContent = error.message || 'Could not save member access.';
      } finally {
        button.disabled = false;
      }
    };
  }
}
