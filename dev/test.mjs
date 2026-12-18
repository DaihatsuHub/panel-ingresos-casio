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

  // Competidores (necesitan modelos ya actualizados: se buscan en sus páginas de catálogo)
  r = await post('/api/competitors', { links: ['cualquier'] });
  assert.equal(r.status, 400); assert.match(r.j.error, /No encontré/);
  assert.equal((await post('/api/competitors', { links: ['MLA9999'] })).status, 400);
  r = await post('/api/competitors', { links: ['https://articulo.mercadolibre.com.ar/MLA-9001-reloj-casio-g-shock-_JM#position=3', 'tiempo shop'] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.competidores, [{ id: 888001, nick: 'RELOJESYA' }, { id: 888002, nick: 'TIEMPO_SHOP' }]);
  r = await post('/api/competitors', { links: ['https://www.mercadolibre.com.ar/reloj/p/MLA19001?pdp_filters=item_id:MLA9101', ''] });
  assert.deepEqual(r.j.competidores, [{ id: 888002, nick: 'TIEMPO_SHOP' }]);
  r = await post('/api/competitors', { links: ['RelojesYa', '888002'] });
  assert.deepEqual(r.j.competidores, [{ id: 888001, nick: 'RELOJESYA' }, { id: 888002, nick: 'TIEMPO_SHOP' }]);
  assert.equal((await (await call('/api/data')).json()).competidores.length, 2);
  pass('competidores: se encuentran por link (aunque ML no deje leer la publicación), por nombre de vendedor o por número');
  d = await sync(dec);

  assert.deepEqual(by('MLA2001').comp, { 888001: { precio: 175000, lista: 199000, itemId: 'MLA9001' }, 888002: { precio: 179000, lista: null, itemId: 'MLA9102' } });
  assert.deepEqual(by('MLA2003').comp, { 888001: { precio: 41500, lista: null, itemId: 'MLA9002' }, 888002: { no: true } });
  assert.deepEqual(by('MLA2004').comp, { 888001: { no: true, via: 'busqueda' }, 888002: { no: true, via: 'busqueda' } });
  assert.equal(by('MLA2011:81').comp[888001].precio, 62000);
  pass('precio de cada competidor en el catálogo del modelo (el más bajo si tiene varias, con promo), "no compite" y sin catálogo');

  // Competidor por nombre (búsqueda por nickname) con un modelo fuera del catálogo
  r = await post('/api/competitors', { links: ['planeta zenok', 'RelojesYa'] });
  assert.equal(r.status, 200, JSON.stringify(r.j));
  assert.deepEqual(r.j.competidores, [{ id: 888004, nick: 'PLANETA_ZENOK' }, { id: 888001, nick: 'RELOJESYA' }]);
  d = await sync(dec);
  assert.deepEqual(by('MLA2004').comp[888004], { precio: 71000, lista: 79000, itemId: 'MLA9301', via: 'busqueda' });
  assert.equal(by('MLA2003').comp[888004].precio, 40900);
  r = await post('/api/competitors', { links: ['vendedor inexistente'] });
  assert.equal(r.status, 400); assert.match(r.j.error, /Detalle de lo que respondió Mercado Libre/);
  await post('/api/competitors', { links: ['MLA9001', 'MLA9101'] });
  pass('competidor por nombre de vendedor y su precio en un modelo publicado fuera del catálogo; si no lo encuentra, explica qué respondió ML');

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
