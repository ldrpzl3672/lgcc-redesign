export const statusLabels = {
  placed: 'Placed',
  preparing: 'Preparing',
  ready: 'Ready for pickup',
  picked_up: 'Picked up',
  cancelled: 'Cancelled'
};

export const activeStatuses = ['placed', 'preparing', 'ready'];
export const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = cents => currency.format(cents / 100);
const orderTime = new Intl.DateTimeFormat('en-US', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Chicago' });

function element(tag, text) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  return node;
}

function button(label, action) {
  const node = element('button', label);
  node.type = 'button';
  node.onclick = action;
  return node;
}

function value({ data, error }) {
  if (error) throw error;
  return data;
}

export async function loadMemberPickupOrders(db, personId) {
  return value(await db.from('restaurant_pickup_orders').select('items,total_cents,status,created_at')
    .eq('person_id',personId).order('created_at',{ascending:false}).order('id',{ascending:false}).limit(25));
}

function orderCard(order, staff = false) {
  const card = element('article');
  card.className = staff ? 'board-post' : 'account-panel';
  card.append(element('strong', statusLabels[order.status]), element('p', orderTime.format(new Date(order.created_at)) + ' CT'));
  if (staff) card.append(element('p', order.customer_name + ' · Member #' + order.membership_number));
  const items = element('ul');
  for (const item of order.items) items.append(element('li', item.quantity + ' × ' + item.name));
  card.append(items, element('p', money(order.total_cents)));
  return card;
}

