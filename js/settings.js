import { S, toast } from './state.js';
import { esc } from './util.js';
import { gql, saveSettings } from './api.js';
import { DEFAULT_TEMPLATES, newId } from './sav-model.js';
import * as tracker from './tracker.js';

export const VERSION = '1.0.0';
const LS_KEY = 'psc_admin_settings_v1';

export function applySettings(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  if (Array.isArray(s.templates) && s.templates.length) {
    S.settings.templates = s.templates.filter(function (t) { return t && t.name && t.text; }).map(function (t) { return { id: String(t.id || newId('T', 5)), name: String(t.name), text: String(t.text) }; });
  }
  if (Number(s.slaHours) >= 1 && Number(s.slaHours) <= 720) { S.settings.slaHours = Number(s.slaHours); }
  if (typeof s.accountUrl === 'string') { S.settings.accountUrl = s.accountUrl.trim(); }
  if (s.tracker && typeof s.tracker === 'object') {
    S.settings.tracker = { endpoint: String(s.tracker.endpoint || '').trim(), token: String(s.tracker.token || '').trim(), key: String(s.tracker.key || '').trim() };
  }
}

export function loadLocal() {
  try { applySettings(JSON.parse(localStorage.getItem(LS_KEY) || 'null')); } catch (e) { /* ignoré */ }
}

async function persist() {
  const payload = { v: 1, templates: S.settings.templates, slaHours: S.settings.slaHours, accountUrl: S.settings.accountUrl, tracker: S.settings.tracker };
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(payload));
  } catch (e) { /* ignoré */ }
  if (S.shop && S.shop.id) {
    try { await saveSettings(S.shop.id, payload); S.settingsPersisted = true; return true; }
    catch (e) { S.settingsPersisted = false; return false; }
  }
  return false;
}

export function render() {
  const s = S.settings;
  let h = '<div class="page-head"><div><h1>Réglages</h1><p class="muted">Modèles de réponse, délais et diagnostic de l’app · version ' + VERSION + '</p></div><div><button class="btn btn--primary" type="button" data-save="1">Enregistrer</button></div></div>';
  if (!S.settingsPersisted) { h += '<div class="banner banner--warn">Les réglages sont enregistrés sur cet ordinateur seulement (Shopify a refusé l’enregistrement partagé).</div>'; }

  h += '<div class="card pad"><h2>Espace SAV du client</h2>' +
    '<div class="form"><label>Adresse de la page SAV que vos clients utilisent<input id="st-url" type="url" placeholder="https://pscdisplay.fr/pages/sav-support" value="' + esc(s.accountUrl) + '"><small>Ce lien est inclus dans l’e-mail « Prévenir par e-mail ». Collez ici l’adresse de la page SAV de l’espace client (voir le guide).</small></label>' +
    '<label>Délai de réponse souhaité (heures)<input id="st-sla" type="number" min="1" max="720" value="' + esc(s.slaHours) + '"><small>Une demande sans réponse depuis plus longtemps est signalée « en retard ».</small></label></div></div>';

  const tk = s.tracker || {};
  h += '<div class="card pad" id="tk-card"><div class="card__head"><div><h2>Suivi détaillé des visiteurs <span class="pill pill--neutral">facultatif</span></h2><p class="muted small">Produits les plus vus, ajoutés au panier, achetés et visiteurs en direct, dans l’onglet Analytics. Nécessite le collecteur gratuit Cloudflare (voir le guide, partie « Suivi détaillé »).</p></div></div>' +
    '<div class="form"><label>Adresse du collecteur<input id="tk-endpoint" type="url" placeholder="https://psc-tracker.votre-compte.workers.dev" value="' + esc(tk.endpoint || '') + '" autocomplete="off"></label>' +
    '<label>Clé d’envoi du pixel<input id="tk-key" type="text" value="' + esc(tk.key || '') + '" autocomplete="off" spellcheck="false"><small>Clé publique : à enregistrer aussi chez Cloudflare sous le nom <code>INGEST_KEY</code>.</small></label>' +
    '<label>Jeton de lecture (privé)<input id="tk-token" type="password" value="' + esc(tk.token || '') + '" autocomplete="off" spellcheck="false"><small>À enregistrer aussi chez Cloudflare sous le nom <code>ADMIN_TOKEN</code>. Ne le partagez pas.</small></label></div>' +
    '<div class="tk-actions"><button class="btn btn--sm" type="button" data-tk-gen="1">Générer les clés</button> <button class="btn btn--sm" type="button" data-tk-test="1">Tester la connexion</button> <button class="btn btn--sm btn--primary" type="button" data-tk-on="1">Activer le suivi sur la boutique</button> <button class="btn btn--sm" type="button" data-tk-off="1">Désactiver</button></div>' +
    '<div id="tk-status" class="tk-status muted small" aria-live="polite">Vérification de l’état du pixel…</div></div>';

  h += '<div class="card pad"><div class="card__head"><h2>Modèles de réponse</h2><div><button class="btn btn--sm" type="button" data-add="1">Ajouter un modèle</button> <button class="btn btn--sm" type="button" data-reset="1">Rétablir ceux d’origine</button></div></div>' +
    '<p class="muted small">Variables disponibles : <code>{prenom}</code> <code>{ref}</code> <code>{commande}</code> <code>{sujet}</code></p><div id="tpl-list">';
  s.templates.forEach(function (t, idx) {
    h += '<div class="tpl" data-idx="' + idx + '"><div class="tpl__head"><input class="tpl-name" value="' + esc(t.name) + '" aria-label="Nom du modèle"><button type="button" class="link link--danger" data-del="' + idx + '">Supprimer</button></div><textarea class="tpl-text" rows="5" aria-label="Texte du modèle">' + esc(t.text) + '</textarea></div>';
  });
  h += '</div></div>';

  h += '<div class="card pad"><div class="card__head"><h2>Diagnostic</h2><button class="btn btn--sm" type="button" data-diag="1">Lancer le diagnostic</button></div><p class="muted small">Vérifie que l’app peut lire vos commandes, vos clients et enregistrer les demandes SAV.</p><ul class="diag" id="diag"></ul></div>';

  h += '<div class="card pad"><h2>Comment ça marche</h2><ul class="plain"><li>Les clients ouvrent leurs demandes dans leur espace client Shopify ; elles sont rangées sur leur fiche client (visible aussi dans l’admin Shopify).</li><li>Vos réponses et notes sont enregistrées de la même façon : aucun serveur, aucun abonnement.</li><li>Les commandes affichées sont celles des 12 derniers mois (jusqu’à 1 000 commandes).</li><li>Quand vous répondez, le client voit la réponse dans son espace client. Gardez « Prévenir le client par e-mail » coché : votre messagerie s’ouvre avec la réponse prête à envoyer.</li></ul></div>';
  return h;
}

