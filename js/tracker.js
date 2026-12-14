/* Suivi détaillé (facultatif) : pixel Shopify -> collecteur Cloudflare -> cet écran.
   Tout est optionnel : sans collecteur configuré, l'onglet Analytics fonctionne avec les seules données de Shopify. */
import { S } from './state.js';
import { esc, money, num, ago, toCSV, download } from './util.js';
import { gql } from './api.js';
import { columns, hbars } from './charts.js';
import * as M from './analytics-model.js';

const T = { cache: {}, live: null, liveError: null, error: null, loading: null, period: '30', sort: 'views' };
const CACHE_MS = 2 * 60 * 1000;

export function config() {
  const c = (S.settings && S.settings.tracker) || {};
  return { endpoint: String(c.endpoint || '').trim(), token: String(c.token || '').trim(), key: String(c.key || '').trim() };
}
/* Adresse de base du collecteur, sans « /i » ni « / » final. */
export function baseUrl(raw) {
  let u = String(raw || '').trim().replace(/\/+$/, '').replace(/\/i$/, '');
  if (u && !/^https?:\/\//i.test(u)) { u = 'https://' + u; }
  return u;
}
export function isConfigured() { const c = config(); return !!(baseUrl(c.endpoint) && c.token); }
export function pixelEndpoint() { return baseUrl(config().endpoint) + '/i'; }

function randomHex(bytes) {
  const a = new Uint8Array(bytes);
  (window.crypto || globalThis.crypto).getRandomValues(a);
  return Array.from(a).map(function (b) { return b.toString(16).padStart(2, '0'); }).join('');
}
export function generateSecrets() { return { key: randomHex(12), token: randomHex(20) }; }

async function call(path, cfg) {
  const c = cfg || config();
  const base = baseUrl(c.endpoint);
  if (!base || !c.token) { throw new Error('Collecteur non configuré.'); }
  let r;
  try { r = await fetch(base + path, { headers: { Authorization: 'Bearer ' + c.token } }); }
  catch (e) { throw new Error('Collecteur injoignable : vérifiez son adresse et votre connexion.'); }
  if (r.status === 401) { throw new Error('Jeton refusé par le collecteur : le jeton saisi ici doit être le même que le secret ADMIN_TOKEN.'); }
  let data = null;
  try { data = await r.json(); } catch (e) { /* ignoré */ }
  if (r.status >= 400 || !data) { throw new Error('Le collecteur a répondu une erreur (' + r.status + ')' + (data && data.message ? ' : ' + data.message : '.')); }
  return data;
}

export function ping(cfg) { return call('/ping', cfg); }

/* ------------------------------------------------------------------ pixel (activation sur la boutique) */

const PIXEL_SCOPE_HINT = 'Autorisations manquantes (write_pixels, read_customer_events) : relancez « npm run deploy », puis acceptez la mise à jour de l’app dans l’admin Shopify.';

function pixelError(e) {
  if (e && e.code === 'ACCESS_DENIED') { return new Error(PIXEL_SCOPE_HINT); }
  return e;
}

export async function pixelStatus() {
  try {
    const d = await gql('query { webPixel { id settings } }');
    if (!d.webPixel) { return { active: false }; }
    let st = d.webPixel.settings;
    if (typeof st === 'string') { try { st = JSON.parse(st); } catch (e) { st = {}; } }
    return { active: true, id: d.webPixel.id, settings: st || {} };
  } catch (e) {
    if (e && e.code === 'ACCESS_DENIED') { return { active: false, unknown: true, hint: PIXEL_SCOPE_HINT }; }
    return { active: false, unknown: true, hint: e && e.message };
  }
}

export async function pixelActivate(cfg) {
  const c = cfg || config();
  const base = baseUrl(c.endpoint);
  if (!/^https:\/\//.test(base)) { throw new Error('L’adresse du collecteur doit commencer par https://'); }
  if (!c.key || c.key.length < 8) { throw new Error('La clé d’envoi doit faire au moins 8 caractères (bouton « Générer »).'); }
  const settings = { endpoint: base + '/i', key: c.key };
  try {
    const cur = await gql('query { webPixel { id } }').catch(function (e) { if (e && e.code === 'ACCESS_DENIED') { throw e; } return { webPixel: null }; });
    const id = cur.webPixel && cur.webPixel.id;
    const send = async function (value) {
      if (id) {
        const r = await gql('mutation($id: ID!, $webPixel: WebPixelInput!) { webPixelUpdate(id: $id, webPixel: $webPixel) { userErrors { field message code } webPixel { id settings } } }', { id: id, webPixel: { settings: value } });
        return r.webPixelUpdate;
      }
      const r = await gql('mutation($webPixel: WebPixelInput!) { webPixelCreate(webPixel: $webPixel) { userErrors { field message code } webPixel { id settings } } }', { webPixel: { settings: value } });
      return r.webPixelCreate;
    };
    /* Shopify accepte les réglages en objet JSON ; la documentation parle aussi d'une chaîne JSON : on essaie l'une puis l'autre. */
    let payload = await send(settings);
    if (payload.userErrors && payload.userErrors.length) { payload = await send(JSON.stringify(settings)); }
    if (payload.userErrors && payload.userErrors.length) { throw new Error(payload.userErrors.map(function (x) { return x.message; }).join(' · ')); }
    return payload.webPixel;
  } catch (e) { throw pixelError(e); }
}

export async function pixelRemove() {
  try {
    const cur = await gql('query { webPixel { id } }');
    if (!cur.webPixel) { return false; }
    const res = await gql('mutation($id: ID!) { webPixelDelete(id: $id) { deletedWebPixelId userErrors { field message } } }', { id: cur.webPixel.id });
    if (res.webPixelDelete.userErrors && res.webPixelDelete.userErrors.length) { throw new Error(res.webPixelDelete.userErrors[0].message); }
    return true;
  } catch (e) { throw pixelError(e); }
}

/* ------------------------------------------------------------------ périodes */

function zonedMidnight(dayKey, tz) {
  const utc = Date.parse(dayKey + 'T00:00:00Z');
  const offsetAt = function (ms) {
    const p = {};
    new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ms;
  };
  let t = utc - offsetAt(utc);
  t = utc - offsetAt(t);
  return t;
}
function dayKeyOf(ms, tz) {
  const p = {};
  new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(ms)).forEach(function (x) { p[x.type] = x.value; });
  return p.year + '-' + p.month + '-' + p.day;
}
export function rangeFor(periodKey, nowMs) {
  const now = nowMs || Date.now();
  const tz = S.tz || 'Europe/Paris';
  const today = dayKeyOf(now, tz);
  const shift = function (days) { return dayKeyOf(Date.parse(today + 'T12:00:00Z') + days * 86400000, 'UTC'); };
  const p = M.periodByKey(periodKey);
  let since, until = now + 1;
  if (periodKey === 'today') { since = zonedMidnight(today, tz); }
  else if (periodKey === 'yesterday') { since = zonedMidnight(shift(-1), tz); until = zonedMidnight(today, tz); }
  else { const n = periodKey === '7' ? 6 : periodKey === '90' ? 89 : 29; since = zonedMidnight(shift(-n), tz); }
  const off = Math.round((zonedMidnight(today, 'UTC') - zonedMidnight(today, tz)) / 60000);
  return { since: since, until: until, off: off, by: p.ts === 'hour' ? 'hour' : 'day' };
}

/* ------------------------------------------------------------------ chargement */

export async function load(periodKey, force) {
  T.period = periodKey;
  if (!isConfigured()) { return; }
  const hit = T.cache[periodKey];
  if (!force && hit && Date.now() - hit.at < CACHE_MS) { return; }
  if (T.loading === periodKey) { return; }
  T.loading = periodKey; T.error = null;
  paint();
  try {
    const r = rangeFor(periodKey);
    const data = await call('/stats?since=' + r.since + '&until=' + r.until + '&off=' + r.off + '&by=' + r.by);
    T.cache[periodKey] = { at: Date.now(), data: data };
  } catch (e) { T.error = e && e.message ? e.message : 'Erreur inconnue'; }
  if (T.loading === periodKey) { T.loading = null; }
  if (T.period === periodKey) { paint(); }
}

export async function refreshLive() {
  if (!isConfigured()) { return; }
  try { T.live = await call('/live'); T.liveError = null; }
  catch (e) { T.liveError = e && e.message ? e.message : 'erreur'; }
  const el = document.getElementById('an-tracker-live');
  if (el) { el.innerHTML = liveHtml(); }
}

export function liveSummary() {
  if (!isConfigured() || !T.live || T.liveError) { return null; }
  return { visitors: T.live.active || 0 };
}

function paint() {
  const el = document.getElementById('an-tracker');
  if (el) { el.innerHTML = sectionHtml(T.period); bind(el, T.period); }
}

/* ------------------------------------------------------------------ affichage */

const ACTION = {
  product_viewed: 'a regardé', product_added_to_cart: 'a ajouté au panier', product_removed_from_cart: 'a retiré du panier',
  checkout_started: 'a commencé le paiement', checkout_completed: 'a passé commande', purchased: 'a acheté',
  search_submitted: 'a cherché', collection_viewed: 'a ouvert la collection'
};
const KIND = { page_viewed: 'page', product_viewed: 'produit', collection_viewed: 'collection' };
const DEVICE = { mobile: 'mobile', desktop: 'ordinateur', tablet: 'tablette' };

function n(v) { return Number(v) || 0; }
function pctOf(a, b) { return b > 0 ? Math.round((a / b) * 1000) / 10 : null; }
function pc(v) { return v == null ? '—' : v.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' %'; }
function eur(v) { return money(v, S.currency); }

function liveHtml() {
  if (T.liveError) { return '<p class="an-warn small">Suivi en direct indisponible : ' + esc(T.liveError) + '</p>'; }
  const L = T.live;
  if (!L) { return '<p class="muted small">Chargement de l’activité en direct…</p>'; }
  let h = '<div class="tk-live__cols"><div><h3>Pages regardées en ce moment</h3>';
  h += L.pages.length ? '<ul class="hb">' + L.pages.map(function (p) { return '<li class="hb__row"><div class="hb__top"><span class="hb__label" title="' + esc(p.label || '') + '">' + esc(p.label || 'Page') + ' <small class="muted">' + esc(KIND[p.type] || '') + '</small></span><span class="hb__val">' + esc(num(p.n)) + ' <small>visiteur' + (n(p.n) > 1 ? 's' : '') + '</small></span></div></li>'; }).join('') + '</ul>' : '<p class="muted small">Personne sur la boutique à cet instant.</p>';
  h += '</div><div><h3>Dernières actions</h3>';
  h += L.recent.length ? '<ul class="tk-feed">' + L.recent.map(function (r) {
    const what = r.type === 'search_submitted' ? '« ' + (r.q || '') + ' »' : (r.title || r.path || '');
    const extra = r.type === 'purchased' ? ' ×' + n(r.qty) + (r.value != null ? ' · ' + eur(r.value) : '') : r.type === 'checkout_completed' && r.value != null ? ' · ' + eur(r.value) : '';
    const where = [r.city, r.country].filter(Boolean).join(', ');
    const dev = DEVICE[r.device] || '';
    return '<li class="tk-feed__item tk-feed__item--' + esc(r.type) + '"><time>' + esc(ago(new Date(r.ts).toISOString(), L.now ? new Date(L.now).toISOString() : undefined)) + '</time><span>' + esc(ACTION[r.type] || r.type) + ' <b>' + esc(what) + '</b>' + esc(extra) + '</span><small class="muted">' + esc([where, dev].filter(Boolean).join(' · ')) + '</small></li>';
  }).join('') + '</ul>' : '<p class="muted small">Aucune action récente (produits, paniers, achats, recherches).</p>';
  return h + '</div></div>';
}

function card(title, hint, body) {
  return '<section class="card pad an-card"><div class="card__head"><div><h2>' + esc(title) + '</h2>' + (hint ? '<p class="muted small">' + esc(hint) + '</p>' : '') + '</div></div>' + body + '</section>';
}

function intro() {
  return '<div class="tk-intro"><div><h2 class="an-title tk-title">Suivi détaillé des visiteurs</h2><p class="muted small">Produits les plus vus, ajoutés au panier et achetés, visiteurs en direct. Mesure uniquement les visiteurs ayant accepté les cookies de mesure d’audience ; aucune donnée personnelle n’est enregistrée.</p></div></div>';
}

export function sectionHtml(periodKey) {
  T.period = periodKey || T.period;
  if (!isConfigured()) {
    return '<section class="card pad tk-off"><div><h2>Suivi détaillé par produit <span class="pill pill--neutral">optionnel</span></h2><p class="muted">Activez le suivi pour voir quels produits sont <strong>les plus regardés, ajoutés au panier et achetés</strong>, qui est en ligne en ce moment et ce que font vos visiteurs, en direct. Les statistiques ci-dessous (données Shopify) fonctionnent déjà sans cela.</p></div><a class="btn" href="#/settings" data-tk-config="1">Configurer le suivi</a></section>';
  }
  let h = intro();
  h += '<section class="card pad live tk-live" aria-label="Activité en direct"><div id="an-tracker-live">' + liveHtml() + '</div></section>';
  const hit = T.cache[T.period];
  if (T.error && !hit) {
    return h + '<div class="card empty"><h3>Le suivi détaillé n’a pas pu être chargé</h3><p>' + esc(T.error) + '</p><div><button class="btn" type="button" data-tk-refresh="1">Réessayer</button> <a class="btn" href="#/settings">Ouvrir les réglages</a></div></div>';
  }
  if (!hit) { return h + '<div class="loading"><div class="spin"></div><p>Chargement du suivi détaillé…</p></div>'; }
  const d = hit.data;
  const t = d.totals || {};
  const none = !n(t.visitors) && !(d.products || []).length;
  if (none) {
    return h + '<div class="card empty"><h3>Aucune visite suivie sur cette période</h3><p class="muted">Le suivi ne compte que les visiteurs qui ont accepté les cookies de mesure d’audience, à partir de son activation. Ouvrez votre boutique, acceptez les cookies, regardez un produit puis revenez ici : l’activité apparaît dans « En direct ».</p>' + (T.error ? '<p class="an-warn small">' + esc(T.error) + '</p>' : '') + '</div>';
  }

  h += '<div class="kpis kpis--5">' +
    '<div class="kpi"><span>Visiteurs suivis</span><strong>' + esc(num(t.visitors)) + '</strong><small>&nbsp;</small></div>' +
    '<div class="kpi"><span>Produits vus</span><strong>' + esc(num(t.productViews)) + '</strong><small>' + esc(num(t.productViewers)) + ' visiteur(s)</small></div>' +
    '<div class="kpi"><span>Ajouts au panier</span><strong>' + esc(num(t.adds)) + '</strong><small>' + esc(pc(pctOf(n(t.cartVisitors), n(t.productViewers)))) + ' des visiteurs de produits</small></div>' +
    '<div class="kpi"><span>Commandes</span><strong>' + esc(num(t.orders)) + '</strong><small>' + esc(pc(pctOf(n(t.buyers), n(t.visitors)))) + ' des visiteurs</small></div>' +
    '<div class="kpi"><span>Chiffre d’affaires suivi</span><strong>' + esc(eur(n(t.revenue))) + '</strong><small>&nbsp;</small></div></div>';

  /* produits */
  const rows = (d.products || []).slice();
  const key = T.sort;
  const val = function (p) { return key === 'revenue' ? n(p.revenue) : key === 'adds' ? n(p.adds) : key === 'bought' ? n(p.bought) : n(p.views); };
  rows.sort(function (a, b) { return val(b) - val(a) || n(b.views) - n(a.views); });
  const th = function (k, label) { return '<th class="r"><button type="button" class="tk-sort' + (key === k ? ' is-on' : '') + '" data-tk-sort="' + k + '">' + esc(label) + (key === k ? ' ▾' : '') + '</button></th>'; };
  let table = '<div class="table-wrap"><table class="table"><thead><tr><th>Produit</th>' + th('views', 'Vues') + '<th class="r">Visiteurs</th>' + th('adds', 'Ajouts panier') + th('bought', 'Achetés') + th('revenue', 'Chiffre d’affaires') + '<th class="r">Vue → panier</th><th class="r">Panier → achat</th></tr></thead><tbody>';
  rows.forEach(function (p) {
    table += '<tr><td>' + esc(p.title || 'Produit ' + p.pid) + '</td><td class="r">' + esc(num(p.views)) + '</td><td class="r">' + esc(num(p.viewers)) + '</td><td class="r">' + esc(num(p.adds)) + '</td><td class="r">' + esc(num(p.bought)) + '</td><td class="r">' + esc(eur(n(p.revenue))) + '</td><td class="r">' + esc(pc(pctOf(n(p.cartVisitors), n(p.viewers)))) + '</td><td class="r">' + esc(pc(n(p.cartVisitors) ? pctOf(n(p.orders), n(p.cartVisitors)) : null)) + '</td></tr>';
  });
  table += '</tbody></table></div>';
  const csvBtn = '<button class="btn btn--sm" type="button" data-tk-csv="1">CSV</button>';
  h += '<section class="card pad an-card"><div class="card__head"><div><h2>Produits : vus, ajoutés au panier, achetés</h2><p class="muted small">Cliquez sur un titre de colonne pour trier. « Vue → panier » : part des visiteurs du produit qui l’ont ajouté.</p></div>' + csvBtn + '</div>' + (rows.length ? table : '<p class="muted small an-empty">Aucun produit regardé sur cette période.</p>') + '</section>';

  /* à améliorer */
  const weak = rows.filter(function (p) { return n(p.views) >= 5 && n(p.adds) === 0; }).sort(function (a, b) { return n(b.views) - n(a.views); }).slice(0, 5);
  const strong = rows.filter(function (p) { return n(p.bought) > 0; }).sort(function (a, b) { return n(b.revenue) - n(a.revenue); }).slice(0, 5);
  h += '<div class="cols an-cols">' +
    card('Beaucoup de vues, aucun ajout au panier', 'Pistes : photo, prix, description, délais', hbars(weak.map(function (p) { return { label: p.title || 'Produit ' + p.pid, value: n(p.views), text: num(p.views) + ' vues' }; }), { empty: 'Rien à signaler : chaque produit très regardé est ajouté au panier.', showShare: false })) +
    card('Produits qui rapportent', 'Classés par chiffre d’affaires', hbars(strong.map(function (p) { return { label: p.title || 'Produit ' + p.pid, value: n(p.revenue), text: eur(n(p.revenue)), sub: num(p.bought) + ' acheté(s) · ' + num(p.orders) + ' commande(s)' }; }), { empty: 'Aucun achat suivi sur cette période.', showShare: false })) + '</div>';

  /* courbe */
  const hourly = d.by === 'hour';
  const series = (d.series || []).map(function (s) { return { label: hourly ? String(s.bucket).slice(11, 13) + ' h' : String(s.bucket).slice(8, 10) + '/' + String(s.bucket).slice(5, 7), bar: n(s.productViews), line: n(s.visitors) }; });
  h += '<div class="cols an-cols">' +
    card('Activité suivie', 'Barres : produits vus · ligne : visiteurs', series.length ? columns(series.map(function (s) { return { label: s.label, tick: s.label, bar: s.bar, line: s.line }; }), { aria: 'Activité suivie' }) : '<p class="muted small an-empty">Pas encore de données.</p>') +
    card('Collections les plus ouvertes', '', hbars((d.collections || []).map(function (c) { return { label: c.label || 'Collection', value: n(c.n), sub: num(c.visitors) + ' visiteur(s)' }; }))) + '</div>';

  h += '<div class="cols3 an-cols">' +
    card('Pages les plus vues', '', hbars((d.pages || []).map(function (p) { return { label: M.pathLabel(p.path), value: n(p.n), sub: num(p.visitors) + ' visiteur(s)' }; }))) +
    card('Recherches sur le site', '', hbars((d.searches || []).map(function (p) { return { label: p.q, value: n(p.n) }; }), { empty: 'Aucune recherche.' })) +
    card('Sites d’origine', 'Dernier site avant la boutique', hbars((d.referrers || []).map(function (p) { return { label: p.ref, value: n(p.n) }; }), { empty: 'Aucun site d’origine.' })) + '</div>';
  return h + '<p class="muted small an-foot">Suivi détaillé : ' + esc(num(t.pageviews)) + ' pages vues enregistrées. Les visiteurs qui refusent les cookies de mesure ne sont pas comptés ici ; les chiffres Shopify plus haut les incluent.</p>';
}

export function productRowsForCsv(periodKey) {
  const hit = T.cache[periodKey || T.period];
  if (!hit) { return null; }
  return [['Produit', 'Vues', 'Visiteurs', 'Ajouts panier', 'Achetés', 'Chiffre d’affaires', 'Commandes']].concat((hit.data.products || []).map(function (p) { return [p.title || p.pid, n(p.views), n(p.viewers), n(p.adds), n(p.bought), n(p.revenue), n(p.orders)]; }));
}

export function bind(root, periodKey) {
  if (!root) { return; }
  T.period = periodKey || T.period;
  root.querySelectorAll('[data-tk-sort]').forEach(function (b) {
    b.addEventListener('click', function () { T.sort = b.getAttribute('data-tk-sort'); paint(); });
  });
  root.querySelectorAll('[data-tk-csv]').forEach(function (b) {
    b.addEventListener('click', function () { const rows = productRowsForCsv(T.period); if (rows) { download('suivi-produits.csv', toCSV(rows), 'text/csv'); } });
  });
  root.querySelectorAll('[data-tk-refresh]').forEach(function (b) {
    b.addEventListener('click', function () { delete T.cache[T.period]; load(T.period, true); refreshLive(); });
  });
}

export function reset() { T.cache = {}; T.live = null; T.liveError = null; T.error = null; T.loading = null; }