export function connectMemberDining(db, openPage, closePage, clubDate) {
  document.querySelector('[data-page="Dining"]').onclick = () => {
    const cart = new Map();
    let person = null;
    let orderingOpen = false;
    let request;
    let requestSent = false;

    function page(title, backLabel, backAction) {
      const panel = element('section');
      panel.className = 'member-account restaurant-pickup';
      panel.append(button(backLabel, () => backAction(panel)), element('h2', title));
      openPage(panel);
      return panel;
    }

    async function dining() {
      const panel = page('Sammy’s at the Club', '← Home', closePage);
      const status = element('p', 'Loading…');
      const actions = element('div');
      actions.className = 'pickup-actions';
      status.setAttribute('role', 'status');
      panel.append(status, actions);
      try {
        const { session } = value(await db.auth.getSession());
        if (session) {
          person = value(await db.from('people').select('id,membership_id,active,account_status,account_eligible').eq('user_id', session.user.id).maybeSingle());
          if (!person?.membership_id || !person.active || !person.account_eligible || person.account_status !== 'active'
            || !value(await db.from('memberships').select('id').eq('id', person.membership_id).eq('active',true).maybeSingle())) person = null;
        }
        const [specials, menu, open] = (await Promise.all([
          db.from('restaurant_specials').select('title,description,price').eq('published',true).eq('special_date',clubDate()),
          db.from('restaurant_menu').select('id,name,category,description,price,available').eq('published',true).order('category').order('name'),
          db.from('restaurant_schedule_status').select('status').maybeSingle()
        ])).map(value);
        orderingOpen = open?.status === 'open';
        status.textContent = requestSent
          ? 'The previous order is awaiting confirmation. Check My orders or retry the same order.'
          : orderingOpen ? '' : 'Pickup ordering is closed.';
        if (person) actions.append(button('My orders', () => orders()));
        else if (orderingOpen && !session) actions.append(button('Member login', () => {
          closePage(panel);
          document.querySelector('#login').click();
        }));
        else if (orderingOpen) status.textContent = 'Pickup ordering requires an active linked membership.';

        const reviewButton = button('Review order', review);
        const refreshCart = () => {
          const count = [...cart.values()].reduce((total, item) => total + item.quantity, 0);
          reviewButton.textContent = 'Review order (' + count + ')';
          reviewButton.disabled = !count;
        };
        if (person && (orderingOpen || requestSent)) {
          actions.prepend(reviewButton);
          refreshCart();
        }

        panel.append(element('h3','Today’s specials'));
        if (!specials.length) panel.append(element('p','No specials posted today.'));
        for (const special of specials) menuCard(special);
        panel.append(element('h3','Menu'));
        if (!menu.length) panel.append(element('p','Menu coming soon.'));
        let category;
        for (const item of menu) {
          if (item.category !== category) {
            category = item.category;
            if (category) panel.append(element('h4',category));
          }
          menuCard(item);
        }

        function menuCard(item) {
          const card = element('article');
          card.className = 'account-panel';
          const cents = item.price == null ? null : Math.round(Number(item.price) * 100);
          card.append(element('strong',(item.title || item.name) + (cents == null ? '' : ' · ' + money(cents))));
          if (item.description) card.append(element('p',item.description));
          if (item.available === false) card.append(element('p','Currently unavailable'));
          if (person && orderingOpen && item.id && item.available && cents != null && cents >= 0) {
            const add = button('Add ' + item.name, () => {
              const prior = cart.get(item.id);
              const count = [...cart.values()].reduce((total, line) => total + line.quantity, 0);
              if (count >= 30 || (prior?.quantity ?? 0) >= 20 || (!prior && cart.size >= 20)) {
                status.textContent = 'The cart limit is 30 items, with up to 20 of one item and 20 different items.';
                return;
              }
              request = null;
              requestSent = false;
              cart.set(item.id, { id: item.id, name: item.name, price_cents: cents, quantity: (prior?.quantity ?? 0) + 1 });
              status.textContent = item.name + ' added.';
              refreshCart();
            });
            add.disabled = requestSent;
            card.append(add);
          }
          panel.append(card);
        }
      } catch (error) {
        status.textContent = error.message || 'Dining information is temporarily unavailable.';
      }
    }

    function review() {
      const panel = page('Review pickup order', '← Dining', dining);
      const lines = element('div');
      const total = element('p');
      const status = element('p');
      status.setAttribute('role','status');
      const submit = button('Place pickup order', async () => {
        submit.disabled = true;
        for (const control of panel.querySelectorAll('button')) control.disabled = true;
        status.textContent = 'Sending order…';
        refresh.hidden = true;
        request ??= crypto.randomUUID();
        requestSent = true;
        try {
          value(await db.rpc('place_restaurant_pickup', { p_request: request, p_items: [...cart.values()] }));
          cart.clear();
          request = null;
          requestSent = false;
          await orders('Order placed.');
        } catch (error) {
          if (error.code === 'P0001') {
            requestSent = false;
            status.textContent = error.message;
            refresh.hidden = !error.message.includes('Refresh the menu');
          } else {
            status.textContent = 'Order status could not be confirmed. Retry this order or check My orders before starting a new one.';
          }
          for (const control of panel.querySelectorAll('button')) control.disabled = false;
          render();
        }
      });

      function render() {
        lines.replaceChildren();
        for (const item of cart.values()) {
          const line = element('div');
          line.className = 'pickup-line';
          const remove = button(item.quantity > 1 ? 'Remove one' : 'Remove', () => {
            if (item.quantity > 1) item.quantity--;
            else cart.delete(item.id);
            request = null;
            render();
          });
          remove.setAttribute('aria-label','Remove one ' + item.name);
          remove.disabled = requestSent;
          line.append(element('span',item.quantity + ' × ' + item.name), element('span',money(item.quantity * item.price_cents)), remove);
          lines.append(line);
        }
        total.textContent = 'Total ' + money([...cart.values()].reduce((sum, item) => sum + item.quantity * item.price_cents, 0));
        submit.disabled = !cart.size;
      }

      const refresh = button('Reload menu and clear cart', () => {
        cart.clear();
        request = null;
        dining();
      });
      refresh.hidden = true;
      panel.append(lines, total, element('p','Payment uses your club member number. Pickup at Sammy’s.'), submit, status, refresh);
      render();
    }

    async function orders(message = '') {
      const panel = page('My pickup orders', '← Dining', dining);
      const status = element('p',message);
      const list = element('div');
      status.setAttribute('role','status');
      const reload = button('Refresh orders', load);
      panel.append(reload, status, list);
      await load();
      async function load() {
        reload.disabled = true;
        try {
          const rows = await loadMemberPickupOrders(db,person.id);
          list.replaceChildren(...rows.map(row => orderCard(row)));
          if (!rows.length) list.textContent = 'No pickup orders yet.';
          status.textContent = message;
        } catch (error) {
          status.textContent = error.message || 'Pickup orders could not be loaded.';
        } finally {
          reload.disabled = false;
        }
      }
    }

    dining();
  };
}

