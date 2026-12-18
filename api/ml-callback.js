import { redirect, isAuthed, parseCookies, cookie } from '../lib/http.js';
import { exchangeCode } from '../lib/ml.js';

const back = (res, params) => redirect(res, `/?${new URLSearchParams(params).toString()}`);

export default async function handler(req, res) {
  const clear = [cookie('ml_state', '', 0), cookie('ml_cv', '', 0)];
  try {
    if (!isAuthed(req)) return redirect(res, '/');
    const { code, state, error, error_description: desc } = req.query || {};
    const c = parseCookies(req);
    res.setHeader('Set-Cookie', clear);

    if (error) return back(res, { ml_error: desc || error });
    if (!code || !state || !c.ml_state || state !== c.ml_state) {
      return back(res, { ml_error: 'La respuesta de Mercado Libre no coincide con tu pedido. Probá conectar de nuevo.' });
    }
    await exchangeCode({ code, redirectUri: process.env.ML_REDIRECT_URI, verifier: c.ml_cv });
    return back(res, { conectado: '1' });
  } catch (e) {
    return back(res, { ml_error: e.message });
  }
}
