// Competidores de referencia: el panel muestra a cuánto venden cada modelo, leyendo la página de catálogo
// del producto (/products/{id}/items). Mercado Libre ya no deja buscar publicaciones de otros vendedores,
// así que solo se ven los modelos en los que el competidor está compitiendo en el catálogo.
import * as store from './store.js';
import { ml, MlError } from './ml.js';

export const MAX = 2;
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

async function competidoresEn(pid, tokens) {
  try { const d = await ml(`/products/${pid}/items`, tokens, 2); return d?.results || []; } catch { return []; }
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
    const hit = await porTandas(pids.slice(0, 300), 6, async (pid) => (await competidoresEn(pid, tokens)).find((x) => String(x.item_id) === item), hasta);
    if (hit) return { id: Number(hit.seller_id), nick: (await nombre(hit.seller_id, tokens)) || `Vendedor ${hit.seller_id}` };
    throw new MlError(`No encontré la publicación ${item} compitiendo en el catálogo de tus modelos. Probá con el link de otra publicación de ese vendedor (de un modelo que vos también vendas) o escribí su nombre de vendedor.`, 400);
  }

  // Nombre de vendedor
  const buscado = simple(s);
  if (buscado.length < 3) throw new MlError('Pegá el link de una publicación del competidor o escribí su nombre de vendedor.', 400);
  const pids = await misProductos();
  if (!pids.length) throw sinDatos();
  const vistos = new Set([Number(tokens.user_id)]);
  const hit = await porTandas(pids.slice(0, 300), 4, async (pid) => {
    const nuevos = (await competidoresEn(pid, tokens)).map((x) => Number(x.seller_id)).filter((id) => id && !vistos.has(id) && vistos.add(id));
    for (const id of nuevos) { const n = await nombre(id, tokens); if (n && simple(n) === buscado) return { id, nick: n }; }
    return null;
  }, hasta);
  if (hit) return hit;
  throw new MlError(`No encontré a “${s.slice(0, 40)}” compitiendo en el catálogo de tus modelos (revisé ${vistos.size - 1} vendedores). Revisá que el nombre sea exacto, o pegá el link de una de sus publicaciones.`, 400);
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
      res[c.id] = e.status === 404 ? { no: true } : { error: true };
    }
  }
  return res;
}
