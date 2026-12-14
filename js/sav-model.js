/* PSC Admin — modèle de données du SAV (partagé entre l'admin et l'espace client).
 *
 * Les demandes sont stockées dans des métafields de la fiche client, dans l'espace réservé à l'app ($app) :
 *   sav_customer : écrit par le CLIENT (ses demandes et ses messages)      → lisible/modifiable par le client
 *   sav_admin    : écrit par la BOUTIQUE (réponses, état, date de lecture)  → LECTURE SEULE pour le client
 *   sav_private  : écrit par la BOUTIQUE (notes internes)                   → invisible pour le client
 * Chaque métafield n'a qu'un seul auteur : le client ne peut donc pas se faire passer pour la boutique.
 */

export const NAMESPACE = '$app';
export const KEY_CUSTOMER = 'sav_customer';
export const KEY_ADMIN = 'sav_admin';
export const KEY_PRIVATE = 'sav_private';

export const TYPES = {
  produit_endommage: 'Produit endommagé',
  piece_manquante: 'Pièce manquante',
  livraison: 'Livraison',
  retour: 'Retour / remboursement',
  precommande: 'Précommande',
  parrainage: 'Parrainage',
  suppression_compte: 'Suppression de compte',
  other: 'Autre question'
};

export const TYPE_HINTS = {
  produit_endommage: 'Casse, rayure ou défaut à la réception',
  piece_manquante: 'Un élément manque dans le colis',
  livraison: 'Retard, colis perdu, suivi',
  retour: 'Renvoyer ou échanger un article',
  precommande: 'Délai, modification, annulation',
  parrainage: 'Code ou récompense',
  suppression_compte: 'Demande de suppression des données',
  other: 'Conseil, facture, compte'
};

export const URGENCY = {
  normal: 'Normale',
  high: 'Importante : colis abîmé ou bloqué',
  urgent: 'Urgente : cadeau ou événement à date fixe'
};

/* Statuts côté boutique */
export const STATUS = {
  new: 'Nouveau',
  todo: 'À traiter',
  working: 'En cours',
  answered: 'Répondu',
  resolved: 'Résolu'
};

/* Statuts côté client (mêmes états, vocabulaire adapté) */
export const STATUS_CUSTOMER = {
  new: 'Envoyée',
  todo: 'En attente de notre réponse',
  working: 'En cours de traitement',
  answered: 'Réponse reçue',
  resolved: 'Résolue'
};

export const LIMITS = {
  maxTickets: 25,
  maxMessages: 120,
  maxText: 4000,
  maxSubject: 120,
  maxLines: 12,
  maxDocBytes: 400000
};

export function parseJSON(raw, fallback) {
  if (raw == null || raw === '') { return fallback; }
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return v && typeof v === 'object' ? v : fallback;
  } catch (e) { return fallback; }
}

export function nowISO(d) { return (d instanceof Date ? d : new Date(d || Date.now())).toISOString(); }
function ts(v) { const t = Date.parse(v); return Number.isFinite(t) ? t : 0; }

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function newId(prefix, len) {
  let out = '';
  const n = len || 6;
  const c = (typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.getRandomValues) ? globalThis.crypto : null;
  if (c) {
    const a = new Uint8Array(n);
    c.getRandomValues(a);
    for (let i = 0; i < n; i++) { out += ALPHABET[a[i] % ALPHABET.length]; }
  } else {
    for (let i = 0; i < n; i++) { out += ALPHABET[Math.floor(Math.random() * ALPHABET.length)]; }
  }
  return (prefix || '') + out;
}

function clean(s, max) {
  return String(s == null ? '' : s).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max);
}

/* ------------------------------------------------------------------ côté client */

export function emptyCustomerDoc() { return { v: 1, tickets: [] }; }

export function normalizeCustomerDoc(raw) {
  const d = parseJSON(raw, null);
  if (!d || !Array.isArray(d.tickets)) { return emptyCustomerDoc(); }
  d.v = 1;
  d.tickets = d.tickets.filter(function (t) { return t && typeof t.id === 'string'; }).map(function (t) {
    t.messages = Array.isArray(t.messages) ? t.messages.filter(function (m) { return m && typeof m.text === 'string'; }) : [];
    t.lines = Array.isArray(t.lines) ? t.lines : [];
    return t;
  });
  return d;
}

