// Competidores de referencia: el panel muestra a cuánto venden cada modelo, leyendo la página de catálogo
// del producto (/products/{id}/items). Mercado Libre ya no deja buscar publicaciones de otros vendedores,
// así que solo se ven los modelos en los que el competidor está compitiendo en el catálogo.
import * as store from './store.js';
import { ml, MlError } from './ml.js';

export const MAX = 2;
const KEY = 'competidores';

export async function lista() { return (await store.get(KEY)) || []; }

// De un link o número de publicación del competidor saca el número de publicación (MLA...).
export function itemDeLink(txt) {
  const s = String(txt || '').trim();
  if (!s) return null;
  let m = s.match(/(?:wid=|item_id[:=]|item_id%3A)(MLA-?\d{4,})/i);
  if (m) return m[1].replace('-', '').toUpperCase();
  if (/\/p\/MLA\d+/i.test(s) && !/MLA-\d+/i.test(s)) return { producto: true };
  m = s.match(/MLA-?(\d{4,})/i);
  return m ? 'MLA' + m[1] : null;
}

export async function resolver(txt, tokens) {
  const s = String(txt || '').trim();
  if (/^\d{4,12}$/.test(s)) { // número de vendedor directo
    const u = await ml(`/users/${s}`, tokens).catch(() => null);
    return { id: Number(s), nick: u?.nickname || `Vendedor ${s}` };
  }
  const it = itemDeLink(s);
  if (it && it.producto) throw new MlError('Ese link es de la página del producto, que mezcla varios vendedores. Abrí la publicación del competidor (tocando su nombre en "Otras opciones de compra") y copiá ese link.', 400);
  if (!it) throw new MlError(`No encuentro un número de publicación en “${s.slice(0, 60)}”. Pegá el link de una publicación del competidor.`, 400);
  let item;
  try { item = await ml(`/items/${it}`, tokens, 2); } catch (e) { throw new MlError(`No pude leer la publicación ${it}: ${e.message}`, 400); }
  if (!item?.seller_id) throw new MlError(`La publicación ${it} no informa su vendedor.`, 400);
  const u = await ml(`/users/${item.seller_id}`, tokens).catch(() => null);
  return { id: Number(item.seller_id), nick: u?.nickname || `Vendedor ${item.seller_id}` };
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
