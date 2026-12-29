// Cálculos del panel principal. Sin acceso a la página ni a la red, para poder probarlos (dev/test-panel.mjs).
export const norm = (x) => String(x ?? '').trim().toUpperCase();
const DIA = 864e5;

// Misma cuenta que el panel de márgenes. Las comisiones de Mercado Libre incluyen IVA: se costean sin IVA.
export function resto(op, precio, cfg) {
  if (!(precio > 0) || op.cv == null) return null;
  const k = 1 + cfg.iva / 100, neto = precio / k;
  return neto - (neto * cfg.iibb) / 100 - (precio * op.cv + (op.cf || 0)) / k - (precio * (op.cc || 0)) / k - (op.env || 0);
}

// Une publicaciones, ventas y sistema, y agrupa por SKU. Deja afuera Casio.
export function armar(d) {
  const casioIds = new Set(d.casio || []), casioSkus = new Set(d.casioSkus || []);
  const sis = new Map();
  for (const [sku, nombre, stock, costo, fecha] of d.sistema?.filas || []) sis.set(norm(sku), { sku, nombre, stock, costo, fecha });

  const skus = new Map(), porClave = new Map(), porItem = new Map();
  const grupo = (k, sku) => { if (!skus.has(k)) { const s = sis.get(k); skus.set(k, { k, sku, nombre: s?.nombre || '', sis: s || null, ops: [], dias: new Array(31).fill(0), fact: new Array(31).fill(0), desde: 0 }); } return skus.get(k); };
  const agregar = (f) => {
    const cand = f.sku.map(norm), enSis = cand.findIndex((x) => sis.has(x)), i = enSis < 0 ? 0 : enSis;
    if (cand.some((x) => casioSkus.has(x))) return;
    const k = cand[i] || `sin-sku:${f.id}`, g = grupo(k, f.sku[i] || '');
    const pa = d.pausadas?.[f.id];
    const op = { ...f, estado: pa ? 'pausada' : f.e === 'otra' ? 'otra' : 'activa', motivo: pa?.m, pausadaDesde: pa?.t || null, dias: new Array(31).fill(0), fact: new Array(31).fill(0), g };
    if (!g.nombre) g.nombre = f.n;
    g.ops.push(op); porClave.set(f.k, op);
    if (!porItem.has(f.id)) porItem.set(f.id, op);
  };
  (d.filas || []).forEach(agregar);

  // Una publicación de catálogo sincronizada con una tradicional va dentro de esa opción: sus ventas se suman ahí.
  for (const g of skus.values()) for (const o of [...g.ops]) {
    if (!o.cat) continue;
    const orig = (o.rel || []).map((k) => porClave.get(k)).find((x) => x && !x.cat);
    if (!orig) continue;
    g.ops.splice(g.ops.indexOf(o), 1);
    (orig.cats = orig.cats || []).push(o);
    porClave.set(o.k, orig);
    if (porItem.get(o.id) === o) porItem.set(o.id, orig);
  }
  for (const [k, g] of skus) if (!g.ops.length) skus.delete(k);

  // Panel CASIO: dos publicaciones del mismo SKU con la misma opción de pago (no sincronizadas) van en una línea.
  // Se muestra la principal (activa, después la de menor número) y las otras quedan en "dups".
  if (d.modo === 'casio') for (const g of skus.values()) {
    const por = new Map();
    for (const o of g.ops) { const k = `${o.cu}|${o.v || ''}`; por.set(k, [...(por.get(k) || []), o]); }
    for (const l of por.values()) {
      if (l.length < 2) continue;
      l.sort((a, b) => (a.estado === 'activa' ? 0 : 1) - (b.estado === 'activa' ? 0 : 1) || String(a.id).localeCompare(String(b.id)));
      const [p, ...resto] = l;
      p.dups = resto;
      for (const o of resto) {
        g.ops.splice(g.ops.indexOf(o), 1);
        for (const [c, x] of porClave) if (x === o) porClave.set(c, p);
        for (const [c, x] of porItem) if (x === o) porItem.set(c, p);
      }
    }
  }

  const total = { dias: new Array(31).fill(0), fact: new Array(31).fill(0) };
  const dueño = (clave) => porClave.get(clave) || porItem.get(clave.split(':')[0]);
  const casioFila = new Set((d.filas || []).filter((f) => f.sku.some((x) => casioSkus.has(norm(x)))).map((f) => f.id));
  const ajena = (clave) => { const id = clave.split(':')[0]; return casioIds.has(id) || casioFila.has(id); };
  for (const [clave, dia, u, p] of [...(d.ventas || []), ...(d.ventasHoy || [])]) {
    if (dia > 30 || ajena(clave)) continue;
    total.dias[dia] += u; total.fact[dia] += p;
    const op = dueño(clave); if (!op) continue;
    op.dias[dia] += u; op.fact[dia] += p; op.g.dias[dia] += u; op.g.fact[dia] += p;
  }
  for (const m of [d.desde || {}, d.desdeHoy || {}]) for (const c in m) { const op = dueño(c); if (op) op.g.desde += m[c]; }

  for (const g of skus.values()) {
    g.ops.sort((a, b) => orden(a.cu) - orden(b.cu) || (a.p || 0) - (b.p || 0));
    g.u30 = suma(g.dias, 0, 29); g.f30 = suma(g.fact, 0, 29);
    for (const o of g.ops) { o.u30 = suma(o.dias, 0, 29); o.f30 = suma(o.fact, 0, 29); }
    g.stock = g.sis ? g.sis.stock : null;
    g.stockHoy = g.sis ? Math.max(0, g.sis.stock - g.desde) : null; // stock del Excel menos lo vendido después de cargarlo
    g.activas = g.ops.filter((o) => o.estado === 'activa').length;
    g.diasStock = g.stockHoy != null && g.u30 > 0 ? g.stockHoy / (g.u30 / 30) : null;
  }
  return { skus: [...skus.values()], total, sis };
}
const ORDEN = { 0: 0, 3: 1, 6: 2, 9: 3, 12: 4, '3-12': 5 };
const orden = (c) => ORDEN[c] ?? 9;
export const suma = (a, i, j) => { let t = 0; for (let n = i; n <= j; n++) t += a[n] || 0; return t; };

