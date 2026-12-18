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
      family.append(element('li', person.name + (person.relationship ? ' · ' + person.relationship : '') + (person.pending_approval ? ' · Pending approval' : '')));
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


const familyRelationships = {
  primary: 'Primary member',
  spouse: 'Spouse',
  dependent: 'Dependent',
  other: 'Other family member'
};

export async function openMemberHousehold(db, openPage, back) {
  const page = element('section');
  page.className = 'member-account member-household-page';
  const heading = element('div');
  heading.className = 'lgcc-card-header';
  const backButton = button('← My Account', () => back(page));
  heading.append(backButton, element('h2', 'Household Members'));
  const status = element('p', 'Loading household…');
  status.setAttribute('role','status');
  const body = element('div');
  page.append(heading,status,body);
  openPage(page);

  const {data, error} = await db.rpc('get_member_profile');
  if (error || !data) {
    status.textContent = error ? 'Could not load your household.' : 'An active linked membership is required.';
    return;
  }
  showRoster(data);

  function showRoster(profile, message = '') {
    status.textContent = message;
    const card = element('div');
    card.className = 'lgcc-card household-member-list';
    card.append(element('h3','Family on this account'));
    if (profile.family.length) {
      const list = element('ul');
      for (const person of profile.family) {
        list.append(element('li',person.name + ' · ' + (familyRelationships[person.relationship] ?? 'Family member') +
          (person.pending_approval ? ' · Pending approval' : '')));
      }
      card.append(list);
    } else {
      card.append(element('p','No other family members are listed.'));
    }
    if (profile.can_manage_family) card.append(button('Add family member', () => showForm(profile), 'lgcc-card lgcc-card--dark'));
    body.replaceChildren(card);
  }

  function showForm(profile) {
    status.textContent = '';
    const form = element('form');
    form.className = 'lgcc-card household-member-list';
    form.innerHTML = `<h3>Add family member</h3>
      <label>First name<input name="first" maxlength="80" required></label>
      <label>Last name<input name="last" maxlength="80" required></label>
      <label>Relationship<select name="relationship" required>
        <option value="">Choose a relationship</option>
        <option value="spouse">Spouse</option>
        <option value="dependent">Dependent</option>
        <option value="other">Other family member</option>
      </select></label>
      <p role="status"></p>
      <div class="household-member-actions"><button type="submit">Submit for approval</button></div>`;
    const save = form.querySelector('[type="submit"]');
    const cancel = button('Cancel', () => showRoster(profile));
    form.querySelector('.household-member-actions').append(cancel);
    const result = form.querySelector('[role="status"]');
    form.onsubmit = async event => {
      event.preventDefault();
      if (save.disabled) return;
      const values = new FormData(form);
      save.disabled = cancel.disabled = backButton.disabled = true;
      result.textContent = 'Saving…';
      try {
        const {data: updated, error} = await db.rpc('add_my_household_member', {
          p_first: values.get('first'),
          p_last: values.get('last'),
          p_relationship: values.get('relationship')
        });
        if (error || !updated) {
          result.textContent = error?.message || 'Could not add the family member. Please try again.';
          return;
        }
        showRoster(updated,'Family member request submitted for approval.');
      } catch {
        result.textContent = 'Could not add the family member. Please try again.';
      } finally {
        save.disabled = cancel.disabled = backButton.disabled = false;
      }
    };
    body.replaceChildren(form);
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
      fieldList([
        ...fields.filter(([name]) => Object.hasOwn(notice.changes, name))
          .map(([name, label]) => [label, notice.changes[name] || 'Removed']),
        ...(notice.changes.family_added ? [['Family member added', notice.changes.family_added],
          ['Relationship', familyRelationships[notice.changes.family_relationship] ?? 'Family member']] : [])
      ]));
    list.append(card);
  }
}

export async function showFamilyMemberRequests(db, container) {
  const panel = element('section');
  const heading = element('h3', 'Family member requests');
  const status = element('p', 'Loading family member requests…');
  status.setAttribute('role', 'status');
  const list = element('div');
  list.className = 'membership-results';
  panel.append(heading, status, list);
  container.append(panel);

  const { data, error } = await db.rpc('list_family_member_requests');
  if (error) {
    status.textContent = 'Could not load family member requests. Refresh to try again.';
    return;
  }
  const emptyMessage = 'No pending family member requests.';
  status.textContent = data.length ? '' : emptyMessage;
  for (const request of data) {
    const card = element('article');
    card.className = 'member-tile';
    const title = element('strong', request.family_name + ' · ' +
      (familyRelationships[request.relationship] ?? 'Family member'));
    const household = element('p', 'Requested by ' + request.requested_by +
      ' · Membership #' + request.membership_number);
    const feedback = element('p');
    feedback.setAttribute('role', 'status');
    feedback.hidden = true;
    const approve = button('Approve', async () => {
      approve.disabled = true;
      feedback.hidden = false;
      feedback.textContent = 'Approving…';
      const { error } = await db.rpc('approve_family_member_request', { p_person: request.person_id });
      if (error) {
        feedback.textContent = error.message || 'Could not approve the request. Try again.';
        approve.disabled = false;
        return;
      }
      const nextAction = card.nextElementSibling?.querySelector('button') ||
        card.previousElementSibling?.querySelector('button');
      card.remove();
      status.textContent = request.family_name + ' approved.' +
        (list.childElementCount ? '' : ' ' + emptyMessage);
      if (nextAction) nextAction.focus();
    });
    approve.setAttribute('aria-label', 'Approve ' + request.family_name);
    card.append(title, household, approve, feedback);
    list.append(card);
  }
}
