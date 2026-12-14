/* Onglet « Ventes » : chiffre d'affaires, produits, pays, canaux, codes promo, clients fidèles… */
import { S } from './state.js';
import { esc, money, num, pct, fdate, toCSV, download } from './util.js';
import { PERIODS, periodLabel } from './stats.js';
import { computeSales } from './sales-model.js';
import { columns, hbars } from './charts.js';

let last = null;

function delta(v) {
  if (v == null) { return ''; }
  if (!Number.isFinite(v)) { return '<span class="delta delta--up">nouveau</span>'; }
  if (Math.abs(v) < 0.5) { return '<span class="delta">stable</span>'; }
  return '<span class="delta delta--' + (v > 0 ? 'up' : 'down') + '">' + (v > 0 ? '▲ ' : '▼ ') + esc(pct(Math.abs(v)).replace('+', '')) + '</span>';
}

function card(title, hint, body, extra) {
  return '<section class="card pad an-card"><div class="card__head"><div><h2>' + esc(title) + '</h2>' + (hint ? '<p class="muted small">' + esc(hint) + '</p>' : '') + '</div>' + (extra || '') + '</div>' + body + '</section>';
}

function kpi(label, value, sub) {
  return '<div class="kpi"><span>' + esc(label) + '</span><strong>' + esc(value) + '</strong><small>' + (sub || '&nbsp;') + '</small></div>';
}

function rank(list, cur, o) {
  const opt = o || {};
  return hbars(list.map(function (r) {
    return {
      label: r.label,
      value: opt.by === 'orders' ? r.orders : r.revenue,
      text: money(r.revenue, cur),
      sub: r.orders + ' commande' + (r.orders > 1 ? 's' : '') + (opt.qty ? ' · ' + num(r.qty) + ' article' + (r.qty > 1 ? 's' : '') : '')
    };
  }), { empty: opt.empty || 'Aucune vente sur cette période.', showShare: false });
}

