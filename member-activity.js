import {inboxAreas,inboxDate,markInboxRead,memberInbox} from './native/inbox-data.js';
import { loadMemberPickupOrders, money, statusLabels } from './restaurant-pickup.js';

const dateTime = new Intl.DateTimeFormat('en-US', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'America/Chicago'
});

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function button(label, action, variant = '') {
  const control = element('button', label, 'lg-action ' + variant);
  control.type = 'button';
  control.onclick = action;
  return control;
}

export function connectMemberActivity(db, openPage, closePage) {
  const login = document.querySelector('#login');
  const calendar = document.querySelector('#monthOpen');
  const clubInfo = document.querySelector('[data-page="Club information"]');
  if (clubInfo) clubInfo.onclick = clubInformation;

  function newPage(title, label, back) {
    const page = element('section', null, 'member-account lg-scorecard lg-member-info');
    const hero = element('div', null, 'lg-golf-hero');
    hero.append(button(label, () => {
      closePage(page);
      back?.();
    }, 'lg-back'), element('h2', title));
    const content = element('div', null, 'lg-score-content');
    page.append(hero,content);
    openPage(page);
    return {page,content};
  }

  function clubInformation() {
    const {page,content} = newPage('Club information','← Home');
    content.append(
      tile('Club calendar','Upcoming club events', () => { closePage(page);calendar.click(); }),
      tile('Member Activity','Pickup orders, restaurant purchases and dues', () => activity('← Club information', clubInformation)),
      tile('Notifications','Order pickup, guest approvals and event updates', () => inbox('← Club information', clubInformation)),
      tile('My account','Membership information and sign-in', () => { closePage(page);login.click(); })
    );
  }

  async function activity(backLabel = '← My account', back = () => login.click()) {
    const {page,content} = newPage('Member Activity',backLabel,back);
    const status = element('p','Loading member activity…');
    status.setAttribute('role','status');
    content.append(status);

    try {
      const person = await activePerson(page,content,status);
      if (!person) return;
      status.remove();
      const orders = element('section',null,'lg-score-surface lg-activity-card');
      const list = element('div',null,'lg-activity-orders');
      const feedback = element('p');
      feedback.setAttribute('role','status');
      const refresh = button('Refresh', loadOrders);
      refresh.setAttribute('aria-label','Refresh pickup orders');
      const header = element('div',null,'lg-activity-heading');
      header.append(element('h3','Pickup orders'),refresh);
      orders.append(header,feedback,list);
      content.append(
        orders,
        placeholder('Restaurant purchases','Posted restaurant purchases will appear here after restaurant records are connected.'),
        placeholder('Membership dues','Dues and payment history will appear here after club office records are connected.')
      );
      await loadOrders();

      async function loadOrders() {
        refresh.disabled = true;
        feedback.textContent = 'Loading pickup orders…';
        try {
          const rows = await loadMemberPickupOrders(db,person.id);
          list.replaceChildren(...rows.map(orderDetails));
          feedback.textContent = rows.length ? '' : 'No pickup orders yet.';
        } catch (error) {
          feedback.textContent = error.message || 'Unable to load pickup orders.';
        } finally {
          refresh.disabled = false;
        }
      }
    } catch (error) {
      status.textContent = error.message || 'Unable to load your member activity.';
    }
  }

  async function activePerson(page,content,status) {
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (!data.session) {
        status.textContent = 'Sign in to continue.';
        content.append(button('Member login', () => { closePage(page);login.click(); }, 'lg-primary'));
        return null;
      }

      const profile = await db.from('people').select('id,membership_id,active,account_eligible,account_status')
        .eq('user_id',data.session.user.id).maybeSingle();
      if (profile.error) throw profile.error;
      const person = profile.data;
      if (!person?.active || !person.account_eligible || person.account_status !== 'active' || !person.membership_id) {
        status.textContent = 'An active linked membership is required.';
        return null;
      }
      const membership = await db.from('memberships').select('id').eq('id',person.membership_id).eq('active',true).maybeSingle();
      if (membership.error) throw membership.error;
      if (!membership.data) {
        status.textContent = 'Your membership is inactive or unavailable.';
        return null;
      }

      return person;
  }

  async function inbox(backLabel='← My account', back=()=>login.click()) {
    const {page,content} = newPage('Notifications',backLabel,back);
    const status = element('p','Loading notifications…');
    status.setAttribute('role','status');
    content.append(status);
    try {
      const person = await activePerson(page,content,status);
      if (!person) return;
      const list = element('div',null,'lg-activity-orders');
      const controls = element('div',null,'lg-review-actions');
      const refresh = button('Refresh',()=>load());
      const all = button('Mark all read',()=>mark());
      all.hidden = true;
      controls.append(refresh,all);
      content.append(controls,list);
      await load();

      async function load() {
        refresh.disabled=all.disabled=true;
        try {
          const rows=await memberInbox(db,person.id);
          status.textContent=rows.length?'':'No notifications yet.';
          all.hidden=!rows.some(row=>!row.read_at);
          list.replaceChildren(...rows.map(row=>{
            const card=element('article',null,'lg-score-surface lg-inbox-item');
            card.append(element('h3',row.title),element('p',inboxDate.format(new Date(row.created_at))+' CT'+(row.read_at?'':' · New')));
            if(row.message)card.append(element('p',row.message));
            const actions=element('div',null,'lg-inbox-actions');
            if (row.kind === 'golf_score' && row.source_id) {
              const link = element('a','View your scorecard ›','lg-action lg-primary');
              link.href = './members?scorecard=' + encodeURIComponent(row.source_id);
              actions.append(link);
            } else if (inboxAreas[row.kind]) actions.append(button(inboxAreas[row.kind]+' ›',()=>{
              closePage(page);
              if(row.kind==='calendar')calendar.click();
              else document.querySelector('[data-page="'+inboxAreas[row.kind]+'"]').click();
            },'lg-primary'));
            if(!row.read_at) actions.append(button('Mark read',()=>mark(row.id)));
            card.append(actions);
            return card;
          }));
        } catch(error) {status.textContent=error.message||'Unable to load notifications.';}
        finally {refresh.disabled=all.disabled=false;}
      }

      async function mark(id) {
        for(const control of content.querySelectorAll('button'))control.disabled=true;
        try {await markInboxRead(db,person.id,id);await load();}
        catch(error){status.textContent=error.message||'Unable to update notifications.';}
        finally {for(const control of content.querySelectorAll('button'))control.disabled=false;}
      }
    } catch(error){status.textContent=error.message||'Unable to load notifications.';}
  }

  return { open: () => activity(), inbox: () => inbox() };
}

function tile(title, subtitle, action) {
  const control = button('',action,'lg-info-tile');
  const label = element('span');
  label.append(element('strong',title),element('small',subtitle));
  control.append(label,element('span','›','lg-info-arrow'));
  return control;
}

function placeholder(title, description) {
  const card = element('section',null,'lg-score-surface lg-activity-card');
  card.append(element('h3',title),element('p',description));
  return card;
}

function orderDetails(order) {
  const details = element('details',null,'lg-activity-order');
  const summary = element('summary');
  const primary = element('span');
  primary.append(element('strong',statusLabels[order.status] ?? 'Order'),element('small',dateTime.format(new Date(order.created_at)) + ' CT'));
  summary.append(primary,element('span',money(order.total_cents)));
  const items = element('ul');
  for (const item of order.items) items.append(element('li',item.quantity + ' × ' + item.name));
  details.append(summary,items);
  return details;
}
