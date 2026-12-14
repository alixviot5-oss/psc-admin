import { S, adminUrl, pill, toast, rebuildInbox, updateBadge, savCounts } from './state.js';
import { esc, ago, fdatetime, numId, money, toCSV, download, firstName } from './util.js';
import { mutateMeta } from './api.js';
import {
  STATUS, TYPES, URGENCY, KEY_ADMIN, KEY_PRIVATE,
  mergeThread, addAdminReply, setAdminState, markSeenByAdmin, normalizeAdminDoc,
  addPrivateNote, deletePrivateNote, normalizePrivateDoc, fillTemplate
} from './sav-model.js';
import { amount, currencyOf, orderStatusLabel, fulfillmentLabel } from './stats.js';

const view = { tab: 'todo', q: '', urgentOnly: false, sort: 'recent', selected: null };

const TABS = [['todo', 'À traiter'], ['working', 'En cours'], ['answered', 'Répondu'], ['resolved', 'Résolu'], ['all', 'Toutes']];

function tone(status) { return status === 'resolved' ? 'success' : status === 'answered' ? 'info' : status === 'working' ? 'warning' : 'critical'; }

function linkify(text) {
  return esc(text).replace(/\n/g, '<br>').replace(/(https?:\/\/[^\s<]+)/g, function (u) { return '<a href="' + u + '" target="_blank" rel="noopener">' + u + '</a>'; });
}

function inTab(i) {
  if (view.tab === 'all') { return true; }
  if (view.tab === 'todo') { return i.status === 'new' || i.status === 'todo'; }
  return i.status === view.tab;
}

function items() {
  const q = view.q.trim().toLowerCase();
  const list = S.inbox.filter(function (i) {
    if (!inTab(i)) { return false; }
    if (view.urgentOnly && i.ticket.urgency === 'normal') { return false; }
    if (q) {
      const hay = [i.id, i.ticket.subject, i.customer.name, i.customer.email, i.ticket.order && i.ticket.order.name, TYPES[i.ticket.type]].join(' ').toLowerCase();
      if (hay.indexOf(q) < 0) { return false; }
    }
    return true;
  });
  if (view.sort === 'waiting') { list.sort(function (a, b) { return b.waitingHours - a.waitingHours || Date.parse(b.last) - Date.parse(a.last); }); }
  return list;
}

function listHTML() {
  const now = S.now();
  const list = items();
  if (!list.length) {
    return '<li class="sav__none">' + (S.inbox.length ? 'Aucune demande dans cet onglet.' : 'Aucune demande SAV pour le moment. Elles apparaissent ici dès qu’un client en envoie une depuis son espace client.') + '</li>';
  }
  return list.map(function (i) {
    const late = i.waitingHours >= S.settings.slaHours;
    return '<li><button type="button" class="sitem' + (i.id === view.selected ? ' is-active' : '') + (i.unread ? ' is-unread' : '') + '" data-open="' + esc(i.id) + '">' +
      '<span class="sitem__top"><strong>' + (i.unread ? '<i class="dot" title="Non lu"></i>' : '') + esc(i.ticket.subject) + '</strong><time>' + esc(ago(i.last, now)) + '</time></span>' +
      '<span class="sitem__mid">' + esc(i.customer.name || i.customer.email) + ' · ' + esc(i.id) + '</span>' +
      '<span class="sitem__bot">' + pill(STATUS[i.status], tone(i.status)) + (i.ticket.urgency === 'urgent' ? pill('Urgente', 'critical') : i.ticket.urgency === 'high' ? pill('Importante', 'warning') : '') + (late ? pill('En retard', 'critical') : '') + '<small>' + esc(TYPES[i.ticket.type] || '') + '</small></span></button></li>';
  }).join('');
}

function tabsHTML() {
  const c = savCounts();
  const n = { todo: c.todoTotal, working: c.working, answered: c.answered, resolved: c.resolved, all: c.all };
  return TABS.map(function (t) { return '<button type="button" data-tab="' + t[0] + '" class="' + (view.tab === t[0] ? 'is-on' : '') + '">' + t[1] + ' <b>' + n[t[0]] + '</b></button>'; }).join('');
}

/* ------------------------------------------------------------------ détail */

