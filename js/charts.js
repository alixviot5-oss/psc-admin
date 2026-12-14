/* Petits graphiques SVG / HTML sans dépendance. */
import { esc, num as fnum } from './util.js';

function niceMax(v) {
  if (v <= 0) { return 4; }
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  const step = n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10;
  return step * p;
}

/* Colonnes (+ courbe facultative). items : [{ label, tick, bar, line }] */
export function columns(items, opts) {
  const o = opts || {};
  const fmtBar = o.fmtBar || function (v) { return fnum(v); };
  const fmtLine = o.fmtLine || fmtBar;
  const W = 720, H = 220, L = 58, R = 8, T = 12, B = 26;
  const iw = W - L - R, ih = H - T - B;
  const hasLine = items.some(function (i) { return i.line != null; });
  const max = niceMax(Math.max.apply(null, items.map(function (i) { return Math.max(i.bar || 0, i.line || 0); }).concat([0])));
  const bw = iw / Math.max(items.length, 1);
  let s = '<div class="chart-scroll"><svg class="chart" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.aria || 'Graphique') + '">';
  for (let i = 0; i <= 4; i++) {
    const y = T + ih - (ih * i) / 4;
    s += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y.toFixed(1) + '" y2="' + y.toFixed(1) + '" class="chart__grid"/>';
    s += '<text x="' + (L - 6) + '" y="' + (y + 4).toFixed(1) + '" text-anchor="end" class="chart__tick">' + esc(fmtBar((max * i) / 4)) + '</text>';
  }
  const every = Math.max(1, Math.ceil(items.length / 8));
  const pts = [];
  items.forEach(function (it, i) {
    const h = max ? ((it.bar || 0) / max) * ih : 0;
    const x = L + i * bw + bw * 0.14;
    const w = Math.max(2, bw * 0.72);
    s += '<rect x="' + x.toFixed(1) + '" y="' + (T + ih - h).toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.max(h, it.bar > 0 ? 2 : 0).toFixed(1) + '" rx="2" class="chart__bar"><title>' + esc(it.label + ' : ' + fmtBar(it.bar || 0) + (hasLine ? ' · ' + fmtLine(it.line || 0) : '')) + '</title></rect>';
    if (hasLine) { pts.push([x + w / 2, T + ih - (max ? ((it.line || 0) / max) * ih : 0)]); }
    if ((items.length - 1 - i) % every === 0) {
      s += '<text x="' + (x + w / 2).toFixed(1) + '" y="' + (H - 8) + '" text-anchor="middle" class="chart__tick">' + esc(it.tick || it.label) + '</text>';
    }
  });
  if (hasLine && pts.length) {
    s += '<polyline class="chart__line" points="' + pts.map(function (p) { return p[0].toFixed(1) + ',' + p[1].toFixed(1); }).join(' ') + '"/>';
  }
  return s + '</svg></div>';
}

/* Liste à barres horizontales. items : [{ label, value, text, sub }] */
export function hbars(items, opts) {
  const o = opts || {};
  if (!items.length) { return '<p class="muted small an-empty">' + esc(o.empty || 'Pas encore de données sur cette période.') + '</p>'; }
  const max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1]));
  const total = o.total || items.reduce(function (a, i) { return a + i.value; }, 0);
  let h = '<ul class="hb">';
  items.forEach(function (it) {
    const w = Math.max(it.value > 0 ? 2 : 0, (it.value / max) * 100);
    const share = total ? Math.round((it.value / total) * 100) : 0;
    h += '<li class="hb__row"><div class="hb__top"><span class="hb__label" title="' + esc(it.label) + '">' + esc(it.label) + '</span><span class="hb__val">' + esc(it.text != null ? it.text : fnum(it.value)) + (o.showShare === false ? '' : ' <small>' + share + ' %</small>') + '</span></div>' +
      '<div class="hb__bar"><span style="width:' + w.toFixed(1) + '%"></span></div>' + (it.sub ? '<div class="hb__sub">' + esc(it.sub) + '</div>' : '') + '</li>';
  });
  return h + '</ul>';
}

export function spark(values, opts) {
  const o = opts || {};
  const W = 200, H = 40;
  const max = Math.max.apply(null, values.concat([1]));
  const bw = W / Math.max(values.length, 1);
  let s = '<svg class="spark" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(o.aria || 'Activité récente') + '" preserveAspectRatio="none">';
  values.forEach(function (v, i) {
    const h = (v / max) * (H - 4);
    s += '<rect x="' + (i * bw + 1).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + Math.max(1.5, bw - 2).toFixed(1) + '" height="' + Math.max(v > 0 ? 3 : 1, h).toFixed(1) + '" rx="1.5" class="spark__bar' + (v > 0 ? ' is-on' : '') + '"/>';
  });
  return s + '</svg>';
}

/* Entonnoir : étapes [{ label, value, shareOfTotal, fromPrevious }] */
export function funnel(steps) {
  let h = '<ol class="funnel">';
  steps.forEach(function (st, i) {
    h += '<li class="funnel__step"><div class="funnel__head"><span>' + esc(st.label) + '</span><strong>' + esc(fnum(st.value)) + '</strong></div>' +
      '<div class="funnel__bar"><span style="width:' + Math.max(st.value > 0 ? 2 : 0, st.shareOfTotal * 100).toFixed(1) + '%"></span></div>' +
      '<div class="funnel__sub">' + (i === 0 ? 'Toutes les visites' : (Math.round(st.shareOfTotal * 1000) / 10).toString().replace('.', ',') + ' % des visites · ' + (Math.round((st.fromPrevious || 0) * 1000) / 10).toString().replace('.', ',') + ' % de l’étape précédente') + '</div></li>';
  });
  return h + '</ol>';
}
