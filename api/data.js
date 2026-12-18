import { send, requireAuth } from '../lib/http.js';
import { getTokens } from '../lib/ml.js';
import { loadData } from '../lib/sync.js';
import { loadSystem, getSettings } from '../lib/system.js';
import { persistent } from '../lib/store.js';

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'GET') return send(res, 405, { error: 'Método no permitido' });
  try {
    const [tokens, ml, sys, settings] = await Promise.all([getTokens(), loadData(), loadSystem(), getSettings()]);
    return send(res, 200, {
      connected: Boolean(tokens), userId: tokens?.user_id ?? null, persistent,
      rows: ml.rows, updatedAt: ml.updatedAt, skuAt: ml.skuAt,
      sys: sys.rows, sysMeta: sys.meta, settings,
    });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}
