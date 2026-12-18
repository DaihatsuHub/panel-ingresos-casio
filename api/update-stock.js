import { send, requireAuth } from '../lib/http.js';
import { validTokens, MlError } from '../lib/ml.js';
import { revisarStock, cambiarStock } from '../lib/stock.js';

// POST { itemId, variationId?, mode: 'preview' | 'apply', quantity, confirm, expected? }
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const itemId = String(b.itemId || ''), variationId = b.variationId ? String(b.variationId) : '';
    if (!/^MLA\d+$/.test(itemId)) return send(res, 400, { error: 'Publicación inválida.' });
    if (variationId && !/^\d+$/.test(variationId)) return send(res, 400, { error: 'Variación inválida.' });
    const tokens = await validTokens();
    if (b.mode === 'apply') {
      const q = Number(b.quantity);
      if (!Number.isInteger(q) || q < 0 || q > 1000000) return send(res, 400, { error: 'El stock tiene que ser un número entero, de 0 en adelante.' });
      if (b.confirm !== true) return send(res, 400, { error: 'Falta la confirmación.' });
      const exp = b.expected === undefined || b.expected === null ? null : Number(b.expected);
      if (exp !== null && (!Number.isInteger(exp) || exp < 0)) return send(res, 400, { error: 'Stock esperado inválido.' });
      return send(res, 200, await cambiarStock(itemId, variationId, q, tokens, exp));
    }
    return send(res, 200, await revisarStock(itemId, variationId, tokens));
  } catch (e) {
    return send(res, e instanceof MlError && e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
