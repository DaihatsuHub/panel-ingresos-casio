// Datos del panel principal: toda la cuenta de Mercado Libre, sin Casio.
//
// - Actualización completa, por etapas: ids (activas y pausadas) -> ventas (31 días) -> items (detalle) -> done
// - Actualización rápida (cada pocos minutos con el panel abierto): ventas de hoy, publicaciones que se
//   pausaron o reactivaron. (Preguntas y reclamos ya no se muestran.)
import { paneles as store } from './store.js';
import { loadSystem } from './system.js';
import { validTokens, ml } from './ml.js';
import { pool, installTags, cuotasOf, fee, salePrice, shipping } from './margenes.js';

const K = 'panel:';
export const DIAS = 30; // días completos hacia atrás, además de hoy
const TANDA = 100, CONC = 8, FILAS_SIS = 4000;
const CASIO = /casio|g-?\s?shock|baby-?\s?g\b|edifice|pro\s?-?trek/i;
const norm = (x) => String(x ?? '').trim().toUpperCase();

/* ---------- Fechas en hora de Argentina ---------- */
const DIA = 864e5;
export const dia = (ms = Date.now()) => new Date(ms - 3 * 36e5).toISOString().slice(0, 10);
export function ultimosDias(n, ms = Date.now()) { return Array.from({ length: n }, (_, i) => dia(ms - i * DIA)); } // [hoy, ayer, ...]

/* ---------- Lectura de publicaciones ---------- */
function skusDe(o) {
  const a = (o.attributes || []).find((x) => x.id === 'SELLER_SKU');
  return [...new Set([a?.value_name, o.seller_custom_field].filter(Boolean).map((x) => String(x).trim()).filter(Boolean))];
}

// La marca sale del atributo BRAND, no del título: una "malla compatible con Casio" no es Casio.
export function esCasio(it) {
  const b = (it.attributes || []).find((x) => x.id === 'BRAND')?.value_name;
  if (b) return CASIO.test(b);
  return /^\s*reloj\b.*\bcasio\b/i.test(it.title || '');
}

export function motivoPausa(it) {
  const sub = it.sub_status || [], tags = it.tags || [];
  if (tags.includes('moderation_penalty') || sub.some((x) => /moderation|patch|held|review|forbidden|picture/.test(x))) return 'moderacion';
  if (sub.includes('out_of_stock')) return 'sinstock';
  if (sub.includes('expired')) return 'vencida';
  return 'manual';
}
const stockDe = (it) => ((it.variations || []).length ? it.variations.reduce((a, v) => a + (v.available_quantity || 0), 0) : it.available_quantity ?? null);

async function leerItems(ids, tokens) {
  const grupos = [];
  for (let i = 0; i < ids.length; i += 20) grupos.push(ids.slice(i, i + 20));
  const hallados = new Map();
  await pool(grupos, 4, async (g) => {
    try {
      const d = await ml(`/items/bulk?ids=${g.join(',')}&include_attributes=all`, tokens);
      for (const x of Array.isArray(d) ? d : d?.results || []) if (x?.body?.id && x.body.status) hallados.set(x.body.id, x.body);
    } catch (e) { if (e.status === 401) throw e; }
  });
  // Lo que no vino por lote, y las publicaciones con variaciones sin SKU, se leen de a una.
  const falta = ids.filter((id) => { const it = hallados.get(id); return !it || ((it.variations || []).length && !it.variations.some((v) => skusDe(v).length)); });
  let error = '';
  await pool(falta, CONC, async (id) => {
    try { hallados.set(id, await ml(`/items/${id}?include_attributes=all`, tokens)); } catch (e) { if (e.status === 401) throw e; error = e.message; }
  });
  return { items: ids.map((id) => hallados.get(id)).filter(Boolean), error };
}

async function* escanear(userId, estado, tokens) {
  let scroll = '';
  for (let n = 0; n < 1000; n++) {
    const d = await ml(`/users/${userId}/items/search?search_type=scan&status=${estado}&limit=100${scroll ? `&scroll_id=${encodeURIComponent(scroll)}` : ''}`, tokens);
    const r = d.results || [];
    if (r.length) yield r;
    if (!r.length || !d.scroll_id) return;
    scroll = d.scroll_id;
  }
}
async function idsPorEstado(userId, estado, tokens) {
  const out = [];
  for await (const r of escanear(userId, estado, tokens)) out.push(...r);
  return [...new Set(out)];
}