export async function showPickupQueue(db, controls) {
  const panel = element('section');
  panel.append(element('h3','Pickup orders'));
  const actions = element('div');
  actions.className = 'choices';
  const status = element('p');
  status.setAttribute('role','status');
  const list = element('div');
  const reload = button('Refresh orders', load);
  const history = button('Show completed', () => {
    completed = !completed;
    signature = null;
    history.textContent = completed ? 'Show active orders' : 'Show completed';
    load();
  });
  actions.append(reload,history);
  panel.append(actions,status,list);
  controls.append(panel);
  let completed = false;
  let signature = null;
  let updating = false;
  await load();
  if (!panel.isConnected) return;
  const timer = setInterval(() => {
    if (!panel.isConnected) {
      clearInterval(timer);
      return;
    }
    if (!document.hidden && !completed && !updating && !reload.disabled
      && !panel.contains(document.activeElement) && !panel.querySelector('[data-confirming]')) load('', true);
  }, 15000);

  async function load(message = '', automatic = false) {
    reload.disabled = history.disabled = true;
    if (!automatic) status.textContent = typeof message === 'string' ? message : '';
    try {
      let query = db.from('restaurant_pickup_orders').select('id,customer_name,membership_number,items,total_cents,status,created_at');
      query = completed ? query.in('status',['picked_up','cancelled']) : query.in('status',activeStatuses);
      const orders = value(await query.order('created_at',{ascending:!completed}).limit(50));
      const nextSignature = JSON.stringify(orders.map(order => [order.id, order.status]));
      if (automatic && (updating || panel.contains(document.activeElement) || panel.querySelector('[data-confirming]') || signature === nextSignature)) return;
      signature = nextSignature;
      list.replaceChildren();
      if (!orders.length) list.textContent = completed ? 'No completed orders.' : 'No active pickup orders.';
      for (const order of orders) {
        const card = orderCard(order,true);
        const next = {placed:'preparing', preparing:'ready', ready:'picked_up'}[order.status];
        if (next) {
          const controls = element('div');
          controls.className = 'choices';
          const advance = button('Mark ' + statusLabels[next].toLowerCase(), () => change(next));
          const cancel = button('Cancel order', () => {
            controls.setAttribute('data-confirming','');
            controls.replaceChildren(button('Confirm cancellation', () => change('cancelled')),button('Keep order', reset));
          });
          function reset() {
            controls.removeAttribute('data-confirming');
            controls.replaceChildren(advance,cancel);
          }
          async function change(state) {
            if (updating) return;
            updating = true;
            [...controls.children].forEach(control => { control.disabled = true; });
            try {
              const updated = value(await db.rpc('advance_restaurant_pickup',{p_order:order.id,p_expected:order.status,p_next:state}));
              await load(updated ? 'Order updated.' : 'Another staff member updated this order.');
            } catch (error) {
              status.textContent = error.message || 'Unable to update the order.';
              reset();
              advance.disabled = cancel.disabled = false;
            } finally {
              updating = false;
            }
          }
          reset();
          card.append(controls);
        }
        list.append(card);
      }
    } catch (error) {
      if (!automatic) status.textContent = error.message || 'Unable to load pickup orders.';
    } finally {
      reload.disabled = history.disabled = false;
    }
  }
}
