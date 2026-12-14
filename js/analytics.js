/* Onglet Analytics : visiteurs, ventes, comportement (données Shopify via ShopifyQL) + suivi détaillé facultatif. */
import { S, toast } from './state.js';
import { esc, money, num, toCSV, download } from './util.js';
import { runQL } from './ql.js';
import * as M from './analytics-model.js';
import { columns, hbars, spark, funnel } from './charts.js';
import * as tracker from './tracker.js';

const A = {
  period: '30',
  cache: {},          /* période → { at, res } */
  loading: false,
  error: null,        /* { text, scope } */
  live: null,
  timer: null,
  exports: {}
};

const CACHE_MS = 5 * 60 * 1000;
const LIVE_MS = 30 * 1000;

function rate(v) { return v == null ? '—' : (v * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %'; }
function eur(v) { return v == null ? '—' : money(v, S.currency); }
function count(v) { return v == null ? '—' : num(v); }
function dec(v) { return v == null ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }); }

function delta(change, o) {
  if (change == null) { return ''; }
  const abs = Math.abs(change);
  if (abs < 0.5) { return '<span class="delta">stable</span>'; }
  const good = o && o.invert ? change < 0 : change > 0;
  return '<span class="delta delta--' + (good ? 'up' : 'down') + '">' + (change > 0 ? '▲ ' : '▼ ') + esc(abs.toLocaleString('fr-FR', { maximumFractionDigits: abs >= 100 ? 0 : 1 })) + ' %</span>';
}

function kpi(label, m, fmt, o) {
  const d = delta(m.change, o);
  const vs = '<span class="muted an-vs">vs <span class="an-vs__long">' + esc(M.periodByKey(A.period).versus) + '</span><span class="an-vs__short">avant</span></span>';
  let sub = d ? d + ' ' + vs : (m.value != null && m.prev ? '<span class="muted">précédent : ' + esc(fmt(m.prev)) + '</span>' : '');
  if (!d && m.value != null && m.prev === 0 && m.value > 0) { sub = '<span class="delta delta--up">nouveau</span> ' + vs; }
  return '<div class="kpi"><span>' + esc(label) + '</span><strong>' + esc(fmt(m.value)) + '</strong><small>' + (sub || '&nbsp;') + '</small></div>';
}

function card(title, hint, body, o) {
  const opt = o || {};
  const csv = opt.csv ? '<button class="btn btn--sm" type="button" data-an-csv="' + esc(opt.csv) + '">CSV</button>' : '';
  return '<section class="card pad an-card"><div class="card__head"><div><h2>' + esc(title) + '</h2>' + (hint ? '<p class="muted small">' + esc(hint) + '</p>' : '') + '</div>' + csv + '</div>' + body + '</section>';
}

function sectionError(res) { return res && res.error ? '<p class="an-warn small">Cette section n’a pas pu être chargée : ' + esc(res.error.slice(0, 160)) + '</p>' : ''; }