/* Crée une demande. Renvoie { doc, ticket } ou lance une Error avec un message lisible. */
export function createTicket(doc, input, now) {
  const at = nowISO(now);
  const subject = clean(input.subject, LIMITS.maxSubject);
  const text = clean(input.message, LIMITS.maxText);
  if (subject.length < 3) { throw new Error('Le sujet est trop court.'); }
  if (text.length < 5) { throw new Error('Décrivez votre problème en quelques mots.'); }
  const next = normalizeCustomerDoc(JSON.parse(JSON.stringify(doc || emptyCustomerDoc())));
  /* On garde les 25 demandes les plus récentes : les plus anciennes déjà résolues sont retirées en premier. */
  if (next.tickets.length >= LIMITS.maxTickets) {
    const idx = next.tickets.map(function (t, i) { return { i: i, r: !!t.resolvedAt, at: ts(t.updated || t.created) }; })
      .sort(function (a, b) { return (b.r - a.r) || (a.at - b.at); })[0];
    if (!idx || !idx.r) { throw new Error('Vous avez déjà ' + LIMITS.maxTickets + ' demandes en cours. Merci d’en clôturer avant d’en ouvrir une nouvelle.'); }
    next.tickets.splice(idx.i, 1);
  }
  let id = newId('SAV-', 6);
  while (next.tickets.some(function (t) { return t.id === id; })) { id = newId('SAV-', 6); }
  const type = TYPES[input.type] ? input.type : 'other';
  const urgency = URGENCY[input.urgency] ? input.urgency : 'normal';
  const ticket = {
    id: id,
    created: at,
    updated: at,
    type: type,
    urgency: urgency,
    subject: subject,
    order: input.order && input.order.id ? { id: String(input.order.id), name: clean(input.order.name, 40) } : null,
    lines: (Array.isArray(input.lines) ? input.lines : []).slice(0, LIMITS.maxLines).map(function (l) { return clean(l, 160); }).filter(Boolean),
    phone: clean(input.phone, 40),
    seenAt: at,
    resolvedAt: null,
    messages: [{ id: newId('M', 6), at: at, text: text }]
  };
  next.tickets.unshift(ticket);
  guardSize(next);
  return { doc: next, ticket: ticket };
}

export function addCustomerMessage(doc, ticketId, message, now) {
  const at = nowISO(now);
  const text = clean(message, LIMITS.maxText);
  if (text.length < 2) { throw new Error('Votre message est vide.'); }
  const next = normalizeCustomerDoc(JSON.parse(JSON.stringify(doc)));
  const t = next.tickets.find(function (x) { return x.id === ticketId; });
  if (!t) { throw new Error('Demande introuvable.'); }
  if (t.messages.length >= LIMITS.maxMessages) { throw new Error('Cette conversation est trop longue : ouvrez une nouvelle demande.'); }
  t.messages.push({ id: newId('M', 6), at: at, text: text });
  t.updated = at;
  t.seenAt = at;
  t.resolvedAt = null; /* un nouveau message rouvre la demande */
  guardSize(next);
  return { doc: next, ticket: t };
}

export function setCustomerResolved(doc, ticketId, resolved, now) {
  const at = nowISO(now);
  const next = normalizeCustomerDoc(JSON.parse(JSON.stringify(doc)));
  const t = next.tickets.find(function (x) { return x.id === ticketId; });
  if (!t) { throw new Error('Demande introuvable.'); }
  t.resolvedAt = resolved ? at : null;
  t.updated = at;
  return { doc: next, ticket: t };
}

export function markSeenByCustomer(doc, ticketId, now) {
  const next = normalizeCustomerDoc(JSON.parse(JSON.stringify(doc)));
  const t = next.tickets.find(function (x) { return x.id === ticketId; });
  if (t) { t.seenAt = nowISO(now); }
  return next;
}

function guardSize(doc) {
  if (JSON.stringify(doc).length > LIMITS.maxDocBytes) {
    throw new Error('Trop de contenu enregistré sur votre compte. Clôturez d’anciennes demandes avant d’en ajouter.');
  }
}

/* ------------------------------------------------------------------ côté boutique */

export function emptyAdminDoc() { return { v: 1, tickets: {} }; }

export function normalizeAdminDoc(raw) {
  const d = parseJSON(raw, null);
  if (!d || typeof d.tickets !== 'object' || Array.isArray(d.tickets) || d.tickets === null) { return emptyAdminDoc(); }
  d.v = 1;
  Object.keys(d.tickets).forEach(function (k) {
    const e = d.tickets[k] || {};
    e.replies = Array.isArray(e.replies) ? e.replies.filter(function (r) { return r && typeof r.text === 'string'; }) : [];
    d.tickets[k] = e;
  });
  return d;
}

function adminEntry(doc, ticketId) {
  if (!doc.tickets[ticketId]) { doc.tickets[ticketId] = { replies: [], workingAt: null, resolvedAt: null, reopenedAt: null, seenAt: null, updated: null }; }
  return doc.tickets[ticketId];
}

