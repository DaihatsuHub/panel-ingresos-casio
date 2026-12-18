import { send, requireAuth } from '../lib/http.js';
import { saveSettings } from '../lib/system.js';

// POST { tc, iva, iibb, min }: tipo de cambio e impuestos que usan todos los que entran al panel.
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    return send(res, 200, { ok: true, settings: await saveSettings(b) });
  } catch (e) {
    return send(res, e.status || 500, { error: e.message });
  }
}