function hourLabel(iso) {
  try { return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', timeZone: S.tz }).replace(/\D/g, '') + ' h'; } catch (e) { return String(iso).slice(11, 13) + ' h'; }
}
function dayLabel(d) { return String(d).slice(8, 10) + '/' + String(d).slice(5, 7); }

function rowsList(res, labelFn, valueKey, o) {
  return M.rowsOf(res).map(function (r) {
    const v = M.num(r[valueKey]) || 0;
    return { label: labelFn(r), value: v, raw: r };
  }).filter(function (i) { return o && o.keepZero ? true : i.value > 0; });
}

/* ---------------------------------------------------------------- en ligne maintenant */

function liveHtml() {
  const L = A.live;
  const tr = tracker.liveSummary();
  let big = '—', label = 'visiteurs ces 30 dernières minutes', vals = [];
  if (L && !L.error) {
    big = count(L.visitors);
    vals = L.series;
  }
  if (tr) { big = count(tr.visitors); label = 'visiteurs en ligne (5 dernières minutes)'; }
  const lastMin = vals.slice(-5).reduce(function (a, v) { return a + v; }, 0);
  const spark_ = vals.length ? spark(vals, { aria: 'Nouvelles visites par minute, 30 dernières minutes' }) : '';
  const caption = L && L.error ? 'Indisponible : ' + esc(L.error.slice(0, 100)) : vals.length ? 'Visites Shopify par minute · ' + lastMin + ' sur les 5 dernières minutes' : 'Chargement…';
  const note = tr
    ? 'Compte précis des visiteurs actifs ces 5 dernières minutes (ceux qui ont accepté les cookies de mesure). Détails de ce qu’ils regardent juste en dessous.'
    : 'Données Shopify, avec quelques minutes de décalage. Pour voir chaque visiteur en direct : <a href="' + esc('https://admin.shopify.com/store/' + S.handle + '/live-view') + '" target="_top">ouvrir la vue en direct de Shopify</a>.';
  return '<div class="live__main"><span class="live__dot' + (Number(big) > 0 ? ' is-on' : '') + '"></span><div><strong class="live__num">' + esc(big) + '</strong><span class="live__lbl">' + esc(label) + '</span></div></div>' +
    '<div class="live__spark">' + spark_ + '<small class="muted">' + caption + '</small></div>' +
    '<div class="live__note muted small">' + note + '</div>';
}

async function refreshLive() {
  try {
    const r = await runQL(M.buildLiveQueries());
    if (r.liveTotals.error || r.liveSeries.error) { throw new Error(r.liveTotals.error || r.liveSeries.error); }
    const t = M.rowsOf(r.liveTotals)[0] || {};
    const byMinute = {};
    M.rowsOf(r.liveSeries).forEach(function (row) { byMinute[row.minute] = M.num(row.sessions) || 0; });
    const keys = Object.keys(byMinute).sort();
    A.live = { visitors: M.num(t.online_store_visitors) || 0, sessions: M.num(t.sessions) || 0, series: keys.map(function (k) { return byMinute[k]; }) };
  } catch (e) {
    A.live = { error: e && e.message ? e.message : 'erreur' };
  }
  const el = document.getElementById('an-live');
  if (el) { el.innerHTML = liveHtml(); }
}

function updateLiveCard() {
  const el = document.getElementById('an-live');
  if (el) { el.innerHTML = liveHtml(); }
}
async function refreshAllLive() {
  await Promise.all([refreshLive(), tracker.refreshLive()]);
  updateLiveCard();
}

function stopLive() { if (A.timer) { clearInterval(A.timer); A.timer = null; } }
function startLive() {
  stopLive();
  A.timer = setInterval(function () {
    if (!document.getElementById('an-live')) { stopLive(); return; }
    if (document.visibilityState === 'hidden') { return; }
    refreshAllLive();
  }, LIVE_MS);
}

/* ---------------------------------------------------------------- chargement */

async function load(force) {
  const key = A.period;
  const hit = A.cache[key];
  if (!force && hit && Date.now() - hit.at < CACHE_MS) { return; }
  if (A.loading === key) { return; }
  A.loading = key; A.error = null;
  rerender();
  let error = null, res = null;
  try {
    res = await runQL(M.buildQueries(M.periodByKey(key)));
    A.cache[key] = { at: Date.now(), res: res };
    const allFailed = Object.keys(res).every(function (k) { return res[k].error; });
    if (allFailed) { error = { text: res.kpi.error }; }
  } catch (e) {
    error = { text: e && e.message ? e.message : 'Erreur inconnue', scope: !!(e && e.code === 'ACCESS_DENIED') };
  }
  if (A.loading === key) { A.loading = null; }
  if (A.period === key) { A.error = error; rerender(); }
}

function rerender() {
  const root = document.getElementById('view');
  if (!root || !root.querySelector('#analytics')) { return; }
  root.innerHTML = render();
  bind(root, true);
}

/* ---------------------------------------------------------------- affichage */

export function render() {
  const p = M.periodByKey(A.period);
  const hit = A.cache[A.period];
  const res = hit && hit.res;
  A.exports = {};

  let h = '<div id="analytics"><div class="page-head"><div><h1>Analytics</h1><p class="muted">Visiteurs, ventes et comportement de ' + esc(S.shop ? S.shop.name : 'la boutique') + (hit ? ' · mis à jour à ' + esc(new Date(hit.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })) : '') + '</p></div>';
  h += '<div class="an-tools"><div class="seg" role="group" aria-label="Période">';
  M.PERIODS.forEach(function (x) { h += '<button type="button" data-an-period="' + x.key + '" class="' + (A.period === x.key ? 'is-on' : '') + '">' + esc(x.label) + '</button>'; });
  h += '</div><button class="btn btn--sm" type="button" data-an-refresh="1">Actualiser</button></div></div>';

  h += '<section class="card pad live" aria-label="En ligne maintenant"><div id="an-live" class="live__body">' + liveHtml() + '</div></section>';
  h += '<div id="an-tracker">' + tracker.sectionHtml(A.period) + '</div>';

  if (A.error) {
    h += '<div class="card empty"><h3>' + (A.error.scope ? 'Une autorisation manque' : 'Les statistiques n’ont pas pu être chargées') + '</h3><p>' + esc(A.error.text) + '</p>' +
      (A.error.scope ? '<p class="muted">Dans le Dev Dashboard Shopify, ouvrez l’app PSC Admin › Paramètres › Demandes d’accès › « Accès aux données clients protégées », cochez nom, e-mail, téléphone et adresse, enregistrez, puis relancez « npm run deploy » (voir le guide, étape 8). L’autorisation « read_reports » doit aussi être acceptée dans l’admin Shopify.</p>' : '') +
      '<button class="btn" type="button" data-an-refresh="1">Réessayer</button></div></div>';
    return h;
  }
  if (!res) {
    return h + '<div class="loading"><div class="spin"></div><p>Chargement des statistiques…</p></div></div>';
  }

  /* --- chiffres clés */
  const k = function (key) { return M.metric(res.kpi, key); };
  const s = function (key) { return M.metric(res.sales, key); };
  h += '<h2 class="an-title">Audience</h2><div class="kpis">' +
    kpi('Visiteurs', k('online_store_visitors'), count) + kpi('Visites', k('sessions'), count) + kpi('Pages vues', k('pageviews'), count) + kpi('Pages par visite', k('pageviews_per_session'), dec) + '</div>';
  h += '<h2 class="an-title">Comportement</h2><div class="kpis">' +
    kpi('Taux de rebond', k('bounce_rate'), rate, { invert: true }) + kpi('Durée moyenne d’une visite', k('average_session_duration'), function (v) { return v == null ? '—' : M.fmtDuration(v); }) +
    kpi('Ajout au panier', k('added_to_cart_rate'), rate) + kpi('Taux de conversion', k('conversion_rate'), rate) + '</div>';
  h += '<h2 class="an-title">Ventes</h2><div class="kpis">' +
    kpi('Chiffre d’affaires', s('total_sales'), eur) + kpi('Commandes', s('orders'), count) + kpi('Panier moyen', s('average_order_value'), eur) + kpi('Articles vendus', s('net_items_sold'), count) + '</div>';

  /* --- courbes */
  const hourly = p.ts === 'hour';
  const nowMs = Date.now();
  let traffic = M.seriesOf(res.trafficTs, p.ts, ['sessions', 'online_store_visitors', 'pageviews']);
  let sales = M.seriesOf(res.salesTs, p.ts, ['total_sales', 'orders']);
  if (hourly) {
    traffic = traffic.filter(function (r) { return Date.parse(r.at) <= nowMs; });
    sales = sales.filter(function (r) { return Date.parse(r.at) <= nowMs; });
  }
  const lab = function (r) { return hourly ? hourLabel(r.at) : dayLabel(r.at); };
  A.exports.traffic = [[hourly ? 'Heure' : 'Jour', 'Visites', 'Visiteurs', 'Pages vues']].concat(traffic.map(function (r) { return [hourly ? hourLabel(r.at) : r.at, r.sessions, r.online_store_visitors, r.pageviews]; }));
  A.exports.sales = [[hourly ? 'Heure' : 'Jour', 'Chiffre d’affaires', 'Commandes']].concat(sales.map(function (r) { return [hourly ? hourLabel(r.at) : r.at, r.total_sales, r.orders]; }));
  h += '<div class="cols an-cols">' +
    card('Visites et visiteurs', 'Barres : visites · ligne : visiteurs différents', traffic.length ? columns(traffic.map(function (r) { return { label: lab(r), tick: lab(r), bar: r.sessions, line: r.online_store_visitors }; }), { aria: 'Visites et visiteurs' }) + sectionError(res.trafficTs) : '<p class="muted small an-empty">Pas encore de visites sur cette période.</p>' + sectionError(res.trafficTs), { csv: 'traffic' }) +
    card('Chiffre d’affaires', 'Ventes par ' + (hourly ? 'heure' : 'jour'), sales.length ? columns(sales.map(function (r) { return { label: lab(r) + ' · ' + r.orders + ' commande' + (r.orders > 1 ? 's' : ''), tick: lab(r), bar: r.total_sales }; }), { fmtBar: function (v) { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: S.currency || 'EUR', maximumFractionDigits: 0 }).format(v); }, aria: 'Chiffre d’affaires' }) + sectionError(res.salesTs) : '<p class="muted small an-empty">Pas encore de ventes.</p>' + sectionError(res.salesTs), { csv: 'sales' }) +
    '</div>';

  /* --- entonnoir + sources */
  const fn = M.funnelOf(res.funnel);
  const channels = rowsList(res.channels, function (r) { return M.channelLabel(r.referring_channel); }, 'sessions');
  A.exports.channels = [['Source', 'Visites', 'Taux de conversion', 'Commandes']].concat(channels.map(function (i) { return [i.label, i.value, i.raw.conversion_rate, i.raw.sessions_that_completed_checkout]; }));
  h += '<div class="cols an-cols">' +
    card('Entonnoir de conversion', 'Du premier clic à la commande', (fn ? funnel(fn) : '<p class="muted small an-empty">Pas encore de données.</p>') + sectionError(res.funnel)) +
    card('D’où viennent vos visiteurs', 'Sources de trafic', hbars(channels.map(function (i) { return { label: i.label, value: i.value, sub: i.raw.sessions_that_completed_checkout > 0 ? i.raw.sessions_that_completed_checkout + ' commande(s) · conversion ' + rate(M.num(i.raw.conversion_rate)) : '' }; })) + sectionError(res.channels), { csv: 'channels' }) +
    '</div>';

  /* --- pages d'entrée + pages produit */
  const landing = rowsList(res.landing, function (r) { return M.pathLabel(r.landing_page_path); }, 'sessions');
  const prodPages = rowsList(res.productPages, function (r) { return M.pathLabel(r.landing_page_path).replace(/^Produit : /, ''); }, 'sessions');
  A.exports.landing = [['Page d’entrée', 'Visites', 'Taux de rebond', 'Taux de conversion']].concat(landing.map(function (i) { return [i.raw.landing_page_path, i.value, i.raw.bounce_rate, i.raw.conversion_rate]; }));
  A.exports.productPages = [['Page produit', 'Visites', 'Ajout panier', 'Rebond', 'Conversion']].concat(prodPages.map(function (i) { return [i.raw.landing_page_path, i.value, i.raw.added_to_cart_rate, i.raw.bounce_rate, i.raw.conversion_rate]; }));
  h += '<div class="cols an-cols">' +
    card('Pages d’entrée', 'Première page vue par les visiteurs', hbars(landing.map(function (i) { return { label: i.label, value: i.value, sub: 'Rebond ' + rate(M.num(i.raw.bounce_rate)) + ' · conversion ' + rate(M.num(i.raw.conversion_rate)) }; })) + sectionError(res.landing), { csv: 'landing' }) +
    card('Produits les plus consultés (pages d’entrée)', 'Produits sur lesquels les visiteurs arrivent directement', hbars(prodPages.map(function (i) { return { label: i.label, value: i.value, sub: 'Ajout panier ' + rate(M.num(i.raw.added_to_cart_rate)) + ' · rebond ' + rate(M.num(i.raw.bounce_rate)) }; }), { empty: 'Aucune visite sur une page produit pour l’instant.' }) + sectionError(res.productPages), { csv: 'productPages' }) +
    '</div>';

  /* --- produits vendus + recherches */
  const prods = M.rowsOf(res.products).filter(function (r) { return (M.num(r.total_sales) || 0) > 0 || (M.num(r.net_items_sold) || 0) > 0; });
  A.exports.products = [['Produit', 'Quantité', 'Chiffre d’affaires', 'Commandes']].concat(prods.map(function (r) { return [r.product_title || '', r.net_items_sold, r.total_sales, r.orders]; }));
  let ptable = '<div class="table-wrap"><table class="table"><thead><tr><th>Produit</th><th class="r">Quantité</th><th class="r">Chiffre d’affaires</th><th class="r">Commandes</th></tr></thead><tbody>';
  prods.forEach(function (r) { ptable += '<tr><td>' + esc(r.product_title || 'Produit supprimé ou personnalisé') + '</td><td class="r">' + esc(count(M.num(r.net_items_sold))) + '</td><td class="r">' + esc(eur(M.num(r.total_sales))) + '</td><td class="r">' + esc(count(M.num(r.orders))) + '</td></tr>'; });
  ptable += '</tbody></table></div>';
  const searches = M.rowsOf(res.searches).filter(function (r) { return r.search_query; });
  A.exports.searches = [['Recherche', 'Fois', 'Avec clic']].concat(searches.map(function (r) { return [r.search_query, r.search_queries, r.search_queries_with_clicks]; }));
  h += '<div class="cols an-cols">' +
    card('Produits les plus vendus', 'Classés par chiffre d’affaires', (prods.length ? ptable : '<p class="muted small an-empty">Aucune vente sur cette période.</p>') + sectionError(res.products), { csv: 'products' }) +
    card('Ce que vos visiteurs recherchent', 'Mots tapés dans la recherche du site', hbars(searches.map(function (r) { return { label: r.search_query, value: M.num(r.search_queries) || 0, sub: (M.num(r.search_queries_with_clicks) || 0) + ' avec clic' }; }), { empty: 'Aucune recherche sur cette période.' }) + sectionError(res.searches), { csv: 'searches' }) +
    '</div>';

  /* --- géographie */
  const countries = rowsList(res.countries, function (r) { return r.session_country || 'Inconnu'; }, 'sessions');
  const cities = rowsList(res.cities, function (r) { return r.session_city + (r.session_country ? ' (' + r.session_country + ')' : ''); }, 'sessions');
  const ship = rowsList(res.shipCountries, function (r) { return r.shipping_country || 'Inconnu'; }, 'orders');
  A.exports.geo = [['Pays', 'Visites']].concat(countries.map(function (i) { return [i.label, i.value]; }));
  h += '<div class="cols3 an-cols">' +
    card('Pays des visiteurs', '', hbars(countries) + sectionError(res.countries), { csv: 'geo' }) +
    card('Villes', '', hbars(cities) + sectionError(res.cities)) +
    card('Pays de livraison', 'Commandes par pays', hbars(ship.map(function (i) { return { label: i.label, value: i.value, sub: eur(M.num(i.raw.total_sales)) }; }), { empty: 'Aucune commande sur cette période.' }) + sectionError(res.shipCountries)) +
    '</div>';

  /* --- appareils */
  const devices = rowsList(res.devices, function (r) { return M.deviceLabel(r.session_device_type); }, 'sessions');
  const browsers = rowsList(res.browsers, function (r) { return r.session_device_browser || 'Inconnu'; }, 'sessions');
  const systems = rowsList(res.systems, function (r) { return r.session_device_os || 'Inconnu'; }, 'sessions');
  h += '<div class="cols3 an-cols">' +
    card('Appareils', '', hbars(devices.map(function (i) { return { label: i.label, value: i.value, sub: 'Conversion ' + rate(M.num(i.raw.conversion_rate)) }; })) + sectionError(res.devices)) +
    card('Navigateurs', '', hbars(browsers) + sectionError(res.browsers)) +
    card('Systèmes', '', hbars(systems) + sectionError(res.systems)) +
    '</div>';

  /* --- rythme */
  const byHour = {};
  M.rowsOf(res.hours).forEach(function (r) { byHour[Number(r.hour_of_day)] = M.num(r.sessions) || 0; });
  const hoursItems = [];
  for (let i = 0; i < 24; i++) { hoursItems.push({ label: i + ' h', tick: String(i), bar: byHour[i] || 0 }); }
  const dayRows = hourly ? [] : M.seriesOf(res.trafficTs, 'day', ['sessions']);
  const wd = dayRows.length ? M.weekdays(dayRows) : [];
  h += '<div class="cols an-cols">' +
    card('Heures les plus actives', 'Visites par heure de la journée (heure de la boutique)', (Object.keys(byHour).length ? columns(hoursItems, { aria: 'Visites par heure' }) : '<p class="muted small an-empty">Pas encore de données.</p>') + sectionError(res.hours)) +
    card('Jours les plus actifs', hourly ? 'Disponible à partir de 7 jours' : 'Visites par jour de la semaine', wd.length ? hbars(wd.map(function (d) { return { label: d.label, value: d.value }; }), { keepZero: true }) : '<p class="muted small an-empty">Choisissez 7, 30 ou 90 jours pour voir ce graphique.</p>') +
    '</div>';

  /* --- clients, promos, campagnes */
  const nr = rowsList(res.newReturning, function (r) { return r.new_or_returning_customer === 'New' ? 'Nouveaux clients' : r.new_or_returning_customer === 'Returning' ? 'Clients qui reviennent' : (r.new_or_returning_customer || 'Autre'); }, 'orders');
  const chans = rowsList(res.salesChannels, function (r) { return r.sales_channel || 'Autre'; }, 'orders');
  const disc = rowsList(res.discounts, function (r) { return r.discount_code; }, 'orders');
  const utm = rowsList(res.utm, function (r) { return [r.utm_source, r.utm_medium, r.utm_campaign].filter(Boolean).join(' / '); }, 'sessions');
  h += '<div class="cols3 an-cols">' +
    card('Nouveaux ou fidèles', 'Commandes par type de client', hbars(nr.map(function (i) { return { label: i.label, value: i.value, sub: eur(M.num(i.raw.total_sales)) }; }), { empty: 'Aucune commande sur cette période.' }) + sectionError(res.newReturning)) +
    card('Canaux de vente', '', hbars(chans.map(function (i) { return { label: i.label, value: i.value, sub: eur(M.num(i.raw.total_sales)) }; }), { empty: 'Aucune commande sur cette période.' }) + sectionError(res.salesChannels)) +
    card('Codes promo utilisés', '', hbars(disc, { empty: 'Aucun code promo utilisé sur cette période.' }) + sectionError(res.discounts)) +
    '</div>';
  h += card('Campagnes et liens suivis (UTM)', 'Visites venant de liens avec utm_source (réseaux sociaux, e-mails, publicités…)', hbars(utm, { empty: 'Aucun lien suivi sur cette période.' }) + sectionError(res.utm), { csv: 'utm' });
  A.exports.utm = [['Source / support / campagne', 'Visites']].concat(utm.map(function (i) { return [i.label, i.value]; }));

  return h + '<p class="muted small an-foot">Chiffres fournis par Shopify (visiteurs humains uniquement, robots exclus). Les ventes comptent toutes les commandes de la période, sans limite de 60 jours.</p></div>';
}

export function bind(root, silent) {
  if (!root.querySelector('#analytics')) { return; }
  root.querySelectorAll('[data-an-period]').forEach(function (b) {
    b.addEventListener('click', function () { A.period = b.getAttribute('data-an-period'); A.error = null; rerender(); load(false); tracker.load(A.period); });
  });
  root.querySelectorAll('[data-an-refresh]').forEach(function (b) {
    b.addEventListener('click', function () { delete A.cache[A.period]; load(true); refreshAllLive(); tracker.load(A.period, true); toast('Statistiques actualisées.'); });
  });
  root.querySelectorAll('[data-an-csv]').forEach(function (b) {
    b.addEventListener('click', function () {
      const rows = A.exports[b.getAttribute('data-an-csv')];
      if (rows) { download('analytics-' + b.getAttribute('data-an-csv') + '.csv', toCSV(rows), 'text/csv'); }
    });
  });
  tracker.bind(root.querySelector('#an-tracker'), A.period);
  if (!silent) {
    startLive();
    refreshAllLive();
    load(false);
    tracker.load(A.period);
  }
}

export function stop() { stopLive(); }
export function setPeriod(key) { A.period = String(key); }
