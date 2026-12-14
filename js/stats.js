/* Calculs du tableau de bord : fonctions pures (testées), sans accès réseau ni DOM. */
import { dayKey, addDays } from './util.js';

const PAID = ['PAID', 'PARTIALLY_PAID', 'PARTIALLY_REFUNDED', 'AUTHORIZED'];
const TO_SHIP = ['UNFULFILLED', 'PARTIALLY_FULFILLED', 'IN_PROGRESS', 'ON_HOLD', 'SCHEDULED', 'PENDING_FULFILLMENT', 'OPEN'];

export function amount(o) { return o && o.totalPriceSet ? Number(o.totalPriceSet.shopMoney.amount) || 0 : 0; }
export function refunded(o) { return o && o.totalRefundedSet ? Number(o.totalRefundedSet.shopMoney.amount) || 0 : 0; }
export function currencyOf(o) { return o && o.totalPriceSet ? o.totalPriceSet.shopMoney.currencyCode : 'EUR'; }

export function isCancelled(o) { return !!o.cancelledAt; }
export function isPaid(o) { return !isCancelled(o) && PAID.indexOf(o.displayFinancialStatus) > -1; }
export function net(o) { return Math.max(0, amount(o) - refunded(o)); }

export function isPre(o) {
  return ((o.lineItems && o.lineItems.nodes) || []).some(function (l) {
    return (l.customAttributes || []).some(function (a) {
      const k = String(a.key || '').toLowerCase();
      const v = String(a.value || '').trim().toLowerCase();
      return /pr[ée]commande/.test(k) && ['oui', 'yes', 'true', '1'].indexOf(v) > -1;
    });
  });
}

export function needsShipping(o) {
  if (isCancelled(o) || o.closedAt) { return false; }
  if (!isPaid(o)) { return false; }
  return TO_SHIP.indexOf(o.displayFulfillmentStatus) > -1;
}

export function trackingOf(o) {
  const out = [];
  ((o.fulfillments) || []).forEach(function (f) {
    ((f && f.trackingInfo) || []).forEach(function (t) { if (t && (t.number || t.url)) { out.push(t); } });
  });
  return out;
}

export function itemsCount(o) {
  return ((o.lineItems && o.lineItems.nodes) || []).reduce(function (s, l) { return s + (Number(l.quantity) || 0); }, 0);
}

function inRange(o, fromISO, toISO) {
  const t = Date.parse(o.createdAt);
  return t >= Date.parse(fromISO) && t < Date.parse(toISO);
}

function periodStats(orders, fromISO, toISO) {
  const list = orders.filter(function (o) { return !isCancelled(o) && inRange(o, fromISO, toISO); });
  const paid = list.filter(isPaid);
  const revenue = paid.reduce(function (s, o) { return s + net(o); }, 0);
  return {
    orders: list.length,
    paidOrders: paid.length,
    revenue: revenue,
    aov: paid.length ? revenue / paid.length : 0,
    items: list.reduce(function (s, o) { return s + itemsCount(o); }, 0)
  };
}

export function variation(cur, prev) {
  if (!prev) { return cur ? Infinity : 0; }
  return ((cur - prev) / prev) * 100;
}

/* Périodes proposées (0 = depuis le début) et fenêtre de données chargée par l'app. */
export const PERIODS = [
  { id: 7, label: '7 jours' },
  { id: 30, label: '30 jours' },
  { id: 90, label: '3 mois' },
  { id: 365, label: '12 mois' },
  { id: 0, label: 'Tout' }
];
export const DATA_DAYS = 400;

export function periodLabel(days) {
  const p = PERIODS.filter(function (x) { return x.id === days; })[0];
  return p ? p.label : days + ' jours';
}

/* Bornes d'une période. days = 0 : depuis la première commande connue. */
export function bounds(orders, days, now) {
  const toISO = new Date(Date.parse(now) + 1000).toISOString();
  if (days > 0) { return { fromISO: addDays(now, -days), toISO: toISO, days: days, all: false }; }
  let min = Date.parse(now);
  (orders || []).forEach(function (o) { const t = Date.parse(o.createdAt); if (t < min) { min = t; } });
  const span = Math.max(1, Math.ceil((Date.parse(now) - min) / 86400000) + 1);
  return { fromISO: new Date(min).toISOString(), toISO: toISO, days: span, all: true };
}

export function granularityFor(days) { return days <= 45 ? 'day' : days <= 130 ? 'week' : 'month'; }

function bucketKey(dk, gran) {
  if (gran === 'month') { return dk.slice(0, 7); }
  if (gran === 'week') {
    const d = new Date(dk + 'T12:00:00Z');
    d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
    return d.toISOString().slice(0, 10);
  }
  return dk;
}