function orderBlock(i) {
  const t = i.ticket;
  if (!t.order) { return '<dd class="muted">Aucune commande</dd>'; }
  const o = S.orders.find(function (x) { return numId(x.id) === numId(t.order.id); });
  let h = '<dd>' + (o ? '<a href="#/orders/' + numId(o.id) + '"><strong>' + esc(o.name) + '</strong></a> ' + pill(orderStatusLabel(o).text, orderStatusLabel(o).tone) + ' ' + pill(fulfillmentLabel(o).text, fulfillmentLabel(o).tone) + ' <span class="muted">' + esc(money(amount(o), currencyOf(o))) + '</span>' : '<a href="' + esc(adminUrl('orders/' + numId(t.order.id))) + '" target="_top"><strong>' + esc(t.order.name) + '</strong></a>');
  if (t.lines && t.lines.length) { h += '<br><small>' + t.lines.map(esc).join(' · ') + '</small>'; }
  return h + '</dd>';
}

function detailHTML(i) {
  if (!i) { return '<div class="sav__empty"><h3>Sélectionnez une demande</h3><p>Choisissez une demande dans la liste pour lire la conversation et répondre.</p></div>'; }
  const t = i.ticket, c = i.customer, now = S.now();
  const thread = mergeThread(t, i.entry);
  const draft = S.drafts[i.id] || '';
  let h = '<button type="button" class="btn btn--sm sav__back" data-back="1">← Retour à la liste</button>';
  h += '<div class="sav__head"><div><span class="ref">' + esc(i.id) + '</span><h2>' + esc(t.subject) + '</h2><div class="sav__pills">' + pill(STATUS[i.status], tone(i.status)) + (t.urgency !== 'normal' ? pill(URGENCY[t.urgency], t.urgency === 'urgent' ? 'critical' : 'warning') : '') + pill(TYPES[t.type] || 'Autre') + (i.waitingHours >= S.settings.slaHours ? pill('Attend depuis ' + Math.round(i.waitingHours) + ' h', 'critical') : '') + '</div></div>';
  h += '<div class="sav__actions">';
  if (i.status === 'resolved') { h += '<button type="button" class="btn" data-status="reopen">Rouvrir</button>'; }
  else {
    if (i.status !== 'working') { h += '<button type="button" class="btn" data-status="working">Marquer en cours</button>'; }
    h += '<button type="button" class="btn btn--primary" data-status="resolve">Marquer résolu</button>';
  }
  h += '</div></div>';

  h += '<dl class="meta"><div><dt>Client</dt><dd><a href="#/customers/' + numId(c.id) + '"><strong>' + esc(c.name || c.email) + '</strong></a><br><a href="mailto:' + esc(c.email) + '">' + esc(c.email) + '</a>' + ((t.phone || c.phone) ? '<br><a href="tel:' + esc(t.phone || c.phone) + '">' + esc(t.phone || c.phone) + '</a>' : '') + '</dd></div>' +
    '<div><dt>Commande</dt>' + orderBlock(i) + '</div>' +
    '<div><dt>Créée le</dt><dd>' + esc(fdatetime(t.created, S.tz)) + '</dd></div>' +
    '<div><dt>Fiche Shopify</dt><dd><a href="' + esc(adminUrl('customers/' + numId(c.id))) + '" target="_top">Ouvrir le client</a></dd></div></dl>';

  h += '<div class="thread" id="thread">' + thread.map(function (m) {
    return '<div class="msg msg--' + m.from + '"><div class="msg__who">' + (m.from === 'admin' ? 'Vous (PSC Display)' : esc(firstName(c.name) || 'Client')) + ' <time>' + esc(fdatetime(m.at, S.tz)) + '</time></div><div class="msg__body">' + linkify(m.text) + '</div></div>';
  }).join('') + '</div>';

  h += '<form class="composer" id="reply-form" autocomplete="off"><label for="reply-text">Votre réponse <small>(le client la voit dans son espace SAV)</small></label>' +
    '<select id="tpl"><option value="">Insérer un modèle de réponse…</option>' + S.settings.templates.map(function (x) { return '<option value="' + esc(x.id) + '">' + esc(x.name) + '</option>'; }).join('') + '</select>' +
    '<textarea id="reply-text" rows="6" placeholder="Écrivez votre réponse…">' + esc(draft) + '</textarea>' +
    '<div class="composer__row"><div class="composer__checks"><label class="check"><input type="checkbox" id="reply-notify"' + (notifyPref() ? ' checked' : '') + '> Prévenir le client par e-mail</label>' +
    '<label class="check"><input type="checkbox" id="reply-resolve"> Marquer comme résolu après l’envoi</label></div>' +
    '<div><button type="button" class="btn" data-notify="1" title="Ouvre votre messagerie avec un message prêt à envoyer">Écrire un e-mail</button> <button type="submit" class="btn btn--primary" id="reply-send">Envoyer la réponse</button></div></div>' +
    '<p class="muted small">La réponse apparaît tout de suite dans l’espace client. Avec « Prévenir par e-mail », votre messagerie s’ouvre avec la réponse et le lien déjà prêts : il ne reste qu’à envoyer. Astuce : Ctrl + Entrée pour envoyer.</p></form>';

  h += '<div class="notes"><h3>Notes internes <small>(invisibles pour le client)</small></h3>';
  h += (i.notes.length ? '<ul>' + i.notes.map(function (n) { return '<li><div>' + linkify(n.text) + '<small>' + esc(fdatetime(n.at, S.tz)) + '</small></div><button type="button" class="link link--danger" data-delnote="' + esc(n.id) + '">Supprimer</button></li>'; }).join('') + '</ul>' : '<p class="muted small">Aucune note.</p>') +
    '<form id="note-form" class="note-form"><input id="note-text" maxlength="500" placeholder="Ajouter une note (geste commercial, suivi transporteur…)"><button type="submit" class="btn btn--sm">Ajouter</button></form></div>';
  return h;
}

