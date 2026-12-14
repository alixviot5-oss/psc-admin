/* Accès à l'API Admin de Shopify : appels directs depuis l'app (App Bridge ajoute l'authentification). */
import { KEY_CUSTOMER, KEY_ADMIN, KEY_PRIVATE, NAMESPACE } from './sav-model.js';

const ENDPOINT = 'shopify:admin/api/graphql.json';
const sleep = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };

export class ApiError extends Error {
  constructor(message, code) { super(message); this.name = 'ApiError'; this.code = code || ''; }
}

function friendly(errors) {
  const first = errors && errors[0] ? errors[0] : {};
  const code = first.extensions && first.extensions.code;
  const msg = String(first.message || 'Erreur inconnue');
  if (code === 'ACCESS_DENIED' || /access denied/i.test(msg)) {
    return new ApiError('Accès refusé par Shopify : une autorisation manque (' + msg.replace(/^Access denied for /i, '').slice(0, 140) + '). Vérifiez les autorisations de l’app.', 'ACCESS_DENIED');
  }
  if (code === 'THROTTLED') { return new ApiError('Shopify demande de patienter quelques secondes.', 'THROTTLED'); }
  return new ApiError(msg.slice(0, 240), code);
}

export async function gql(query, variables) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    let res;
    try {
      res = await fetch(ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: query, variables: variables || {} })
      });
    } catch (e) {
      lastErr = new ApiError('Connexion à Shopify impossible : ' + (e && e.message ? e.message : 'réseau'), 'NETWORK');
      await sleep(600 * (attempt + 1));
      continue;
    }
    if (res.status === 429 || res.status >= 500) {
      lastErr = new ApiError('Shopify est momentanément indisponible (' + res.status + ').', 'HTTP_' + res.status);
      await sleep(900 * (attempt + 1));
      continue;
    }
    let json;
    try { json = await res.json(); } catch (e) { throw new ApiError('Réponse illisible de Shopify.', 'BAD_JSON'); }
    if (json.errors && json.errors.length) {
      const err = friendly(json.errors);
      if (err.code === 'THROTTLED' && attempt < 3) { lastErr = err; await sleep(1200 * (attempt + 1)); continue; }
      throw err;
    }
    return json.data;
  }
  throw lastErr || new ApiError('Échec de la requête.', 'UNKNOWN');
}

/* ------------------------------------------------------------------ boutique */

export async function loadShop() {
  const d = await gql('query { shop { id name currencyCode myshopifyDomain ianaTimezone primaryDomain { url } } }');
  return d.shop;
}

/* ------------------------------------------------------------------ commandes */

const ORDER_FIELDS = `
  id name createdAt cancelledAt closedAt note tags email phone sourceName discountCodes
  displayFinancialStatus displayFulfillmentStatus
  totalPriceSet { shopMoney { amount currencyCode } }
  totalRefundedSet { shopMoney { amount } }
  subtotalPriceSet { shopMoney { amount } }
  totalShippingPriceSet { shopMoney { amount } }
  totalDiscountsSet { shopMoney { amount } }
  customer { id displayName defaultEmailAddress { emailAddress } }
  shippingAddress { name address1 address2 zip city countryCodeV2 phone }
  lineItems(first: 25) { nodes { title quantity sku image { url } originalTotalSet { shopMoney { amount } } discountedTotalSet { shopMoney { amount } } customAttributes { key value } } }
  fulfillments(first: 5) { status createdAt trackingInfo { number url company } }
`;

export async function loadOrders(queryString, maxPages, onProgress) {
  const out = [];
  let after = null;
  for (let page = 0; page < (maxPages || 10); page++) {
    const d = await gql(
      'query($q:String,$after:String){ orders(first:100, after:$after, query:$q, sortKey:CREATED_AT, reverse:true){ pageInfo{hasNextPage endCursor} nodes{' + ORDER_FIELDS + '} } }',
      { q: queryString || null, after: after }
    );
    d.orders.nodes.forEach(function (o) { out.push(o); });
    if (onProgress) { onProgress(out.length); }
    if (!d.orders.pageInfo.hasNextPage) { break; }
    after = d.orders.pageInfo.endCursor;
  }
  return out;
}

export async function loadCustomerOrders(customerId) {
  const d = await gql(
    'query($id:ID!){ customer(id:$id){ orders(first:25, sortKey:CREATED_AT, reverse:true){ nodes{' + ORDER_FIELDS + '} } } }',
    { id: customerId }
  );
  return d.customer ? d.customer.orders.nodes : [];
}

/* ------------------------------------------------------------------ clients et SAV */

const META = function (alias, key) { return alias + ': metafield(namespace: "' + NAMESPACE + '", key: "' + key + '") { value compareDigest }'; };

const CUSTOMER_FIELDS = `
  id displayName createdAt updatedAt tags state numberOfOrders
  defaultEmailAddress { emailAddress marketingState }
  defaultPhoneNumber { phoneNumber }
  amountSpent { amount currencyCode }
  ${META('savC', KEY_CUSTOMER)}
  ${META('savA', KEY_ADMIN)}
  ${META('savP', KEY_PRIVATE)}
`;