export function addAdminReply(doc, ticketId, message, now, opts) {
  const at = nowISO(now);
  const text = clean(message, LIMITS.maxText);
  if (text.length < 2) { throw new Error('La réponse est vide.'); }
  const next = normalizeAdminDoc(JSON.parse(JSON.stringify(doc || emptyAdminDoc())));
  const e = adminEntry(next, ticketId);
  if (e.replies.length >= LIMITS.maxMessages) { throw new Error('Trop de réponses sur cette demande.'); }
  e.replies.push({ id: newId('R', 6), at: at, text: text });
  e.workingAt = null;
  e.seenAt = at;
  e.updated = at;
  e.resolvedAt = opts && opts.resolve ? at : null;
  return next;
}

export function setAdminState(doc, ticketId, state, now) {
  const at = nowISO(now);
  const next = normalizeAdminDoc(JSON.parse(JSON.stringify(doc || emptyAdminDoc())));
  const e = adminEntry(next, ticketId);
  if (Object.prototype.hasOwnProperty.call(state, 'working')) { e.workingAt = state.working ? at : null; }
  if (Object.prototype.hasOwnProperty.call(state, 'resolved')) {
    e.resolvedAt = state.resolved ? at : null;
    /* Rouvrir : la boutique ne modifie pas les données du client, elle date sa décision de rouvrir. */
    e.reopenedAt = state.resolved ? null : at;
    if (state.resolved) { e.workingAt = null; }
  }
  e.updated = at;
  return next;
}

export function markSeenByAdmin(doc, ticketId, now) {
  const at = nowISO(now);
  const next = normalizeAdminDoc(JSON.parse(JSON.stringify(doc || emptyAdminDoc())));
  adminEntry(next, ticketId).seenAt = at;
  return next;
}

/* Notes internes (sav_private) : { v:1, notes: { [ticketId]: [{id, at, text}] } } */
export function normalizePrivateDoc(raw) {
  const d = parseJSON(raw, null);
  if (!d || typeof d.notes !== 'object' || Array.isArray(d.notes) || d.notes === null) { return { v: 1, notes: {} }; }
  d.v = 1;
  return d;
}

export function addPrivateNote(doc, ticketId, text, now) {
  const t = clean(text, LIMITS.maxText);
  if (t.length < 1) { throw new Error('La note est vide.'); }
  const next = normalizePrivateDoc(JSON.parse(JSON.stringify(doc || { v: 1, notes: {} })));
  if (!Array.isArray(next.notes[ticketId])) { next.notes[ticketId] = []; }
  next.notes[ticketId].push({ id: newId('N', 6), at: nowISO(now), text: t });
  return next;
}

export function deletePrivateNote(doc, ticketId, noteId) {
  const next = normalizePrivateDoc(JSON.parse(JSON.stringify(doc || { v: 1, notes: {} })));
  if (Array.isArray(next.notes[ticketId])) {
    next.notes[ticketId] = next.notes[ticketId].filter(function (n) { return n.id !== noteId; });
    if (next.notes[ticketId].length === 0) { delete next.notes[ticketId]; }
  }
  return next;
}

/* ------------------------------------------------------------------ fusion et statut */

/* Fil de discussion complet : messages du client + réponses de la boutique, par ordre chronologique. */
export function mergeThread(ticket, entry) {
  const out = [];
  (ticket.messages || []).forEach(function (m) { out.push({ id: m.id, from: 'customer', at: m.at, text: m.text }); });
  ((entry && entry.replies) || []).forEach(function (r) { out.push({ id: r.id, from: 'admin', at: r.at, text: r.text }); });
  out.sort(function (a, b) { return ts(a.at) - ts(b.at) || (a.from === 'customer' ? -1 : 1); });
  return out;
}

export function computeStatus(ticket, entry) {
  const thread = mergeThread(ticket, entry);
  const last = thread[thread.length - 1];
  const lastAt = last ? ts(last.at) : 0;
  const custResolved = ts(ticket.resolvedAt) > ts(entry && entry.reopenedAt) ? ts(ticket.resolvedAt) : 0;
  const resolvedAt = Math.max(custResolved, ts(entry && entry.resolvedAt));
  if (resolvedAt && resolvedAt >= lastAt) { return 'resolved'; }
  if (last && last.from === 'admin') { return 'answered'; }
  const repliesCount = entry && entry.replies ? entry.replies.length : 0;
  if (entry && entry.workingAt && ts(entry.workingAt) >= lastAt) { return 'working'; }
  return repliesCount === 0 ? 'new' : 'todo';
}

