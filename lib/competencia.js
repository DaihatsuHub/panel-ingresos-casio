// Competidores de referencia: el panel muestra a cuánto venden cada modelo, leyendo la página de catálogo
// del producto (/products/{id}/items). Mercado Libre ya no deja buscar publicaciones de otros vendedores,
// así que solo se ven los modelos en los que el competidor está compitiendo en el catálogo.
import * as store from './store.js';
import { ml, MlError } from './ml.js';

export const MAX = 2;
const SITE = process.env.ML_SITE || 'MLA';
const KEY = 'competidores';

export async function lista() { return (await store.get(KEY)) || []; }

// De un link saca el número de publicación (MLA...) y, si es una página de producto, el producto.
export function leerLink(txt) {
  const s = String(txt || '').trim();
  const out = { item: null, producto: null };
  let m = s.match(/(?:wid=|item_id[:=]|item_id%3A)(MLA-?\d{4,})/i);
  if (m) out.item = m[1].replace('-', '').toUpperCase();
  m = s.match(/\/p\/(MLA\d{4,})/i);
  if (m) out.producto = m[1].toUpperCase();
  if (!out.item) { m = s.replace(/\/p\/MLA\d+/ig, '').match(/MLA-?(\d{4,})/i); if (m) out.item = 'MLA' + m[1]; }
  return out;
}

const simple = (x) => String(x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '');

// Productos de catálogo de tus publicaciones (de la última actualización).
async function misProductos() {
  const meta = await store.get('data:meta');
  if (!meta) return [];
  const parts = await Promise.all(Array.from({ length: meta.parts }, (_, i) => store.get(`rows:${meta.runId}:${i}`)));
  return [...new Set(parts.flat().filter(Boolean).map((r) => r.pid).filter(Boolean))];
}

// Lleva la cuenta de lo que respondió Mercado Libre, para explicar por qué no se encontró a alguien.
function registro() {
  const r = { ok: 0, err: {} };
  r.anotar = (e) => { const k = e?.status || 'red'; r.err[k] = r.err[k] || { n: 0, msg: String(e?.message || '').slice(0, 160) }; r.err[k].n++; };
  r.texto = () => Object.entries(r.err).map(([k, v]) => `${v.n} con error ${k}${v.msg ? ` (${v.msg})` : ''}`).join('; ');
  return r;
}

async function competidoresEn(pid, tokens, reg) {
  try { const d = await ml(`/products/${pid}/items`, tokens, 2); reg && reg.ok++; return d?.results || []; }
  catch (e) { if (e.status !== 404) reg && reg.anotar(e); else reg && reg.ok++; return []; }
}

// Búsqueda de Mercado Libre por nombre de vendedor (figura como reemplazada, pero se prueba igual).
async function porNickname(texto, tokens, reg) {
  const t = String(texto).trim();
  const variantes = [...new Set([t, t.replace(/\s+/g, ''), t.replace(/\s+/g, '_'), t.replace(/\s+/g, '.'), t.replace(/\s+/g, '-')].map((x) => x.toUpperCase()))];
  for (const v of variantes) {
    try {
      const d = await ml(`/sites/${SITE}/search?nickname=${encodeURIComponent(v)}&limit=1`, tokens, 1);
      const sel = d?.seller || d?.results?.[0]?.seller;
      if (sel?.id) return { id: Number(sel.id), nick: sel.nickname || v };
      reg && reg.ok++;
    } catch (e) { reg && reg.anotar(e); if (e.status === 403 || e.status === 401) break; }
  }
  return null;
}

async function nombre(id, tokens) {
  const u = await ml(`/users/${id}`, tokens, 2).catch(() => null);
  return u?.nickname || null;
}

async function porTandas(list, n, fn, hasta) {
  for (let i = 0; i < list.length; i += n) {
    const r = await Promise.all(list.slice(i, i + n).map(fn));
    const hit = r.find(Boolean);
    if (hit) return hit;
    if (hasta && Date.now() > hasta) return null;
  }
  return null;
}

