import { S, adminUrl, pill } from './state.js';
import { esc, money, fdate, numId, toCSV, download, num } from './util.js';
import { orderStatusLabel, fulfillmentLabel, amount, currencyOf } from './stats.js';
import { loadCustomerOrders } from './api.js';
import { STATUS } from './sav-model.js';
import { toast } from './state.js';

const view = { filter: 'all', q: '', sort: 'recent', limit: 50 };

function savOf(c) { return S.inbox.filter(function (i) { return i.customer.id === c.id; }); }

function filtered() {
  const q = view.q.trim().toLowerCase();
  const list = S.customers.filter(function (c) {
    if (view.filter === 'sav' && !savOf(c).some(function (i) { return i.status !== 'resolved'; })) { return false; }
    if (view.filter === 'buyers' && c.orders < 1) { return false; }
    if (view.filter === 'vip' && !(c.orders >= 3 || c.spent >= 300)) { return false; }
    if (view.filter === 'subs' && c.marketing !== 'SUBSCRIBED') { return false; }
    if (view.filter === 'none' && c.orders > 0) { return false; }
    if (q && (c.name + ' ' + c.email + ' ' + c.phone + ' ' + c.tags.join(' ')).toLowerCase().indexOf(q) < 0) { return false; }
    return true;
  });
  list.sort(function (a, b) {
    if (view.sort === 'spent') { return b.spent - a.spent; }
    if (view.sort === 'orders') { return b.orders - a.orders; }
    if (view.sort === 'name') { return a.name.localeCompare(b.name, 'fr'); }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
  return list;
}

function table() {
  const all = filtered();
  const shown = all.slice(0, view.limit);
  if (!all.length) { return '<div class="card empty"><h3>Aucun client</h3><p>Aucun client ne correspond à ces filtres.</p></div>'; }
  let h = '<div class="card"><div class="table-wrap"><table class="table table--click"><thead><tr><th>Client</th><th>E-mail</th><th class="r">Commandes</th><th class="r">Dépensé</th><th>SAV</th><th>Inscrit le</th></tr></thead><tbody>';
  shown.forEach(function (c) {
    const open = savOf(c).filter(function (i) { return i.status !== 'resolved'; }).length;
    h += '<tr data-href="#/customers/' + numId(c.id) + '"><td><a href="#/customers/' + numId(c.id) + '"><strong>' + esc(c.name || '—') + '</strong></a>' + (c.marketing === 'SUBSCRIBED' ? ' ' + pill('Abonné', 'success') : '') + '</td><td>' + esc(c.email) + '</td><td class="r">' + c.orders + '</td><td class="r">' + esc(money(c.spent, c.currency)) + '</td><td>' + (open ? pill(open + ' ouverte' + (open > 1 ? 's' : ''), 'critical') : '<span class="muted">—</span>') + '</td><td>' + esc(fdate(c.createdAt, S.tz)) + '</td></tr>';
  });
  h += '</tbody></table></div></div>';
  h += '<p class="muted center">' + shown.length + ' sur ' + all.length + ' client' + (all.length > 1 ? 's' : '') + (all.length > shown.length ? ' · <button class="link" type="button" data-more="1">Afficher plus</button>' : '') + '</p>';
  return h;
}

export function renderList() {
  let h = '<div class="page-head"><div><h1>Clients</h1><p class="muted">' + num(S.customers.length) + ' client' + (S.customers.length > 1 ? 's' : '') + (S.customersComplete ? '' : ' (liste tronquée)') + '</p></div><div><button class="btn btn--sm" type="button" data-export="1">Exporter en CSV</button> <a class="btn btn--sm" href="' + esc(adminUrl('customers')) + '" target="_top">Ouvrir dans Shopify</a></div></div>';
  if (S.errors.customers) { return h + '<div class="card empty"><h3>Clients indisponibles</h3><p>' + esc(S.errors.customers) + '</p></div>'; }
  h += '<div class="seg seg--wide" role="group" aria-label="Filtre rapide">' + [['all', 'Tous'], ['sav', 'Avec SAV ouvert'], ['buyers', 'Acheteurs'], ['vip', 'Fidèles'], ['subs', 'Abonnés e-mail'], ['none', 'Sans commande']].map(function (x) { return '<button type="button" data-f="' + x[0] + '" class="' + (view.filter === x[0] ? 'is-on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
  h += '<div class="filters"><input type="search" id="c-q" placeholder="Rechercher : nom, e-mail, téléphone, étiquette…" value="' + esc(view.q) + '"><select id="c-sort">' + [['recent', 'Plus récents'], ['spent', 'Plus gros acheteurs'], ['orders', 'Plus de commandes'], ['name', 'Nom (A→Z)']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === view.sort ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select></div>';
  h += '<div id="c-list">' + table() + '</div>';
  return h;
}

export function bindList(root) {
  const refresh = function () { root.querySelector('#c-list').innerHTML = table(); };
  root.oninput = function (e) { if (e.target.id === 'c-q') { view.q = e.target.value; view.limit = 50; refresh(); } };
  root.onchange = function (e) { if (e.target.id === 'c-sort') { view.sort = e.target.value; refresh(); } };
  root.onclick = function (e) {
    const f = e.target.closest('[data-f]');
    if (f) { view.filter = f.getAttribute('data-f'); view.limit = 50; window.dispatchEvent(new CustomEvent('psc:rerender')); return; }
    if (e.target.closest('[data-more]')) { view.limit += 50; refresh(); return; }
    if (e.target.closest('[data-export]')) {
      const rows = [['Nom', 'E-mail', 'Téléphone', 'Commandes', 'Dépensé', 'Abonné e-mail', 'Étiquettes', 'Inscrit le', 'Demandes SAV']];
      filtered().forEach(function (c) { rows.push([c.name, c.email, c.phone, c.orders, c.spent.toFixed(2).replace('.', ','), c.marketing === 'SUBSCRIBED' ? 'oui' : 'non', c.tags.join(', '), fdate(c.createdAt, S.tz), savOf(c).length]); });
      download('clients-psc.csv', toCSV(rows));
      toast('Export des clients téléchargé.');
      return;
    }
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a')) { location.hash = tr.getAttribute('data-href'); }
  };
}

/* ------------------------------------------------------------------ détail */

function ordersTable(list) {
  if (!list.length) { return '<p class="muted pad">Aucune commande lisible pour ce client.</p>'; }
  return '<div class="table-wrap"><table class="table table--click"><thead><tr><th>Commande</th><th>Date</th><th>Paiement</th><th>Expédition</th><th class="r">Total</th></tr></thead><tbody>' + list.map(function (o) {
    const p = orderStatusLabel(o), f = fulfillmentLabel(o);
    return '<tr data-href="#/orders/' + numId(o.id) + '"><td><a href="#/orders/' + numId(o.id) + '"><strong>' + esc(o.name) + '</strong></a></td><td>' + esc(fdate(o.createdAt, S.tz)) + '</td><td>' + pill(p.text, p.tone) + '</td><td>' + pill(f.text, f.tone) + '</td><td class="r">' + esc(money(amount(o), currencyOf(o))) + '</td></tr>';
  }).join('') + '</tbody></table></div>';
}

export function renderDetail(id) {
  const c = S.customers.find(function (x) { return numId(x.id) === String(id); });
  if (!c) { return '<div class="page-head"><h1>Client introuvable</h1></div><div class="card empty"><p><a class="btn" href="#/customers">Retour aux clients</a></p></div>'; }
  const tickets = savOf(c);
  const local = S.orders.filter(function (o) { return o.customer && o.customer.id === c.id; });
  let h = '<p class="crumb"><a href="#/customers">← Clients</a></p>';
  h += '<div class="page-head"><div><h1>' + esc(c.name || c.email) + (c.marketing === 'SUBSCRIBED' ? ' ' + pill('Abonné aux e-mails', 'success') : '') + '</h1><p class="muted">Client depuis le ' + esc(fdate(c.createdAt, S.tz)) + '</p></div><div><a class="btn btn--primary" href="' + esc(adminUrl('customers/' + numId(c.id))) + '" target="_top">Ouvrir dans Shopify</a></div></div>';
  h += '<div class="kpis kpis--3"><div class="kpi"><span>Commandes</span><strong>' + c.orders + '</strong></div><div class="kpi"><span>Total dépensé</span><strong>' + esc(money(c.spent, c.currency)) + '</strong></div><div class="kpi"><span>Demandes SAV</span><strong>' + tickets.length + '</strong></div></div>';
  h += '<div class="detail"><div class="detail__main">';
  h += '<div class="card"><div class="card__head"><h2>Commandes</h2></div><div id="c-orders">' + ordersTable(local) + '</div></div>';
  h += '<div class="card"><div class="card__head"><h2>Demandes SAV</h2></div>';
  if (!tickets.length) { h += '<p class="muted pad">Aucune demande SAV.</p>'; }
  else { h += '<ul class="rows">' + tickets.map(function (i) { return '<li><a href="#/sav/' + esc(i.id) + '"><strong>' + esc(i.ticket.subject) + '</strong><span>' + esc(i.id) + (i.ticket.order ? ' · commande ' + esc(i.ticket.order.name) : '') + '</span></a><div class="rows__r">' + pill(STATUS[i.status], i.status === 'resolved' ? 'success' : i.status === 'answered' ? 'info' : 'critical') + '</div></li>'; }).join('') + '</ul>'; }
  h += '</div></div><aside class="detail__side"><div class="card pad"><h3>Coordonnées</h3><p><a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a></p>' + (c.phone ? '<p>' + esc(c.phone) + '</p>' : '') + '</div>';
  if (c.tags.length) { h += '<div class="card pad"><h3>Étiquettes</h3><p>' + c.tags.map(function (t) { return pill(t); }).join(' ') + '</p></div>'; }
  h += '</aside></div>';
  return h;
}

export function bindDetail(root, id) {
  root.onclick = function (e) {
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a')) { location.hash = tr.getAttribute('data-href'); }
  };
  const c = S.customers.find(function (x) { return numId(x.id) === String(id); });
  if (!c) { return; }
  /* commandes plus anciennes que celles déjà chargées */
  loadCustomerOrders(c.id).then(function (orders) {
    S.extraOrders = (S.extraOrders || []).filter(function (o) { return !orders.some(function (n) { return n.id === o.id; }); }).concat(orders);
    const box = root.querySelector('#c-orders');
    if (box) { box.innerHTML = ordersTable(orders); }
  }).catch(function () { /* on garde la liste locale */ });
}
