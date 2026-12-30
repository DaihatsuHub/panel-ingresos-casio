import { send, requireAuth } from '../lib/http.js';
import { cleanRows, saveSystem, loadSystem, loadPedido, saveProveedor, saveCantidades } from '../lib/system.js';

// POST { fileName, rows: [{ sku, nombre, fecha: 'AAAA-MM-DD', stock, ingreso, costo, ventas: [6] }], meses: [6 títulos] }
// Reemplaza el archivo del sistema guardado.
// Pedidos al proveedor:
//   GET ?pedido=1                                   -> { pedido, sistema: { rows, meta } }
//   POST { accion: 'proveedor', fileName, rows }    -> guarda el Excel del proveedor ([[sku, stock, nombre]])
//   POST { accion: 'cantidades', cambios, vaciar }  -> guarda las cantidades pedidas ({ SKU: n }; 0 = borrar)
export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  try {
    if (req.method === 'GET' && req.query?.pedido) {
      const [pedido, sistema] = await Promise.all([loadPedido(), loadSystem()]);
      return send(res, 200, { pedido, sistema });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (b.accion === 'proveedor') return send(res, 200, { ok: true, pedido: await saveProveedor(b.rows, b.fileName) });
    if (b.accion === 'cantidades') return send(res, 200, { ok: true, pedido: await saveCantidades(b.cambios, b.vaciar === true) });
    const { rows, errors } = cleanRows(b.rows);
    if (errors.length) return send(res, 400, { error: errors.slice(0, 5).join(' ') + (errors.length > 5 ? ` (y ${errors.length - 5} errores más)` : '') });
    if (!rows.length) return send(res, 400, { error: 'El archivo no tiene filas.' });
    const meta = await saveSystem(rows, b.fileName, b.meses);
    return send(res, 200, { ok: true, meta });
  } catch (e) {
    return send(res, e.status || 500, { error: e.message });
  }
}
