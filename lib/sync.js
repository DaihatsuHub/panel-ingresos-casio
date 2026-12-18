// Descarga de datos de Mercado Libre en etapas cortas, para que cada llamada entre en el
// tiempo máximo de una función de Vercel. El panel llama a /api/sync hasta que termina.
//
// Se consultan solo los SKU que pide el panel (normalmente, los modelos de un ingreso).
// Los resultados se suman a lo que ya estaba guardado: se reemplazan solo las filas de esos SKU.
// Etapas: ids (buscar publicaciones por SKU) -> items (detalle, precio, comisiones y envío) -> done
import * as store from './store.js';
import { validTokens, ml } from './ml.js';
import { lista as competidores, precios as preciosComp, porBusqueda } from './competencia.js';

const SITE = process.env.ML_SITE || 'MLA';
const CHUNK = 40; // publicaciones por tanda
const CONC = 8; // llamadas simultáneas a Mercado Libre
const SKU_BATCH = 20; // SKU por tanda de búsqueda
const ROWS_PER_KEY = 300; // filas guardadas por clave en la base

async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

export const norm = (x) => String(x ?? '').trim().toUpperCase();

// El SKU de una publicación (o variación) puede estar en el código del vendedor o en el atributo SELLER_SKU.
// Devuelve el que figura en la lista pedida; si ninguno está, devuelve ''.
function pickSku(o, set) {
  const a = (o.attributes || []).find((x) => x.id === 'SELLER_SKU');
  for (const c of [o.seller_custom_field, a?.value_name]) {
    if (c && set.has(norm(c))) return String(c).trim();
  }
  return '';
}

function newState(userId, skus) {
  return {
    runId: Date.now().toString(36), phase: 'ids', userId, startedAt: new Date().toISOString(),
    skus, skuIdx: 0, skuErrors: 0, ids: [],
    chunk: 0, totalChunks: 0, rowsCount: 0, skipped: 0,
  };
}

// Busca las publicaciones de cada SKU: por el atributo SELLER_SKU y por el código del vendedor.
async function idsStep(s, tokens) {
  const batch = s.skus.slice(s.skuIdx, s.skuIdx + SKU_BATCH);
  if (!batch.length) {
    s.ids = [...new Set(s.ids)];
    if (!s.ids.length && s.skuErrors >= s.skus.length) throw new Error(s.lastSkip || 'No se pudo buscar ningún SKU en Mercado Libre.');
    s.totalChunks = Math.ceil(s.ids.length / CHUNK);
    s.phase = 'items';
    if (!s.ids.length) await finish(s);
    return;
  }
  await pool(batch, CONC, async (sku) => {
    let failed = 0;
    for (const param of ['seller_sku', 'sku']) {
      try {
        const d = await ml(`/users/${s.userId}/items/search?${param}=${encodeURIComponent(sku)}&limit=50`, tokens);
        for (const id of d.results || []) s.ids.push(id);
      } catch (e) {
        if (e.status === 401) throw e;
        failed++; s.lastSkip = e.message;
      }
    }
    if (failed === 2) s.skuErrors++;
  });
  s.skuIdx += batch.length;
}

// Etiquetas de campañas de cuotas que cambian lo que paga el vendedor por financiación.
const INSTALL_TAGS = ['3x_campaign', 'cuota-simple-3', 'cuota-simple-6', 'cuota-simple-paid-by-buyer', 'pcj-co-funded'];
const installTags = (it) => (it.tags || []).filter((t) => INSTALL_TAGS.includes(t)).sort();

// Cuotas que ofrece la publicación (y que paga el vendedor): '0' sin cuotas, '3', '6' o '3-12' (interés bajo).
function cuotasOf(it) {
  const t = it.tags || [];
  if (t.includes('pcj-co-funded')) return '3-12';
  if (t.includes('cuota-simple-6')) return '6';
  if (t.includes('3x_campaign') || t.includes('cuota-simple-3')) return '3';
  if (t.includes('cuota-simple-paid-by-buyer')) return '0';
  return it.listing_type_id === 'gold_pro' ? '6' : '0'; // gold_pro sin campaña = 6 cuotas; gold_special = sin cuotas
}

async function feeCall(query, listingType, tokens) {
  const d = await ml(`/sites/${SITE}/listing_prices?${query}`, tokens);
  const o = Array.isArray(d) ? d.find((x) => x.listing_type_id === listingType) || d[0] : d;
  const det = o?.sale_fee_details;
  if (!det) return null;
  const total = Number(det.percentage_fee) || 0;
  const cuotas = Number(det.financing_add_on_fee) || 0;
  const venta = det.meli_percentage_fee != null ? Number(det.meli_percentage_fee) || 0 : Math.max(0, total - cuotas);
  return { pctVenta: venta / 100, pctCuotas: cuotas / 100, fijo: Number(det.fixed_fee) || 0 };
}