/* ---------- Ventas ---------- */
// Un renglón por producto vendido: [orden, instante, publicación:variación, unidades, precio unitario]
async function ventasDelDia(fecha, userId, tokens) {
  const base = `/orders/search?seller=${userId}&order.status=paid&order.date_created.from=${encodeURIComponent(fecha + 'T00:00:00.000-03:00')}&order.date_created.to=${encodeURIComponent(fecha + 'T23:59:59.999-03:00')}&sort=date_desc&limit=50`;
  const ordenes = new Map();
  const suma = (d) => (d.results || []).forEach((o) => ordenes.set(o.id, o));
  const p = await ml(`${base}&offset=0`, tokens);
  suma(p);
  const total = p.paging?.total ?? 0;
  const off = []; for (let i = 50; i < total; i += 50) off.push(i);
  await pool(off, 6, async (o) => suma(await ml(`${base}&offset=${o}`, tokens)));
  const out = [];
  for (const o of ordenes.values()) for (const oi of o.order_items || []) {
    if (!oi.item?.id) continue;
    out.push([o.id, Date.parse(o.date_created) || 0, `${oi.item.id}:${oi.item.variation_id || ''}`, Number(oi.quantity) || 0, Number(oi.unit_price) || 0]);
  }
  await store.set(`${K}v:${fecha}`, out);
  return out;
}

/* ---------- Actualización completa ---------- */
async function pasoIds(s, tokens) {
  const activas = await idsPorEstado(s.userId, 'active', tokens);
  const pausadas = await idsPorEstado(s.userId, 'paused', tokens);
  s.ids = [...new Set([...activas, ...pausadas])];
  s.fase = 'ventas';
}

async function pasoVentas(s, tokens) {
  const fechas = ultimosDias(DIAS + 1);
  if (s.dia < fechas.length) {
    const lineas = await ventasDelDia(fechas[s.dia], s.userId, tokens);
    const vend = new Set(s.vendidos);
    for (const l of lineas) vend.add(l[2].split(':')[0]);
    s.vendidos = [...vend];
    s.dia++;
    return;
  }
  // Lo vendido que ya no está activo ni pausado también se lee, para saber si es Casio y a qué SKU corresponde.
  s.ids = [...new Set([...s.ids, ...s.vendidos])];
  s.tandas = Math.ceil(s.ids.length / TANDA);
  s.fase = 'items';
}

async function pasoItems(s, tokens) {
  const ids = s.ids.slice(s.tanda * TANDA, (s.tanda + 1) * TANDA);
  if (!ids.length) return terminar(s);
  const { items, error } = await leerItems(ids, tokens);
  if (!items.length) throw new Error(error || 'No se pudo leer ninguna publicación.');
  s.sinLeer += ids.length - items.length;

  // Se guardan todas, también las Casio: el panel CASIO usa las mismas filas.
  for (const it of items) {
    if (!esCasio(it)) continue;
    s.casio.push(it.id);
    for (const o of [it, ...(it.variations || [])]) for (const k of skusDe(o)) s.casioSkus.push(norm(k));
  }

  const vend = new Set(s.vendidos);
  const conPrecio = items.filter((it) => it.status === 'active' || vend.has(it.id));
  const precios = {}, comis = {}, envios = {};
  await pool(conPrecio, CONC, async (it) => { precios[it.id] = await salePrice(it, tokens); });
  const clave = (it) => `${it.category_id}|${it.listing_type_id}|${precios[it.id].precio}|${installTags(it).join(',')}|${it.domain_id || ''}`;
  const porClave = new Map();
  for (const it of conPrecio) if (precios[it.id].precio && it.category_id && it.listing_type_id) porClave.set(clave(it), it);
  await pool([...porClave.entries()], CONC, async ([k, it]) => { try { comis[k] = await fee(it, precios[it.id].precio, tokens); } catch { comis[k] = null; } });
  const gratis = (it) => Boolean(it.shipping?.free_shipping) && it.shipping?.mode === 'me2';
  await pool(conPrecio.filter(gratis), CONC, async (it) => { try { envios[it.id] = await shipping(it.id, s.userId, tokens); } catch { envios[it.id] = null; } });

  const filas = [];
  for (const it of items) {
    const p = precios[it.id], f = p ? comis[clave(it)] : null;
    const base = {
      id: it.id, n: it.title, e: it.status === 'active' ? 'activa' : it.status === 'paused' ? 'pausada' : 'otra',
      p: p ? p.precio : it.price ?? null, pl: p?.lista ?? null,
      cv: f ? f.pctVenta : null, cc: f ? f.pctCuotas : null, cf: f ? f.fijo : null,
      env: gratis(it) ? envios[it.id] ?? null : 0, cu: cuotasOf(it), cat: Boolean(it.catalog_listing), u: it.permalink || '',
      // Catálogo: con qué publicación tradicional está sincronizada (mismo formato que k)
      rel: (it.item_relations || []).filter((x) => x?.id).map((x) => `${x.id}:${x.variation_id || ''}`),
    };
    if (it.status === 'paused') s.pausadas[it.id] = { m: motivoPausa(it), s: stockDe(it) };
    const propio = skusDe(it);
    const vs = it.variations || [];
    if (vs.length) for (const v of vs) {
      const vsku = skusDe(v);
      filas.push({ ...base, k: `${it.id}:${v.id}`, sku: vsku.length ? vsku : propio, st: v.available_quantity ?? null, v: (v.attribute_combinations || []).map((a) => a.value_name).filter(Boolean).join(' · ') });
    }
    else filas.push({ ...base, k: `${it.id}:`, sku: propio, st: it.available_quantity ?? null });
  }
  await store.set(`${K}f:${s.corrida}:${s.tanda}`, filas);
  s.tanda++;
  if (s.tanda >= s.tandas) await terminar(s);
}

