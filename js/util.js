/* Petits outils : échappement, formats, CSV, dates. */

export function esc(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}

export function numId(gid) {
  const m = String(gid || '').split('?')[0].match(/(\d+)$/);
  return m ? m[1] : '';
}

export function money(amount, currency) {
  const n = Number(amount);
  const v = Number.isFinite(n) ? n : 0;
  try { return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: currency || 'EUR' }).format(v); }
  catch (e) { return v.toFixed(2) + ' ' + (currency || ''); }
}

export function num(v) { return new Intl.NumberFormat('fr-FR').format(Number(v) || 0); }

export function pct(v) {
  if (!Number.isFinite(v)) { return '—'; }
  return (v > 0 ? '+' : '') + new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(v) + ' %';
}

export function fdate(iso, tz) {
  const d = new Date(iso);
  if (isNaN(d)) { return ''; }
  return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: tz || undefined }).format(d);
}

export function fdatetime(iso, tz) {
  const d = new Date(iso);
  if (isNaN(d)) { return ''; }
  return new Intl.DateTimeFormat('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: tz || undefined }).format(d);
}

export function ago(iso, now) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) { return ''; }
  const diff = Math.max(0, (now ? Date.parse(now) : Date.now()) - t);
  const min = Math.round(diff / 60000);
  if (min < 1) { return 'à l’instant'; }
  if (min < 60) { return 'il y a ' + min + ' min'; }
  const h = Math.round(min / 60);
  if (h < 24) { return 'il y a ' + h + ' h'; }
  const d = Math.round(h / 24);
  if (d < 30) { return 'il y a ' + d + ' j'; }
  return fdate(iso);
}

export function dayKey(iso, tz) {
  const d = new Date(iso);
  if (isNaN(d)) { return ''; }
  /* en-CA donne AAAA-MM-JJ */
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: tz || undefined }).format(d);
}

export function addDays(iso, n) { return new Date(Date.parse(iso) + n * 86400000).toISOString(); }

export function csvCell(v) {
  const s = String(v == null ? '' : v);
  const safe = /^[=+\-@\t\r]/.test(s) ? "'" + s : s; /* évite l'injection de formules dans Excel */
  return /[";\n\r]/.test(safe) ? '"' + safe.replace(/"/g, '""') + '"' : safe;
}

export function toCSV(rows) {
  return '﻿' + rows.map(function (r) { return r.map(csvCell).join(';'); }).join('\r\n');
}

export function download(filename, text, mime) {
  const blob = new Blob([text], { type: (mime || 'text/csv') + ';charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
}

export function debounce(fn, ms) {
  let t;
  return function () {
    const args = arguments;
    clearTimeout(t);
    t = setTimeout(function () { fn.apply(null, args); }, ms);
  };
}

export function firstName(name) {
  const s = String(name || '').trim();
  if (!s || s.indexOf('@') > -1) { return ''; }
  const f = s.split(/\s+/)[0];
  return f.charAt(0).toUpperCase() + f.slice(1).toLowerCase();
}
