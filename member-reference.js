export function connectMemberReference(db, openPage, closePage) {
  const launcher = document.querySelector('[data-page="Rules"]');
  launcher.onclick = menu;

  function node(tag, label) {
    const el = document.createElement(tag);
    if (label) el.textContent = label;
    return el;
  }

  function button(label, click, primary = false) {
    const el = node('button', label);
    el.type = 'button';
    if (primary) el.className = 'member-activity-link';
    el.onclick = click;
    return el;
  }

  function menu() {
    const panel = node('section');
    panel.className = 'member-account member-reference';
    panel.append(button('← Home', () => closePage(panel)), node('h2', 'Bylaws & Rules'),
      button('Bylaws', () => read('bylaws', 'Bylaws'), true),
      button('Handbook', () => read('handbook', 'Handbook'), true));
    openPage(panel);
  }

  async function read(slug, label, target) {
    const panel = node('section');
    panel.className = 'member-account member-reference';
    const title = node('h2', label);
    const status = node('p', 'Loading…');
    status.setAttribute('role', 'status');
    panel.append(button('← Bylaws & Rules', menu), title, status);
    openPage(panel);

    const {data:session, error:sessionError} = await db.auth.getSession();
    if (sessionError) {
      status.textContent = 'Could not check your sign-in. Please reopen the document.';
      return;
    }
    if (!session.session) {
      status.textContent = 'Sign in to read the club documents.';
      panel.append(button('Member login', () => {
        closePage(panel);
        document.querySelector('#login').click();
      }, true));
      return;
    }
    const {data,error} = await db.rpc('read_member_reference_document', {p_slug:slug});
    if (error || !data) {
      status.textContent = error ? 'Could not load this document. Please try again.' : 'An active membership is required to read this document.';
      return;
    }

    title.textContent = data.title;
    status.remove();
    if (data.subtitle) panel.append(node('p', data.subtitle));

    const contents = node('details');
    contents.className = 'lg-score-surface';
    const list = node('ul');
    contents.append(node('summary', 'Contents'), list);
    panel.append(contents);
    let destination;
    for (const section of data.sections) {
      const card = node('section');
      card.className = 'lg-score-surface member-reference-section';
      const heading = node('h3', section.title);
      if (section.title === target) destination = heading;
      heading.tabIndex = -1;
      card.append(heading);
      const item = node('li');
      item.append(button(section.title, () => {
        heading.focus({preventScroll:true});
        card.scrollIntoView({block:'start'});
        contents.open = false;
      }));
      list.append(item);

      for (const block of section.blocks) {
        if (typeof block === 'string') {
          card.append(node('p', block));
          if (slug === 'handbook' && block.startsWith('Penalties for violations of these rules')) {
            card.append(button('View bylaws — Membership, paragraphs (b)–(d)',
              () => read('bylaws', 'Bylaws', 'MEMBERSHIP - MISCELLANEOUS'), true));
          }
          continue;
        }
        if (!block.image || !/^[A-Za-z0-9+/=]+$/.test(block.image)) continue;
        const image = node('img');
        image.loading = 'lazy';
        image.src = 'data:image/jpeg;base64,' + block.image;
        image.alt = block.alt;
        card.append(image);
      }
      panel.append(card);
    }
    if (destination) {
      panel.insertBefore(button('← Handbook rules',
        () => read('handbook', 'Handbook', 'RULES & REGULATIONS')), title);
      destination.focus({preventScroll:true});
      destination.scrollIntoView({block:'start'});
    }
  }
}