// Conserva desde cuándo está pausada cada una. Si nunca se la vio activa, la fecha no se conoce (null).
function conFecha(nuevas, previas, huboAntes) {
  const ahora = new Date().toISOString(), out = {};
  for (const [id, x] of Object.entries(nuevas)) out[id] = { ...x, t: previas?.[id] ? previas[id].t : huboAntes ? ahora : null };
  return out;
}

async function terminar(s) {
  const [meta, previas] = await store.mget([`${K}meta`, `${K}pausadas`]);
  await store.set(`${K}pausadas`, conFecha(s.pausadas, previas, Boolean(meta)));
  await store.set(`${K}meta`, {
    corrida: s.corrida, tandas: s.tanda, userId: s.userId, casio: s.casio, casioSkus: [...new Set(s.casioSkus)],
    sinLeer: s.sinLeer, actualizado: new Date().toISOString(), ventasHasta: dia(),
  });
  if (meta && meta.corrida !== s.corrida) for (let i = 0; i < meta.tandas; i++) await store.del(`${K}f:${meta.corrida}:${i}`);
  for (const f of ultimosDias(DIAS + 12).slice(DIAS + 3)) await store.del(`${K}v:${f}`);
  s.fase = 'done';
}

const avance = (s) => ({ fase: s.fase, dia: s.dia, dias: DIAS + 1, ids: s.ids.length, tanda: s.tanda, tandas: s.tandas });

export async function paso(presupuestoMs, reiniciar) {
  const limite = Date.now() + presupuestoMs;
  const tokens = await validTokens();
  if (!(await store.lock(`${K}traba`, 75))) return { listo: false, ocupado: true };
  try {
    let s = await store.get(`${K}estado`);
    if (!s || (reiniciar && s.fase === 'done') || s.userId !== tokens.user_id || Date.now() - s.inicio > 6 * 36e5) {
      s = { corrida: Date.now().toString(36), inicio: Date.now(), fase: 'ids', userId: tokens.user_id, ids: [], dia: 0, vendidos: [], tanda: 0, tandas: 0, casio: [], casioSkus: [], pausadas: {}, sinLeer: 0 };
    }
    do {
      if (s.fase === 'ids') await pasoIds(s, tokens);
      else if (s.fase === 'ventas') await pasoVentas(s, tokens);
      else if (s.fase === 'items') await pasoItems(s, tokens);
      await store.set(`${K}estado`, s);
    } while (Date.now() < limite && s.fase !== 'done');
    return { listo: s.fase === 'done', avance: avance(s) };
  } finally { await store.del(`${K}traba`); }
}