function readForm(root) {
  const tpls = [];
  root.querySelectorAll('.tpl').forEach(function (n) {
    const idx = Number(n.getAttribute('data-idx'));
    const name = n.querySelector('.tpl-name').value.trim();
    const text = n.querySelector('.tpl-text').value;
    if (name && text.trim()) { tpls.push({ id: (S.settings.templates[idx] && S.settings.templates[idx].id) || newId('T', 5), name: name, text: text }); }
  });
  return {
    templates: tpls,
    slaHours: Number(root.querySelector('#st-sla').value) || 24,
    accountUrl: root.querySelector('#st-url').value.trim(),
    tracker: {
      endpoint: tracker.baseUrl(root.querySelector('#tk-endpoint').value),
      key: root.querySelector('#tk-key').value.trim(),
      token: root.querySelector('#tk-token').value.trim()
    }
  };
}

async function diagnose(root) {
  const box = root.querySelector('#diag');
  const rows = [];
  const add = function (ok, label, detail) { rows.push('<li class="' + (ok ? 'ok' : 'ko') + '"><b>' + (ok ? '✔' : '✖') + '</b><div><strong>' + esc(label) + '</strong>' + (detail ? '<small>' + esc(detail) + '</small>' : '') + '</div></li>'); box.innerHTML = rows.join(''); };
  box.innerHTML = '<li><div class="spin spin--sm"></div> Vérification…</li>';
  const checks = [
    ['Accès à la boutique', 'query { shop { name } }', function (d) { return d.shop.name; }],
    ['Lecture des commandes', 'query { orders(first: 1) { nodes { id } } }', function (d) { return d.orders.nodes.length + ' commande lue'; }],
    ['Lecture des clients', 'query { customers(first: 1) { nodes { id } } }', function (d) { return d.customers.nodes.length + ' client lu'; }],
    ['Lecture des demandes SAV (métafields)', 'query { customers(first: 1) { nodes { m: metafield(namespace: "$app", key: "sav_customer") { value } } } }', function () { return 'OK'; }],
    ['Lecture des produits et du stock', 'query { productVariants(first: 1) { nodes { id inventoryQuantity } } }', function () { return 'OK'; }]
  ];
  for (const c of checks) {
    try { const d = await gql(c[1]); add(true, c[0], c[2](d)); }
    catch (e) { add(false, c[0], e.message); }
  }
  add(!!S.customers.length || !S.errors.customers, 'Clients chargés', S.customers.length + ' client(s) · ' + S.inbox.length + ' demande(s) SAV trouvée(s)');
  add(S.customersComplete, 'Liste des clients complète', S.customersComplete ? 'Oui' : 'Non : la liste a été tronquée');
}

