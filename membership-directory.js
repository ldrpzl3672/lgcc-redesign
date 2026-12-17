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
  let removedView = false;
  let busy = false;

  function render() {
    list.replaceChildren();
    const query = search.value.trim().toLowerCase();
    const visible = memberships.filter(m => Boolean(m.removed_at) === removedView
      && (m.membership_number + ' ' + (m.household_name || '')).toLowerCase().includes(query));
    for (const m of visible) {
      const card = document.createElement('div');
      card.className = 'membership-lifecycle-card';
      const identity = '#' + m.membership_number + ' · ' + (m.household_name || 'Household');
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
      name.textContent = identity + ' · ' + (removedView ? 'Removed' : m.active ? 'Active' : 'Inactive');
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
}