// Mercado Libre ya no deja leer publicaciones de otros vendedores (/items responde 403). Se identifica al
// vendedor en las páginas de catálogo de tus modelos, que sí informan quién compite en cada una.
export async function resolver(txt, tokens) {
  const s = String(txt || '').trim();
  const hasta = Date.now() + 40000;
  if (/^\d{4,12}$/.test(s)) return { id: Number(s), nick: (await nombre(s, tokens)) || `Vendedor ${s}` };
  const { item, producto } = leerLink(s);
  const sinDatos = () => new MlError('Para encontrar al competidor, primero actualizá desde Mercado Libre algunos modelos que él también venda en catálogo.', 400);

  if (item) {
    try { // por si Mercado Libre deja leer la publicación
      const it = await ml(`/items/${item}`, tokens, 1);
      if (it?.seller_id) return { id: Number(it.seller_id), nick: (await nombre(it.seller_id, tokens)) || `Vendedor ${it.seller_id}` };
    } catch { /* 403: se busca en los catálogos */ }
    const pids = producto ? [producto, ...(await misProductos()).filter((x) => x !== producto)] : await misProductos();
    if (!pids.length) throw sinDatos();
    const reg = registro();
    const hit = await porTandas(pids.slice(0, 300), 6, async (pid) => (await competidoresEn(pid, tokens, reg)).find((x) => String(x.item_id) === item), hasta);
    if (hit) return { id: Number(hit.seller_id), nick: (await nombre(hit.seller_id, tokens)) || `Vendedor ${hit.seller_id}` };
    if (!reg.ok) throw new MlError(`Mercado Libre no dejó leer las páginas de catálogo (${reg.texto()}). Escribí el nombre de vendedor en lugar del link.`, 400);
    throw new MlError(`No encontré la publicación ${item} compitiendo en el catálogo de tus modelos (revisé ${reg.ok} catálogos). Probá escribiendo su nombre de vendedor.`, 400);
  }

  // Nombre de vendedor
  const buscado = simple(s);
  if (buscado.length < 3) throw new MlError('Pegá el link de una publicación del competidor o escribí su nombre de vendedor.', 400);
  const regNick = registro();
  const directo = await porNickname(s, tokens, regNick);
  if (directo) return directo;
  const pids = await misProductos();
  if (!pids.length) throw sinDatos();
  const reg = registro(), regUsr = registro();
  const vistos = new Set([Number(tokens.user_id)]);
  const hit = await porTandas(pids.slice(0, 300), 4, async (pid) => {
    const nuevos = (await competidoresEn(pid, tokens, reg)).map((x) => Number(x.seller_id)).filter((id) => id && !vistos.has(id) && vistos.add(id));
    for (const id of nuevos) {
      let n = null;
      try { n = (await ml(`/users/${id}`, tokens, 2))?.nickname || null; regUsr.ok++; } catch (e) { regUsr.anotar(e); }
      if (n && simple(n) === buscado) return { id, nick: n };
    }
    return null;
  }, hasta);
  if (hit) return hit;
  const detalle = [
    `búsqueda por nombre: ${regNick.ok ? 'sin resultados' : regNick.texto() || 'sin respuesta'}`,
    `catálogos leídos: ${reg.ok} de ${reg.ok + Object.values(reg.err).reduce((a, v) => a + v.n, 0)}${reg.texto() ? ` (${reg.texto()})` : ''}`,
    `vendedores encontrados: ${vistos.size - 1}`,
    regUsr.texto() ? `nombres de vendedor: ${regUsr.texto()}` : '',
  ].filter(Boolean).join(' · ');
  throw new MlError(`No encontré a “${s.slice(0, 40)}”. Detalle de lo que respondió Mercado Libre: ${detalle}.`, 400);
}

export async function guardar(links, tokens) {
  const out = [];
  for (const l of (links || []).slice(0, MAX)) {
    if (!String(l || '').trim()) continue;
    const c = await resolver(l, tokens);
    if (c.id === Number(tokens.user_id)) throw new MlError('Ese link es de una publicación tuya. Pegá una del competidor.', 400);
    if (!out.some((x) => x.id === c.id)) out.push(c);
  }
  await store.set(KEY, out);
  return out;
}

// Precio de un competidor buscando el SKU entre sus publicaciones (también fuera del catálogo).
export async function porBusqueda(sku, comp, tokens) {
  try {
    const d = await ml(`/sites/${SITE}/search?seller_id=${comp.id}&q=${encodeURIComponent(sku)}&limit=20`, tokens, 2);
    const k = simple(sku);
    const arr = (d?.results || []).filter((x) => typeof x.price === 'number' && simple(x.title).includes(k));
    if (!arr.length) return { no: true, via: 'busqueda' };
    const b = arr.reduce((a, x) => (x.price < a.price ? x : a));
    return { precio: b.price, lista: typeof b.original_price === 'number' && b.original_price > b.price ? b.original_price : null, itemId: b.id || null, via: 'busqueda' };
  } catch (e) {
    return { error: true, via: 'busqueda', status: e.status || null };
  }
}

// Precio más bajo de cada competidor en la página de catálogo de un producto.
export async function precios(productId, comps, tokens) {
  const res = {};
  for (const c of comps) {
    try {
      const d = await ml(`/products/${productId}/items?seller_id=${c.id}`, tokens, 2);
      const arr = (d?.results || []).filter((x) => Number(x.seller_id) === c.id && typeof x.price === 'number');
      if (!arr.length) { res[c.id] = { no: true }; continue; }
      const b = arr.reduce((a, x) => (x.price < a.price ? x : a));
      res[c.id] = { precio: b.price, lista: typeof b.original_price === 'number' && b.original_price > b.price ? b.original_price : null, itemId: b.item_id || null };
    } catch (e) {
      res[c.id] = e.status === 404 ? { no: true } : { error: true, status: e.status || null };
    }
  }
  return res;
}
