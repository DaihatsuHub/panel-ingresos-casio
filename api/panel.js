import { send, requireAuth } from '../lib/http.js';
import { getTokens } from '../lib/ml.js';
import { guardado, campanias, itemsCampania, terminadasDe } from '../lib/recuperar.js';
import { leer, guardarSistema, ignorar, visitas, paso, rapida, refrescarItems } from '../lib/panel.js';

// GET: datos del panel. GET ?visitas=MLA1,MLA2: visitas de esas publicaciones.
// POST { accion: 'sistema', filas, archivo } | { accion: 'ignorar' | 'reactivar', sku }
// POST { accion: 'actualizar', reiniciar } (completa, por etapas) | { accion: 'rapida' } (ventas de hoy, pausas, preguntas y reclamos)
const modo = (x) => (x === 'casio' ? 'casio' : 'principal');

export default async function handler(req, res) {
  if (!requireAuth(req, res)) return;
  try {
    if (req.method === 'GET') {
      if (req.query?.recuperar) return send(res, 200, await guardado());
      if (req.query?.visitas) return send(res, 200, await visitas(String(req.query.visitas).split(',').filter((x) => /^MLA\d+$/.test(x)).slice(0, 60)));
      const tokens = await getTokens();
      return send(res, 200, { conectado: Boolean(tokens), ...(await leer(modo(req.query?.modo))) });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'Método no permitido' });
    const b = req.body && typeof req.body === 'object' ? req.body : {};
    if (b.accion === 'sistema') return send(res, 200, await guardarSistema(b.filas, b.archivo));
    if (b.accion === 'actualizar') return send(res, 200, await paso(Number(process.env.SYNC_BUDGET_MS) || 35000, Boolean(b.reiniciar)));
    if (b.accion === 'refrescar') return send(res, 200, await refrescarItems((Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => /^MLA\d+$/.test(x)).slice(0, 20)));
    // Recuperar precios de una promoción terminada
    if (b.accion === 'campanias') return send(res, 200, { campanias: await campanias() });
    if (b.accion === 'campania') return send(res, 200, await itemsCampania(String(b.id || ''), String(b.tipo || 'DEAL'), b.pagina || null));
    if (b.accion === 'terminadas') return send(res, 200, await terminadasDe((Array.isArray(b.ids) ? b.ids : []).map(String).filter((x) => /^MLA\d+$/.test(x)).slice(0, 25)));
    if (b.accion === 'rapida') return send(res, 200, await rapida(modo(b.modo)));
    if (b.accion === 'ignorar' || b.accion === 'reactivar') return send(res, 200, { ignorados: await ignorar(b.sku, b.accion === 'ignorar', modo(b.modo)) });
    return send(res, 400, { error: 'Acción desconocida.' });
  } catch (e) {
    return send(res, e.status >= 400 && e.status < 600 ? e.status : 500, { error: e.message });
  }
}
