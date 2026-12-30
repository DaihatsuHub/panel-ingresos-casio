// Archivo del sistema (ingresos, stock y costo por modelo) y ajustes de cálculo.
// Se guardan en el servidor para que todos los que entran al panel vean lo mismo.
import * as store from './store.js';

const PER_KEY = 1500;
export const MAX_ROWS = 40000;
const DEFAULTS = { tc: 1450, iva: 21, iibb: 5, min: 15 };

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s + 'T00:00:00Z'));
const numOrNull = (x) => (x === null || x === undefined || x === '' ? null : (Number.isFinite(Number(x)) ? Number(x) : NaN));

// Valida y limpia las filas que manda el panel. Devuelve { rows, errors }.
export function cleanRows(input) {
  if (!Array.isArray(input)) return { rows: [], errors: ['Faltan las filas del archivo.'] };
  if (input.length > MAX_ROWS) return { rows: [], errors: [`El archivo tiene más de ${MAX_ROWS} filas.`] };
  const rows = [], errors = [], seen = new Set();
  input.forEach((r, i) => {
    const sku = String(r?.sku ?? '').trim();
    if (!sku || sku.length > 80) { errors.push(`Fila ${i + 1}: SKU vacío o demasiado largo.`); return; }
    const k = sku.toUpperCase();
    if (seen.has(k)) { errors.push(`Fila ${i + 1}: el SKU ${sku} está repetido.`); return; }
    const stock = numOrNull(r.stock), ingreso = numOrNull(r.ingreso), costo = numOrNull(r.costo);
    if ([stock, ingreso, costo].some((x) => Number.isNaN(x))) { errors.push(`Fila ${i + 1} (${sku}): hay un número inválido.`); return; }
    const fecha = r.fecha == null || r.fecha === '' ? null : String(r.fecha);
    if (fecha !== null && !isDate(fecha)) { errors.push(`Fila ${i + 1} (${sku}): fecha inválida.`); return; }
    seen.add(k);
    rows.push({
      sku, nombre: String(r.nombre ?? '').trim().slice(0, 200), fecha,
      stock: stock == null ? null : Math.round(stock), ingreso: ingreso == null ? null : Math.round(ingreso),
      costo: costo == null ? null : Math.round(costo * 100) / 100,
      // venta de cada uno de los últimos 6 meses (columnas C a H del Excel del sistema)
      ...(Array.isArray(r.ventas) ? { ventas: r.ventas.slice(0, 6).map((v) => { const n = numOrNull(v); return n == null || Number.isNaN(n) ? null : Math.round(n); }) } : {}),
    });
  });
  return { rows, errors };
}

export async function saveSystem(rows, fileName, meses) {
  const prev = await store.get('sys:meta');
  const id = Date.now().toString(36);
  const parts = Math.ceil(rows.length / PER_KEY);
  for (let i = 0; i < parts; i++) await store.set(`sys:${id}:${i}`, rows.slice(i * PER_KEY, (i + 1) * PER_KEY));
  const meta = { id, parts, count: rows.length, fileName: String(fileName || '').slice(0, 120), uploadedAt: new Date().toISOString(),
    ...(Array.isArray(meses) && meses.length ? { meses: meses.slice(0, 6).map((x) => String(x ?? '').trim().slice(0, 30)) } : {}) };
  await store.set('sys:meta', meta);
  if (prev) for (let i = 0; i < prev.parts; i++) await store.del(`sys:${prev.id}:${i}`);
  return meta;
}

export async function loadSystem() {
  const meta = await store.get('sys:meta');
  if (!meta) return { rows: [], meta: null };
  const parts = await Promise.all(Array.from({ length: meta.parts }, (_, i) => store.get(`sys:${meta.id}:${i}`)));
  return { rows: parts.flat().filter(Boolean), meta };
}

/* ---------- Pedidos al proveedor de Casio ---------- */
// pedido = { proveedor: { fileName, uploadedAt, rows: [[sku, stock, nombre]] }, cantidades: { SKU: n }, updatedAt }
const PEDIDO = 'pedido';
export async function loadPedido() { return (await store.get(PEDIDO)) || { proveedor: null, cantidades: {} }; }
export async function saveProveedor(input, fileName) {
  if (!Array.isArray(input) || !input.length) throw Object.assign(new Error('El archivo del proveedor no tiene filas.'), { status: 400 });
  if (input.length > 20000) throw Object.assign(new Error('El archivo del proveedor tiene demasiadas filas.'), { status: 400 });
  const rows = [], seen = new Map();
  for (const r of input) {
    const sku = String(r?.[0] ?? '').trim().slice(0, 80);
    if (!sku) continue;
    const st = Number(r[1]), stock = Number.isFinite(st) ? Math.round(st) : null, nombre = String(r[2] ?? '').trim().slice(0, 120);
    const k = sku.toUpperCase().replace(/\s+/g, '');
    if (seen.has(k)) { const x = seen.get(k); if (stock != null) x[1] = (x[1] || 0) + stock; continue; }
    const fila = [sku, stock, nombre]; seen.set(k, fila); rows.push(fila);
  }
  const p = await loadPedido();
  p.proveedor = { fileName: String(fileName || '').slice(0, 120), uploadedAt: new Date().toISOString(), rows };
  p.updatedAt = new Date().toISOString();
  await store.set(PEDIDO, p);
  return p;
}
export async function saveCantidades(cambios, vaciar) {
  const p = await loadPedido();
  if (vaciar) p.cantidades = {};
  for (const [k, v] of Object.entries(cambios || {}).slice(0, 5000)) {
    const sku = String(k).trim().slice(0, 80), n = Math.round(Number(v));
    if (!sku) continue;
    if (Number.isFinite(n) && n > 0) p.cantidades[sku] = Math.min(n, 1e6); else delete p.cantidades[sku];
  }
  p.updatedAt = new Date().toISOString();
  await store.set(PEDIDO, p);
  return p;
}

export async function getSettings() {
  return { ...DEFAULTS, ...((await store.get('settings')) || {}) };
}

export async function saveSettings(input) {
  const cur = await getSettings();
  const out = { ...cur };
  const lim = { tc: [1, 1e7], iva: [0, 90], iibb: [0, 90], min: [0, 90] };
  for (const k of Object.keys(lim)) {
    if (input?.[k] === undefined) continue;
    const v = Number(input[k]);
    if (!Number.isFinite(v) || v < lim[k][0] || v > lim[k][1]) throw Object.assign(new Error(`Valor inválido para ${k}.`), { status: 400 });
    out[k] = v;
  }
  out.updatedAt = new Date().toISOString();
  await store.set('settings', out);
  return out;
}