/* ---------- Actualización rápida ---------- */
export async function rapida(modo = 'principal') {
  const tokens = await validTokens();
  const meta = await store.get(`${K}meta`);
  if (!meta) return { sinDatos: true };
  if (await store.lock(`${K}rapida`, 60)) {
    try {
      // Ventas desde el último día leído hasta hoy
      const hoy = dia();
      const fechas = ultimosDias(DIAS + 1).filter((f) => f >= (meta.ventasHasta || hoy));
      for (const f of fechas) await ventasDelDia(f, meta.userId, tokens);
      if (meta.ventasHasta !== hoy) {
        const m = await store.get(`${K}meta`); // una actualización completa pudo terminar mientras tanto
        await store.set(`${K}meta`, { ...m, ventasHasta: hoy });
      }

      // Publicaciones que cambiaron de activa a pausada o al revés
      const ahora = await idsPorEstado(meta.userId, 'paused', tokens);
      const previas = (await store.get(`${K}pausadas`)) || {};
      const nuevas = ahora.filter((id) => !previas[id]);
      const vivas = {};
      for (const id of ahora) if (previas[id]) vivas[id] = previas[id];
      const { items } = await leerItems(nuevas.slice(0, 400), tokens);
      for (const it of items) if (it.status === 'paused') vivas[it.id] = { m: motivoPausa(it), s: stockDe(it), t: new Date().toISOString() };
      await store.set(`${K}pausadas`, vivas);

      await store.set(`${K}vivo`, { at: new Date().toISOString() });
    } catch (e) { await store.del(`${K}rapida`); throw e; }
  }
  const [m2, pausadas, vivo, lineas] = await store.mget([`${K}meta`, `${K}pausadas`, `${K}vivo`, `${K}v:${dia()}`]);
  const sel = await seleccion(m2, modo), h = agrupar([lineas], sel.sis?.at, sel.aj);
  return { corrida: m2.corrida, hoy: dia(), pausadas: pausadas || {}, vivo, ventasHoy: h.ventas, desdeHoy: h.desde, pedidosHoy: h.pedidos[0] };
}

/* ---------- Lectura para el panel ---------- */
// ventas: [clave, hace cuántos días, unidades, facturación]; desde: unidades vendidas después de cargar el Excel
// pedidos: cantidad de ventas (órdenes) por día, sin las que son solo de Casio
function agrupar(porDia, desdeIso, ajena = () => false) {
  const t0 = desdeIso ? Date.parse(desdeIso) : Infinity, desde = {}, ventas = [], pedidos = [];
  porDia.forEach((lineas, d) => {
    const m = {}, ords = new Set();
    for (const [o, t, k, u, p] of lineas || []) {
      if (ajena(k)) continue;
      ords.add(o);
      const x = m[k] || (m[k] = [0, 0]); x[0] += u; x[1] += u * p;
      if (t >= t0) desde[k] = (desde[k] || 0) + u;
    }
    for (const k in m) ventas.push([k, d, m[k][0], Math.round(m[k][1])]);
    pedidos[d] = ords.size;
  });
  return { ventas, desde, pedidos };
}

// Publicaciones que son Casio: por marca o porque comparten SKU con una publicación Casio (igual que en el navegador).
async function ajenas(meta, filas) {
  const ids = new Set(meta.casio || []), skus = new Set(meta.casioSkus || []);
  if (!filas) filas = (await store.mget(Array.from({ length: meta.tandas }, (_, i) => `${K}f:${meta.corrida}:${i}`))).flat().filter(Boolean);
  for (const f of filas) if (f.sku.some((x) => skus.has(norm(x)))) ids.add(f.id);
  return (k) => ids.has(k.split(':')[0]);
}

// Qué publicaciones son de cada panel. Principal: todo menos Casio (por marca o SKU).
// CASIO: las publicaciones de los SKU del Excel de Ingreso Casio, con su stock y su costo.
async function sistemaCasio() {
  const { rows, meta } = await loadSystem();
  if (!meta) return null;
  return { at: meta.uploadedAt, archivo: meta.fileName, casio: true, filas: rows.map((x) => [x.sku, x.nombre, x.stock ?? 0, x.costo > 0 ? x.costo : null, x.fecha || null]) };
}
async function seleccion(meta, modo, todas) {
  if (!todas) todas = (await store.mget(Array.from({ length: meta.tandas }, (_, i) => `${K}f:${meta.corrida}:${i}`))).flat().filter(Boolean);
  if (modo === 'casio') {
    const sis = await sistemaCasio(), skus = new Set((sis?.filas || []).map((x) => norm(x[0])));
    const filas = todas.filter((f) => f.sku.some((x) => skus.has(norm(x)))), ids = new Set(filas.map((f) => f.id));
    return { sis, filas, aj: (k) => !ids.has(k.split(':')[0]) };
  }
  const aj = await ajenas(meta, todas);
  return { sis: await leerSistema(await store.get(`${K}sis`)), filas: todas.filter((f) => !aj(f.k)), aj };
}
const claveIgn = (modo) => `${K}ignorados${modo === 'casio' ? '-casio' : ''}`;

