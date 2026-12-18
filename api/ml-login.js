import { redirect, send, isAuthed, cookie, pkcePair, randomState } from '../lib/http.js';
import { AUTH } from '../lib/ml.js';

export default function handler(req, res) {
  try {
    if (!isAuthed(req)) return redirect(res, '/');
    const clientId = process.env.ML_CLIENT_ID, redirectUri = process.env.ML_REDIRECT_URI;
    if (!clientId || !redirectUri) return send(res, 500, { error: 'Faltan ML_CLIENT_ID y ML_REDIRECT_URI en la configuración.' });

    const state = randomState();
    const q = new URLSearchParams({ response_type: 'code', client_id: clientId, redirect_uri: redirectUri, state });
    const cookies = [cookie('ml_state', state, 600)];
    if (process.env.ML_USE_PKCE !== 'false') {
      const { verifier, challenge } = pkcePair();
      q.set('code_challenge', challenge);
      q.set('code_challenge_method', 'S256');
      cookies.push(cookie('ml_cv', verifier, 600));
    }
    res.setHeader('Set-Cookie', cookies);
    return redirect(res, `${AUTH}/authorization?${q.toString()}`);
  } catch (e) {
    return send(res, 500, { error: e.message });
  }
}