export function shapeCustomer(n) {
  return {
    id: n.id,
    name: n.displayName || '',
    email: n.defaultEmailAddress ? n.defaultEmailAddress.emailAddress : '',
    marketing: n.defaultEmailAddress ? n.defaultEmailAddress.marketingState : '',
    phone: n.defaultPhoneNumber ? n.defaultPhoneNumber.phoneNumber : '',
    createdAt: n.createdAt,
    updatedAt: n.updatedAt,
    tags: n.tags || [],
    state: n.state,
    orders: Number(n.numberOfOrders) || 0,
    spent: n.amountSpent ? Number(n.amountSpent.amount) || 0 : 0,
    currency: n.amountSpent ? n.amountSpent.currencyCode : 'EUR',
    savCustomer: n.savC ? n.savC.value : null,
    savAdmin: n.savA ? n.savA.value : null,
    savPrivate: n.savP ? n.savP.value : null,
    digests: {
      [KEY_CUSTOMER]: n.savC ? n.savC.compareDigest : null,
      [KEY_ADMIN]: n.savA ? n.savA.compareDigest : null,
      [KEY_PRIVATE]: n.savP ? n.savP.compareDigest : null
    }
  };
}

/* Parcourt tous les clients (100 par page). Les métafields SAV ne sont pas filtrables côté Shopify. */
export async function loadCustomers(maxPages, onProgress) {
  const out = [];
  let after = null;
  for (let page = 0; page < (maxPages || 50); page++) {
    const d = await gql(
      'query($after:String){ customers(first:100, after:$after, sortKey:UPDATED_AT, reverse:true){ pageInfo{hasNextPage endCursor} nodes{' + CUSTOMER_FIELDS + '} } }',
      { after: after }
    );
    d.customers.nodes.forEach(function (n) { out.push(shapeCustomer(n)); });
    if (onProgress) { onProgress(out.length); }
    if (!d.customers.pageInfo.hasNextPage) { return { customers: out, complete: true }; }
    after = d.customers.pageInfo.endCursor;
  }
  return { customers: out, complete: false };
}

export async function loadCustomer(id) {
  const d = await gql('query($id:ID!){ customer(id:$id){' + CUSTOMER_FIELDS + '} }', { id: id });
  return d.customer ? shapeCustomer(d.customer) : null;
}

/* ------------------------------------------------------------------ métafields (lecture / écriture sûre) */

async function readMeta(ownerId, key) {
  const d = await gql(
    'query($id:ID!){ node(id:$id){ ... on HasMetafields { m: metafield(namespace: "' + NAMESPACE + '", key: "' + key + '") { value compareDigest } } } }',
    { id: ownerId }
  );
  const m = d.node && d.node.m;
  return { value: m ? m.value : null, digest: m ? m.compareDigest : null };
}

async function writeMeta(ownerId, key, value, digest) {
  const d = await gql(
    'mutation($m:[MetafieldsSetInput!]!){ metafieldsSet(metafields:$m){ metafields{ key value compareDigest } userErrors{ field message code } } }',
    { m: [{ ownerId: ownerId, namespace: NAMESPACE, key: key, type: 'json', value: value, compareDigest: digest || null }] }
  );
  const r = d.metafieldsSet;
  if (r.userErrors && r.userErrors.length) {
    const e = r.userErrors[0];
    throw new ApiError(e.message || 'Écriture refusée', e.code || 'USER_ERROR');
  }
  const m = r.metafields[0];
  return { value: m.value, digest: m.compareDigest };
}

/* Lit la valeur la plus récente, applique `apply(valeur) → nouveau JSON`, écrit avec contrôle de version.
   En cas de modification simultanée, on relit et on recommence. */
export async function mutateMeta(ownerId, key, apply) {
  let lastErr;
  for (let i = 0; i < 4; i++) {
    const cur = await readMeta(ownerId, key);
    const next = apply(cur.value);
    try {
      return await writeMeta(ownerId, key, typeof next === 'string' ? next : JSON.stringify(next), cur.digest);
    } catch (e) {
      lastErr = e;
      if (e && (e.code === 'STALE_OBJECT' || /stale|digest|compare/i.test(String(e.message)))) { await sleep(250 * (i + 1)); continue; }
      throw e;
    }
  }
  throw lastErr || new ApiError('Conflit d’écriture : réessayez.', 'STALE_OBJECT');
}

/* ------------------------------------------------------------------ réglages (modèles de réponse…) */

export async function loadSettings(shopId) {
  try {
    const cur = await readMeta(shopId, 'psc_settings');
    return cur.value ? JSON.parse(cur.value) : null;
  } catch (e) { return null; }
}

export async function saveSettings(shopId, settings) {
  return mutateMeta(shopId, 'psc_settings', function () { return settings; });
}

/* ------------------------------------------------------------------ stock bas */

export async function loadLowStock() {
  const d = await gql(
    'query { productVariants(first: 60, query: "inventory_quantity:<=3") { nodes { id title sku inventoryQuantity product { id title status } inventoryItem { tracked } } } }'
  );
  return d.productVariants.nodes
    .filter(function (v) { return v.inventoryItem && v.inventoryItem.tracked && v.product && v.product.status === 'ACTIVE'; })
    .map(function (v) { return { id: v.id, product: v.product.title, variant: v.title === 'Default Title' ? '' : v.title, qty: v.inventoryQuantity, productId: v.product.id }; });
}
