// Descarga de datos de Mercado Libre en etapas cortas, para que cada llamada entre en el
// tiempo máximo de una función de Vercel. El panel llama a /api/sync hasta que termina.
//
// Solo se consultan los SKU que el panel envía (los del CSV del sistema).
// Etapas: ids (buscar publicaciones por SKU) -> orders (ventas del último mes) -> items (detalle, comisión y envío) -> done
import { paneles as store } from './store.js';
import { validTokens, ml } from './ml.js';

const SITE = process.env.ML_SITE || 'MLA';
const DAYS = 30;
const CHUNK = 40; // publicaciones por tanda
const CONC = 8; // llamadas simultáneas a Mercado Libre
const SKU_BATCH = 20; // SKU por tanda de búsqueda

export async function pool(list, n, fn) {
  const out = new Array(list.length);
  let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

const norm = (x) => String(x ?? '').trim().toUpperCase();

// El SKU de una publicación (o variación) puede estar en el código del vendedor o en el atributo SELLER_SKU.
// Devuelve el que figura en la lista pedida; si ninguno está, devuelve ''.
function pickSku(o, set) {
  const a = (o.attributes || []).find((x) => x.id === 'SELLER_SKU');
  for (const c of [a?.value_name, o.seller_custom_field]) {
    if (c && set.has(norm(c))) return String(c).trim();
  }
  return '';
}

function fromDate() {
  // Hora de Argentina (UTC-3), hace DAYS días
  const t = new Date(Date.now() - DAYS * 864e5 - 3 * 36e5);
  return t.toISOString().slice(0, 19) + '.000-03:00';
}

function newState(userId, skus) {
  return {
    runId: Date.now().toString(36), phase: 'ids', userId, startedAt: new Date().toISOString(),
    skus, skuIdx: 0, skuErrors: 0, ids: [],
    ordersOffset: 0, ordersTotal: 0, sales: {},
    chunk: 0, totalChunks: 0, rowsCount: 0, skipped: 0,
  };
}

async function ordersStep(s, tokens) {
  const path = `/orders/search?seller=${s.userId}&order.status=paid&order.date_created.from=${encodeURIComponent(fromDate())}&sort=date_desc&limit=50&offset=${s.ordersOffset}`;
  const d = await ml(path, tokens);
  const results = d.results || [];
  const wanted = new Set(s.ids);
  for (const o of results) {
    for (const oi of o.order_items || []) {
      if (!wanted.has(oi.item?.id)) continue;
      const key = `${oi.item?.id}:${oi.item?.variation_id || ''}`;
      s.sales[key] = (s.sales[key] || 0) + (Number(oi.quantity) || 0);
    }
  }
  s.ordersTotal = d.paging?.total ?? 0;
  s.ordersOffset += results.length;
  if (!results.length || s.ordersOffset >= s.ordersTotal) s.phase = 'items';
}

// Busca las publicaciones de cada SKU: por el atributo SELLER_SKU y por el código del vendedor.
async function idsStep(s, tokens) {
  const batch = s.skus.slice(s.skuIdx, s.skuIdx + SKU_BATCH);
  if (!batch.length) {
    s.ids = [...new Set(s.ids)];
    if (!s.ids.length && s.skuErrors >= s.skus.length) throw new Error(s.lastSkip || 'No se pudo buscar ningún SKU en Mercado Libre.');
    s.totalChunks = Math.ceil(s.ids.length / CHUNK);
    s.phase = 'orders';
    return;
  }
  await pool(batch, CONC, async (sku) => {
    let failed = 0;
    // Se buscan también las pausadas, por si la búsqueda trae solo las activas
    for (const param of ['seller_sku', 'sku', 'seller_sku&status=paused']) {
      const [p, extra = ''] = param.split('&');
      try {
        const d = await ml(`/users/${s.userId}/items/search?${p}=${encodeURIComponent(sku)}${extra ? `&${extra}` : ''}&limit=50`, tokens);
        for (const id of d.results || []) s.ids.push(id);
      } catch (e) {
        if (e.status === 401) throw e;
        failed++; s.lastSkip = e.message;
      }
    }
    if (failed === 3) s.skuErrors++;
  });
  s.skuIdx += batch.length;
}

// Etiquetas de campañas de cuotas que cambian lo que paga el vendedor por financiación.
const INSTALL_TAGS = ['3x_campaign', 'cuota-simple-3', 'cuota-simple-6', 'cuota-simple-paid-by-buyer', 'pcj-co-funded'];
export const installTags = (it) => (it.tags || []).filter((t) => INSTALL_TAGS.includes(t)).sort();

// Cuotas que ofrece la publicación (y que paga el vendedor): '0' sin cuotas, '3', '6' o '3-12' (interés bajo).
export function cuotasOf(it) {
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
export async function fee(it, price, tokens) {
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
export async function salePrice(it, tokens) {
  try {
    const d = await ml(`/items/${it.id}/sale_price?context=channel_marketplace`, tokens);
    if (typeof d?.amount === 'number' && d.amount > 0) {
      const lista = typeof d.regular_amount === 'number' && d.regular_amount > d.amount ? d.regular_amount : null;
      return { precio: d.amount, lista, promo: Boolean(lista || d.promotion_id), promoTipo: d.promotion_type || '' };
    }
  } catch { /* si falla, se usa el precio de la publicación */ }
  return { precio: it.price ?? null, lista: null, promo: false, promoTipo: '' };
}

export async function shipping(itemId, userId, tokens) {
  const d = await ml(`/users/${userId}/shipping_options/free?item_id=${itemId}&verbose=true`, tokens);
  const cost = d?.coverage?.all_country?.list_cost;
  return typeof cost === 'number' ? cost : null;
}


// Filas de la planilla para estas publicaciones. sales: unidades vendidas por "publicación:variación".
async function filasDe(items, tokens, userId, sales, skus) {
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
    try { ships[it.id] = await shipping(it.id, userId, tokens); } catch { ships[it.id] = null; }
  });

  const wanted = new Set(skus.map(norm));
  const rows = [];
  for (const it of items) {
    const f = fees[feeKey(it)] ?? null;
    const p = prices[it.id];
    const base = {
      itemId: it.id, nombre: it.title, estado: it.status === 'active' ? 'activa' : 'pausada',
      precio: p.precio, precioLista: p.lista, promo: p.promo, promoTipo: p.promoTipo,
      pctVenta: f ? f.pctVenta : null, pctCuotas: f ? f.pctCuotas : null, fijo: f ? f.fijo : null, cuotas: cuotasOf(it),
      envio: freeShip(it) ? (ships[it.id] ?? null) : 0, tipo: it.listing_type_id || '', url: it.permalink || '',
      // Catálogo: a qué publicación tradicional está sincronizada (con el mismo formato que "key")
      cat: Boolean(it.catalog_listing), rel: (it.item_relations || []).filter((x) => x?.id).map((x) => (x.variation_id ? `${x.id}:${x.variation_id}` : x.id)),
    };
    const vrows = (it.variations || []).map((v) => ({ v, sku: pickSku(v, wanted) })).filter((x) => x.sku);
    if (vrows.length) {
      for (const { v, sku } of vrows) {
        rows.push({ ...base, key: `${it.id}:${v.id}`, sku, ventas: sales[`${it.id}:${v.id}`] || 0, stockMl: v.available_quantity ?? null });
      }
    } else {
      const sku = pickSku(it, wanted);
      if (!sku) continue; // la publicación apareció en la búsqueda pero ningún SKU suyo está en la lista
      const sold = Object.keys(sales).filter((k) => k.startsWith(`${it.id}:`)).reduce((a2, k) => a2 + sales[k], 0);
      rows.push({ ...base, key: it.id, sku, ventas: sold, stockMl: it.available_quantity ?? null });
    }
  }
  return rows;
}

async function itemsStep(s, tokens) {
  const ids = s.ids.slice(s.chunk * CHUNK, (s.chunk + 1) * CHUNK);
  if (!ids.length) { await finish(s); return; }

  // Mercado Libre retiró la consulta por lotes (/items?ids=): se lee una publicación por vez.
  const read = await pool(ids, CONC, async (id) => {
    try { return await ml(`/items/${id}?include_attributes=all`, tokens); } catch (e) { s.skipped = (s.skipped || 0) + 1; s.lastSkip = e.message; return null; }
  });
  if (!read.some(Boolean) && ids.length) throw new Error(s.lastSkip || 'No se pudo leer ninguna publicación.');
  const items = read.filter((x) => x && x.id && (x.status === 'active' || x.status === 'paused'));

  const rows = await filasDe(items, tokens, s.userId, s.sales, s.skus);
  await store.set(`chunk:${s.runId}:${s.chunk}`, rows);
  s.rowsCount += rows.length;
  s.chunk++;
  if (s.chunk >= s.totalChunks) await finish(s);
}

async function finish(s) {
  const prev = await store.get('data:meta');
  await store.set('data:meta', {
    runId: s.runId, chunks: s.chunk, count: s.rowsCount, userId: s.userId, days: DAYS, skus: s.skus,
    updatedAt: new Date().toISOString(),
  });
  if (prev && prev.runId !== s.runId) {
    for (let i = 0; i < prev.chunks; i++) await store.del(`chunk:${prev.runId}:${i}`);
  }
  s.phase = 'done';
}

const progress = (s) => ({
  phase: s.phase, ordersDone: s.ordersOffset, ordersTotal: s.ordersTotal,
  skusDone: s.skuIdx, skusTotal: (s.skus || []).length, ids: s.ids.length, chunk: s.chunk, totalChunks: s.totalChunks, rows: s.rowsCount, skipped: s.skipped || 0,
});

function badRequest(msg) { const e = new Error(msg); e.status = 400; return e; }

export async function step(budgetMs, restart, skus) {
  const deadline = Date.now() + budgetMs;
  const tokens = await validTokens();
  let s = await store.get('sync:state');
  if (restart || !s || !s.skus) {
    if (!skus?.length) throw badRequest('Cargá primero el CSV del sistema: el panel trae solo las publicaciones de esos SKU.');
    s = newState(tokens.user_id, skus);
  }
  if (s.phase === 'done') return { finished: true, progress: progress(s) };

  do { // siempre avanza al menos una tanda por llamada
    if (s.phase === 'orders') await ordersStep(s, tokens);
    else if (s.phase === 'ids') await idsStep(s, tokens);
    else if (s.phase === 'items') await itemsStep(s, tokens);
    await store.set('sync:state', s);
  } while (Date.now() < deadline && s.phase !== 'done');
  return { finished: s.phase === 'done', progress: progress(s) };
}

export async function loadData() {
  const meta = await store.get('data:meta');
  if (!meta) return { rows: [], updatedAt: null, days: DAYS, skus: null };
  const parts = await Promise.all(Array.from({ length: meta.chunks }, (_, i) => store.get(`chunk:${meta.runId}:${i}`)));
  return { rows: parts.flat().filter(Boolean), updatedAt: meta.updatedAt, days: meta.days, skus: meta.skus || null };
}

// Vuelve a leer solo estas publicaciones (después de cambiar un precio o un stock) y reemplaza sus filas.
export async function refrescar(ids) {
  const tokens = await validTokens();
  const meta = await store.get('data:meta');
  if (!meta) return { rows: [] };
  const claves = Array.from({ length: meta.chunks }, (_, i) => `chunk:${meta.runId}:${i}`);
  const partes = await Promise.all(claves.map((k) => store.get(k)));
  const quiero = new Set(ids), sales = {};
  let destino = Math.max(0, partes.length - 1);
  partes.forEach((p, i) => (p || []).forEach((r) => {
    if (!quiero.has(r.itemId)) return;
    destino = i;
    sales[r.key.includes(':') ? r.key : `${r.key}:`] = r.ventas; // las ventas no cambian con un precio o un stock
  }));
  const leidos = await pool(ids, CONC, async (id) => { try { return await ml(`/items/${id}?include_attributes=all`, tokens); } catch (e) { if (e.status === 401) throw e; return null; } });
  const items = leidos.filter((x) => x && x.id && (x.status === 'active' || x.status === 'paused'));
  const nuevas = await filasDe(items, tokens, meta.userId, sales, meta.skus || []);
  const leidas = new Set(leidos.filter(Boolean).map((x) => x.id)); // si una no se pudo leer, se dejan sus filas como estaban
  for (let i = 0; i < partes.length; i++) {
    const antes = partes[i] || [];
    let p = antes.filter((r) => !leidas.has(r.itemId));
    if (i === destino) p = p.concat(nuevas);
    if (p.length !== antes.length || i === destino) await store.set(claves[i], p);
  }
  if (!partes.length && nuevas.length) return { rows: nuevas };
  return { rows: nuevas, leidas: [...leidas] };
}
