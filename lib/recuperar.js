// Recuperar precios de una promoción que ya terminó.
// Fuentes, de más a menos confiable:
// 1) Mercado Libre: la campaña terminada y sus publicaciones (si Mercado Libre todavía las informa).
// 2) Las fotos que guardó el panel en su última actualización (Panel principal, Márgenes, Ingreso Casio).
// 3) Lo que se cobró en las ventas hechas mientras la promoción estaba vigente.
import { paneles } from './store.js';
import { ml, validTokens } from './ml.js';
import { pool } from './margenes.js';
import { loadData as datosMargenes } from './margenes.js';
import { loadData as datosCasio } from './sync.js';
import { DIAS, ultimosDias } from './panel.js';

const K = 'panel:';
const num = (x) => (x != null && x !== '' && isFinite(Number(x)) ? Number(x) : null);
const clave = (k) => (String(k).includes(':') ? String(k) : `${k}:`);
const enc = encodeURIComponent;
const skuTxt = (s) => (Array.isArray(s) ? s.filter(Boolean).join(', ') : s || '');

export async function guardado() {
  const pubs = new Map();
  const pub = (k, n, sku) => {
    const c = clave(k);
    let p = pubs.get(c);
    if (!p) pubs.set(c, (p = { k: c, id: c.split(':')[0], n: n || '', sku: skuTxt(sku), fotos: [], ventas: [] }));
    if (!p.n && n) p.n = n; if (!p.sku && sku) p.sku = skuTxt(sku);
    return p;
  };
  const fuentes = [];

  const meta = await paneles.get(`${K}meta`);
  if (meta?.tandas) {
    const filas = (await paneles.mget(Array.from({ length: meta.tandas }, (_, i) => `${K}f:${meta.corrida}:${i}`))).flat().filter(Boolean);
    for (const f of filas) if (num(f.p)) pub(f.k, f.n, f.sku).fotos.push({ f: 'Panel principal', at: meta.actualizado, p: num(f.p), l: num(f.pl) });
    fuentes.push({ nombre: 'Panel principal', at: meta.actualizado, n: filas.length });
  }
  const mg = await datosMargenes();
  for (const r of mg.rows) if (num(r.precio)) pub(r.key, r.nombre, r.sku).fotos.push({ f: 'Márgenes', at: mg.updatedAt, p: num(r.precio), l: num(r.precioLista) });
  if (mg.updatedAt) fuentes.push({ nombre: 'Márgenes', at: mg.updatedAt, n: mg.rows.length });
  const ca = await datosCasio();
  for (const r of ca.rows) {
    const at = (ca.skuAt && ca.skuAt[String(r.sku || '').trim().toUpperCase()]) || ca.updatedAt;
    if (num(r.precio)) pub(r.key, r.nombre, r.sku).fotos.push({ f: 'Ingreso Casio', at, p: num(r.precio), l: num(r.precioLista) });
  }
  if (ca.updatedAt) fuentes.push({ nombre: 'Ingreso Casio', at: ca.updatedAt, n: ca.rows.length });

  // Ventas guardadas día por día: [orden, fecha, publicación, cantidad, precio unitario]
  const dias = ultimosDias(DIAS + 3);
  const lineas = await paneles.mget(dias.map((f) => `${K}v:${f}`));
  let nv = 0;
  for (const l of lineas) for (const x of l || []) {
    if (!num(x[4])) continue;
    pub(x[2]).ventas.push([x[1], x[3], num(x[4])]); nv++;
  }
  fuentes.push({ nombre: 'Ventas guardadas', at: null, n: nv, desde: dias[dias.length - 1] });
  return { pubs: [...pubs.values()], fuentes, ahora: new Date().toISOString() };
}

// Campañas del vendedor, también las terminadas.
export async function campanias() {
  const tokens = await validTokens();
  const d = await ml(`/seller-promotions/users/${tokens.user_id}?app_version=v2`, tokens, 2);
  const arr = Array.isArray(d) ? d : d?.results || [];
  return arr.map((p) => ({ id: String(p.id || ''), tipo: p.type || '', nombre: p.name || p.type || '', estado: p.status || '', desde: p.start_date || null, hasta: p.finish_date || p.deadline_date || null }))
    .filter((p) => p.id);
}

// Publicaciones de una campaña con su precio. pagina: el "searchAfter" que devolvió la anterior.
export async function itemsCampania(promoId, tipo, pagina) {
  const tokens = await validTokens();
  const out = [], errores = [];
  for (const estado of pagina?.estado ? [pagina.estado] : ['finished', 'started', '']) {
    let after = pagina?.after || null;
    try {
      const q = `/seller-promotions/promotions/${enc(promoId)}/items?promotion_type=${enc(tipo)}&app_version=v2&limit=50${estado ? `&status=${estado}` : ''}${after ? `&search_after=${enc(after)}` : ''}`;
      const d = await ml(q, tokens, 2);
      const arr = Array.isArray(d) ? d : d?.results || [];
      for (const x of arr) out.push({ id: String(x.id), precio: num(x.price) ?? num(x.deal_price), lista: num(x.original_price), estado: x.status || estado });
      after = d?.paging?.searchAfter || d?.paging?.search_after || null;
      if (arr.length) return { items: out, sigue: after && after !== pagina?.after ? { estado, after } : null };
    } catch (e) { if (e.status === 401) throw e; errores.push(e.message); }
    if (pagina?.estado) break;
  }
  return { items: out, sigue: null, error: out.length ? null : errores[0] || null };
}

// Promociones terminadas de cada publicación, según Mercado Libre.
export async function terminadasDe(ids) {
  const tokens = await validTokens();
  const out = {};
  await pool(ids, 4, async (id) => {
    try {
      const d = await ml(`/seller-promotions/items/${id}?app_version=v2`, tokens, 2);
      const arr = Array.isArray(d) ? d : d?.results || [];
      out[id] = arr.filter((p) => p && num(p.price) && p.status !== 'candidate')
        .map((p) => ({ nombre: p.name || p.type, tipo: p.type, estado: p.status, precio: num(p.price), lista: num(p.original_price), hasta: p.finish_date || null }));
    } catch (e) { if (e.status === 401) throw e; out[id] = null; }
  });
  return out;
}
