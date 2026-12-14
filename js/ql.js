/* Exécute plusieurs requêtes ShopifyQL en un seul appel à l'API Admin. */
import { gql } from './api.js';

export async function runQL(queries) {
  const keys = Object.keys(queries);
  const doc = '{ ' + keys.map(function (k) {
    return k + ': shopifyqlQuery(query: ' + JSON.stringify(queries[k]) + ') { parseErrors tableData { columns { name dataType } rows } }';
  }).join(' ') + ' }';
  const data = await gql(doc);
  const out = {};
  keys.forEach(function (k) {
    const r = data && data[k];
    if (!r) { out[k] = { error: 'Pas de réponse', rows: [], columns: [] }; return; }
    if (r.parseErrors && r.parseErrors.length) { out[k] = { error: r.parseErrors.join(' ; '), rows: [], columns: [] }; return; }
    out[k] = { rows: r.tableData && r.tableData.rows || [], columns: r.tableData && r.tableData.columns || [] };
  });
  return out;
}
