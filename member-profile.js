const fields = [
  ['address1', 'Street address', 'address-line1'],
  ['address2', 'Apartment or unit', 'address-line2'],
  ['city', 'City', 'address-level2'],
  ['region', 'State', 'address-level1'],
  ['postal', 'ZIP code', 'postal-code'],
  ['phone', 'Phone', 'tel'],
  ['email', 'Contact email', 'email'],
];

function element(tag, text) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
}

function button(text, action, className) {
  const node = element('button', text);
  node.type = 'button';
  if (className) node.className = className;
  node.onclick = action;
  return node;
}

function fieldList(entries) {
  const list = element('dl');
  for (const [label, value] of entries) {
    list.append(element('dt', label), element('dd', value || 'Not on file'));
  }
  return list;
}

export async function openMemberProfile(db, openPage, back) {
  const page = element('section');
  page.className = 'member-account member-profile-page';
  const status = element('p', 'Loading profile…');
  status.setAttribute('role', 'status');
  const body = element('div');
  page.append(button('← My Account', () => back(page)), element('h2', 'Profile'), status, body);
  openPage(page);

  const { data, error } = await db.rpc('get_member_profile');
  if (error || !data) {
    status.textContent = error ? 'Could not load your profile.' : 'An active linked membership is required.';
    return;
  }
  show(data);

  function show(profile, message = '') {
    status.textContent = message;
    const contact = profile.contact ?? {};
    const address = [contact.address1, contact.address2, [contact.city, contact.region, contact.postal].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const family = element('ul');
    for (const person of profile.family) {
      family.append(element('li', person.name + (person.relationship ? ' · ' + person.relationship : '')));
    }
    body.replaceChildren(
      fieldList([['Name', profile.name], ['Membership number', profile.number],
        ['Membership level', profile.level], ['Mailing address', address],
        ['Phone', contact.phone], ['Contact email', contact.email]]),
      element('h3', 'Family on this account'),
      profile.family.length ? family : element('p', 'No other family members are listed.'),
      button('Edit contact information', () => edit(profile), 'member-activity-link')
    );
  }

  function edit(profile) {
    status.textContent = '';
    const form = element('form');
    const contact = profile.contact ?? {};
    for (const [name, label, autocomplete] of fields) {
      const wrapper = element('label', label);
      const input = element('input');
      input.name = name;
      input.autocomplete = autocomplete;
      input.type = name === 'email' ? 'email' : name === 'phone' ? 'tel' : 'text';
      input.required = name === 'email';
      input.maxLength = 200;
      input.value = contact[name] ?? '';
      wrapper.append(input);
      form.append(wrapper);
    }
    const result = element('p');
    result.setAttribute('role', 'status');
    const save = element('button', 'Save contact information');
    save.type = 'submit';
    const cancel = button('Cancel', () => show(profile));
    form.append(result, save, cancel);
    form.onsubmit = async event => {
      event.preventDefault();
      save.disabled = cancel.disabled = true;
      result.textContent = 'Saving…';
      const values = Object.fromEntries(new FormData(form));
      const changes = Object.fromEntries(Object.entries(values)
        .filter(([name, value]) => value.trim() !== (contact[name] ?? '')));
      const { data, error } = await db.rpc('save_member_profile', { p_contact: changes });
      if (error || !data) {
        result.textContent = 'Could not save your contact information. Please try again.';
        save.disabled = cancel.disabled = false;
        return;
      }
      show(data.profile, data.changed ? 'Profile saved. The club office was notified.' : 'No changes to save.');
    };
    body.replaceChildren(element('h3', 'Edit contact information'),
      element('p', 'The club office receives a notice when you save changes. Your sign-in email stays the same.'),
      form);
  }
}

export async function openProfileNotices(db, openEditor, closeEditor) {
  const page = element('section');
  const list = element('div');
  list.textContent = 'Loading profile changes…';
  list.setAttribute('role', 'status');
  page.append(button('← Membership directory', () => closeEditor(page)),
    element('h3', 'Member profile changes'), list);
  openEditor(page);
  const { data, error } = await db.rpc('list_member_profile_notices');
  list.replaceChildren();
  if (error || !data?.length) {
    list.textContent = error ? 'Could not load profile changes.' : 'No profile changes yet.';
    return;
  }
  for (const notice of data) {
    const card = element('article');
    card.className = 'member-tile';
    card.append(element('h4', notice.name + (notice.number ? ' · #' + notice.number : '')),
      element('p', new Date(notice.created_at).toLocaleString('en-US', { timeZone: 'America/Chicago' })),
      fieldList(fields.filter(([name]) => Object.hasOwn(notice.changes, name))
        .map(([name, label]) => [label, notice.changes[name] || 'Removed'])));
    list.append(card);
  }
}