/* ---------- Márgenes (dependen del tipo de cambio, IVA e ingresos brutos) ---------- */
export function margenes(m, cfg) {
  for (const g of m.skus) {
    const costo = g.sis?.costo > 0 ? g.sis.costo * cfg.tc : null;
    g.costo = costo; let gan = 0, cos = 0;
    for (const o of g.ops) {
      const r = costo != null ? resto(o, o.p, cfg) : null;
      o.ganancia = r == null ? null : r - costo;
      o.margen = r == null ? null : r / costo - 1;
      o.sinEnvio = o.margen != null && o.env == null;
      if (r != null && o.u30 > 0) { gan += r * o.u30; cos += costo * o.u30; }
    }
    g.margen = cos > 0 ? gan / cos - 1 : null; // ponderado por las unidades de 30 días
  }
}

/* ---------- Secciones ---------- */
// Venta perdida por día: lo que vendía la opción mientras estuvo publicada, a su precio.
function perdidaPorDia(ops) {
  return ops.reduce((t, o) => {
    if (!o.u30 || !(o.p > 0)) return t;
    const ultima = o.dias.findIndex((x) => x > 0); // hace cuántos días vendió por última vez
    return t + (o.u30 / Math.max(14, 30 - ultima)) * o.p;
  }, 0);
}
export function pausadas(m, cfg, ignorados) {
  const lista = [], ign = [];
  for (const g of m.skus) {
    const ops = g.ops.filter((o) => o.estado === 'pausada');
    if (!ops.length || !(g.stockHoy > 0)) continue;
    const x = { g, ops, urgente: g.activas === 0, perdida: perdidaPorDia(ops), ig: ignorados?.[g.k] };
    if (x.ig && !x.ig.volvio) { ign.push(x); continue; }
    if (g.stockHoy >= cfg.minStock) lista.push(x);
  }
  lista.sort((a, b) => b.urgente - a.urgente || b.perdida - a.perdida || b.g.stockHoy - a.g.stockHoy);
  return { lista, ign };
}