/* Demande non lue par la boutique : un message du client est arrivé après la dernière lecture. */
export function isUnreadForAdmin(ticket, entry) {
  const seen = ts(entry && entry.seenAt);
  return (ticket.messages || []).some(function (m) { return ts(m.at) > seen; });
}

/* Réponse non lue par le client. */
export function isUnreadForCustomer(ticket, entry) {
  const seen = ts(ticket.seenAt);
  return ((entry && entry.replies) || []).some(function (r) { return ts(r.at) > seen; });
}

export function lastActivity(ticket, entry) {
  const thread = mergeThread(ticket, entry);
  const last = thread[thread.length - 1];
  return last ? last.at : ticket.updated || ticket.created;
}

/* Délai d'attente (en heures) depuis le dernier message du client si la boutique n'a pas répondu. */
export function waitingHours(ticket, entry, now) {
  const st = computeStatus(ticket, entry);
  if (st !== 'new' && st !== 'todo' && st !== 'working') { return 0; }
  const thread = mergeThread(ticket, entry);
  const last = thread[thread.length - 1];
  if (!last || last.from !== 'customer') { return 0; }
  return Math.max(0, (ts(nowISO(now)) - ts(last.at)) / 3600000);
}

/* Liste à plat pour la boîte de réception : un élément par demande. */
export function buildInbox(customers, now) {
  const items = [];
  (customers || []).forEach(function (c) {
    const cd = normalizeCustomerDoc(c.savCustomer);
    if (!cd.tickets.length) { return; }
    const ad = normalizeAdminDoc(c.savAdmin);
    const pd = normalizePrivateDoc(c.savPrivate);
    cd.tickets.forEach(function (t) {
      const entry = ad.tickets[t.id] || { replies: [] };
      items.push({
        id: t.id,
        customer: c,
        ticket: t,
        entry: entry,
        notes: pd.notes[t.id] || [],
        status: computeStatus(t, entry),
        unread: isUnreadForAdmin(t, entry),
        last: lastActivity(t, entry),
        waitingHours: waitingHours(t, entry, now)
      });
    });
  });
  items.sort(function (a, b) { return ts(b.last) - ts(a.last); });
  return items;
}

/* Variables des modèles de réponse. */
export function fillTemplate(text, vars) {
  return String(text || '').replace(/\{(\w+)\}/g, function (m, k) { return vars && vars[k] != null && vars[k] !== '' ? String(vars[k]) : ''; });
}

export const DEFAULT_TEMPLATES = [
  { id: 'accuse', name: 'Accusé de réception', text: 'Bonjour {prenom},\n\nMerci pour votre message concernant {sujet}. Nous avons bien reçu votre demande {ref} et revenons vers vous très vite.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'photos', name: 'Demande de photos', text: 'Bonjour {prenom},\n\nPour traiter votre demande {ref}, pouvez-vous nous envoyer par e-mail (contact@pscdisplay.fr) quelques photos du produit et du carton, en indiquant {ref} dans l’objet ?\n\nMerci d’avance,\nL’équipe PSC Display' },
  { id: 'casse', name: 'Produit endommagé : remplacement', text: 'Bonjour {prenom},\n\nNous sommes désolés pour ce désagrément. Nous organisons le remplacement de votre commande {commande} sans frais pour vous. Vous recevrez un e-mail dès l’expédition.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'piece', name: 'Pièce manquante : envoi', text: 'Bonjour {prenom},\n\nMerci de nous avoir signalé ce problème. Nous vous expédions la pièce manquante pour votre commande {commande}. Le suivi vous sera communiqué par e-mail.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'retard', name: 'Colis en retard', text: 'Bonjour {prenom},\n\nNous avons contacté le transporteur au sujet de votre commande {commande}. Nous revenons vers vous dès que nous avons une réponse de sa part.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'retour', name: 'Retour accepté', text: 'Bonjour {prenom},\n\nVotre demande de retour {ref} est acceptée. Merci de nous renvoyer l’article dans son emballage d’origine ; nous vous communiquons l’adresse de retour par e-mail.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'rembourse', name: 'Remboursement effectué', text: 'Bonjour {prenom},\n\nVotre remboursement lié à la commande {commande} a été effectué. Il apparaît sur votre moyen de paiement sous quelques jours ouvrés selon votre banque.\n\nCordialement,\nL’équipe PSC Display' },
  { id: 'cloture', name: 'Clôture', text: 'Bonjour {prenom},\n\nNous clôturons votre demande {ref}. N’hésitez pas à nous réécrire si besoin.\n\nCordialement,\nL’équipe PSC Display' }
];
