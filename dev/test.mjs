// Prueba de punta a punta contra un Mercado Libre simulado. Uso: npm test
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';

const env = {
  ...process.env, ML_API_BASE: 'http://localhost:4010', ML_AUTH_BASE: 'http://localhost:4010',
  ML_CLIENT_ID: '123', ML_CLIENT_SECRET: 'secreto', ML_REDIRECT_URI: 'http://localhost:3000/api/ml-callback',
  PANEL_PASSWORD: 'clave-de-prueba', SESSION_SECRET: 'x'.repeat(40), MOCK_EXPIRES: '100', // el token vence enseguida para probar la renovación
  UPSTASH_REDIS_REST_URL: '', KV_REST_API_URL: '',
};
const procs = [
  spawn('node', ['dev/mock-ml.js'], { env, stdio: 'inherit' }),
  spawn('node', ['dev/server.js'], { env, stdio: 'inherit' }),
];
const stop = () => procs.forEach((p) => p.kill());
process.on('exit', stop);
await new Promise((r) => setTimeout(r, 1200));

const BASE = 'http://localhost:3000';
const jar = {};
function eat(r) {
  for (const c of r.headers.getSetCookie?.() || []) {
    const [kv] = c.split(';'); const i = kv.indexOf('=');
    const k = kv.slice(0, i), v = kv.slice(i + 1);
    if (/Max-Age=0/i.test(c)) delete jar[k]; else jar[k] = v;
  }
}
const cookieHeader = () => Object.entries(jar).map(([k, v]) => `${k}=${v}`).join('; ');
async function call(path, opts = {}) {
  const r = await fetch(BASE + path, { redirect: 'manual', ...opts, headers: { cookie: cookieHeader(), ...(opts.body ? { 'content-type': 'application/json' } : {}), ...opts.headers } });
  eat(r);
  return r;
}
const post = async (path, b) => { const r = await call(path, { method: 'POST', body: JSON.stringify(b) }); return { status: r.status, j: await r.json() }; };
async function sync(skus) {
  let res, n = 0, restart = true;
  do {
    const r = await post('/api/sync', restart ? { restart: true, skus } : { restart: false });
    assert.equal(r.status, 200, JSON.stringify(r.j));
    res = r.j; restart = false; n++;
  } while (!res.finished && n < 100);
  assert.ok(res.finished);
  return (await (await call('/api/data')).json());
}
const mockItem = async (id) => (await fetch('http://localhost:4010/__item?id=' + id)).json();
let ok = 0;
const pass = (m) => { ok++; console.log('  ✓', m); };

const SYS = [
  { sku: 'GA-2100-1A', nombre: 'G-Shock GA-2100', fecha: '2026-12-15', stock: 14, ingreso: 10, costo: 62.5 },
  { sku: 'F-91W-1', nombre: 'F-91W', fecha: '2026-12-15', stock: 40, ingreso: 30, costo: 9.8 },
  { sku: 'A168WA-1', nombre: 'Vintage A168', fecha: '2026-12-15', stock: 6, ingreso: 6, costo: 21 },
  { sku: 'W-218H-1A', nombre: 'W-218H negro', fecha: '2026-12-15', stock: 9, ingreso: 4, costo: 8 },
  { sku: 'DB36-1A', nombre: 'Data Bank DB36 negro', fecha: '2026-12-15', stock: 7, ingreso: 4, costo: 22 },
  { sku: 'MTP-V002D-7B', nombre: 'MTP-V002D', fecha: '2026-11-20', stock: 6, ingreso: 6, costo: 16.4 },
  { sku: 'LA670WA-1', nombre: 'LA670WA', fecha: '2026-11-20', stock: 3, ingreso: 5, costo: 14 },
  { sku: 'DW-5600E-1', nombre: 'DW-5600E', fecha: '2026-11-20', stock: 2, ingreso: 2, costo: 40 },
];

