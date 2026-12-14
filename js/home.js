import { S, savCounts, adminUrl, pill } from './state.js';
import { esc, money, num, pct, ago, fdate, numId } from './util.js';
import { computeDashboard, customerStats, orderStatusLabel, fulfillmentLabel, amount, currencyOf, isPre, PERIODS, periodLabel } from './stats.js';
import { columns } from './charts.js';
import { STATUS } from './sav-model.js';

function delta(v) {
  if (v == null) { return ''; }
  if (!Number.isFinite(v)) { return '<span class="delta delta--up">nouveau</span>'; }
  if (Math.abs(v) < 0.5) { return '<span class="delta">stable</span>'; }
  return '<span class="delta delta--' + (v > 0 ? 'up' : 'down') + '">' + (v > 0 ? '▲ ' : '▼ ') + esc(pct(Math.abs(v)).replace('+', '')) + '</span>';
}

function alertCard(href, tone, value, label, hint) {
  return '<a class="alert alert--' + tone + '" href="' + href + '"><strong>' + esc(value) + '</strong><span>' + esc(label) + '</span>' + (hint ? '<small>' + esc(hint) + '</small>' : '') + '</a>';
}

export function render() {
  const cur = S.currency;
  const sav = savCounts();
  const now = S.now();
  const ordersFailed = S.errors.orders;
  const d = computeDashboard(S.orders, S.days, now, S.tz);
  const cs = customerStats(S.customers, now);

  let html = '<div class="page-head"><div><h1>Tableau de bord</h1><p class="muted">Vue d’ensemble de ' + esc(S.shop ? S.shop.name : 'la boutique') + '</p></div>';
  html += '<div class="seg" role="group" aria-label="Période">';
  PERIODS.forEach(function (p) { html += '<button type="button" data-days="' + p.id + '" class="' + (S.days === p.id ? 'is-on' : '') + '">' + esc(p.label) + '</button>'; });
  html += '</div></div>';

  /* alertes */
  html += '<div class="alerts">';
  html += alertCard('#/sav', sav.todoTotal ? 'critical' : 'ok', sav.todoTotal, 'SAV à traiter', sav.late ? sav.late + ' en retard (> ' + S.settings.slaHours + ' h)' : sav.unread ? sav.unread + ' non lue' + (sav.unread > 1 ? 's' : '') : 'Tout est à jour');
  if (!ordersFailed) {
    html += alertCard('#/orders?f=toship', d.toShip.length ? 'warn' : 'ok', d.toShip.length, 'Commandes à expédier', d.lateShip ? d.lateShip + ' depuis plus de 3 jours' : d.toShip.length ? 'Aucune en retard' : 'Rien en attente');
    html += alertCard('#/orders?f=pre', d.preOrders.length ? 'info' : 'ok', d.preOrders.length, 'Précommandes à livrer', d.preOrders.length ? 'À expédier à leur disponibilité' : 'Aucune');
  }
  html += alertCard('#/sav', sav.urgent ? 'critical' : 'ok', sav.urgent, 'Demandes urgentes', 'Cadeau ou date fixe');
  html += '</div>';

  if (ordersFailed) {
    html += '<div class="card empty"><h3>Commandes indisponibles</h3><p>' + esc(ordersFailed) + '</p></div>';
  } else {
    /* KPI */
    html += '<div class="kpis">';
    html += '<div class="kpi"><span>Chiffre d’affaires</span><strong>' + esc(money(d.cur.revenue, cur)) + '</strong>' + (d.canCompare ? delta(d.deltaRevenue) + '<small>vs ' + esc(periodLabel(S.days)) + ' précédents</small>' : '<small>' + (S.days ? esc(periodLabel(S.days)) : 'depuis le début') + '</small>') + '</div>';
    html += '<div class="kpi"><span>Commandes</span><strong>' + esc(num(d.cur.orders)) + '</strong>' + (d.canCompare ? delta(d.deltaOrders) + '<small>vs ' + esc(periodLabel(S.days)) + ' précédents</small>' : '<small>' + esc(num(d.cur.items)) + ' articles</small>') + '</div>';
    html += '<div class="kpi"><span>Panier moyen</span><strong>' + esc(money(d.cur.aov, cur)) + '</strong>' + (d.canCompare ? delta(d.deltaAov) + '<small>vs ' + esc(periodLabel(S.days)) + ' précédents</small>' : '<small>commandes payées</small>') + '</div>';
    html += '<div class="kpi"><span>Clients</span><strong>' + esc(num(cs.total)) + '</strong><small>' + esc(num(cs.fresh)) + ' nouveaux (30 j) · ' + esc(num(cs.subscribed)) + ' abonnés e-mail</small></div>';
    html += '</div>';

    html += '<div class="card"><div class="card__head"><h2>Chiffre d’affaires ' + (d.gran === 'month' ? 'par mois' : d.gran === 'week' ? 'par semaine' : 'par jour') + '</h2><span class="muted">' + esc(money(d.cur.revenue, cur)) + ' · ' + esc(periodLabel(S.days).toLowerCase()) + ' · <a class="link" href="#/sales">Toutes les statistiques de ventes</a></span></div>' +
      columns(d.series.map(function (s) { return { label: s.label + ' (' + s.orders + ' cde)', tick: s.tick, bar: s.value }; }), { fmtBar: function (v) { return money(v, cur); }, aria: 'Chiffre d’affaires' }) + '</div>';

    /* produits + statuts */
    html += '<div class="cols">';
    html += '<div class="card"><div class="card__head"><h2>Produits les plus vendus</h2></div>';
    if (!d.top.length) { html += '<p class="muted pad">Aucune vente sur la période. Essayez « 12 mois » ou « Tout ».</p>'; }
    else {
      html += '<ul class="rank">';
      d.top.forEach(function (p) {
        html += '<li>' + (p.image ? '<img src="' + esc(p.image) + '" alt="" loading="lazy">' : '<span class="rank__ph"></span>') + '<div><strong>' + esc(p.title) + '</strong><small>' + esc(num(p.qty)) + ' vendu' + (p.qty > 1 ? 's' : '') + '</small></div><b>' + esc(money(p.revenue, cur)) + '</b></li>';
      });
      html += '</ul>';
    }
    html += '</div>';
    html += '<div class="card"><div class="card__head"><h2>Commandes de la période</h2></div><ul class="stat-list">' +
      '<li><span>Payées</span><b>' + d.statuses.paid + '</b></li>' +
      '<li><span>Paiement en attente</span><b>' + d.statuses.pending + '</b></li>' +
      '<li><span>Remboursées</span><b>' + d.statuses.refunded + '</b></li>' +
      '<li><span>Annulées</span><b>' + d.statuses.cancelled + '</b></li></ul>' +
      '<div class="card__head"><h2>Clients</h2></div><ul class="stat-list">' +
      '<li><span>Total</span><b>' + cs.total + '</b></li>' +
      '<li><span>Ont déjà commandé</span><b>' + cs.buyers + '</b></li>' +
      '<li><span>Nouveaux (30 jours)</span><b>' + cs.fresh + '</b></li>' +
      '<li><span>Abonnés aux e-mails</span><b>' + cs.subscribed + '</b></li></ul></div>';
    html += '</div>';

    /* à expédier + SAV récent */
    html += '<div class="cols">';
    html += '<div class="card"><div class="card__head"><h2>À expédier</h2><a href="#/orders?f=toship" class="link">Tout voir</a></div>';
    if (!d.toShip.length) { html += '<p class="muted pad">Aucune commande en attente d’expédition.</p>'; }
    else {
      html += '<ul class="rows">';
      d.toShip.slice(0, 6).forEach(function (x) {
        const o = x.order;
        html += '<li><a href="#/orders/' + numId(o.id) + '"><strong>' + esc(o.name) + '</strong><span>' + esc(o.customer ? o.customer.displayName : o.email || '') + '</span></a>' +
          '<div class="rows__r">' + (x.pre ? pill('Précommande', 'info') : '') + (x.ageDays >= 3 && !x.pre ? pill(x.ageDays + ' j', 'critical') : '<span class="muted">' + (x.ageDays < 1 ? 'aujourd’hui' : x.ageDays + ' j') + '</span>') + '<b>' + esc(money(amount(o), currencyOf(o))) + '</b></div></li>';
      });
      html += '</ul>';
    }
    html += '</div>';
    html += '<div class="card"><div class="card__head"><h2>Demandes SAV récentes</h2><a href="#/sav" class="link">Ouvrir la boîte</a></div>';
    if (!S.inbox.length) { html += '<p class="muted pad">Aucune demande SAV pour le moment.</p>'; }
    else {
      html += '<ul class="rows">';
      S.inbox.slice(0, 6).forEach(function (i) {
        html += '<li><a href="#/sav/' + esc(i.id) + '"><strong>' + (i.unread ? '<i class="dot" title="Non lu"></i>' : '') + esc(i.ticket.subject) + '</strong><span>' + esc(i.customer.name || i.customer.email) + ' · ' + esc(i.id) + '</span></a>' +
          '<div class="rows__r">' + pill(STATUS[i.status], i.status === 'resolved' ? 'success' : i.status === 'answered' ? 'info' : i.status === 'working' ? 'warning' : 'critical') + '<span class="muted">' + esc(ago(i.last, now)) + '</span></div></li>';
      });
      html += '</ul>';
    }
    html += '</div></div>';

    /* dernières commandes */
    html += '<div class="card"><div class="card__head"><h2>Dernières commandes</h2><a href="#/orders" class="link">Toutes les commandes</a></div>';
    if (!S.orders.length) { html += '<p class="muted pad">Aucune commande pour le moment.</p>'; }
    else {
      html += '<div class="table-wrap"><table class="table"><thead><tr><th>Commande</th><th>Date</th><th>Client</th><th>Paiement</th><th>Expédition</th><th class="r">Total</th></tr></thead><tbody>';
      S.orders.slice(0, 8).forEach(function (o) {
        const p = orderStatusLabel(o), f = fulfillmentLabel(o);
        html += '<tr data-href="#/orders/' + numId(o.id) + '"><td><a href="#/orders/' + numId(o.id) + '"><strong>' + esc(o.name) + '</strong></a>' + (isPre(o) ? ' ' + pill('Précommande', 'info') : '') + '</td><td>' + esc(fdate(o.createdAt, S.tz)) + '</td><td>' + esc(o.customer ? o.customer.displayName : o.email || '—') + '</td><td>' + pill(p.text, p.tone) + '</td><td>' + pill(f.text, f.tone) + '</td><td class="r">' + esc(money(amount(o), currencyOf(o))) + '</td></tr>';
      });
      html += '</tbody></table></div>';
    }
    html += '</div>';
  }

  if (S.lowStock.length) {
    html += '<div class="card"><div class="card__head"><h2>Stock bas</h2><a class="link" href="' + esc(adminUrl('products')) + '" target="_top">Gérer les produits</a></div><ul class="rows">';
    S.lowStock.slice(0, 8).forEach(function (v) {
      html += '<li><a href="' + esc(adminUrl('products/' + numId(v.productId))) + '" target="_top"><strong>' + esc(v.product) + '</strong><span>' + esc(v.variant) + '</span></a><div class="rows__r">' + pill(v.qty + ' en stock', v.qty <= 0 ? 'critical' : 'warning') + '</div></li>';
    });
    html += '</ul></div>';
  }
  return html;
}

export function bind(root) {
  root.onclick = function (e) {
    const b = e.target.closest('[data-days]');
    if (b) {
      S.days = Number(b.getAttribute('data-days'));
      window.dispatchEvent(new CustomEvent('psc:rerender'));
      return;
    }
    const tr = e.target.closest('tr[data-href]');
    if (tr && !e.target.closest('a')) { location.hash = tr.getAttribute('data-href'); }
  };
}
