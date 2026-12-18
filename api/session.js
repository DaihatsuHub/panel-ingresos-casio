import { send, isAuthed, passwordOk, newSessionCookie, cookie } from '../lib/http.js';

export default async function handler(req, res) {
  try {
    if (req.method === 'GET') return send(res, 200, { authed: isAuthed(req) });
    if (req.method === 'DELETE') {
      res.setHeader('Set-Cookie', cookie('sid', '', 0));
      return send(res, 200, { ok: true });
    }
    if (req.method === 'POST') {
      const body = req.body && typeof req.body === 'object' ? req.body : {};
      if (passwordOk(body.password)) {
        res.setHeader('Set-Cookie', newSessionCookie());
        return send(res, 200, { ok: true });
      }
      await new Promise((r) => setTimeout(r, 600)); // frena intentos repetidos
      return send(res, 401, { error: 'Contraseña incorrecta' });
    }
    return send(res, 405, { error: 'Método no permitido' });
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}
