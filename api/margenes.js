import { send, requireAuth } from '../lib/http.js';
import { getTokens } from '../lib/ml.js';
import { loadData, step, refrescar } from '../lib/margenes.js';
import { persistent } from '../lib/store.js';

// Solapa Márgenes. GET: datos guardados. POST { restart, skus }: actualización por etapas.
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  try {
    if (req.method === 'GET') {
      const [tokens, data] = await Promise.all([getTokens(), loadData()]);
      return send(res, 200, { connected: Boolean(tokens), userId: tokens?.user_id ?? null, persistent, ...data });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    if (Array.isArray(body.refrescar)) return send(res, 200, await refrescar(body.refrescar.map(String).filter((x) => /^MLA\d+$/.test(x)).slice(0, 20)));
    let skus = null;
    if (Array.isArray(body.skus)) {
      const seen = new Set();
      skus = body.skus.map((x) => String(x ?? '').trim()).filter((x) => x && x.length <= 80 && !seen.has(x.toUpperCase()) && seen.add(x.toUpperCase())).slice(0, 3000);
    }
    return send(res, 200, await step(Number(process.env.SYNC_BUDGET_MS) || 40000, Boolean(body.restart), skus));
  } catch (e) {
    return send(res, e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
