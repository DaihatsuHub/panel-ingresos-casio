import { send, requireAuth } from '../lib/http.js';
import { step } from '../lib/sync.js';

// POST { restart: true, skus: [...] } para empezar; luego { restart: false } hasta que finished sea true.
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    let skus = null;
    if (Array.isArray(body.skus)) {
      const seen = new Set();
      skus = body.skus.map((x) => String(x ?? '').trim()).filter((x) => x && x.length <= 80 && !seen.has(x.toUpperCase()) && seen.add(x.toUpperCase())).slice(0, 3000);
    }
    return send(res, 200, await step(Number(process.env.SYNC_BUDGET_MS) || 40000, Boolean(body.restart), skus));
  } catch (e) {
    return send(res, e.status && e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
