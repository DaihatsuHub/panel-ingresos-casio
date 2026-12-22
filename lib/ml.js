// Acceso a la API de Mercado Libre: tokens, renovación y llamadas con reintentos.
import * as store from './store.js';

export const API = process.env.ML_API_BASE || 'https://api.mercadolibre.com';
export const AUTH = process.env.ML_AUTH_BASE || 'https://auth.mercadolibre.com.ar';
const TOKENS = 'ml:tokens';

export class MlError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

function creds() {
  const id = process.env.ML_CLIENT_ID, secret = process.env.ML_CLIENT_SECRET;
  if (!id || !secret) throw new MlError('Faltan ML_CLIENT_ID y ML_CLIENT_SECRET en la configuración.', 500);
  return { id, secret };
}

async function tokenRequest(params) {
  const r = await fetch(`${API}/oauth/token`, {
    method: 'POST',
    headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams(params).toString(),
  });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) {
    throw new MlError(`Mercado Libre rechazó la autorización (${r.status}): ${body.message || body.error || 'sin detalle'}`, r.status === 400 ? 401 : r.status);
  }
  return body;
}

async function saveTokens(t, previous) {
  const tokens = {
    access_token: t.access_token,
    refresh_token: t.refresh_token || previous?.refresh_token,
    expires_at: Date.now() + (Number(t.expires_in) || 10800) * 1000,
    user_id: t.user_id ?? previous?.user_id,
    scope: t.scope || previous?.scope || '',
  };
  await store.set(TOKENS, tokens);
  return tokens;
}

export async function exchangeCode({ code, redirectUri, verifier }) {
  const { id, secret } = creds();
  const params = { grant_type: 'authorization_code', client_id: id, client_secret: secret, code, redirect_uri: redirectUri };
  if (verifier) params.code_verifier = verifier;
  return saveTokens(await tokenRequest(params), null);
}

async function refresh(tokens) {
  const { id, secret } = creds();
  let t;
  try { t = await tokenRequest({ grant_type: 'refresh_token', client_id: id, client_secret: secret, refresh_token: tokens.refresh_token }); }
  catch (e) {
    // 400: Mercado Libre ya no acepta esta autorización (se revocó, se cambió la contraseña o la clave de la aplicación,
    // o se usó en otro lado). Reintentar no sirve: hay que volver a autorizar la cuenta.
    if (e.status === 401) throw new MlError('La conexión con Mercado Libre se cortó y hay que volver a autorizarla. Tocá “Reconectar con Mercado Libre”.', 401);
    throw e;
  }
  return saveTokens(t, tokens); // el refresh_token es de un solo uso: se guarda el nuevo enseguida
}

export async function getTokens() {
  return store.get(TOKENS);
}

export async function validTokens() {
  let t = await store.get(TOKENS);
  if (!t) throw new MlError('Todavía no conectaste tu cuenta de Mercado Libre.', 409);
  const vencido = (x) => Date.now() > x.expires_at - 120000;
  if (!vencido(t)) return t;
  // El refresh_token sirve una sola vez: si dos pedidos lo usan juntos, la conexión se pierde.
  // Por eso renueva uno solo y los demás esperan el token nuevo.
  for (let n = 0; n < 30; n++) {
    if (await store.lock('ml:refresh-lock', 20)) {
      try {
        t = await store.get(TOKENS); // otro pedido pudo renovarlo recién
        return vencido(t) ? await refresh(t) : t;
      } finally { await store.del('ml:refresh-lock'); }
    }
    await sleep(500);
    t = await store.get(TOKENS);
    if (t && !vencido(t)) return t;
  }
  throw new MlError('No se pudo renovar la conexión con Mercado Libre. Probá de nuevo en un minuto.', 503);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function ml(path, tokens, tries = 4, extraHeaders = {}) {
  let last;
  for (let n = 0; n < tries; n++) {
    let r;
    try {
      r = await fetch(`${API}${path}`, { headers: { accept: 'application/json', authorization: `Bearer ${tokens.access_token}`, ...extraHeaders } });
    } catch (e) {
      last = new MlError(`No se pudo conectar con Mercado Libre: ${e.message}`, 502);
      await sleep(400 * 2 ** n);
      continue;
    }
    if (r.ok) return r.json();
    const body = await r.json().catch(() => ({}));
    last = new MlError(`Mercado Libre respondió ${r.status} en ${path.split('?')[0]}: ${body.message || body.error || ''}`.trim(), r.status);
    if (r.status === 429 || r.status >= 500) { await sleep(500 * 2 ** n); continue; }
    throw last;
  }
  throw last;
}

// Escritura (POST/PUT/DELETE). Solo se reintenta ante 429: reintentar otros errores podría duplicar el cambio.
export async function mlWrite(method, path, body, tokens, tries = 3) {
  let last;
  for (let n = 0; n < tries; n++) {
    let r;
    try {
      r = await fetch(`${API}${path}`, {
        method,
        headers: { accept: 'application/json', authorization: `Bearer ${tokens.access_token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch (e) { throw new MlError(`No se pudo conectar con Mercado Libre: ${e.message}`, 502); }
    if (r.ok) return r.json().catch(() => ({}));
    const b = await r.json().catch(() => ({}));
    const detalle = b.message || b.error || (Array.isArray(b.cause) && b.cause.map((c) => c.message || c.code || c).join('; ')) || '';
    last = new MlError(`${r.status} ${detalle}`.trim(), r.status);
    if (r.status === 429) { await sleep(600 * 2 ** n); continue; }
    throw last;
  }
  throw last;
}
