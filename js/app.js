/* PSC Admin — point d'entrée : chargement des données, navigation, actualisation. */
import { S, rebuildInbox, updateBadge, setBanner, toast, go } from './state.js';
import { loadShop, loadOrders, loadCustomers, loadLowStock, loadSettings } from './api.js';
import { addDays, esc } from './util.js';
import * as home from './home.js';
import * as orders from './orders.js';
import * as customers from './customers.js';
import * as sav from './sav.js';
import * as settings from './settings.js';
import * as analytics from './analytics.js';
import * as sales from './sales.js';

const viewEl = function () { return document.getElementById('view'); };
let loading = false;
let lastSync = 0;

function parseRoute() {
  const raw = (location.hash || '#/').replace(/^#/, '') || '/';
  const parts = raw.split('?');
  const seg = parts[0].split('/').filter(Boolean);
  return { name: seg[0] || 'home', id: seg[1] || '', query: parts[1] || '' };
}

function setActiveTab(name) {
  document.querySelectorAll('#tabs a').forEach(function (a) { a.classList.toggle('is-on', a.getAttribute('data-tab') === name); });
}

function renderRoute(opts) {
  const keep = !!(opts && opts.keep);
  const r = parseRoute();
  const root = viewEl();
  setActiveTab(r.name === 'home' ? 'home' : r.name);

  /* dans la boîte SAV, changer de demande ne recharge pas toute la page */
  if (r.name === 'sav' && root.querySelector('#sav')) {
    if (r.id) { sav.select(root, r.id); } else { sav.clearSelection(); sav.softRefresh(root, true); }
    return;
  }

  if (r.name !== 'analytics') { analytics.stop(); }
  let html = '';
  switch (r.name) {
    case 'orders':
      if (r.id) { html = orders.renderDetail(r.id); root.innerHTML = html; root.onclick = function (e) { const tr = e.target.closest('tr[data-href]'); if (tr && !e.target.closest('a')) { location.hash = tr.getAttribute('data-href'); } }; }
      else { if (!keep) { orders.setFilterFromHash(r.query); } root.innerHTML = orders.renderList(); orders.bindList(root); }
      break;
    case 'customers':
      if (r.id) { root.innerHTML = customers.renderDetail(r.id); customers.bindDetail(root, r.id); }
      else { root.innerHTML = customers.renderList(); customers.bindList(root); }
      break;
    case 'sav':
      root.innerHTML = sav.render(r.id || null); sav.bind(root);
      if (r.id) { sav.select(root, r.id); }
      break;
    case 'sales':
      root.innerHTML = sales.render(); sales.bind(root);
      break;
    case 'analytics':
      root.innerHTML = analytics.render(); analytics.bind(root);
      break;
    case 'settings':
      root.innerHTML = settings.render();
      settings.bind(root, function () { renderRoute({ keep: true }); });
      break;
    default:
      root.innerHTML = home.render(); home.bind(root);
  }
  if (r.name !== 'sav') { window.scrollTo(0, 0); }
  root.removeAttribute('aria-busy');
}

window.addEventListener('hashchange', function () { renderRoute(); });
window.addEventListener('psc:rerender', function () { renderRoute({ keep: true }); });

function mergeOrders(a, b) {
  const map = {};
  a.concat(b).forEach(function (o) { map[o.id] = o; });
  return Object.keys(map).map(function (k) { return map[k]; }).sort(function (x, y) { return Date.parse(y.createdAt) - Date.parse(x.createdAt); });
}

function errMsg(e) { return e && e.message ? e.message : 'Erreur inconnue'; }

async function loadAll(initial) {
  if (loading) { return; }
  loading = true;
  const sync = document.getElementById('sync');
  if (sync) { sync.textContent = 'Actualisation…'; }
  const since = addDays(S.now(), -400).slice(0, 10);
  const tasks = [
    loadOrders('created_at:>=' + since, 10).then(function (list) {
      return loadOrders('status:open fulfillment_status:unfulfilled', 3).catch(function () { return []; }).then(function (extra) { return mergeOrders(list, extra); });
    }).then(function (list) { S.orders = list; S.errors.orders = ''; }, function (e) { S.errors.orders = errMsg(e); }),
    loadCustomers(50).then(function (r) { S.customers = r.customers; S.customersComplete = r.complete; S.errors.customers = ''; }, function (e) { S.errors.customers = errMsg(e); }),
    loadLowStock().then(function (l) { S.lowStock = l; }, function () { S.lowStock = []; })
  ];
  await Promise.all(tasks);
  rebuildInbox();
  updateBadge();
  lastSync = Date.now();
  loading = false;
  if (sync) { sync.textContent = 'Mis à jour à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }); }
  if (S.errors.orders && /refus|accès|access/i.test(S.errors.orders)) { setBanner('scope', 'Une autorisation manque pour lire les commandes. Ouvrez Réglages › Diagnostic, puis vérifiez les autorisations de l’app dans Shopify.', 'warn'); } else { setBanner('scope', ''); }
  if (initial || parseRoute().name !== 'sav') { renderRoute(); } else { sav.softRefresh(viewEl()); }
}

/* Actualisation silencieuse des seuls clients (donc du SAV). */
async function pollSav() {
  if (loading || document.visibilityState === 'hidden') { return; }
  try {
    const r = await loadCustomers(50);
    S.customers = r.customers; S.customersComplete = r.complete; S.errors.customers = '';
    rebuildInbox(); updateBadge(); lastSync = Date.now();
    const route = parseRoute();
    if (route.name === 'sav') { sav.softRefresh(viewEl()); }
    else if (route.name === 'home') { renderRoute(); }
  } catch (e) { /* on réessaiera */ }
}

async function boot() {
  const meta = document.querySelector('meta[name="shopify-api-key"]');
  if (!meta || !meta.content || /^__/.test(meta.content)) {
    setBanner('config', '<strong>L’app n’est pas encore configurée.</strong> L’identifiant de l’app (client_id) manque dans index.html : relancez « npm run build » avant de publier le dossier.', 'err');
  }
  if (typeof window.shopify === 'undefined') {
    setBanner('bridge', 'Ouvrez cette app depuis votre admin Shopify (Applications › PSC Admin) : elle ne fonctionne pas dans un onglet seul.', 'warn');
  }
  settings.loadLocal();
  document.getElementById('refresh').addEventListener('click', async function () {
    await loadAll(true);
    toast('Données actualisées.');
  });
  try {
    S.shop = await loadShop();
  } catch (e) {
    viewEl().innerHTML = '<div class="card empty"><h3>Connexion à Shopify impossible</h3><p>' + esc(errMsg(e)) + '</p><p class="muted">Vérifiez que l’app est installée et ouverte depuis l’admin Shopify, puis cliquez sur « Actualiser ».</p></div>';
    return;
  }
  S.handle = String(S.shop.myshopifyDomain || '').replace('.myshopify.com', '');
  S.tz = S.shop.ianaTimezone || 'Europe/Paris';
  S.currency = S.shop.currencyCode || 'EUR';
  document.getElementById('shop-name').textContent = S.shop.name;
  loadSettings(S.shop.id).then(function (remote) { if (remote) { settings.applySettings(remote); if (parseRoute().name === 'settings') { renderRoute({ keep: true }); } } });
  await loadAll(true);
  setInterval(pollSav, 120000);
  window.addEventListener('focus', function () { if (Date.now() - lastSync > 60000) { pollSav(); } });
}

boot();
export { go };
