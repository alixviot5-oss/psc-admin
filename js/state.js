/* État partagé de l'application. */
import { buildInbox, DEFAULT_TEMPLATES } from './sav-model.js';
import { esc } from './util.js';

export const S = {
  shop: null,
  tz: 'Europe/Paris',
  currency: 'EUR',
  handle: '',
  orders: [],
  ordersLoadedAt: null,
  customers: [],
  customersComplete: true,
  customersLoadedAt: null,
  lowStock: [],
  settings: { templates: DEFAULT_TEMPLATES.map(function (t) { return Object.assign({}, t); }), slaHours: 24, accountUrl: '', tracker: { endpoint: '', token: '', key: '' } },
  settingsPersisted: true,
  errors: {},
  days: 30,
  inbox: [],
  drafts: {},
  now: function () { return new Date().toISOString(); }
};

export function rebuildInbox() {
  S.inbox = buildInbox(S.customers, S.now());
  return S.inbox;
}

export function savCounts() {
  const c = { all: S.inbox.length, new: 0, todo: 0, working: 0, answered: 0, resolved: 0, unread: 0, urgent: 0, active: 0, late: 0 };
  S.inbox.forEach(function (i) {
    c[i.status]++;
    if (i.unread) { c.unread++; }
    if (i.status !== 'resolved') {
      c.active++;
      if (i.ticket.urgency === 'urgent') { c.urgent++; }
      if (i.waitingHours >= S.settings.slaHours) { c.late++; }
    }
  });
  c.todoTotal = c.new + c.todo;
  return c;
}

export function adminUrl(path) {
  return 'https://admin.shopify.com/store/' + S.handle + '/' + String(path || '').replace(/^\//, '');
}

export function toast(message, tone) {
  const box = document.getElementById('toasts');
  if (!box) { return; }
  const el = document.createElement('div');
  el.className = 'toast toast--' + (tone || 'ok');
  el.innerHTML = esc(message);
  box.appendChild(el);
  setTimeout(function () { el.classList.add('toast--out'); }, 3600);
  setTimeout(function () { el.remove(); }, 4200);
}

export function setBanner(key, html, tone) {
  const box = document.getElementById('banners');
  if (!box) { return; }
  let el = box.querySelector('[data-banner="' + key + '"]');
  if (!html) { if (el) { el.remove(); } return; }
  if (!el) {
    el = document.createElement('div');
    el.setAttribute('data-banner', key);
    box.appendChild(el);
  }
  el.className = 'banner banner--' + (tone || 'warn');
  el.innerHTML = html;
}

export function go(hash) {
  if (location.hash === hash) { window.dispatchEvent(new HashChangeEvent('hashchange')); } else { location.hash = hash; }
}

export function updateBadge() {
  const c = savCounts();
  const el = document.getElementById('sav-badge');
  if (el) {
    el.hidden = c.todoTotal === 0;
    el.textContent = String(c.todoTotal);
  }
  document.title = (c.todoTotal ? '(' + c.todoTotal + ') ' : '') + 'PSC Admin';
}

export function pill(text, tone) { return '<span class="pill pill--' + (tone || 'neutral') + '">' + esc(text) + '</span>'; }
