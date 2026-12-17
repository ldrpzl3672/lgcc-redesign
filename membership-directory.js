const icons = {
  pause: '<path d="M9 5v14m6-14v14"/>',
  reactivate: '<path d="m8 5 12 7-12 7Z"/>',
  remove: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
  restore: '<path d="M3 11a9 9 0 1 1 3 7M3 5v6h6"/>'
};
const labels = {
  pause: 'Deactivate',
  reactivate: 'Reactivate',
  remove: 'Remove',
  restore: 'Restore'
};

const directoryCollator = new Intl.Collator('en', {sensitivity:'base', numeric:true});

const setupLabels = {
  password_set: 'Password set',
  existing_login: 'Existing login',
  email_sent: 'Setup email sent',
  link_ready: 'Setup link ready',
  link_expired: 'Setup link expired',
  not_sent: 'Setup email not sent',
  unavailable: 'Setup status unavailable'
};

export function setupMembershipDirectory(db, panel, memberships, canManage, openMembership) {
  const search = panel.querySelector('[data-search]');
  const list = panel.querySelector('[data-list]');
  const actions = document.createElement('div');
  actions.className = 'membership-lifecycle-toolbar';
  actions.hidden = !canManage;
  actions.innerHTML = '<button type="button" data-removed aria-pressed="false">Show removed</button><button type="button" data-remove-selected hidden>Remove selected</button>';
  search.closest('.membership-toolbar').after(actions);
  const showRemoved = actions.querySelector('[data-removed]');
  const bulk = actions.querySelector('[data-remove-selected]');
  const status = document.createElement('p');
  status.setAttribute('role','status');
  actions.after(status);
  const selected = new Set();
  const setupStatuses = new Map();
  let removedView = false;
  let busy = false;
  const compare = directoryCollator.compare;
  const entries = memberships.map(m => {
    const primaryMembers = (m.primary_members ?? []).filter(person => person.first_name || person.last_name);
    primaryMembers.sort((a,b) =>
      compare(a.last_name ?? '',b.last_name ?? '') || compare(a.first_name ?? '',b.first_name ?? '')
    );
    const [primary] = primaryMembers;
    const name = primaryMembers.map(person =>
      [person.first_name,person.last_name].filter(Boolean).join(' ').trim()
    ).join(' / ') || m.household_name || 'Household';
    return {
      m,
      name,
      lastName: primary?.last_name?.trim() || m.household_name?.trim() || name,
      firstName: primary?.first_name?.trim() || ''
    };
  }).sort((a,b) =>
    compare(a.lastName,b.lastName) || compare(a.firstName,b.firstName)
    || compare(a.m.membership_number,b.m.membership_number)
  );

  function render() {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const visible = entries.filter(({m,name}) => Boolean(m.removed_at) === removedView
      && [name,m.membership_number,m.household_name].join(' ').toLowerCase().includes(query)
    );
    for (const {m,name:displayName} of visible) {
      const card = document.createElement('div');
      card.className = 'membership-lifecycle-card';
      const identity = displayName + ' · #' + m.membership_number;
      if (canManage && !removedView) {
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = selected.has(m.id);
        checkbox.disabled = busy;
        checkbox.setAttribute('aria-label','Select ' + identity);
        checkbox.onchange = () => {
          if (checkbox.checked) selected.add(m.id);
          else selected.delete(m.id);
          updateSelection();
        };
        card.append(checkbox);
      }
      const name = document.createElement(removedView ? 'span' : 'button');
      name.className = 'member-tile membership-lifecycle-name';
      const title = document.createElement('strong');
      title.className = 'membership-card-name';
      title.textContent = displayName;
      const description = document.createElement('span');
      description.className = 'membership-card-meta';
      description.textContent = '#' + m.membership_number + ' · ' + (removedView ? 'Removed' : m.active ? 'Active' : 'Inactive');
      name.append(title,description);
      if (canManage) {
        const badge = document.createElement('span');
        badge.className = 'membership-setup-badge';
        badge.dataset.setupMembership = m.id;
        setSetupBadge(badge);
        name.append(badge);
      }
      if (!removedView) {
        name.type = 'button';
        name.disabled = busy;
        name.onclick = () => openMembership(m);
      }
      card.append(name);
      if (canManage) {
        for (const action of removedView ? ['restore'] : [m.active ? 'pause' : 'reactivate','remove']) {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'membership-lifecycle-icon';
          button.disabled = busy;
          button.title = labels[action];
          button.setAttribute('aria-label', labels[action] + ' ' + identity);
          button.innerHTML = '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + icons[action] + '</svg>';
          button.onclick = () => action === 'remove' ? confirmRemoval([m.id]) : change([m.id],action);
          card.append(button);
        }
      }
      list.append(card);
    }
    if (!visible.length) {
      const empty = document.createElement('p');
      empty.className = 'membership-empty';
      empty.textContent = query ? 'No matching memberships.' : removedView ? 'No removed memberships.' : 'No memberships added yet.';
      list.append(empty);
    }
    updateSelection();
  }

  function setSetupBadge(badge) {
    const state = setupStatuses.get(badge.dataset.setupMembership);
    badge.dataset.setupState = state ?? '';
    badge.textContent = setupLabels[state] ?? 'Checking setup…';
  }

  async function loadSetupStatuses() {
    const ids = memberships.map(member => member.id);
    for (let i = 0; i < ids.length; i += 500) {
      const batch = ids.slice(i, i + 500);
      try {
        const {data, error} = await db.rpc('membership_directory_setup_status', {p_ids: batch});
        if (error) throw error;
        const states = new Map((data ?? []).map(row => [row.membership_id, row.setup_status]));
        for (const id of batch) setupStatuses.set(id, states.get(id) ?? 'unavailable');
      } catch {
        for (const id of batch) setupStatuses.set(id, 'unavailable');
      }
      for (const badge of list.querySelectorAll('[data-setup-membership]')) setSetupBadge(badge);
    }
  }

  function updateSelection() {
    bulk.hidden = !selected.size || removedView;
    bulk.disabled = busy;
    bulk.textContent = 'Remove selected (' + selected.size + ')';
    showRemoved.disabled = busy;
  }

  function confirmRemoval(ids) {
    if (busy || !ids.length) return;
    const dialog = document.createElement('dialog');
    dialog.innerHTML = '<form method="dialog"><h3>Remove memberships?</h3><p></p><div class="membership-lifecycle-toolbar"><button value="cancel" autofocus>Cancel</button><button value="remove">Remove</button></div></form>';
    dialog.querySelector('p').textContent = 'Remove ' + ids.length + (ids.length === 1 ? ' membership' : ' memberships')
      + ' from the directory and disable access. You can restore ' + (ids.length === 1 ? 'it' : 'them') + ' from Removed.';
    panel.append(dialog);
    dialog.addEventListener('close', () => {
      const confirmed = dialog.returnValue === 'remove';
      dialog.remove();
      if (confirmed) void change(ids,'remove');
    }, {once:true});
    dialog.showModal();
  }

  async function change(ids, action) {
    if (busy) return;
    busy = true;
    status.textContent = 'Updating membership status…';
    render();
    try {
      const {error} = await db.rpc('change_membership_directory_status',{p_ids:ids,p_action:action});
      if (error) throw error;
      for (const membership of memberships) {
        if (!ids.includes(membership.id)) continue;
        membership.active = action === 'reactivate';
        membership.removed_at = action === 'remove' ? new Date().toISOString() : null;
        selected.delete(membership.id);
      }
      status.textContent = action === 'restore' ? 'Restored as inactive. Use Reactivate to reopen access.'
        : ids.length + (ids.length === 1 ? ' membership ' : ' memberships ')
          + {pause:'deactivated.',reactivate:'reactivated.',remove:'removed.'}[action];
    } catch (error) {
      status.textContent = error.message || 'Could not update the membership status.';
    } finally {
      busy = false;
      render();
    }
  }

  search.oninput = render;
  showRemoved.onclick = () => {
    removedView = !removedView;
    selected.clear();
    showRemoved.textContent = removedView ? 'Back to directory' : 'Show removed';
    showRemoved.setAttribute('aria-pressed',String(removedView));
    status.textContent = '';
    render();
  };
  bulk.onclick = () => confirmRemoval([...selected]);
  render();
  if (canManage) void loadSetupStatuses();
}
