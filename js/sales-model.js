/* Statistiques de ventes détaillées : fonctions pures (testées), sans accès réseau ni DOM. */
import { dayKey, addDays } from './util.js';
import {
  isCancelled, isPaid, net, amount, refunded, itemsCount,
  bounds, buildSeries, variation, DATA_DAYS
} from './stats.js';

const WEEKDAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];

const CHANNELS = {
  web: 'Boutique en ligne',
  online_store: 'Boutique en ligne',
  shopify_draft_order: 'Commande manuelle',
  draft_order: 'Commande manuelle',
  pos: 'Point de vente',
  shop: 'App Shop',
  iphone: 'App mobile',
  android: 'App mobile',
  mobile_app: 'App mobile',
  subscription_contract: 'Abonnement',
  buy_button: 'Bouton « Acheter »',
  facebook: 'Facebook',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  google: 'Google',
  amazon: 'Amazon',
  ebay: 'eBay'
};

export function channelLabel(src) {
  const k = String(src || '').trim().toLowerCase();
  if (!k) { return 'Non renseigné'; }
  if (CHANNELS[k]) { return CHANNELS[k]; }
  if (/^\d+$/.test(k)) { return 'Autre canal'; }
  return k.charAt(0).toUpperCase() + k.slice(1).replace(/_/g, ' ');
}

let regionNames = null;
export function countryName(code) {
  const c = String(code || '').toUpperCase();
  if (!c) { return 'Non renseigné'; }
  try {
    if (!regionNames) { regionNames = new Intl.DisplayNames(['fr'], { type: 'region' }); }
    return regionNames.of(c) || c;
  } catch (e) { return c; }
}

function discountOf(o) { return o && o.totalDiscountsSet ? Number(o.totalDiscountsSet.shopMoney.amount) || 0 : 0; }
function subtotalOf(o) { return o && o.subtotalPriceSet ? Number(o.subtotalPriceSet.shopMoney.amount) || 0 : 0; }
function shippingOf(o) { return o && o.totalShippingPriceSet ? Number(o.totalShippingPriceSet.shopMoney.amount) || 0 : 0; }

export function customerKey(o) {
  if (o.customer && o.customer.id) { return 'c:' + o.customer.id; }
  const e = String(o.email || '').trim().toLowerCase();
  return e ? 'e:' + e : null;
}

function inRange(o, fromISO, toISO) {
  const t = Date.parse(o.createdAt);
  return t >= Date.parse(fromISO) && t < Date.parse(toISO);
}

function tally(map, key, label, orderNet, qty) {
  if (!map[key]) { map[key] = { key: key, label: label, orders: 0, revenue: 0, qty: 0 }; }
  map[key].orders += 1;
  map[key].revenue += orderNet;
  map[key].qty += qty || 0;
}

function sorted(map, limit) {
  const list = Object.keys(map).map(function (k) { return map[k]; })
    .sort(function (a, b) { return (b.revenue - a.revenue) || (b.orders - a.orders) || a.label.localeCompare(b.label, 'fr'); });
  return limit ? list.slice(0, limit) : list;
}

function summary(list) {
  const paid = list.filter(isPaid);
  const revenue = paid.reduce(function (s, o) { return s + net(o); }, 0);
  const gross = paid.reduce(function (s, o) { return s + subtotalOf(o) + discountOf(o); }, 0);
  const discounts = paid.reduce(function (s, o) { return s + discountOf(o); }, 0);
  const shipping = paid.reduce(function (s, o) { return s + shippingOf(o); }, 0);
  const refunds = paid.reduce(function (s, o) { return s + Math.min(refunded(o), amount(o)); }, 0);
  const total = paid.reduce(function (s, o) { return s + amount(o); }, 0);
  const other = total - (gross - discounts + shipping);
  return {
    orders: list.length,
    paidOrders: paid.length,
    revenue: revenue,
    aov: paid.length ? revenue / paid.length : 0,
    items: list.reduce(function (s, o) { return s + itemsCount(o); }, 0),
    gross: gross,
    discounts: discounts,
    shipping: shipping,
    refunds: refunds,
    other: Math.abs(other) < 0.5 ? 0 : other
  };
}

/* Les 12 derniers mois civils (le mois en cours compris). */
export function lastMonths(orders, now, tz, count) {
  const n = count || 12;
  const cur = dayKey(now, tz).slice(0, 7);
  let y = Number(cur.slice(0, 4)), m = Number(cur.slice(5, 7));
  const keys = [];
  for (let i = 0; i < n; i++) {
    keys.unshift(y + '-' + String(m).padStart(2, '0'));
    m -= 1;
    if (m === 0) { m = 12; y -= 1; }
  }
  const acc = {};
  keys.forEach(function (k) { acc[k] = { key: k, orders: 0, paid: 0, revenue: 0 }; });
  orders.forEach(function (o) {
    if (isCancelled(o)) { return; }
    const k = dayKey(o.createdAt, tz).slice(0, 7);
    if (!acc[k]) { return; }
    acc[k].orders += 1;
    if (isPaid(o)) { acc[k].paid += 1; acc[k].revenue += net(o); }
  });
  return keys.map(function (k) {
    const d = new Date(k + '-01T12:00:00Z');
    const a = acc[k];
    return {
      key: k,
      label: new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d),
      tick: new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(d).replace('.', ''),
      orders: a.orders, revenue: a.revenue, aov: a.paid ? a.revenue / a.paid : 0
    };
  });
}

