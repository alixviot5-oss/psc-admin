import { S, adminUrl, pill, toast } from './state.js';
import { esc, money, fdate, fdatetime, numId, toCSV, download } from './util.js';
import { orderStatusLabel, fulfillmentLabel, amount, refunded, currencyOf, isPre, needsShipping, trackingOf, itemsCount, isCancelled } from './stats.js';
import { STATUS } from './sav-model.js';

const view = { f: 'all', pay: 'all', ful: 'all', q: '', sort: 'new', limit: 40 };

export function setFilterFromHash(query) {
  view.f = 'all'; view.pay = 'all'; view.ful = 'all'; view.q = ''; view.limit = 40;
  const p = new URLSearchParams(query || '');
  const f = p.get('f');
  if (f === 'toship') { view.f = 'toship'; }
  if (f === 'pre') { view.f = 'pre'; }
}

function filtered() {
  const q = view.q.trim().toLowerCase();
  let list = S.orders.filter(function (o) {
    if (view.f === 'toship' && !needsShipping(o)) { return false; }
    if (view.f === 'pre' && !(isPre(o) && needsShipping(o))) { return false; }
    if (view.pay !== 'all') {
      const st = isCancelled(o) ? 'cancelled' : o.displayFinancialStatus === 'REFUNDED' ? 'refunded' : o.displayFinancialStatus === 'PENDING' ? 'pending' : 'paid';
      if (st !== view.pay) { return false; }
    }
    if (view.ful !== 'all') {
      const map = { unfulfilled: ['UNFULFILLED', 'IN_PROGRESS', 'ON_HOLD', 'SCHEDULED'], fulfilled: ['FULFILLED'], partial: ['PARTIALLY_FULFILLED'] };
      if (map[view.ful].indexOf(o.displayFulfillmentStatus) < 0) { return false; }
    }
    if (q) {
      const hay = [o.name, o.email, o.customer && o.customer.displayName, o.shippingAddress && o.shippingAddress.city, (o.lineItems.nodes || []).map(function (l) { return l.title; }).join(' ')].join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) { return false; }
    }
    return true;
  });
  list = list.slice().sort(function (a, b) {
    if (view.sort === 'old') { return Date.parse(a.createdAt) - Date.parse(b.createdAt); }
    if (view.sort === 'total') { return amount(b) - amount(a); }
    return Date.parse(b.createdAt) - Date.parse(a.createdAt);
  });
  return list;
}

function select(id, value, options) {
  return '<select id="' + id + '">' + options.map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === value ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>';
}

function list() {
  const all = filtered();
  const shown = all.slice(0, view.limit);
  let h = '';
  if (!all.length) { return '<div class="card empty"><h3>Aucune commande</h3><p>Aucune commande ne correspond à ces filtres.</p></div>'; }
  h += '<div class="card"><div class="table-wrap"><table class="table table--click"><thead><tr><th>Commande</th><th>Date</th><th>Client</th><th>Paiement</th><th>Expédition</th><th class="r">Articles</th><th class="r">Total</th></tr></thead><tbody>';
  shown.forEach(function (o) {
    const p = orderStatusLabel(o), f = fulfillmentLabel(o);
    h += '<tr data-href="#/orders/' + numId(o.id) + '"><td><a href="#/orders/' + numId(o.id) + '"><strong>' + esc(o.name) + '</strong></a>' + (isPre(o) ? ' ' + pill('Précommande', 'info') : '') + '</td><td>' + esc(fdate(o.createdAt, S.tz)) + '</td><td>' + esc(o.customer ? o.customer.displayName : o.email || '—') + '</td><td>' + pill(p.text, p.tone) + '</td><td>' + pill(f.text, f.tone) + '</td><td class="r">' + itemsCount(o) + '</td><td class="r">' + esc(money(amount(o), currencyOf(o))) + '</td></tr>';
  });
  h += '</tbody></table></div></div>';
  h += '<p class="muted center">' + shown.length + ' sur ' + all.length + ' commande' + (all.length > 1 ? 's' : '') + (all.length > shown.length ? ' · <button type="button" class="link" data-more="1">Afficher plus</button>' : '') + '</p>';
  return h;
}