function bucketText(key, gran) {
  const d = new Date((gran === 'month' ? key + '-01' : key) + 'T12:00:00Z');
  if (gran === 'month') {
    return {
      label: new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(d),
      tick: new Intl.DateTimeFormat('fr-FR', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(d).replace('.', '')
    };
  }
  const full = new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC' }).format(d);
  return { label: (gran === 'week' ? 'Semaine du ' : '') + full, tick: key.slice(8, 10) + '/' + key.slice(5, 7) };
}

/* Série du chiffre d'affaires net (commandes payées) : par jour, semaine ou mois selon la durée. */
export function buildSeries(orders, b, now, tz) {
  const gran = granularityFor(b.days);
  const acc = {};
  orders.forEach(function (o) {
    if (!isPaid(o) || !(Date.parse(o.createdAt) >= Date.parse(b.fromISO) && Date.parse(o.createdAt) < Date.parse(b.toISO))) { return; }
    const k = bucketKey(dayKey(o.createdAt, tz), gran);
    if (!acc[k]) { acc[k] = { value: 0, orders: 0 }; }
    acc[k].value += net(o);
    acc[k].orders += 1;
  });
  const keys = [];
  for (let i = b.days - 1; i >= 0; i--) {
    const k = bucketKey(dayKey(addDays(now, -i), tz), gran);
    if (keys[keys.length - 1] !== k) { keys.push(k); }
  }
  return {
    gran: gran,
    items: keys.map(function (k) {
      const t = bucketText(k, gran);
      return { day: k, key: k, label: t.label, tick: t.tick, value: acc[k] ? acc[k].value : 0, orders: acc[k] ? acc[k].orders : 0 };
    })
  };
}

/* orders : commandes chargées (jusqu'à DATA_DAYS jours). days : 7, 30, 90, 365 ou 0 (tout). now : ISO. */
export function computeDashboard(orders, days, now, tz) {
  const b = bounds(orders, days, now);
  const fromISO = b.fromISO, toISO = b.toISO;
  const prevFrom = addDays(now, -2 * days);
  const cur = periodStats(orders, fromISO, toISO);
  const canCompare = days > 0 && days * 2 <= DATA_DAYS - 5;
  const prev = canCompare ? periodStats(orders, prevFrom, fromISO) : null;

  /* série du chiffre d'affaires */
  const built = buildSeries(orders, b, now, tz);
  const series = built.items;

  /* produits les plus vendus */
  const prod = {};
  orders.filter(function (o) { return !isCancelled(o) && inRange(o, fromISO, toISO); }).forEach(function (o) {
    ((o.lineItems && o.lineItems.nodes) || []).forEach(function (l) {
      const k = l.title;
      if (!prod[k]) { prod[k] = { title: k, qty: 0, revenue: 0, image: null }; }
      prod[k].qty += Number(l.quantity) || 0;
      prod[k].revenue += l.discountedTotalSet ? Number(l.discountedTotalSet.shopMoney.amount) || 0 : 0;
      if (!prod[k].image && l.image && l.image.url) { prod[k].image = l.image.url; }
    });
  });
  const top = Object.keys(prod).map(function (k) { return prod[k]; })
    .sort(function (a, b) { return (b.revenue - a.revenue) || (b.qty - a.qty); }).slice(0, 6);

  /* à expédier (toutes périodes confondues) */
  const toShip = orders.filter(needsShipping).map(function (o) {
    return { order: o, ageDays: Math.floor((Date.parse(now) - Date.parse(o.createdAt)) / 86400000), pre: isPre(o) };
  }).sort(function (a, b) { return b.ageDays - a.ageDays; });

  const statuses = { paid: 0, pending: 0, refunded: 0, cancelled: 0 };
  orders.filter(function (o) { return inRange(o, fromISO, toISO); }).forEach(function (o) {
    if (isCancelled(o)) { statuses.cancelled++; }
    else if (o.displayFinancialStatus === 'REFUNDED') { statuses.refunded++; }
    else if (isPaid(o)) { statuses.paid++; }
    else { statuses.pending++; }
  });

  return {
    cur: cur,
    prev: prev,
    canCompare: canCompare,
    deltaRevenue: prev ? variation(cur.revenue, prev.revenue) : null,
    deltaOrders: prev ? variation(cur.orders, prev.orders) : null,
    deltaAov: prev ? variation(cur.aov, prev.aov) : null,
    series: series,
    gran: built.gran,
    top: top,
    toShip: toShip,
    lateShip: toShip.filter(function (x) { return x.ageDays >= 3 && !x.pre; }).length,
    preOrders: toShip.filter(function (x) { return x.pre; }),
    statuses: statuses
  };
}

export function customerStats(customers, now) {
  const since = addDays(now, -30);
  return {
    total: customers.length,
    fresh: customers.filter(function (c) { return Date.parse(c.createdAt) >= Date.parse(since); }).length,
    subscribed: customers.filter(function (c) { return c.marketing === 'SUBSCRIBED'; }).length,
    buyers: customers.filter(function (c) { return c.orders > 0; }).length
  };
}

export function orderStatusLabel(o) {
  if (isCancelled(o)) { return { text: 'Annulée', tone: 'critical' }; }
  const f = o.displayFinancialStatus;
  if (f === 'REFUNDED') { return { text: 'Remboursée', tone: 'neutral' }; }
  if (f === 'PENDING') { return { text: 'Paiement en attente', tone: 'warning' }; }
  if (f === 'VOIDED' || f === 'EXPIRED') { return { text: 'Paiement annulé', tone: 'critical' }; }
  return { text: 'Payée', tone: 'success' };
}

export function fulfillmentLabel(o) {
  const f = o.displayFulfillmentStatus;
  const map = {
    FULFILLED: { text: 'Expédiée', tone: 'success' },
    UNFULFILLED: { text: 'À expédier', tone: 'warning' },
    PARTIALLY_FULFILLED: { text: 'Partiellement expédiée', tone: 'info' },
    IN_PROGRESS: { text: 'En préparation', tone: 'info' },
    ON_HOLD: { text: 'En attente', tone: 'warning' },
    SCHEDULED: { text: 'Programmée', tone: 'info' },
    RESTOCKED: { text: 'Retournée en stock', tone: 'neutral' },
    FULFILLMENT_NOT_REQUIRED: { text: 'Sans expédition', tone: 'neutral' }
  };
  return map[f] || { text: String(f || '').toLowerCase(), tone: 'neutral' };
}