// Comisión al precio final y con las etiquetas de cuotas de la publicación.
async function fee(it, price, tokens) {
  const base = `price=${price}&listing_type_id=${it.listing_type_id}&currency_id=ARS`;
  const tags = installTags(it);
  const attempts = [];
  if (tags.length) {
    attempts.push(`${base}&category_id=${it.category_id}&tags=${tags.join(',')}`);
    if (it.domain_id) attempts.push(`${base}&domain_id=${it.domain_id}&tags=${tags.join(',')}`);
  }
  attempts.push(`${base}&category_id=${it.category_id}`);
  let last;
  for (const q of attempts) {
    try { const f = await feeCall(q, it.listing_type_id, tokens); if (f) return f; } catch (e) { last = e; }
  }
  if (last) throw last;
  return null;
}

// Precio final de venta (con promoción activa). Si no hay promoción, es el precio de lista.
async function salePrice(it, tokens) {
  try {
    const d = await ml(`/items/${it.id}/sale_price?context=channel_marketplace`, tokens);
    if (typeof d?.amount === 'number' && d.amount > 0) {
      const lista = typeof d.regular_amount === 'number' && d.regular_amount > d.amount ? d.regular_amount : null;
      return { precio: d.amount, lista, promo: Boolean(lista || d.promotion_id), promoTipo: d.promotion_type || '' };
    }
  } catch { /* si falla, se usa el precio de la publicación */ }
  return { precio: it.price ?? null, lista: null, promo: false, promoTipo: '' };
}

async function shipping(itemId, userId, tokens) {
  const d = await ml(`/users/${userId}/shipping_options/free?item_id=${itemId}&verbose=true`, tokens);
  const cost = d?.coverage?.all_country?.list_cost;
  return typeof cost === 'number' ? cost : null;
}

async function itemsStep(s, tokens) {
  const ids = s.ids.slice(s.chunk * CHUNK, (s.chunk + 1) * CHUNK);
  if (!ids.length) { await finish(s); return; }

  // Mercado Libre retiró la consulta por lotes (/items?ids=): se lee una publicación por vez.
  const read = await pool(ids, CONC, async (id) => {
    // include_attributes=all: sin esto, Mercado Libre no manda el SKU (SELLER_SKU) de cada variación.
    try { return await ml(`/items/${id}?include_attributes=all`, tokens); } catch (e) { s.skipped = (s.skipped || 0) + 1; s.lastSkip = e.message; return null; }
  });
  if (!read.some(Boolean) && ids.length) throw new Error(s.lastSkip || 'No se pudo leer ninguna publicación.');
  const items = read.filter((x) => x && x.id && (x.status === 'active' || x.status === 'paused'));

  const prices = {};
  await pool(items, CONC, async (it) => { prices[it.id] = await salePrice(it, tokens); });

  const fees = {};
  const feeKey = (it) => `${it.category_id}|${it.listing_type_id}|${prices[it.id].precio}|${installTags(it).join(',')}|${it.domain_id || ''}`;
  const byKey = new Map();
  for (const it of items) if (prices[it.id].precio && it.category_id && it.listing_type_id) byKey.set(feeKey(it), it);
  await pool([...byKey.entries()], CONC, async ([k, it]) => {
    try { fees[k] = await fee(it, prices[it.id].precio, tokens); } catch { fees[k] = null; }
  });

  const freeShip = (it) => Boolean(it.shipping?.free_shipping) && it.shipping?.mode === 'me2';
  const ships = {};
  await pool(items.filter(freeShip), CONC, async (it) => {
    try { ships[it.id] = await shipping(it.id, s.userId, tokens); } catch { ships[it.id] = null; }
  });

  // Precio de los competidores en la página de catálogo de cada producto.
  const comps = await competidores();
  const pidOf = (it, v) => (v && v.catalog_product_id) || it.catalog_product_id || null;
  const comp = {};
  if (comps.length) {
    const pids = new Set();
    for (const it of items) { const p0 = pidOf(it); if (p0) pids.add(p0); for (const v of it.variations || []) if (v.catalog_product_id) pids.add(v.catalog_product_id); }
    await pool([...pids], 4, async (pid) => { comp[pid] = await preciosComp(pid, comps, tokens); });
  }

  const wanted = new Set(s.skus.map(norm));
  const rows = [];
  const porSku = {}; // SKU -> precios de competidores buscando el SKU (cuando el catálogo no los muestra)
  const completar = async (sku, c0) => {
    if (!comps.length) return c0;
    const out = { ...(c0 || {}) };
    for (const c of comps) {
      const x = out[c.id];
      if (x && x.precio) continue;
      const key = norm(sku) + '|' + c.id;
      if (!(key in porSku)) porSku[key] = s.busquedaBloqueada ? { error: true, via: 'busqueda', status: 403 } : await porBusqueda(sku, c, tokens);
      if (porSku[key].error && (porSku[key].status === 403 || porSku[key].status === 401)) s.busquedaBloqueada = true;
      if (porSku[key].precio || !x) out[c.id] = porSku[key];
    }
    return out;
  };
  for (const it of items) {
    const f = fees[feeKey(it)] ?? null;
    const p = prices[it.id];
    const base = {
      itemId: it.id, nombre: it.title, estado: it.status === 'active' ? 'activa' : 'pausada',
      precio: p.precio, precioLista: p.lista, promo: p.promo, promoTipo: p.promoTipo,
      pctVenta: f ? f.pctVenta : null, pctCuotas: f ? f.pctCuotas : null, fijo: f ? f.fijo : null, cuotas: cuotasOf(it),
      envio: freeShip(it) ? (ships[it.id] ?? null) : 0, tipo: it.listing_type_id || '', url: it.permalink || '',
      catalogo: Boolean(it.catalog_listing),
    };
    const vrows = (it.variations || []).map((v) => ({ v, sku: pickSku(v, wanted) })).filter((x) => x.sku);
    if (vrows.length) {
      for (const { v, sku } of vrows) { const pid = pidOf(it, v); rows.push({ ...base, key: `${it.id}:${v.id}`, sku, stockMl: v.available_quantity ?? null, pid, comp: await completar(sku, pid ? comp[pid] : null) }); }
    } else {
      const sku = pickSku(it, wanted);
      if (!sku) continue; // la publicación apareció en la búsqueda pero ningún SKU suyo está en la lista
      const pid = pidOf(it);
      rows.push({ ...base, key: it.id, sku, stockMl: it.available_quantity ?? null, pid, comp: await completar(sku, pid ? comp[pid] : null) });
    }
  }
  await store.set(`chunk:${s.runId}:${s.chunk}`, rows);
  s.rowsCount += rows.length;
  s.chunk++;
  if (s.chunk >= s.totalChunks) await finish(s);
}