export function renderList() {
  if (S.errors.orders) { return '<div class="page-head"><h1>Commandes</h1></div><div class="card empty"><h3>Commandes indisponibles</h3><p>' + esc(S.errors.orders) + '</p></div>'; }
  let h = '<div class="page-head"><div><h1>Commandes</h1><p class="muted">Les 12 derniers mois · ' + S.orders.length + ' commande' + (S.orders.length > 1 ? 's' : '') + '</p></div><div><button class="btn btn--sm" type="button" data-export="1">Exporter en CSV</button> <a class="btn btn--sm" href="' + esc(adminUrl('orders')) + '" target="_top">Ouvrir dans Shopify</a></div></div>';
  h += '<div class="seg seg--wide" role="group" aria-label="Filtre rapide">' +
    [['all', 'Toutes'], ['toship', 'À expédier'], ['pre', 'Précommandes à livrer']].map(function (x) { return '<button type="button" data-f="' + x[0] + '" class="' + (view.f === x[0] ? 'is-on' : '') + '">' + x[1] + '</button>'; }).join('') + '</div>';
  h += '<div class="filters"><input type="search" id="o-q" placeholder="Rechercher : n° de commande, client, produit, ville…" value="' + esc(view.q) + '">' +
    select('o-pay', view.pay, [['all', 'Tous les paiements'], ['paid', 'Payées'], ['pending', 'Paiement en attente'], ['refunded', 'Remboursées'], ['cancelled', 'Annulées']]) +
    select('o-ful', view.ful, [['all', 'Toutes les expéditions'], ['unfulfilled', 'À expédier'], ['partial', 'Partielles'], ['fulfilled', 'Expédiées']]) +
    select('o-sort', view.sort, [['new', 'Plus récentes'], ['old', 'Plus anciennes'], ['total', 'Montant décroissant']]) + '</div>';
  h += '<div id="o-list">' + list() + '</div>';
  return h;
}

export function bindList(root) {
  const refresh = function () { root.querySelector('#o-list').innerHTML = list(); };
  root.oninput = function (e) {
    if (e.target.id === 'o-q') { view.q = e.target.value; view.limit = 40; refresh(); }
  };
  root.onchange = function (e) {
    if (e.target.id === 'o-pay') { view.pay = e.target.value; }
    else if (e.target.id === 'o-ful') { view.ful = e.target.value; }
    else if (e.target.id === 'o-sort') { view.sort = e.target.value; }
    else { return; }
    view.limit = 40;
    refresh();
  };
  root.onclick = function (e) {
    const f = e.target.closest('[data-f]');
    if (f) { view.f = f.getAttribute('data-f'); view.limit = 40; window.dispatchEvent(new CustomEvent('psc:rerender')); return; }
    if (e.target.closest('[data-more]')) { view.limit += 40; refresh(); return; }
    if (e.target.closest('[data-export]')) {
      const rows = [['Commande', 'Date', 'Client', 'E-mail', 'Paiement', 'Expédition', 'Articles', 'Total', 'Remboursé', 'Ville', 'Suivi']];
      filtered().forEach(function (o) {
        rows.push([o.name, fdatetime(o.createdAt, S.tz), o.customer ? o.customer.displayName : '', o.email || '', orderStatusLabel(o).text, fulfillmentLabel(o).text, itemsCount(o), amount(o).toFixed(2).replace('.', ','), refunded(o).toFixed(2).replace('.', ','), o.shippingAddress ? o.shippingAddress.city : '', trackingOf(o).map(function (t) { return t.number; }).filter(Boolean).join(' / ')]);
      });
      download('commandes-psc.csv', toCSV(rows));
      toast('Export des commandes téléchargé.');
      return;
    }
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a')) { location.hash = tr.getAttribute('data-href'); }
  };
}

/* ------------------------------------------------------------------ détail */