// En el panel CASIO el Excel se carga en Ingreso Casio: acá se revisa si entró stock de los ignorados.
async function revisarIgnorados(lista, sis, modo) {
  if (modo !== 'casio' || !sis) return lista;
  const st = Object.fromEntries(sis.filas.map((x) => [norm(x[0]), x[2]])); let cambio = false;
  for (const [k, x] of Object.entries(lista)) {
    const ahora = st[k] ?? 0;
    if (x.volvio) { if (ahora <= 0) { delete lista[k]; cambio = true; } continue; }
    if (ahora > x.stock) { lista[k] = { ...x, volvio: sis.at, ahora }; cambio = true; } else if (ahora < x.stock) { x.stock = ahora; cambio = true; }
  }
  if (cambio) await store.set(claveIgn(modo), lista);
  return lista;
}

export async function leer(modo = 'principal') {
  const [meta, pausadas, vivo, ign, estado] = await store.mget([`${K}meta`, `${K}pausadas`, `${K}vivo`, claveIgn(modo), `${K}estado`]);
  const base = { modo, vivo, pendiente: Boolean(estado && estado.fase !== 'done') };
  if (!meta) {
    const sistema = modo === 'casio' ? await sistemaCasio() : await leerSistema(await store.get(`${K}sis`));
    return { ...base, sistema, ignorados: ign || {}, actualizado: null, filas: [], ventas: [], ventasHoy: [], desde: {}, desdeHoy: {}, pausadas: {}, hoy: dia() };
  }
  const { sis, filas, aj } = await seleccion(meta, modo);
  const [hoy, ...antes] = await store.mget(ultimosDias(DIAS + 1).map((f) => `${K}v:${f}`));
  const a = agrupar([null, ...antes], sis?.at, aj), h = agrupar([hoy], sis?.at, aj);
  return {
    ...base, sistema: sis, ignorados: await revisarIgnorados(ign || {}, sis, modo), corrida: meta.corrida, actualizado: meta.actualizado, sinLeer: meta.sinLeer,
    casio: modo === 'casio' ? [] : meta.casio, casioSkus: modo === 'casio' ? [] : meta.casioSkus,
    hoy: dia(), filas, pausadas: pausadas || {}, ventas: a.ventas, desde: a.desde, ventasHoy: h.ventas, desdeHoy: h.desde,
    pedidos: [h.pedidos[0], ...a.pedidos.slice(1)],
  };
}

/* ---------- Excel del sistema ---------- */
async function leerSistema(sis) {
  if (!sis) return null;
  const partes = await store.mget(Array.from({ length: sis.partes }, (_, i) => `${K}s:${sis.corrida}:${i}`));
  return { at: sis.at, archivo: sis.archivo, filas: partes.flat().filter(Boolean) };
}
const error400 = (m) => Object.assign(new Error(m), { status: 400 });

export async function guardarSistema(filas, archivo) {
  if (!Array.isArray(filas) || !filas.length) throw error400('El Excel no tiene productos para cargar.');
  if (filas.length > 60000) throw error400('El Excel tiene más de 60.000 productos.');
  const limpias = [], stock = {};
  for (const f of filas) {
    const sku = String(f?.[0] ?? '').trim().slice(0, 80); if (!sku) continue;
    const st = Number.isFinite(f[2]) ? f[2] : 0, co = Number.isFinite(f[3]) && f[3] > 0 ? f[3] : null;
    limpias.push([sku, String(f[1] ?? '').slice(0, 120), st, co]); stock[norm(sku)] = st;
  }
  if (!limpias.length) throw error400('No encontré ningún SKU en el Excel.');
  const [previo, ign] = await store.mget([`${K}sis`, `${K}ignorados`]);
  const corrida = Date.now().toString(36), partes = Math.ceil(limpias.length / FILAS_SIS);
  for (let i = 0; i < partes; i++) await store.set(`${K}s:${corrida}:${i}`, limpias.slice(i * FILAS_SIS, (i + 1) * FILAS_SIS));
  const at = new Date().toISOString();
  await store.set(`${K}sis`, { at, archivo: String(archivo || '').slice(0, 120), corrida, partes, n: limpias.length });
  if (previo) for (let i = 0; i < previo.partes; i++) await store.del(`${K}s:${previo.corrida}:${i}`);

  // Ignorados: si el stock subió, vuelve la alerta; si bajó, se toma el nuevo valor como referencia.
  const lista = ign || {}; let vuelven = 0;
  for (const [k, x] of Object.entries(lista)) {
    const st = stock[k] ?? 0;
    if (x.volvio) { if (st <= 0) delete lista[k]; continue; }
    if (st > x.stock) { lista[k] = { ...x, volvio: at, ahora: st }; vuelven++; } else x.stock = st;
  }
  await store.set(`${K}ignorados`, lista);
  return { n: limpias.length, vuelven };
}

