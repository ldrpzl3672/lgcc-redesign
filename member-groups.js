const make = (tag, text) => {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  return node;
};

function button(label, action, primary = false) {
  const node = make('button', label);
  node.type = 'button';
  if (primary) node.className = 'member-activity-link';
  node.onclick = action;
  return node;
}

export function connectMemberGroups(db, openPage, closePage) {
  document.querySelector('[data-page="Groups"]').onclick = groups;

  function page(title, backLabel, previous) {
    const panel = make('section');
    panel.className = 'member-account member-groups';
    const status = make('p');
    status.setAttribute('role', 'status');
    const content = make('div');
    const header = make('div');
    header.className = 'lgcc-card-header';
    header.append(button(backLabel, () => previous ? previous() : closePage(panel)), make('h2', title));
    content.className = 'lgcc-card-stack';
    panel.append(header,status,content);
    openPage(panel);
    return {panel, status, content};
  }

  async function rpc(action, group, text, person) {
    const {data,error} = await db.rpc('member_group_messages', {
      p_action:action, p_group:group ?? null, p_text:text ?? null, p_person:person ?? null,
    });
    if (error) throw error;
    return data;
  }

  async function groups() {
    const view = page('Private groups', '← Home');
    view.status.textContent = 'Loading groups…';
    try {
      const {data,error} = await db.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        view.status.textContent = 'Sign in to open your private groups.';
        view.content.append(button('Member login', () => {
          closePage(view.panel);
          document.querySelector('#login').click();
        },true));
        return;
      }
      const entries = await rpc('list');
      view.status.textContent = '';
      view.content.append(button('Create group', create, true));
      if (!entries.length) view.content.append(make('p','You haven’t joined any groups yet.'));
      for (const group of entries) {
        const open = button(group.name + ' ›', () => chat(group), true);
        if (!group.owner) {
          view.content.append(open);
          continue;
        }
        const card = make('div');
        card.className = 'lg-owned-group-card';
          const removeGroup = button('', async () => {
            if (removeGroup.disabled || !confirm('Permanently delete “' + group.name + '” and its messages for everyone?')) return;
            removeGroup.disabled = true;
            view.status.textContent = 'Deleting group…';
            try {
              const {error} = await db.rpc('delete_member_message_group', {p_group:group.id});
              if (error) throw error;
              if (view.panel.isConnected) await groups();
            } catch (error) {
              view.status.textContent = error.message || 'Could not delete this group.';
              removeGroup.disabled = false;
            }
          });

        removeGroup.setAttribute('aria-label','Delete ' + group.name);
        removeGroup.title = 'Delete group';
        removeGroup.innerHTML = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2m3 0-1 14H6L5 6m5 4v6m4-6v6"/></svg>';
        card.append(open,removeGroup);
        view.content.append(card);
      }
    } catch(error) {
      view.status.textContent = error.message;
    }
  }

  function form(labelText, submitText, max, work, multiline = false) {
    const element = make('form');
    const label = make('label',labelText);
    const input = make(multiline ? 'textarea' : 'input');
    input.required = true;
    input.maxLength = max;
    if (multiline) input.rows = 3;
    const send = make('button',submitText);
    send.type = 'submit';
    const status = make('p');
    status.setAttribute('role','status');
    label.append(input);
    element.append(label,send,status);
    element.onsubmit = async event => {
      event.preventDefault();
      if (!input.value.trim() || send.disabled) return;
      input.readOnly = send.disabled = true;
      status.textContent = '';
      try {
        await work(input.value.trim());
        input.value = '';
      } catch(error) {
        status.textContent = error.message;
      } finally {
        input.readOnly = send.disabled = false;
      }
    };
    return element;
  }

  function create() {
    const view = page('Create private group','← Groups',groups);
    view.content.append(form('Group name','Create group',80,async name => {
      await chat(await rpc('create',null,name));
    }));
  }

  async function chat(group) {
    const view = page(group.name,'← Groups',groups);
    const controls = make('div');
    const messages = make('div');
    messages.className = 'member-group-posts';
    view.content.append(controls,messages);
    let lastPost;
    let loading = false;
    let ready = false;

    async function load() {
      if (loading) return;
      loading = true;
      try {
        const data = await rpc('read',group.id);
        if (!view.panel.isConnected) return;
        view.status.textContent = '';
        if (!ready) {
          controls.append(button('Group members',()=>manage(group)));
          view.content.append(form('Message','Send',2000,async body => {
            await rpc('send',group.id,body);
            await load();
          },true));
          ready = true;
        }
        const latest = data.posts.at(-1)?.id ?? null;
        if (latest === lastPost) return;
        lastPost = latest;
        messages.replaceChildren();
        for (const post of data.posts) {
          const card = make('article');
          card.className = 'lg-score-surface';
          const date = make('small',new Date(post.created_at).toLocaleString());
          card.append(make('strong',post.author),date,make('p',post.body));
          messages.append(card);
        }
        if (!data.posts.length) messages.append(make('p','No messages yet.'));
        messages.scrollTop = messages.scrollHeight;
      } catch(error) {
        view.status.textContent = error.message;
      } finally {
        loading = false;
      }
    }

    await load();
    const timer = setInterval(() => {
      if (!view.panel.isConnected) clearInterval(timer);
      else if (!document.hidden) load();
    }, 8000);
  }

  async function manage(group) {
    const view = page('Group members','← Messages',()=>chat(group));
    try {
      const data = await rpc('read',group.id);
      const list = make('ul');
      list.className = 'lgcc-card-stack lg-group-roster';
      for (const member of data.members) {
        const item = make('li');
        item.className = 'lgcc-card lg-group-person';
        item.append(make('strong',member.name));
        if (member.owner) item.append(make('span','Owner'));
        if (data.owner && !member.owner) item.append(button('Remove',async()=>{
          if (!confirm('Remove '+member.name+' from this group?')) return;
          try { await rpc('remove',group.id,null,member.id); await manage(group); }
          catch(error) { view.status.textContent = error.message; }
        }));
        list.append(item);
      }
      view.content.append(list);
      if (!data.owner) {
        view.content.append(button('Leave group',async()=>{
          if (!confirm('Leave this private group?')) return;
          try { await rpc('leave',group.id); await groups(); }
          catch(error) { view.status.textContent = error.message; }
        }));
        return;
      }
      view.content.append(button('Add members', () => addMembers(group), true));
    } catch(error) {
      view.status.textContent = error.message;
    }
  }

  async function addMembers(group) {
    const view = page('Add members','← Group members',()=>manage(group));
    view.status.textContent = 'Loading members…';
    const {data,error} = await db.rpc('member_group_roster',{p_group:group.id});
    if (error || !data?.length) {
      view.status.textContent = error ? error.message : 'Everyone eligible is already in this group.';
      return;
    }
    view.status.textContent = '';
    const list = make('div');
    list.className = 'lg-group-checklist';
    const selected = new Set();
    const save = button('Add selected', async () => {
      if (!selected.size) return;
      for (const control of view.panel.querySelectorAll('button,input')) control.disabled = true;
      try {
        const {error} = await db.rpc('member_group_roster',{p_group:group.id,p_people:[...selected]});
        if (error) throw error;
        await manage(group);
      } catch (error) {
        view.status.textContent = error.message;
        for (const control of view.panel.querySelectorAll('button,input')) control.disabled = false;
      }
    },true);
    save.disabled = true;
    for (const person of data) {
      const label = make('label');
      const check = make('input');
      check.type = 'checkbox';
      check.onchange = () => {
        if (check.checked) selected.add(person.id);
        else selected.delete(person.id);
        save.disabled = selected.size === 0;
        save.textContent = selected.size ? 'Add selected (' + selected.size + ')' : 'Add selected';
      };
      label.append(check,make('span',person.name));
      list.append(label);
    }
    view.content.append(list,save);
  }
}