export function renderDetail(id) {
  const o = S.orders.find(function (x) { return numId(x.id) === String(id); }) || (S.extraOrders || []).find(function (x) { return numId(x.id) === String(id); });
  if (!o) { return '<div class="page-head"><h1>Commande introuvable</h1></div><div class="card empty"><p>Cette commande n’est pas dans les commandes chargées (12 derniers mois).</p><p><a class="btn" href="#/orders">Retour aux commandes</a></p></div>'; }
  const p = orderStatusLabel(o), f = fulfillmentLabel(o);
  const cur = currencyOf(o);
  const tr = trackingOf(o);
  const tickets = S.inbox.filter(function (i) { return i.ticket.order && numId(i.ticket.order.id) === numId(o.id); });
  let h = '<p class="crumb"><a href="#/orders">← Commandes</a></p>';
  h += '<div class="page-head"><div><h1>' + esc(o.name) + ' ' + pill(p.text, p.tone) + ' ' + pill(f.text, f.tone) + (isPre(o) ? ' ' + pill('Précommande', 'info') : '') + '</h1><p class="muted">' + esc(fdatetime(o.createdAt, S.tz)) + (o.cancelledAt ? ' · annulée le ' + esc(fdate(o.cancelledAt, S.tz)) : '') + '</p></div><div><a class="btn btn--primary" href="' + esc(adminUrl('orders/' + numId(o.id))) + '" target="_top">Ouvrir dans Shopify</a></div></div>';
  h += '<div class="detail">';
  h += '<div class="detail__main">';
  h += '<div class="card"><div class="card__head"><h2>Articles</h2></div><ul class="lines">';
  (o.lineItems.nodes || []).forEach(function (l) {
    const props = (l.customAttributes || []).filter(function (a) { return a.key && a.key.charAt(0) !== '_'; });
    h += '<li>' + (l.image ? '<img src="' + esc(l.image.url) + '" alt="" loading="lazy">' : '<span class="rank__ph"></span>') + '<div><strong>' + esc(l.title) + '</strong>' + (l.sku ? '<small>' + esc(l.sku) + '</small>' : '') + props.map(function (a) { return '<small>' + esc(a.key) + ' : ' + esc(a.value) + '</small>'; }).join('') + '</div><span class="muted">× ' + l.quantity + '</span><b>' + esc(money(l.discountedTotalSet.shopMoney.amount, cur)) + '</b></li>';
  });
  h += '</ul><ul class="stat-list"><li><span>Sous-total</span><b>' + esc(money(o.subtotalPriceSet.shopMoney.amount, cur)) + '</b></li><li><span>Livraison</span><b>' + esc(money(o.totalShippingPriceSet.shopMoney.amount, cur)) + '</b></li><li><span>Total</span><b>' + esc(money(amount(o), cur)) + '</b></li>' + (refunded(o) ? '<li><span>Remboursé</span><b>− ' + esc(money(refunded(o), cur)) + '</b></li>' : '') + '</ul></div>';
  h += '<div class="card"><div class="card__head"><h2>Suivi du colis</h2></div>';
  if (!tr.length) { h += '<p class="muted pad">' + (needsShipping(o) ? 'Pas encore expédiée : aucun numéro de suivi.' : 'Aucun numéro de suivi enregistré.') + '</p>'; }
  else { h += '<ul class="rows">' + tr.map(function (t) { return '<li><span><strong>' + esc(t.company || 'Transporteur') + '</strong><small>' + esc(t.number || '') + '</small></span>' + (t.url ? '<a class="link" href="' + esc(t.url) + '" target="_blank" rel="noopener">Suivre le colis</a>' : '') + '</li>'; }).join('') + '</ul>'; }
  h += '</div>';
  h += '<div class="card"><div class="card__head"><h2>Demandes SAV liées</h2></div>';
  if (!tickets.length) { h += '<p class="muted pad">Aucune demande SAV sur cette commande.</p>'; }
  else { h += '<ul class="rows">' + tickets.map(function (i) { return '<li><a href="#/sav/' + esc(i.id) + '"><strong>' + esc(i.ticket.subject) + '</strong><span>' + esc(i.id) + '</span></a><div class="rows__r">' + pill(STATUS[i.status], i.status === 'resolved' ? 'success' : 'critical') + '</div></li>'; }).join('') + '</ul>'; }
  h += '</div></div>';
  h += '<aside class="detail__side">';
  h += '<div class="card pad"><h3>Client</h3>' + (o.customer ? '<p><a href="#/customers/' + numId(o.customer.id) + '"><strong>' + esc(o.customer.displayName) + '</strong></a></p>' : '<p class="muted">Client invité</p>') + (o.email ? '<p><a href="mailto:' + esc(o.email) + '">' + esc(o.email) + '</a></p>' : '') + ((o.phone || (o.shippingAddress && o.shippingAddress.phone)) ? '<p>' + esc(o.phone || o.shippingAddress.phone) + '</p>' : '') + '</div>';
  if (o.shippingAddress) {
    const a = o.shippingAddress;
    h += '<div class="card pad"><h3>Adresse de livraison</h3><p>' + [a.name, a.address1, a.address2, [a.zip, a.city].filter(Boolean).join(' '), a.countryCodeV2].filter(Boolean).map(esc).join('<br>') + '</p></div>';
  }
  if (o.note) { h += '<div class="card pad"><h3>Note</h3><p>' + esc(o.note) + '</p></div>'; }
  if (o.tags && o.tags.length) { h += '<div class="card pad"><h3>Étiquettes</h3><p>' + o.tags.map(function (t) { return pill(t); }).join(' ') + '</p></div>'; }
  h += '</aside></div>';
  return h;
}