export async function ignorar(sku, activar, modo = 'principal') {
  const k = norm(sku); if (!k) throw error400('Falta el SKU.');
  const lista = (await store.get(claveIgn(modo))) || {};
  if (activar) {
    const sis = modo === 'casio' ? await sistemaCasio() : await leerSistema(await store.get(`${K}sis`));
    const f = sis?.filas.find((x) => norm(x[0]) === k);
    lista[k] = { stock: f ? f[2] : 0, at: new Date().toISOString() };
  } else delete lista[k];
  await store.set(claveIgn(modo), lista);
  return lista;
}

/* ---------- Después de cambiar un stock: vuelve a leer esas publicaciones ---------- */
export async function refrescarItems(ids) {
  const tokens = await validTokens();
  const meta = await store.get(`${K}meta`);
  if (!meta || !ids.length) return {};
  const { items } = await leerItems(ids, tokens);
  const porId = new Map(items.map((it) => [it.id, it]));
  // Precio, comisiones y envío al precio actual (después de cambiar un precio)
  const nuevo = {};
  await pool(items, CONC, async (it) => {
    try {
      const p = await salePrice(it, tokens), x = { p: p.precio, pl: p.lista ?? null };
      if (p.precio && it.category_id && it.listing_type_id) { const f = await fee(it, p.precio, tokens).catch(() => null); if (f) Object.assign(x, { cv: f.pctVenta, cc: f.pctCuotas, cf: f.fijo }); }
      if (it.shipping?.free_shipping && it.shipping?.mode === 'me2') x.env = await shipping(it.id, meta.userId, tokens).catch(() => null);
      nuevo[it.id] = x;
    } catch (e) { if (e.status === 401) throw e; }
  });
  for (let i = 0; i < meta.tandas; i++) {
    const clave = `${K}f:${meta.corrida}:${i}`, filas = await store.get(clave);
    if (!filas?.some((f) => porId.has(f.id))) continue;
    for (const f of filas) {
      const it = porId.get(f.id); if (!it) continue;
      f.e = it.status === 'active' ? 'activa' : it.status === 'paused' ? 'pausada' : 'otra';
      if (nuevo[it.id]) Object.assign(f, nuevo[it.id]);
      const vid = f.k.split(':')[1], v = vid ? (it.variations || []).find((x) => String(x.id) === vid) : null;
      f.st = vid ? v?.available_quantity ?? f.st : it.available_quantity ?? f.st;
    }
    await store.set(clave, filas);
  }
  const pausadas = (await store.get(`${K}pausadas`)) || {};
  for (const it of items) {
    if (it.status === 'paused') pausadas[it.id] = { m: motivoPausa(it), s: stockDe(it), t: pausadas[it.id]?.t ?? new Date().toISOString() };
    else delete pausadas[it.id];
  }
  await store.set(`${K}pausadas`, pausadas);
  return { ok: true };
}

/* ---------- Visitas: última semana completa contra la anterior ---------- */
export async function visitas(ids) {
  const tokens = await validTokens(), hoy = dia(), out = {};
  const claves = ids.map((id) => `${K}vis:${id}`), cache = await store.mget(claves);
  await pool(ids, 6, async (id, i) => {
    if (cache[i]?.dia === hoy) { out[id] = cache[i].v; return; }
    try {
      const d = await ml(`/items/${id}/visits/time_window?last=15&unit=day`, tokens, 3), f = ultimosDias(15), v = [0, 0];
      for (const x of d.results || []) { const n = f.indexOf(String(x.date).slice(0, 10)); if (n >= 1 && n <= 7) v[0] += x.total || 0; else if (n >= 8 && n <= 14) v[1] += x.total || 0; }
      out[id] = v; await store.set(claves[i], { dia: hoy, v });
    } catch { out[id] = null; }
  });
  return out;
}
