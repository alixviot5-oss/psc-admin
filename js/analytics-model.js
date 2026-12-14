/* Analytics : requêtes ShopifyQL et lecture des résultats (logique pure, testable). */

export const PERIODS = [
  { key: 'today', label: 'Aujourd’hui', clause: 'DURING today', ts: 'hour', versus: 'hier' },
  { key: 'yesterday', label: 'Hier', clause: 'DURING yesterday', ts: 'hour', versus: 'la veille' },
  { key: '7', label: '7 jours', clause: 'SINCE -6d UNTIL today', ts: 'day', versus: 'les 7 jours précédents' },
  { key: '30', label: '30 jours', clause: 'SINCE -29d UNTIL today', ts: 'day', versus: 'les 30 jours précédents' },
  { key: '90', label: '90 jours', clause: 'SINCE -89d UNTIL today', ts: 'day', versus: 'les 90 jours précédents' }
];

export function periodByKey(key) {
  return PERIODS.filter(function (p) { return p.key === String(key); })[0] || PERIODS[3];
}

const H = "WHERE human_or_bot_session = 'human'";

/* Chaque entrée = une requête ShopifyQL indépendante : si l'une échoue, les autres s'affichent quand même. */
export function buildQueries(p) {
  const P = p.clause;
  const cmp = P + ' COMPARE TO previous_period';
  const grp = function (metrics, dims, extraWhere, order, limit) {
    return 'FROM sessions SHOW ' + metrics + ' ' + H + (extraWhere ? ' AND ' + extraWhere : '') + ' GROUP BY ' + dims + ' ' + P + ' ORDER BY ' + order + ' DESC LIMIT ' + limit;
  };
  return {
    kpi: 'FROM sessions SHOW sessions, online_store_visitors, pageviews, pageviews_per_session, bounce_rate, average_session_duration, conversion_rate, added_to_cart_rate, reached_checkout_rate ' + H + ' WITH PERCENT_CHANGE ' + cmp,
    sales: 'FROM sales SHOW total_sales, net_sales, orders, average_order_value, net_items_sold, returning_customer_rate WITH PERCENT_CHANGE ' + cmp,
    trafficTs: 'FROM sessions SHOW sessions, online_store_visitors, pageviews ' + H + ' TIMESERIES ' + p.ts + ' ' + P + ' ORDER BY ' + p.ts + ' ASC',
    salesTs: 'FROM sales SHOW total_sales, orders TIMESERIES ' + p.ts + ' ' + P + ' ORDER BY ' + p.ts + ' ASC',
    funnel: 'FROM sessions SHOW sessions, sessions_with_cart_additions, sessions_that_reached_checkout, sessions_that_completed_checkout ' + H + ' ' + P,
    channels: grp('sessions, conversion_rate, sessions_that_completed_checkout', 'referring_channel', '', 'sessions', 12),
    utm: grp('sessions, sessions_that_completed_checkout', 'utm_source, utm_medium, utm_campaign', 'utm_source IS NOT NULL', 'sessions', 12),
    landing: grp('sessions, bounce_rate, conversion_rate', 'landing_page_path', '', 'sessions', 15),
    landingTypes: grp('sessions, bounce_rate', 'landing_page_type', '', 'sessions', 8),
    productPages: grp('sessions, added_to_cart_rate, bounce_rate, conversion_rate', 'landing_page_path', "landing_page_type = 'Product'", 'sessions', 12),
    countries: grp('sessions, conversion_rate', 'session_country', '', 'sessions', 12),
    cities: grp('sessions', 'session_country, session_city', 'session_city IS NOT NULL', 'sessions', 12),
    devices: grp('sessions, conversion_rate', 'session_device_type', '', 'sessions', 6),
    browsers: grp('sessions', 'session_device_browser', '', 'sessions', 8),
    systems: grp('sessions', 'session_device_os', '', 'sessions', 8),
    hours: 'FROM sessions SHOW sessions ' + H + ' GROUP BY hour_of_day ' + P + ' ORDER BY hour_of_day ASC LIMIT 24',
    searches: 'FROM search_queries SHOW search_queries, search_queries_with_clicks GROUP BY search_query ' + P + ' ORDER BY search_queries DESC LIMIT 15',
    products: 'FROM sales SHOW net_items_sold, total_sales, orders GROUP BY product_title ' + P + ' ORDER BY total_sales DESC LIMIT 15',
    newReturning: 'FROM sales SHOW orders, total_sales GROUP BY new_or_returning_customer ' + P + ' ORDER BY orders DESC LIMIT 4',
    discounts: 'FROM sales SHOW orders, discounts GROUP BY discount_code WHERE discount_code IS NOT NULL ' + P + ' ORDER BY orders DESC LIMIT 10',
    salesChannels: 'FROM sales SHOW total_sales, orders GROUP BY sales_channel ' + P + ' ORDER BY total_sales DESC LIMIT 8',
    shipCountries: 'FROM sales SHOW total_sales, orders GROUP BY shipping_country ' + P + ' ORDER BY total_sales DESC LIMIT 10'
  };
}

