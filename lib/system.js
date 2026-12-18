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
    });
  });
  return { rows, errors };
}

export async function saveSystem(rows, fileName) {
  const prev = await store.get('sys:meta');
  const id = Date.now().toString(36);
  const parts = Math.ceil(rows.length / PER_KEY);
  for (let i = 0; i < parts; i++) await store.set(`sys:${id}:${i}`, rows.slice(i * PER_KEY, (i + 1) * PER_KEY));
  const meta = { id, parts, count: rows.length, fileName: String(fileName || '').slice(0, 120), uploadedAt: new Date().toISOString() };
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