/* ------------------------------------------------------------------ page */

export function render(selectedId) {
  if (selectedId) { view.selected = selectedId; }
  const c = savCounts();
  let h = '<div class="page-head"><div><h1>SAV</h1><p class="muted">' + c.all + ' demande' + (c.all > 1 ? 's' : '') + ' · ' + c.todoTotal + ' à traiter' + (c.late ? ' · <b class="neg">' + c.late + ' en retard</b>' : '') + '</p></div><div><button class="btn btn--sm" type="button" data-export="1">Exporter en CSV</button></div></div>';
  if (S.errors.customers) { return h + '<div class="card empty"><h3>SAV indisponible</h3><p>' + esc(S.errors.customers) + '</p></div>'; }
  if (!S.customersComplete) { h += '<div class="banner banner--warn">La liste des clients est tronquée : certaines demandes peuvent manquer. Cliquez sur « Actualiser » pour réessayer.</div>'; }
  const sel = S.inbox.find(function (x) { return x.id === view.selected; });
  h += '<div class="sav' + (sel ? ' sav--detail' : '') + '" id="sav">';
  h += '<aside class="sav__list"><div class="tabs2" id="sav-tabs">' + tabsHTML() + '</div>' +
    '<div class="filters filters--col"><input type="search" id="s-q" placeholder="Rechercher : réf., client, commande…" value="' + esc(view.q) + '"><div class="filters__row"><label class="check"><input type="checkbox" id="s-urg"' + (view.urgentOnly ? ' checked' : '') + '> Urgentes seulement</label><select id="s-sort"><option value="recent"' + (view.sort === 'recent' ? ' selected' : '') + '>Plus récentes</option><option value="waiting"' + (view.sort === 'waiting' ? ' selected' : '') + '>Attente la plus longue</option></select></div></div>' +
    '<ul class="sav__items" id="sav-items">' + listHTML() + '</ul></aside>';
  h += '<section class="sav__detail card" id="sav-detail">' + detailHTML(sel) + '</section></div>';
  return h;
}

function refreshList(root) {
  root.querySelector('#sav-items').innerHTML = listHTML();
  root.querySelector('#sav-tabs').innerHTML = tabsHTML();
}

let sig = '';
function signature(i) { return i ? [i.id, i.status, i.ticket.messages.length, (i.entry.replies || []).length, i.notes.length].join(':') : ''; }

function refreshDetail(root) {
  const sel = S.inbox.find(function (x) { return x.id === view.selected; });
  sig = signature(sel);
  const box = root.querySelector('#sav-detail');
  box.innerHTML = detailHTML(sel);
  root.querySelector('#sav').classList.toggle('sav--detail', !!sel);
  const th = root.querySelector('#thread');
  if (th) { th.scrollTop = th.scrollHeight; }
}

function applyCustomerMeta(customerId, key, res) {
  const c = S.customers.find(function (x) { return x.id === customerId; });
  if (!c) { return; }
  if (key === KEY_ADMIN) { c.savAdmin = res.value; }
  if (key === KEY_PRIVATE) { c.savPrivate = res.value; }
  c.digests[key] = res.digest;
  rebuildInbox();
  updateBadge();
}