export function render() {
  const cur = S.currency;
  if (S.errors.orders) {
    return '<div class="page-head"><div><h1>Ventes</h1></div></div><div class="card empty"><h3>Commandes indisponibles</h3><p>' + esc(S.errors.orders) + '</p></div>';
  }
  const d = computeSales(S.orders, S.days, S.now(), S.tz);
  last = d;
  const vs = d.canCompare ? ' <small class="muted">vs ' + esc(periodLabel(S.days)) + ' précédents</small>' : '';
  const L = d.lifetime;

  let h = '<div class="page-head"><div><h1>Ventes</h1><p class="muted">Chiffre d’affaires, produits, pays, canaux et fidélité des clients' + (S.orders.length ? ' · ' + num(S.orders.length) + ' commandes analysées' : '') + '</p></div>';
  h += '<div class="seg" role="group" aria-label="Période">';
  PERIODS.forEach(function (p) { h += '<button type="button" data-days="' + p.id + '" class="' + (S.days === p.id ? 'is-on' : '') + '">' + esc(p.label) + '</button>'; });
  h += '</div></div>';

  h += '<div class="kpis">';
  h += kpi('Chiffre d’affaires net', money(d.cur.revenue, cur), d.canCompare ? delta(d.deltaRevenue) + vs : 'après remises et remboursements');
  h += kpi('Commandes', num(d.cur.orders), d.canCompare ? delta(d.deltaOrders) + vs : esc(num(d.cur.items)) + ' articles');
  h += kpi('Panier moyen', money(d.cur.aov, cur), d.canCompare ? delta(d.deltaAov) + vs : 'commandes payées');
  h += kpi('Remises accordées', money(d.cur.discounts, cur), d.cur.gross ? esc(Math.round((d.cur.discounts / d.cur.gross) * 100)) + ' % des ventes brutes' : '&nbsp;');
  h += '</div>';

  h += '<div class="card pad an-card"><div class="card__head"><div><h2>Chiffre d’affaires ' + (d.gran === 'month' ? 'par mois' : d.gran === 'week' ? 'par semaine' : 'par jour') + '</h2><p class="muted small">' + esc(money(d.cur.revenue, cur)) + ' · ' + esc(periodLabel(S.days).toLowerCase()) + '</p></div></div>';
  h += d.hasData ? columns(d.series.map(function (s) { return { label: s.label + ' (' + s.orders + ' cde)', tick: s.tick, bar: s.value }; }), { fmtBar: function (v) { return money(v, cur); }, aria: 'Chiffre d’affaires' }) : '<p class="muted an-empty">Aucune commande sur cette période. Essayez « 12 mois » ou « Tout ».</p>';
  h += '</div>';

  h += '<div class="cols an-cols">';
  h += card('Produits les plus vendus', 'Classés par chiffre d’affaires', rank(d.products, cur, { qty: true }));
  const r = d.cur;
  const rows = [
    ['Ventes brutes (avant remises)', money(r.gross, cur)],
    ['Remises', '− ' + money(r.discounts, cur)],
    ['Frais de livraison facturés', money(r.shipping, cur)]
  ];
  if (r.other) { rows.push(['Taxes et divers', (r.other > 0 ? '' : '− ') + money(Math.abs(r.other), cur)]); }
  rows.push(['Remboursements', '− ' + money(r.refunds, cur)]);
  rows.push(['Total encaissé net', money(r.revenue, cur)]);
  h += card('Détail du chiffre d’affaires', 'Commandes payées de la période',
    '<ul class="stat-list">' + rows.map(function (x, i) { return '<li' + (i === rows.length - 1 ? ' class="stat-list__total"' : '') + '><span>' + esc(x[0]) + '</span><b>' + esc(x[1]) + '</b></li>'; }).join('') + '</ul>');
  h += '</div>';

  h += '<div class="cols an-cols">';
  h += card('Pays de livraison', 'D’où viennent vos commandes', rank(d.countries, cur, { empty: 'Aucune commande sur cette période.' }));
  h += card('Villes', 'Top 8 par chiffre d’affaires', rank(d.cities, cur, { empty: 'Aucune adresse de livraison sur cette période.' }));
  h += '</div>';

  h += '<div class="cols an-cols">';
  h += card('Canaux de vente', 'Où la commande a été passée', rank(d.channels, cur));
  h += card('Codes promo utilisés', 'Commandes passées avec un code', rank(d.codes, cur, { empty: 'Aucun code promo utilisé sur cette période.' }));
  h += '</div>';

  const c = d.customers;
  const totalOrders = c.newOrders + c.returningOrders;
  h += '<div class="cols an-cols">';
  h += card('Nouveaux clients et clients fidèles', 'Commandes de la période, selon l’historique connu',
    totalOrders ? hbars([
      { label: 'Première commande', value: c.newOrders, text: num(c.newOrders) + ' · ' + money(c.newRevenue, cur) },
      { label: 'Client qui revient', value: c.returningOrders, text: num(c.returningOrders) + ' · ' + money(c.returningRevenue, cur) }
    ], { total: totalOrders }) + '<p class="muted small an-foot">' + esc(num(c.unique)) + ' client' + (c.unique > 1 ? 's' : '') + ' différent' + (c.unique > 1 ? 's' : '') + ' sur la période.</p>' : '<p class="muted an-empty">Aucune commande sur cette période.</p>');
  h += card('Jours de la semaine', 'Quand les clients commandent',
    hbars(d.weekdays.map(function (w) { return { label: w.label, value: w.orders, text: num(w.orders) + (w.orders ? ' · ' + money(w.revenue, cur) : '') }; }), { total: totalOrders, empty: 'Aucune commande sur cette période.' }));
  h += '</div>';

  /* depuis le début */
  h += '<div class="an-title">Depuis le début' + (L.firstOrder ? ' · première commande le ' + esc(fdate(L.firstOrder, S.tz)) : '') + '</div>';
  h += '<div class="kpis">';
  h += kpi('Chiffre d’affaires total', money(L.revenue, cur), esc(num(L.paidOrders)) + ' commandes payées');
  h += kpi('Panier moyen', money(L.aov, cur), '&nbsp;');
  h += kpi('Clients acheteurs', num(L.buyers), '&nbsp;');
  h += kpi('Clients fidèles', num(L.repeatBuyers), L.buyers ? esc(Math.round(L.repeatRate)) + ' % ont commandé au moins 2 fois' : '&nbsp;');
  h += '</div>';

  h += '<section class="card pad an-card"><div class="card__head"><div><h2>12 derniers mois</h2><p class="muted small">' + (L.bestMonth ? 'Meilleur mois : ' + esc(L.bestMonth.label) + ' (' + esc(money(L.bestMonth.revenue, cur)) + ')' : 'Chiffre d’affaires net par mois') + '</p></div><button class="btn btn--sm" type="button" data-sales-csv="1">CSV</button></div>';
  h += columns(d.monthly.map(function (m) { return { label: m.label + ' (' + m.orders + ' cde)', tick: m.tick, bar: m.revenue }; }), { fmtBar: function (v) { return money(v, cur); }, aria: 'Chiffre d’affaires par mois' });
  h += '<div class="table-wrap"><table class="table"><thead><tr><th>Mois</th><th class="r">Commandes</th><th class="r">Chiffre d’affaires</th><th class="r">Panier moyen</th></tr></thead><tbody>';
  d.monthly.slice().reverse().forEach(function (m) {
    h += '<tr><td>' + esc(m.label) + '</td><td class="r">' + esc(num(m.orders)) + '</td><td class="r">' + esc(money(m.revenue, cur)) + '</td><td class="r">' + esc(m.aov ? money(m.aov, cur) : '—') + '</td></tr>';
  });
  h += '</tbody></table></div></section>';

  h += '<p class="muted small an-foot">Les chiffres viennent de vos commandes Shopify (13 derniers mois chargés). Les commandes annulées ne sont pas comptées ; les remboursements sont déduits.</p>';
  return h;
}

export function bind(root) {
  root.onclick = function (e) {
    const b = e.target.closest('[data-days]');
    if (b) {
      S.days = Number(b.getAttribute('data-days'));
      window.dispatchEvent(new CustomEvent('psc:rerender'));
      return;
    }
    if (e.target.closest('[data-sales-csv]') && last) {
      const rows = [['Mois', 'Commandes', 'Chiffre d’affaires net', 'Panier moyen']];
      last.monthly.forEach(function (m) { rows.push([m.label, m.orders, m.revenue.toFixed(2).replace('.', ','), m.aov.toFixed(2).replace('.', ',')]); });
      download('psc-ventes-par-mois.csv', toCSV(rows));
    }
  };
}