// SKU del Excel sin ninguna publicación activa ni pausada (panel CASIO)
export function sinPublicar(m) {
  const pub = new Set(m.skus.filter((g) => g.ops.some((o) => o.estado === 'activa' || o.estado === 'pausada')).map((g) => g.k));
  return [...m.sis.entries()].filter(([k]) => !pub.has(k)).map(([k, s]) => ({ k, ...s }))
    .sort((a, b) => (b.stock || 0) - (a.stock || 0) || String(b.fecha || '').localeCompare(String(a.fecha || '')) || a.k.localeCompare(b.k));
}
export const vendidosHoy = (m) => m.skus.filter((g) => g.dias[0] > 0).sort((a, b) => b.dias[0] - a.dias[0] || b.fact[0] - a.fact[0]);
export const porAgotarse = (m, cfg) => m.skus.filter((g) => g.u30 >= cfg.minVentas && g.diasStock != null && g.diasStock < cfg.diasStock).sort((a, b) => a.diasStock - b.diasStock || b.u30 - a.u30);
export const masVendidos = (m) => m.skus.filter((g) => g.u30 > 0).sort((a, b) => b.u30 - a.u30 || b.f30 - a.f30);

// Últimos 7 días completos contra los 7 anteriores, comparado con la variación del total sin Casio.
export function bajas(m, cfg) {
  const t1 = suma(m.total.dias, 1, 7), t0 = suma(m.total.dias, 8, 14), vt = t0 > 0 ? t1 / t0 - 1 : null;
  const lista = [];
  for (const g of m.skus) {
    const s1 = suma(g.dias, 1, 7), s0 = suma(g.dias, 8, 14);
    if (!g.activas || s0 < cfg.minSemana || s1 >= s0) continue;
    if (m.sis.size && !(g.stockHoy > 0)) continue; // sin stock en tu sistema: la baja se explica sola
    const esperadas = vt == null ? null : s0 * (1 + vt);
    const p1 = s1 ? suma(g.fact, 1, 7) / s1 : null, p0 = suma(g.fact, 8, 14) / s0;
    lista.push({ g, s1, s0, variacion: s1 / s0 - 1, esperadas, desvio: esperadas > 0 ? s1 / esperadas - 1 : null, precio: p1 ? p1 / p0 - 1 : null });
  }
  lista.sort((a, b) => a.variacion - b.variacion || b.s0 - a.s0);
  return { lista, t1, t0, vt };
}

export function margenBajo(m, cfg) {
  const l = [];
  for (const g of m.skus) for (const o of g.ops) if (o.estado === 'activa' && o.margen != null && o.margen < cfg.margenMin / 100) l.push(o);
  return l.sort((a, b) => a.margen - b.margen);
}