async function readRows(prefix, n) {
  const parts = await Promise.all(Array.from({ length: n }, (_, i) => store.get(`${prefix}:${i}`)));
  return parts.flat().filter(Boolean);
}

// Junta lo nuevo con lo guardado: las filas de los SKU consultados se reemplazan; el resto queda igual.
async function finish(s) {
  const prev = await store.get('data:meta');
  const fresh = await readRows(`chunk:${s.runId}`, s.chunk);
  const asked = new Set(s.skus.map(norm));
  const old = prev ? (await readRows(`rows:${prev.runId}`, prev.parts)).filter((r) => !asked.has(norm(r.sku))) : [];
  const seen = new Set();
  const rows = [...fresh, ...old].filter((r) => (seen.has(r.key) ? false : seen.add(r.key)));

  const parts = Math.ceil(rows.length / ROWS_PER_KEY);
  for (let i = 0; i < parts; i++) await store.set(`rows:${s.runId}:${i}`, rows.slice(i * ROWS_PER_KEY, (i + 1) * ROWS_PER_KEY));
  const now = new Date().toISOString();
  const skuAt = { ...(prev?.skuAt || {}) };
  for (const k of asked) skuAt[k] = now;
  await store.set('data:meta', { runId: s.runId, parts, count: rows.length, userId: s.userId, skuAt, updatedAt: now });

  for (let i = 0; i < s.chunk; i++) await store.del(`chunk:${s.runId}:${i}`);
  if (prev && prev.runId !== s.runId) for (let i = 0; i < prev.parts; i++) await store.del(`rows:${prev.runId}:${i}`);
  s.phase = 'done';
}

const progress = (s) => ({
  phase: s.phase, skusDone: s.skuIdx, skusTotal: (s.skus || []).length, ids: s.ids.length,
  chunk: s.chunk, totalChunks: s.totalChunks, rows: s.rowsCount, skipped: s.skipped || 0,
});

function badRequest(msg) { const e = new Error(msg); e.status = 400; return e; }

export async function step(budgetMs, restart, skus) {
  const deadline = Date.now() + budgetMs;
  const tokens = await validTokens();
  let s = await store.get('sync:state');
  if (restart || !s || !s.skus) {
    if (!skus?.length) throw badRequest('No hay modelos para actualizar: cargá el archivo del sistema y elegí una fecha de ingreso.');
    s = newState(tokens.user_id, skus);
  }
  if (s.phase === 'done') return { finished: true, progress: progress(s) };

  do { // siempre avanza al menos una tanda por llamada
    if (s.phase === 'ids') await idsStep(s, tokens);
    else if (s.phase === 'items') await itemsStep(s, tokens);
    await store.set('sync:state', s);
  } while (Date.now() < deadline && s.phase !== 'done');
  return { finished: s.phase === 'done', progress: progress(s) };
}

export async function loadData() {
  const meta = await store.get('data:meta');
  if (!meta) return { rows: [], updatedAt: null, skuAt: {} };
  return { rows: await readRows(`rows:${meta.runId}`, meta.parts), updatedAt: meta.updatedAt, skuAt: meta.skuAt || {} };
}
