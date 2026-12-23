import { send, requireAuth } from '../lib/http.js';
import { validTokens, MlError } from '../lib/ml.js';
import { revisar, aplicar, revisarLista, aplicarLista } from '../lib/promo.js';

// POST { itemId, price, mode: 'preview' | 'apply' | 'lista-preview' | 'lista-apply', promoId, expected, confirm, ajustar: [promoId], sacar: [promoId] }
const ids = (x) => (Array.isArray(x) ? x.slice(0, 30).map(String) : []);

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const itemId = String(b.itemId || '');
    const price = Math.round(Number(b.price));
    if (!/^MLA\d+$/.test(itemId)) return send(res, 400, { error: 'Publicación inválida.' });
    if (!(price > 0) || price > 1e9) return send(res, 400, { error: 'Precio inválido.' });
    const tokens = await validTokens();
    // Precio de lista: price es la lista nueva; el precio final no se toca
    if (b.mode === 'lista-preview') return send(res, 200, await revisarLista(itemId, price, tokens));
    if (b.mode === 'lista-apply') {
      if (b.confirm !== true) return send(res, 400, { error: 'Falta la confirmación.' });
      const lista = Number(b.expectedLista), final = Number(b.expectedFinal);
      if (!(lista > 0) || !(final > 0)) return send(res, 400, { error: 'Faltan los precios que estabas viendo.' });
      return send(res, 200, await aplicarLista(itemId, price, { lista, final }, b.forzar === true, tokens));
    }
    if (b.mode === 'apply') {
      if (b.confirm !== true) return send(res, 400, { error: 'Falta la confirmación.' });
      const expected = Number(b.expected);
      if (!(expected > 0)) return send(res, 400, { error: 'Falta el precio que estabas viendo.' });
      const promoId = String(b.promoId || '');
      if (!promoId) return send(res, 400, { error: 'Elegí en qué promoción aplicar el precio.' });
      const r = await aplicar(itemId, promoId, price, expected, tokens, ids(b.ajustar), ids(b.sacar));
      return send(res, 200, r);
    }
    const r = await revisar(itemId, price, tokens);
    for (const o of r.opciones) { delete o._p; delete o._fin; delete o._finRest; delete o._quitar; }
    for (const f of r.frenan) delete f._op;
    return send(res, 200, r);
  } catch (e) {
    return send(res, e instanceof MlError && e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