function setStatus(root, html, tone) {
  const el = root.querySelector('#tk-status');
  if (el) { el.className = 'tk-status small ' + (tone === 'ok' ? 'tk-status--ok' : tone === 'err' ? 'tk-status--err' : 'muted'); el.innerHTML = html; }
}

async function refreshPixelStatus(root) {
  if (!root.querySelector('#tk-status')) { return; }
  const st = await tracker.pixelStatus();
  if (!root.querySelector('#tk-status')) { return; }
  if (st.active) { setStatus(root, '<b>✔ Pixel actif sur la boutique.</b> Il envoie les événements à ' + esc(st.settings.endpoint || '—') + '.', 'ok'); }
  else if (st.unknown) { setStatus(root, 'État du pixel inconnu' + (st.hint ? ' : ' + esc(st.hint) : '.'), 'muted'); }
  else { setStatus(root, 'Le pixel n’est pas encore activé sur la boutique.', 'muted'); }
}

async function trackerAction(root, kind) {
  const f = readForm(root).tracker;
  if (kind === 'gen') {
    const g = tracker.generateSecrets();
    root.querySelector('#tk-key').value = g.key;
    root.querySelector('#tk-token').value = g.token;
    setStatus(root, 'Clés générées. Enregistrez-les chez Cloudflare : <code>npx wrangler secret put INGEST_KEY</code> (collez la clé d’envoi) puis <code>npx wrangler secret put ADMIN_TOKEN</code> (collez le jeton), puis cliquez sur « Enregistrer » en haut de cette page.', 'muted');
    return;
  }
  if (kind === 'test') {
    setStatus(root, 'Test en cours…', 'muted');
    try {
      const r = await tracker.ping(f);
      setStatus(root, '<b>✔ Connexion réussie.</b> ' + esc(String(r.events || 0)) + ' événement(s) enregistré(s)' + (r.ingestConfigured ? '' : ' · <b>attention : le secret INGEST_KEY n’est pas défini chez Cloudflare</b>') + '.', r.ingestConfigured ? 'ok' : 'err');
    } catch (e) { setStatus(root, '✖ ' + esc(e.message), 'err'); }
    return;
  }
  if (kind === 'on') {
    S.settings.tracker = f;
    setStatus(root, 'Enregistrement et activation…', 'muted');
    try {
      await persist();
      await tracker.pixelActivate(f);
      tracker.reset();
      setStatus(root, '<b>✔ Pixel activé.</b> Les visiteurs qui acceptent les cookies de mesure d’audience sont maintenant suivis. Ouvrez votre boutique, regardez un produit, puis consultez l’onglet Analytics.', 'ok');
    } catch (e) { setStatus(root, '✖ ' + esc(e.message), 'err'); }
    return;
  }
  if (kind === 'off') {
    setStatus(root, 'Désactivation…', 'muted');
    try {
      const done = await tracker.pixelRemove();
      setStatus(root, done ? '<b>✔ Pixel désactivé.</b> Plus aucun visiteur n’est suivi (les données déjà collectées restent chez Cloudflare).' : 'Le pixel n’était pas activé.', done ? 'ok' : 'muted');
    } catch (e) { setStatus(root, '✖ ' + esc(e.message), 'err'); }
  }
}

export function bind(root, rerender) {
  refreshPixelStatus(root);
  root.onclick = async function (e) {
    const tkBtn = e.target.closest('[data-tk-gen],[data-tk-test],[data-tk-on],[data-tk-off]');
    if (tkBtn) {
      trackerAction(root, tkBtn.hasAttribute('data-tk-gen') ? 'gen' : tkBtn.hasAttribute('data-tk-test') ? 'test' : tkBtn.hasAttribute('data-tk-on') ? 'on' : 'off');
      return;
    }
    if (e.target.closest('[data-add]')) {
      S.settings.templates = readForm(root).templates;
      S.settings.templates.push({ id: newId('T', 5), name: 'Nouveau modèle', text: 'Bonjour {prenom},\n\n' });
      rerender();
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      const t = readForm(root).templates;
      t.splice(Number(del.getAttribute('data-del')), 1);
      S.settings.templates = t;
      rerender();
      return;
    }
    if (e.target.closest('[data-reset]')) {
      S.settings.templates = DEFAULT_TEMPLATES.map(function (t) { return Object.assign({}, t); });
      rerender();
      toast('Modèles d’origine rétablis (pensez à enregistrer).');
      return;
    }
    if (e.target.closest('[data-diag]')) { diagnose(root); return; }
    if (e.target.closest('[data-save]')) {
      const f = readForm(root);
      if (!f.templates.length) { toast('Gardez au moins un modèle de réponse.', 'err'); return; }
      applySettings(f);
      tracker.reset();
      const ok = await persist();
      toast(ok ? 'Réglages enregistrés.' : 'Réglages enregistrés sur cet ordinateur seulement.', ok ? 'ok' : 'err');
      rerender();
    }
  };
}