/* Tout le détail de la page « Ventes ». days : 7, 30, 90, 365 ou 0 (depuis le début). */
export function computeSales(orders, days, now, tz) {
  const b = bounds(orders, days, now);
  const live = orders.filter(function (o) { return !isCancelled(o); });
  const inP = live.filter(function (o) { return inRange(o, b.fromISO, b.toISO); });
  const cur = summary(inP);
  const canCompare = days > 0 && days * 2 <= DATA_DAYS - 5;
  const prev = canCompare ? summary(live.filter(function (o) { return inRange(o, addDays(now, -2 * days), b.fromISO); })) : null;

  const built = buildSeries(orders, b, now, tz);

  /* produits */
  const prod = {};
  inP.forEach(function (o) {
    ((o.lineItems && o.lineItems.nodes) || []).forEach(function (l) {
      const k = l.title || 'Sans titre';
      if (!prod[k]) { prod[k] = { key: k, label: k, qty: 0, revenue: 0, orders: 0 }; }
      prod[k].qty += Number(l.quantity) || 0;
      prod[k].revenue += l.discountedTotalSet ? Number(l.discountedTotalSet.shopMoney.amount) || 0 : 0;
      prod[k].orders += 1;
    });
  });

  /* pays, villes, canaux, codes promo, jours de la semaine, nouveaux / fidèles */
  const countries = {}, cities = {}, channels = {}, codes = {};
  const weekdays = WEEKDAYS.map(function (n) { return { label: n, orders: 0, revenue: 0 }; });
  const firstAt = {};
  live.forEach(function (o) {
    const k = customerKey(o);
    if (!k) { return; }
    const t = Date.parse(o.createdAt);
    if (firstAt[k] == null || t < firstAt[k]) { firstAt[k] = t; }
  });
  const cust = { newOrders: 0, returningOrders: 0, newRevenue: 0, returningRevenue: 0, unique: 0 };
  const seen = {};

  inP.forEach(function (o) {
    const paid = isPaid(o);
    const rev = paid ? net(o) : 0;
    const a = o.shippingAddress;
    const cc = a && a.countryCodeV2 ? String(a.countryCodeV2).toUpperCase() : '';
    tally(countries, cc || '?', countryName(cc), rev, itemsCount(o));
    const city = a && a.city ? String(a.city).trim() : '';
    if (city) {
      const ck = (cc + '|' + city).toLowerCase();
      tally(cities, ck, city + (cc && cc !== 'FR' ? ' (' + countryName(cc) + ')' : ''), rev, itemsCount(o));
    }
    tally(channels, channelLabel(o.sourceName), channelLabel(o.sourceName), rev, itemsCount(o));
    (o.discountCodes || []).forEach(function (c) {
      const code = String(c || '').trim().toUpperCase();
      if (code) { tally(codes, code, code, rev, itemsCount(o)); }
    });
    const wd = (new Date(dayKey(o.createdAt, tz) + 'T12:00:00Z').getUTCDay() + 6) % 7;
    weekdays[wd].orders += 1;
    weekdays[wd].revenue += rev;

    const k = customerKey(o);
    const isFirst = !k || Date.parse(o.createdAt) === firstAt[k];
    if (isFirst) { cust.newOrders += 1; cust.newRevenue += rev; } else { cust.returningOrders += 1; cust.returningRevenue += rev; }
    if (k && !seen[k]) { seen[k] = true; cust.unique += 1; }
  });

  /* depuis le début : toutes les commandes chargées */
  const paidAll = live.filter(isPaid);
  const perCustomer = {};
  paidAll.forEach(function (o) { const k = customerKey(o); if (k) { perCustomer[k] = (perCustomer[k] || 0) + 1; } });
  const buyers = Object.keys(perCustomer).length;
  const repeat = Object.keys(perCustomer).filter(function (k) { return perCustomer[k] >= 2; }).length;
  const lifeRevenue = paidAll.reduce(function (s, o) { return s + net(o); }, 0);
  let firstOrder = null;
  live.forEach(function (o) { if (!firstOrder || Date.parse(o.createdAt) < Date.parse(firstOrder)) { firstOrder = o.createdAt; } });
  const monthly = lastMonths(orders, now, tz, 12);
  const best = monthly.slice().sort(function (x, y) { return y.revenue - x.revenue; })[0];

  return {
    bounds: b,
    canCompare: canCompare,
    cur: cur,
    prev: prev,
    deltaRevenue: prev ? variation(cur.revenue, prev.revenue) : null,
    deltaOrders: prev ? variation(cur.orders, prev.orders) : null,
    deltaAov: prev ? variation(cur.aov, prev.aov) : null,
    gran: built.gran,
    series: built.items,
    products: sorted(prod, 8),
    countries: sorted(countries, 8),
    cities: sorted(cities, 8),
    channels: sorted(channels, 6),
    codes: sorted(codes, 8),
    weekdays: weekdays,
    customers: cust,
    lifetime: {
      revenue: lifeRevenue,
      orders: live.length,
      paidOrders: paidAll.length,
      aov: paidAll.length ? lifeRevenue / paidAll.length : 0,
      buyers: buyers,
      repeatBuyers: repeat,
      repeatRate: buyers ? (repeat / buyers) * 100 : 0,
      firstOrder: firstOrder,
      bestMonth: best && best.revenue > 0 ? best : null
    },
    monthly: monthly,
    hasData: inP.length > 0
  };
}