/* Requêtes légères pour « en ligne maintenant » (actualisées toutes les 30 s). */
export function buildLiveQueries() {
  return {
    liveTotals: 'FROM sessions SHOW sessions, online_store_visitors ' + H + ' SINCE -30min',
    liveSeries: 'FROM sessions SHOW sessions ' + H + ' TIMESERIES minute SINCE -30min ORDER BY minute ASC'
  };
}

/* ---------------------------------------------------------------- lecture des résultats */

export function num(v) {
  if (v === null || v === undefined || v === '') { return null; }
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export function rowsOf(res) { return res && !res.error && Array.isArray(res.rows) ? res.rows : []; }

/* Une ligne de totaux avec comparaison : { value, prev, change } pour chaque métrique. */
export function metric(res, key) {
  const r = rowsOf(res)[0];
  if (!r) { return { value: null, prev: null, change: null }; }
  return {
    value: num(r[key]),
    prev: num(r['comparison_' + key + '__previous_period']),
    change: num(r['percent_change_' + key + '__previous_period'])
  };
}

export function seriesOf(res, dim, keys) {
  return rowsOf(res).map(function (r) {
    const o = { at: r[dim] };
    keys.forEach(function (k) { o[k] = num(r[k]) || 0; });
    return o;
  });
}

export function sum(list, key) { return list.reduce(function (a, r) { return a + (r[key] || 0); }, 0); }

export function funnelOf(res) {
  const r = rowsOf(res)[0];
  if (!r) { return null; }
  const steps = [
    { key: 'sessions', label: 'Visites', value: num(r.sessions) || 0 },
    { key: 'sessions_with_cart_additions', label: 'Ajout au panier', value: num(r.sessions_with_cart_additions) || 0 },
    { key: 'sessions_that_reached_checkout', label: 'Paiement atteint', value: num(r.sessions_that_reached_checkout) || 0 },
    { key: 'sessions_that_completed_checkout', label: 'Commande passée', value: num(r.sessions_that_completed_checkout) || 0 }
  ];
  const top = steps[0].value;
  steps.forEach(function (s, i) {
    s.shareOfTotal = top ? s.value / top : 0;
    s.fromPrevious = i === 0 ? null : (steps[i - 1].value ? s.value / steps[i - 1].value : 0);
  });
  return steps;
}

/* Répartition par jour de la semaine, calculée à partir des jours (évite toute ambiguïté de numérotation). */
export function weekdays(daySeries) {
  const names = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  const totals = names.map(function (n) { return { label: n, value: 0 }; });
  daySeries.forEach(function (d) {
    const t = Date.parse(String(d.at).slice(0, 10) + 'T12:00:00Z');
    if (!Number.isFinite(t)) { return; }
    const wd = (new Date(t).getUTCDay() + 6) % 7;
    totals[wd].value += d.sessions || 0;
  });
  return totals;
}

export function fmtDuration(seconds) {
  const s = Math.round(Number(seconds) || 0);
  if (s < 60) { return s + ' s'; }
  const m = Math.floor(s / 60);
  if (m < 60) { return m + ' min ' + String(s % 60).padStart(2, '0') + ' s'; }
  return Math.floor(m / 60) + ' h ' + String(m % 60).padStart(2, '0') + ' min';
}

const CHANNEL_NAMES = {
  direct: 'Accès direct', google: 'Google', bing: 'Bing', instagram: 'Instagram', facebook: 'Facebook', tiktok: 'TikTok',
  youtube: 'YouTube', pinterest: 'Pinterest', twitter: 'X (Twitter)', x: 'X (Twitter)', email: 'E-mail', duckduckgo: 'DuckDuckGo',
  yahoo: 'Yahoo', ecosia: 'Ecosia', qwant: 'Qwant', chatgpt: 'ChatGPT', reddit: 'Reddit', whatsapp: 'WhatsApp', snapchat: 'Snapchat'
};
export function channelLabel(v) {
  if (v === null || v === undefined || v === '') { return 'Autre / inconnu'; }
  const k = String(v).toLowerCase();
  return CHANNEL_NAMES[k] || (String(v).charAt(0).toUpperCase() + String(v).slice(1));
}

const DEVICE_NAMES = { mobile: 'Mobile', desktop: 'Ordinateur', tablet: 'Tablette', other: 'Autre' };
export function deviceLabel(v) { return v ? (DEVICE_NAMES[String(v).toLowerCase()] || v) : 'Inconnu'; }

const LANDING_TYPES = { Homepage: 'Accueil', Product: 'Page produit', Collection: 'Collection', 'Custom Page': 'Page', Blog: 'Blog', 'Blog Post': 'Article de blog', Search: 'Recherche', Cart: 'Panier', Other: 'Autre' };
export function landingTypeLabel(v) { return v ? (LANDING_TYPES[v] || v) : 'Autre'; }

export function pathLabel(p) {
  if (!p) { return '(inconnu)'; }
  if (p === '/') { return 'Page d’accueil'; }
  return decodeURI(String(p)).replace(/^\/(products|collections|pages|blogs)\//, function (m, a) { return ({ products: 'Produit : ', collections: 'Collection : ', pages: 'Page : ', blogs: 'Blog : ' })[a]; }).replace(/-/g, ' ');
}