async function write(root, i, key, fn, okMessage) {
  try {
    const res = await mutateMeta(i.customer.id, key, fn);
    applyCustomerMeta(i.customer.id, key, res);
    refreshList(root);
    refreshDetail(root);
    if (okMessage) { toast(okMessage); }
    return true;
  } catch (e) {
    toast('Échec : ' + (e && e.message ? e.message : 'erreur inconnue'), 'err');
    return false;
  }
}

function markSeen(root, i) {
  /* lecture silencieuse : on enregistre la date de lecture */
  mutateMeta(i.customer.id, KEY_ADMIN, function (raw) { return markSeenByAdmin(normalizeAdminDoc(raw), i.id, S.now()); })
    .then(function (res) { applyCustomerMeta(i.customer.id, KEY_ADMIN, res); refreshList(root); updateBadge(); })
    .catch(function () { /* sans gravité */ });
}

export function select(root, id) {
  view.selected = id;
  const i = S.inbox.find(function (x) { return x.id === id; });
  refreshList(root);
  refreshDetail(root);
  if (i && i.unread) { markSeen(root, i); }
}

function current() { return S.inbox.find(function (x) { return x.id === view.selected; }); }

function notifyMail(i, replyText) {
  const c = i.customer;
  const url = S.settings.accountUrl || (S.shop && S.shop.primaryDomain ? S.shop.primaryDomain.url + '/pages/sav-support' : '');
  const shopName = S.shop ? S.shop.name : 'PSC Display';
  const subject = 'Réponse à votre demande ' + i.id + ' – ' + shopName;
  let body = 'Bonjour ' + (firstName(c.name) || '') + ',\n\nNous avons répondu à votre demande ' + i.id + ' (« ' + i.ticket.subject + ' »).\n';
  const t = String(replyText || '').trim();
  if (t) { body += '\n' + (t.length > 1200 ? t.slice(0, 1200).replace(/\s+\S*$/, '') + ' […]' : t) + '\n'; }
  body += '\nVous retrouvez notre réponse et pouvez nous répondre depuis votre espace client :\n' + url + '\n\nCordialement,\nL’équipe ' + shopName;
  window.open('mailto:' + encodeURIComponent(c.email) + '?subject=' + encodeURIComponent(subject) + '&body=' + encodeURIComponent(body), '_blank');
}

/* Préférence mémorisée : prévenir le client par e-mail à chaque réponse (cochée par défaut). */
function notifyPref() {
  try { return localStorage.getItem('psc_notify') !== '0'; } catch (e) { return true; }
}
function saveNotifyPref(on) {
  try { localStorage.setItem('psc_notify', on ? '1' : '0'); } catch (e) { /* sans gravité */ }
}