try {
  // 1. Acceso
  assert.equal((await call('/api/data')).status, 401);
  assert.equal((await call('/api/system', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await call('/api/update-stock', { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await post('/api/session', { password: 'mala' })).status, 401);
  assert.equal((await post('/api/session', { password: env.PANEL_PASSWORD })).status, 200);
  pass('sin contraseña todo está cerrado; con la correcta se entra');

  // 2. Archivo del sistema y ajustes compartidos
  assert.equal((await post('/api/system', { rows: [{ sku: 'X', fecha: '15/12/2026' }] })).status, 400);
  assert.equal((await post('/api/system', { rows: [{ sku: 'X' }, { sku: 'x' }] })).status, 400);
  let r = await post('/api/system', { fileName: 'ingresos.xlsx', rows: SYS });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.equal((await post('/api/settings', { tc: -3 })).status, 400);
  assert.equal((await post('/api/settings', { tc: 1480, iibb: 4.5 })).status, 200);
  let d = await (await call('/api/data')).json();
  assert.equal(d.sys.length, 8); assert.equal(d.sysMeta.fileName, 'ingresos.xlsx');
  assert.equal(d.settings.tc, 1480); assert.equal(d.settings.iibb, 4.5); assert.equal(d.settings.iva, 21);
  assert.equal(d.connected, false);
  pass('archivo del sistema y tipo de cambio quedan guardados en el servidor (rechaza fechas y SKU repetidos inválidos)');

  // 3. OAuth con PKCE
  r = await call('/api/ml-login');
  const authUrl = new URL(r.headers.get('location'));
  assert.equal(authUrl.searchParams.get('code_challenge_method'), 'S256');
  r = await fetch(authUrl, { redirect: 'manual' });
  const cb = new URL(r.headers.get('location'));
  const good = await call(`/api/ml-callback?code=${cb.searchParams.get('code')}&state=${cb.searchParams.get('state')}`);
  assert.match(good.headers.get('location'), /conectado=1/);
  d = await (await call('/api/data')).json();
  assert.equal(d.connected, true);
  pass('conexión con Mercado Libre (OAuth con PKCE)');

  // 4. Actualizar solo los modelos del ingreso del 15/12
  await new Promise((r2) => setTimeout(r2, 50));
  const dec = SYS.filter((x) => x.fecha === '2026-12-15').map((x) => x.sku);
  d = await sync(dec);
  assert.deepEqual(d.rows.map((x) => x.key).sort(), ['MLA2001', 'MLA2002', 'MLA2003', 'MLA2004', 'MLA2007:71', 'MLA2010', 'MLA2011:81'].sort());
  assert.equal(d.rows.find((x) => x.key === 'MLA2011:81').stockMl, 3);
  assert.equal(d.rows.find((x) => x.key === 'MLA2010').catalogo, true);
  assert.ok(dec.every((s) => d.skuAt[s.toUpperCase()]));
  assert.ok(!d.skuAt['LA670WA-1']);
  pass('trae solo las publicaciones de los 5 modelos del ingreso elegido (incluye SKU en atributo y en variación de colores, con el SKU solo en el atributo de la variación)');

  let by = (k) => d.rows.find((x) => x.key === k);
  const ga = by('MLA2001');
  assert.equal(ga.precio, 169000); assert.equal(ga.precioLista, 189000); assert.equal(ga.promo, true);
  assert.equal(ga.pctVenta, 0.14); assert.equal(ga.pctCuotas, 0); assert.equal(ga.stockMl, 4);
  assert.ok(ga.envio >= 6900);
  const ga6 = by('MLA2002');
  assert.equal(ga6.cuotas, '6'); assert.equal(ga6.pctCuotas, 0.085);
  assert.equal(by('MLA2004').estado, 'pausada'); assert.ok(by('MLA2004').envio >= 6900);
  assert.equal(by('MLA2003').fijo, 0); assert.equal(by('MLA2007:71').stockMl, 5);
  pass('precio final con promo, comisión por venta y por cuotas, envío, stock y estado correctos');


  // 5. Actualizar el otro ingreso suma, no borra
  d = await sync(SYS.filter((x) => x.fecha === '2026-11-20').map((x) => x.sku));
  assert.equal(d.rows.length, 9);
  assert.ok(d.rows.find((x) => x.key === 'MLA2005').pctCuotas === 0.045);
  assert.ok(d.skuAt['DW-5600E-1'] && !d.rows.some((x) => x.sku === 'DW-5600E-1'));
  d = await sync(['GA-2100-1A']);
  assert.equal(d.rows.length, 9);
  pass('actualizar otra fecha agrega sus modelos sin perder los anteriores ni duplicar; un SKU sin publicación queda registrado como consultado');

  const stats = await (await fetch('http://localhost:4010/__stats')).json();
  assert.ok(stats.refreshes >= 1);
  pass(`token renovado ${stats.refreshes} vez/veces; ${stats.retries429} reintentos por límite de consultas`);

  // 6. Stock
  r = await post('/api/update-stock', { itemId: 'MLA2001', mode: 'preview' });
  assert.equal(r.j.actual, 4);
  assert.equal((await post('/api/update-stock', { itemId: 'MLA2001', mode: 'apply', quantity: 14 })).status, 400); // sin confirmar
  assert.equal((await post('/api/update-stock', { itemId: 'MLA2001', mode: 'apply', quantity: -1, confirm: true })).status, 400);
  r = await post('/api/update-stock', { itemId: 'MLA2001', mode: 'apply', quantity: 14, confirm: true });
  assert.equal(r.j.ok, true); assert.equal(r.j.anterior, 4); assert.equal(r.j.nuevo, 14);
  assert.equal((await mockItem('MLA2001')).available_quantity, 14);
  r = await post('/api/update-stock', { itemId: 'MLA2001', mode: 'apply', quantity: 20, confirm: true, expected: 4 });
  assert.equal(r.j.ok, false); assert.equal(r.j.anterior, 14);
  assert.equal((await mockItem('MLA2001')).available_quantity, 14);
  r = await post('/api/update-stock', { itemId: 'MLA2003', mode: 'apply', quantity: 42, confirm: true, expected: 12 });
  assert.equal(r.j.ok, true); assert.equal((await mockItem('MLA2010')).available_quantity, 42);
  r = await post('/api/update-stock', { itemId: 'MLA2010', mode: 'apply', quantity: 42, confirm: true, expected: 12 });
  assert.equal(r.j.ok, true); assert.equal(r.j.sinCambio, true);
  r = await post('/api/update-stock', { itemId: 'MLA2007', variationId: '71', mode: 'apply', quantity: 9, confirm: true });
  assert.equal(r.j.nuevo, 9);
  assert.equal((await mockItem('MLA2007')).variations[0].available_quantity, 9);
  pass('cambio de stock: la de catálogo sincronizada no da error; no pisa si el stock de ML cambió mientras tanto; pide confirmación, valida el número y actualiza publicación y variación');

  // 7. Precio en promoción
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 159000, mode: 'preview' });
  const nav = r.j.opciones.find((o) => o.promoId === 'P-DEAL-NAV');
  assert.equal(r.j.precioActual, 169000); assert.ok(nav.puede); assert.equal(nav.accion, 'cambiar');
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 100000, mode: 'preview' });
  assert.equal(r.j.opciones.find((o) => o.promoId === 'P-DEAL-NAV').puede, false);
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 159000, mode: 'apply', promoId: 'P-DEAL-NAV', expected: 170000, confirm: true });
  assert.equal(r.j.aplicado, false); // el precio que veía no coincide
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 159000, mode: 'apply', promoId: 'P-DEAL-NAV', expected: 169000, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.equal(r.j.precioFinal, 159000);
  // subir el precio dentro de la campaña: se saca y se vuelve a sumar
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 175000, mode: 'preview' });
  let o2 = r.j.opciones.find((o) => o.promoId === 'P-DEAL-NAV');
  assert.ok(o2.puede, JSON.stringify(o2)); assert.equal(o2.accion, 'recrear');
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 175000, mode: 'apply', promoId: 'P-DEAL-NAV', expected: 159000, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.equal(r.j.precioFinal, 175000);
  // más que el máximo de la campaña: no entra; sí "Sin promoción"
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 185000, mode: 'preview' });
  assert.equal(r.j.opciones.find((o) => o.promoId === 'P-DEAL-NAV').puede, false);
  o2 = r.j.opciones.find((o) => o.promoId === 'SIN_PROMO');
  assert.ok(o2.puede, JSON.stringify(o2)); assert.match(o2.accionTexto, /Navidad/);
  r = await post('/api/apply-price', { itemId: 'MLA2001', price: 185000, mode: 'apply', promoId: 'SIN_PROMO', expected: 175000, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.equal(r.j.precioFinal, 185000);
  assert.equal((await mockItem('MLA2001')).price, 185000);
  // sin promociones: cambia el precio directo
  r = await post('/api/apply-price', { itemId: 'MLA2008', price: 66900, mode: 'apply', promoId: 'SIN_PROMO', expected: 64900, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.equal(r.j.precioFinal, 66900);
  pass('subir precio: dentro de la campaña (sale y vuelve a entrar), y sin promoción cuando supera lo que permite la campaña o no tiene promociones');

  r = await post('/api/apply-price', { itemId: 'MLA2006', price: 49900, mode: 'preview' });
  const cand = r.j.opciones.find((o) => o.promoId === 'P-DEAL-NAV');
  assert.equal(cand.accion, 'sumar'); assert.ok(cand.puede);
  assert.equal(r.j.opciones.find((o) => o.tipo === 'DOD').puede, false);
  r = await post('/api/apply-price', { itemId: 'MLA2006', price: 49900, mode: 'apply', promoId: 'P-DEAL-NAV', expected: 54900, confirm: true });
  assert.equal(r.j.precioFinal, 49900);
  r = await post('/api/apply-price', { itemId: 'MLA2005', price: 51900, mode: 'apply', promoId: 'PD-1', expected: 53900, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.ok(Math.abs(r.j.precioFinal - 51900) <= 1);
  r = await post('/api/apply-price', { itemId: 'MLA2005', price: 56000, mode: 'preview' });
  const pd = r.j.opciones.find((o) => o.tipo === 'PRICE_DISCOUNT');
  r = await post('/api/apply-price', { itemId: 'MLA2005', price: 56000, mode: 'apply', promoId: pd.promoId, expected: r.j.precioActual, confirm: true });
  assert.equal(r.j.aplicado, true, JSON.stringify(r.j)); assert.ok(Math.abs(r.j.precioFinal - 56000) <= 1);
  pass('precio de simulación aplicado en campaña vigente, sumándose a una campaña disponible y en descuento propio; rechaza rangos y precios desactualizados');

  // Otras promociones vigentes: quedan $1.000 por encima del precio elegido
  const ap = (itemId, price, extra) => post('/api/apply-price', { itemId, price, ...(extra ? { mode: 'apply', confirm: true, ...extra } : { mode: 'preview' }) });
  r = await ap('MLA2020', 80000);
  assert.deepEqual(r.j.frenan.map((f) => [f.promoId, f.precio, f.precioAjuste, f.puede]), [['P-DEAL-NAV', 70000, 81000, true], ['PD-20', 65000, 81000, true]]);
  r = await ap('MLA2020', 80000, { promoId: 'P-DEAL-NAV', expected: 65000, ajustar: ['PD-20'] });
  assert.deepEqual([r.j.precioFinal, r.j.coincide, r.j.ajustes.length, r.j.ajustes[0].precio], [80000, true, 1, 81000], JSON.stringify(r.j));
  const lp = async (id) => (await ap(id, 99999)).j.opciones.filter((o) => o.estado === 'started').map((o) => [o.tipo, o.precioCampania]);
  assert.deepEqual(await lp('MLA2020'), [['DEAL', 80000], ['PRICE_DISCOUNT', 81000]]);
  r = await ap('MLA2020', 75000); assert.deepEqual(r.j.frenan, []); // al bajar no hay nada que mover
  r = await ap('MLA2020', 85000, { promoId: (await ap('MLA2020', 85000)).j.opciones.find((o) => o.tipo === 'PRICE_DISCOUNT').promoId, expected: 80000, ajustar: ['P-DEAL-NAV'] });
  assert.equal(r.j.precioFinal, 85000); assert.deepEqual(await lp('MLA2020'), [['DEAL', 86000], ['PRICE_DISCOUNT', 85000]]); // al revés también

  r = await ap('MLA2021', 80000); assert.equal(r.j.frenan.find((f) => f.tipo === 'SMART').editable, false);
  r = await ap('MLA2021', 80000, { promoId: 'P-DEAL-NAV', expected: 60000, ajustar: ['P-SMART'], sacar: ['P-SMART'] });
  assert.deepEqual([r.j.precioFinal, r.j.coincide, r.j.ajustes], [60000, false, []]); // la de Mercado Libre no se toca

  r = await ap('MLA2022', 94500); const f22 = r.j.frenan.find((f) => f.promoId === 'PD-22'); assert.equal(f22.puede, false); assert.match(f22.motivo, /4.5%/);
  r = await ap('MLA2022', 94500, { promoId: 'P-DEAL-NAV', expected: 65000 }); assert.deepEqual([r.j.precioFinal, r.j.ajustes], [65000, []]); // sin permiso no se saca
  r = await ap('MLA2022', 94400, { promoId: 'P-DEAL-NAV', expected: 65000, sacar: ['PD-22'] }); assert.deepEqual([r.j.precioFinal, r.j.ajustes[0].sacada], [94400, true]);
  pass('otras promociones vigentes: pasan a $1.000 más que la elegida; las de Mercado Libre no se tocan; sacar una requiere confirmarlo');

  // 7a. Campaña de Mercado Libre ("Verano") sin perder la campaña propia del mes ("12 ene"): queda programada
  const ver = (itemId, price, extra) => post('/api/apply-price', { itemId, price, ...(extra ? { mode: 'apply', promoId: 'P-VER', confirm: true, ...extra } : { mode: 'preview' }) });
  const enItem = async (id) => (await (await fetch('http://localhost:4010/__promos?id=' + id)).json()).map((x) => [x.id, x.status, x.price ?? null]);
  // sin ninguna promoción: entra a Verano y se suma a 12 ene a precio + 1.000
  r = await ver('MLA2023', 70000);
  assert.deepEqual([r.j.propia?.nombre, r.j.propia?.precioActual, r.j.propia?.objetivo, r.j.propia?.puede], ['12 ene', null, 71000, true], JSON.stringify(r.j.propia));
  r = await ver('MLA2023', 70000, { expected: 100000 });
  assert.deepEqual([r.j.aplicado, r.j.precioFinal, r.j.propia.ok, r.j.propia.precio, r.j.propia.estado], [true, 70000, true, 71000, 'pending'], JSON.stringify(r.j));
  assert.deepEqual(await enItem('MLA2023'), [['P-VER', 'started', 70000], ['S-12ENE', 'pending', 71000]]);
  // en 12 ene a 80.000 y Verano más caro (85.000): sale de 12 ene y vuelve a 86.000
  r = await ver('MLA2024', 85000);
  assert.deepEqual([r.j.propia.precioActual, r.j.propia.objetivo, r.j.frenan.find((f) => f.promoId === 'S-12ENE')?.propia], [80000, 86000, true]);
  r = await ver('MLA2024', 85000, { expected: 80000, ajustar: ['S-12ENE'] });
  assert.deepEqual([r.j.aplicado, r.j.precioFinal, r.j.propia.precio, r.j.propia.estado, r.j.ajustes.length], [true, 85000, 86000, 'pending', 0], JSON.stringify(r.j));
  assert.deepEqual(await enItem('MLA2024'), [['P-VER', 'started', 85000], ['S-12ENE', 'pending', 86000]]);
  // en 12 ene a 80.000 y Verano más barato (70.000): 12 ene queda programada a 80.000
  r = await ver('MLA2025', 70000);
  assert.match(r.j.propia.texto, /Sigue en “12 ene” a \$ 80\.000/);
  r = await ver('MLA2025', 70000, { expected: 80000 });
  assert.deepEqual([r.j.precioFinal, r.j.propia.precio, r.j.propia.estado], [70000, 80000, 'pending'], JSON.stringify(r.j));
  assert.deepEqual(await enItem('MLA2025'), [['P-VER', 'started', 70000], ['S-12ENE', 'pending', 80000]]);
  // si el precio + 1.000 no deja el 10% de descuento que pide la campaña propia, se avisa antes
  r = await ver('MLA2024', 90000);
  assert.equal(r.j.propia.puede, false); assert.match(r.j.propia.motivo, /10%/);
  pass('campaña de Mercado Libre: la campaña propia del mes queda programada (precio + 1.000 o el que tenía)');

  // 7b. Precio de lista sin tocar el precio final
  const lp2 = (itemId, price, extra) => post('/api/apply-price', { itemId, price, ...(extra ? { mode: 'lista-apply', confirm: true, ...extra } : { mode: 'lista-preview' }) });
  const fin = async (id) => (await lp2(id, 1)).j.precioFinal;
  // sin promoción: se crea un descuento propio para que el final quede igual
  r = await lp2('MLA2002', 239000);
  assert.deepEqual([r.j.ok, r.j.afecta, r.j.listaActual, r.j.precioFinal, r.j.crearDescuento?.pct], [true, false, 209000, 209000, 12.6], JSON.stringify(r.j));
  assert.equal((await lp2('MLA2002', 239000, { expectedLista: 209000, expectedFinal: 1 })).j.aplicado, false); // cambió mientras tanto
  r = await lp2('MLA2002', 239000, { expectedLista: 209000, expectedFinal: 209000 });
  assert.deepEqual([r.j.aplicado, r.j.precioFinalNuevo, r.j.coincide], [true, 209000, true], JSON.stringify(r.j));
  assert.deepEqual([(await mockItem('MLA2002')).price, await fin('MLA2002')], [239000, 209000]);
  // sin promoción y lista por debajo del final: avisa y no aplica sin forzar
  r = await lp2('MLA2003', 35000); assert.deepEqual([r.j.afecta, r.j.finalEstimado], [true, 35000]); assert.match(r.j.avisos[0], /bajaría/);
  r = await lp2('MLA2003', 35000, { expectedLista: 39900, expectedFinal: 39900 });
  assert.deepEqual([r.j.aplicado, (await mockItem('MLA2003')).price], [false, 39900]);
  // descuento propio: sube la lista y el descuento sigue al mismo precio
  r = await lp2('MLA2005', 64900); assert.deepEqual([r.j.afecta, r.j.precioFinal, r.j.promos[0].despues], [false, 56000, 13.7], JSON.stringify(r.j));
  r = await lp2('MLA2005', 64900, { expectedLista: 59900, expectedFinal: 56000 });
  assert.deepEqual([r.j.aplicado, r.j.precioFinalNuevo, (await mockItem('MLA2005')).price], [true, 56000, 64900]);
  // la lista por debajo de la promoción la elimina: avisa; forzado, se aplica
  r = await lp2('MLA2005', 55000); assert.equal(r.j.afecta, true); assert.match(r.j.avisos.join(' '), /elimina/);
  assert.equal((await lp2('MLA2005', 55000, { expectedLista: 64900, expectedFinal: 56000 })).j.aplicado, false);
  r = await lp2('MLA2005', 55000, { expectedLista: 64900, expectedFinal: 56000, forzar: true });
  assert.deepEqual([r.j.aplicado, await fin('MLA2005')], [true, 55000]);
  // campaña: bajar la lista avisa porque el descuento de la campaña se achica
  const c0 = (await lp2('MLA2020', 1)).j, deal = c0.promos.find((x) => x.tipo === 'DEAL');
  r = await lp2('MLA2020', c0.listaActual - 5000); assert.equal(r.j.afecta, true); assert.match(r.j.avisos.join(' '), /Navidad.*el descuento baja/);
  r = await lp2('MLA2020', c0.listaActual + 10000); assert.equal(r.j.afecta, false, JSON.stringify(r.j)); assert.ok(deal);
  // cuenta donde ML no deja cambiar el precio con promoción: con descuento propio se saca y se vuelve a crear
  await fetch('http://localhost:4010/__rechazar?v=1');
  r = await lp2('MLA2002', 249000, { expectedLista: 239000, expectedFinal: 209000 });
  assert.deepEqual([r.j.aplicado, r.j.via, r.j.precioFinalNuevo, (await mockItem('MLA2002')).price], [true, 'recreado', 209000, 249000], JSON.stringify(r.j));
  r = await lp2('MLA2020', c0.listaActual + 10000, { expectedLista: c0.listaActual, expectedFinal: c0.precioFinal });
  assert.equal(r.j.aplicado, false); assert.match(r.j.motivo, /Navidad/); assert.equal((await mockItem('MLA2020')).price, c0.listaActual);
  await fetch('http://localhost:4010/__rechazar?v=0');
  assert.equal((await lp2('MLA2007', 99000)).j.ok, false); // con variaciones
  pass('precio de lista: el precio final no cambia; si afecta una promoción avisa y no se aplica sin confirmarlo');

  // 8. Cerrar sesión
  await call('/api/session', { method: 'DELETE' });
  assert.equal((await call('/api/data')).status, 401);
  pass('cerrar sesión vuelve a cerrar el acceso');

  console.log(`\nTodo en orden: ${ok} pruebas.`);
  stop();
  process.exit(0);
} catch (e) {
  console.error('\nFALLÓ:', e.stack || e.message);
  stop();
  process.exit(1);
}
