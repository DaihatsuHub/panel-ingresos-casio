import crypto from 'node:crypto';

export function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

export function redirect(res, location) {
  res.statusCode = 302;
  res.setHeader('Location', location);
  res.setHeader('Cache-Control', 'no-store');
  res.end();
}

export function parseCookies(req) {
  const out = {};
  String(req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

const secure = () => (process.env.VERCEL || process.env.NODE_ENV === 'production' ? '; Secure' : '');

export function cookie(name, value, maxAgeSeconds) {
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure()}`;
}

function secret() {
  const s = process.env.SESSION_SECRET || '';
  if (s.length < 16) throw new Error('Falta configurar SESSION_SECRET (mínimo 16 caracteres).');
  return s;
}

const sign = (v) => crypto.createHmac('sha256', secret()).update(v).digest('base64url');

export function passwordOk(candidate) {
  const real = process.env.PANEL_PASSWORD || '';
  if (real.length < 6) throw new Error('Falta configurar PANEL_PASSWORD (mínimo 6 caracteres).');
  const a = crypto.createHash('sha256').update(String(candidate || '')).digest();
  const b = crypto.createHash('sha256').update(real).digest();
  return crypto.timingSafeEqual(a, b);
}

export function newSessionCookie() {
  const exp = String(Date.now() + 7 * 24 * 3600 * 1000);
  return cookie('sid', `${exp}.${sign(exp)}`, 7 * 24 * 3600);
}

export function isAuthed(req) {
  const raw = parseCookies(req).sid;
  if (!raw) return false;
  const [exp, sig] = raw.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const good = sign(exp);
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}

// Devuelve true si hay sesión; si no, responde 401 y devuelve false.
export function requireAuth(req, res) {
  try {
    if (isAuthed(req)) return true;
    send(res, 401, { error: 'No autorizado' });
  } catch (e) {
    send(res, 500, { error: e.message });
  }
  return false;
}

export function pkcePair() {
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export const randomState = () => crypto.randomBytes(16).toString('hex');
