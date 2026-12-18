import { send, requireAuth } from '../lib/http.js';
import { cleanRows, saveSystem } from '../lib/system.js';

// POST { fileName, rows: [{ sku, nombre, fecha: 'AAAA-MM-DD', stock, ingreso, costo }] }
// Reemplaza el archivo del sistema guardado.
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
  try {
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    const { rows, errors } = cleanRows(b.rows);
    if (errors.length) return send(res, 400, { error: errors.slice(0, 5).join(' ') + (errors.length > 5 ? ` (y ${errors.length - 5} errores más)` : '') });
    if (!rows.length) return send(res, 400, { error: 'El archivo no tiene filas.' });
    const meta = await saveSystem(rows, b.fileName);
    return send(res, 200, { ok: true, meta });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}