/* ---------- Excel del sistema ---------- */
const limpio = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
export function numero(x) {
  if (typeof x === 'number') return x;
  let s = String(x ?? '').replace(/U\$S|USD|US|[$\s\u00a0]/gi, '');
  const c = s.includes(','), p = s.includes('.');
  if (c && p) s = s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  else if (c) s = s.replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  return /^-?\d+(\.\d+)?$/.test(s) ? parseFloat(s) : NaN;
}
const PISTAS = {
  sku: [/^sku/, /sku/, /^cod(igo)?\b/, /articulo|referencia/, /^id$/],
  stock: [/^stock( (actual|real|disponible|total))?$/, /stock|existencia|disponible/, /^cant/],
  costo: [/^costo\s*2$/, /costo.*(usd|u\$s|dolar)/, /(usd|u\$s|dolar).*costo/, /costo|cost/],
  nombre: [/nombre|descripcion|producto|titulo|detalle/],
};
// Formato actual del Excel del sistema: SKU en A, stock en J, último ingreso en M, cantidad que entró en N, costo USD en R.
export const FIJO = { sku: 0, stock: 9, fecha: 12, ingreso: 13, costo: 17 };
const esFecha = (v) => (typeof v === 'number' ? v > 20000 && v < 80000 : /^\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}/.test(String(v ?? '').trim()));
// Devuelve la fila de títulos si el archivo tiene ese formato (-1 si no hay títulos) o null si no tiene ese formato.
export function formatoFijo(hoja) {
  let primera = -1, buenas = 0, llenas = 0;
  for (let i = 0; i < Math.min(hoja.length, 60); i++) {
    const f = hoja[i] || [];
    if (!f.some((x) => String(x ?? '').trim())) continue;
    const ok = String(f[FIJO.sku] ?? '').trim() && !isNaN(numero(f[FIJO.stock])) && String(f[FIJO.stock] ?? '').trim() !== '' &&
      !isNaN(numero(f[FIJO.costo])) && (String(f[FIJO.fecha] ?? '').trim() === '' || esFecha(f[FIJO.fecha]));
    if (ok) { if (primera < 0) primera = i; buenas++; }
    if (primera >= 0) llenas++;
  }
  return primera >= 0 && buenas >= Math.min(3, llenas) && buenas >= llenas * 0.6 ? primera - 1 : null;
}
// Busca la fila de títulos (puede haber renglones antes) y propone qué columna es cada dato.
export function detectar(hoja) {
  const fila = formatoFijo(hoja);
  if (fila != null) {
    const cab = (hoja[fila] || []).map(limpio), n = fila >= 0 ? cab.findIndex((x, j) => ![0, 9, 12, 13, 17].includes(j) && x && x.length < 40 && PISTAS.nombre[0].test(x)) : -1;
    return { fila, col: { sku: FIJO.sku, stock: FIJO.stock, costo: FIJO.costo, nombre: n }, puntos: 9, fijo: true };
  }
  let mejor = null;
  for (let i = 0; i < Math.min(hoja.length, 20); i++) {
    const cab = (hoja[i] || []).map(limpio), col = {}, usadas = new Set();
    for (const campo of Object.keys(PISTAS)) {
      col[campo] = -1;
      for (const re of PISTAS[campo]) { const j = cab.findIndex((x, n) => x && x.length < 40 && !usadas.has(n) && re.test(x)); if (j >= 0) { col[campo] = j; usadas.add(j); break; } }
    }
    const puntos = (col.sku >= 0) * 2 + (col.stock >= 0) * 2 + (col.costo >= 0) * 2 + (col.nombre >= 0);
    if (puntos >= 3 && (!mejor || puntos > mejor.puntos)) mejor = { fila: i, col, puntos };
  }
  if (mejor) return mejor;
  const i = Math.max(0, hoja.findIndex((f) => (f || []).filter((x) => String(x ?? '').trim()).length >= 2));
  return { fila: i, col: { sku: -1, stock: -1, costo: -1, nombre: -1 }, puntos: 0 };
}
export function extraer(hoja, fila, col) {
  const m = new Map(); let repetidos = 0, omitidas = 0, sinCosto = 0;
  for (const f of hoja.slice(Math.max(fila + 1, 0))) {
    const sku = String(f?.[col.sku] ?? '').trim(), st = numero(f?.[col.stock]), co = numero(f?.[col.costo]);
    if (!sku || (isNaN(st) && isNaN(co))) { if ((f || []).some((x) => String(x ?? '').trim())) omitidas++; continue; }
    const k = norm(sku), x = m.get(k);
    if (x) { repetidos++; x[2] += isNaN(st) ? 0 : st; if (x[3] == null && co > 0) x[3] = co; }
    else m.set(k, [sku, col.nombre >= 0 ? String(f[col.nombre] ?? '').trim() : '', isNaN(st) ? 0 : st, co > 0 ? co : null]);
  }
  const filas = [...m.values()]; for (const f of filas) if (f[3] == null) sinCosto++;
  return { filas, repetidos, omitidas, sinCosto };
}
export const diasDesde = (iso, ahora = Date.now()) => (iso ? (ahora - Date.parse(iso)) / DIA : null);
