import { send, requireAuth } from '../lib/http.js';
import { validTokens, MlError } from '../lib/ml.js';
import { guardar } from '../lib/competencia.js';

// POST { links: ['link o número de publicación del competidor 1', '... del competidor 2'] }
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (!Array.isArray(b.links)) return send(res, 400, { error: 'Faltan los links.' });
    const tokens = await validTokens();
    return send(res, 200, { ok: true, competidores: await guardar(b.links.map((x) => String(x ?? '').slice(0, 500)), tokens) });
  } catch (e) {
    return send(res, e instanceof MlError && e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