export function bind(root) {
  root.oninput = function (e) {
    if (e.target.id === 's-q') { view.q = e.target.value; refreshList(root); }
    if (e.target.id === 'reply-text' && view.selected) { S.drafts[view.selected] = e.target.value; }
  };
  root.onchange = function (e) {
    if (e.target.id === 's-urg') { view.urgentOnly = e.target.checked; refreshList(root); }
    else if (e.target.id === 's-sort') { view.sort = e.target.value; refreshList(root); }
    else if (e.target.id === 'tpl') {
      const i = current();
      const tpl = S.settings.templates.find(function (x) { return x.id === e.target.value; });
      if (i && tpl) {
        const ta = root.querySelector('#reply-text');
        const text = fillTemplate(tpl.text, { prenom: firstName(i.customer.name), ref: i.id, commande: i.ticket.order ? i.ticket.order.name : '', sujet: i.ticket.subject });
        ta.value = ta.value.trim() ? ta.value.replace(/\s+$/, '') + '\n\n' + text : text;
        S.drafts[i.id] = ta.value;
        ta.focus();
      }
      e.target.value = '';
    }
  };
  root.onkeydown = function (e) {
    if (e.target.id === 'reply-text' && (e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      const f = root.querySelector('#reply-form');
      if (f.requestSubmit) { f.requestSubmit(); } else { f.dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })); }
    }
  };
  root.onsubmit = async function (e) {
    e.preventDefault();
    const i = current();
    if (!i) { return; }
    if (e.target.id === 'reply-form') {
      const text = root.querySelector('#reply-text').value;
      const resolve = root.querySelector('#reply-resolve').checked;
      const notify = root.querySelector('#reply-notify') ? root.querySelector('#reply-notify').checked : false;
      saveNotifyPref(notify);
      if (text.trim().length < 2) { toast('Écrivez une réponse avant d’envoyer.', 'err'); return; }
      const btn = root.querySelector('#reply-send');
      btn.disabled = true; btn.textContent = 'Envoi…';
      const ok = await write(root, i, KEY_ADMIN, function (raw) { return addAdminReply(normalizeAdminDoc(raw), i.id, text, S.now(), { resolve: resolve }); }, notify ? 'Réponse enregistrée : le client la voit dans son espace. Envoyez maintenant l’e-mail qui s’ouvre.' : 'Réponse envoyée : le client la voit dans son espace.');
      if (ok && notify) { notifyMail(i, text); }
      if (ok) { delete S.drafts[i.id]; refreshDetail(root); } else { btn.disabled = false; btn.textContent = 'Envoyer la réponse'; }
    } else if (e.target.id === 'note-form') {
      const inp = root.querySelector('#note-text');
      const text = inp.value;
      if (!text.trim()) { return; }
      await write(root, i, KEY_PRIVATE, function (raw) { return addPrivateNote(normalizePrivateDoc(raw), i.id, text, S.now()); }, 'Note ajoutée.');
    }
  };
  root.onclick = async function (e) {
    const open = e.target.closest('[data-open]');
    if (open) { const id = open.getAttribute('data-open'); history.replaceState(null, '', '#/sav/' + id); select(root, id); return; }
    const tab = e.target.closest('[data-tab]');
    if (tab) { view.tab = tab.getAttribute('data-tab'); refreshList(root); return; }
    if (e.target.closest('[data-back]')) { view.selected = null; history.replaceState(null, '', '#/sav'); refreshList(root); refreshDetail(root); return; }
    if (e.target.closest('[data-export]')) {
      const rows = [['Référence', 'Créée le', 'Dernière activité', 'Statut', 'Urgence', 'Type', 'Sujet', 'Client', 'E-mail', 'Téléphone', 'Commande', 'Produits', 'Messages client', 'Réponses']];
      S.inbox.forEach(function (i) {
        rows.push([i.id, fdatetime(i.ticket.created, S.tz), fdatetime(i.last, S.tz), STATUS[i.status], URGENCY[i.ticket.urgency], TYPES[i.ticket.type], i.ticket.subject, i.customer.name, i.customer.email, i.ticket.phone || i.customer.phone, i.ticket.order ? i.ticket.order.name : '', (i.ticket.lines || []).join(' | '), i.ticket.messages.length, (i.entry.replies || []).length]);
      });
      download('sav-psc.csv', toCSV(rows));
      toast('Export du SAV téléchargé.');
      return;
    }
    const i = current();
    if (!i) { return; }
    const st = e.target.closest('[data-status]');
    if (st) {
      const a = st.getAttribute('data-status');
      const state = a === 'working' ? { working: true } : a === 'resolve' ? { resolved: true } : { resolved: false };
      await write(root, i, KEY_ADMIN, function (raw) { return setAdminState(normalizeAdminDoc(raw), i.id, state, S.now()); }, a === 'working' ? 'Demande marquée « en cours ».' : a === 'resolve' ? 'Demande résolue.' : 'Demande rouverte.');
      return;
    }
    if (e.target.closest('[data-notify]')) { const ta = root.querySelector('#reply-text'); notifyMail(i, ta ? ta.value : ''); return; }
    const del = e.target.closest('[data-delnote]');
    if (del) {
      const nid = del.getAttribute('data-delnote');
      await write(root, i, KEY_PRIVATE, function (raw) { return deletePrivateNote(normalizePrivateDoc(raw), i.id, nid); }, 'Note supprimée.');
    }
  };
}

/* Mise à jour discrète après une actualisation : la liste est toujours rafraîchie, la conversation seulement si elle a changé. */
export function softRefresh(root, force) {
  if (!root.querySelector('#sav')) { return; }
  refreshList(root);
  const sel = current();
  if (force || signature(sel) !== sig) {
    refreshDetail(root);
    if (sel && sel.unread && document.visibilityState !== 'hidden') { markSeen(root, sel); }
  }
}

export function selectedId() { return view.selected; }
export function clearSelection() { view.selected = null; }
