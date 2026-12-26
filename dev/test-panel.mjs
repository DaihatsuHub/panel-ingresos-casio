// Prueba del panel principal contra un Mercado Libre simulado. Uso: npm test
import { spawn } from 'node:child_process';
import assert from 'node:assert/strict';
import * as C from '../public/calc.js';
const ML = 'http://localhost:4020', BASE = 'http://localhost:3020';
const env = { ...process.env, PORT: '3020', MOCK_PORT: '4020', ML_API_BASE: ML, ML_AUTH_BASE: ML, ML_CLIENT_ID: '1', ML_CLIENT_SECRET: 's', ML_REDIRECT_URI: `${BASE}/api/ml-callback`, PANEL_PASSWORD: 'clave-de-prueba', SESSION_SECRET: 'x'.repeat(40), SYNC_BUDGET_MS: '300' };
const procs = ['dev/mock-panel.js', 'dev/server.js'].map((f) => spawn('node', [f], { env, stdio: ['ignore', 'ignore', 'inherit'] }));
process.on('exit', () => procs.forEach((p) => p.kill()));
await new Promise((r) => setTimeout(r, 1200));
const jar = {};
async function call(path, body, method) {
  const r = await fetch(BASE + path, { redirect: 'manual', method: method || (body ? 'POST' : 'GET'), headers: { cookie: Object.entries(jar).map((x) => x.join('=')).join('; '), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) });
  for (const c of r.headers.getSetCookie()) { const [kv] = c.split(';'), i = kv.indexOf('='); jar[kv.slice(0, i)] = kv.slice(i + 1); }
  return r;
}
const j = async (...a) => { const r = await call(...a), b = await r.json(); assert.equal(r.status, 200, JSON.stringify(b)); return b; };
const ok = (t) => console.log('  ✓', t), cerca = (a, b, t) => assert.ok(Math.abs(a - b) < 1e-6, `${t}: ${a} ≠ ${b}`);
const cfg = { tc: 1000, iva: 21, iibb: 5, minStock: 1, margenMin: 10, diasStock: 7, minVentas: 5, minSemana: 5 };
try {
  for (const p of ['/api/panel', '/api/margenes', '/api/data']) assert.equal((await call(p)).status, 401);
  ok('sin contraseña no se ve nada');
  await j('/api/session', { password: 'clave-de-prueba' });
  const l = await call('/api/ml-login'), cb = await fetch(l.headers.get('location'), { redirect: 'manual' });
  assert.match((await call(cb.headers.get('location').replace(BASE, ''))).headers.get('location'), /conectado=1/);

  // El token está por vencer: varios pedidos juntos no pueden gastar dos veces el mismo refresh_token
  await Promise.all([j('/api/panel?visitas=MLA1'), j('/api/panel?visitas=MLA2'), j('/api/panel?visitas=MLA3'), j('/api/panel', { accion: 'rapida' })]);
  const st = await (await fetch(`${ML}/__stats`)).json(); assert.equal(st.refresh, 1); assert.equal(st.refreshMal, 0);
  ok('pedidos simultáneos renuevan la conexión una sola vez');

  const sync = async () => { let r, n = 0; do { r = await j('/api/panel', { accion: 'actualizar', reiniciar: n === 0 }); n++; } while (!r.listo && n < 200); assert.ok(r.listo); return n; };
  ok(`actualización completa en ${await sync()} etapas`);
  const EX = [['AUR-1', 'Auriculares', 100, 20], ['MOC-1', '', 24, 8], ['LAM-1', '', 5, 6], ['FAN-1', '', 3, 4], ['MAL-1', '', 2, 1], ['REM-M', '', 40, 5], ['CAS-F91', '', 9, 12]];
  await j('/api/panel', { accion: 'sistema', filas: EX, archivo: 'a.xlsx' });
  const armado = async () => { const d = await j('/api/panel'), m = C.armar(d); C.margenes(m, cfg); return { d, m, g: (k) => m.skus.find((x) => x.k === k) }; };
  let { d, m, g } = await armado();

  assert.ok(!g('CAS-F91'), 'Casio no aparece, tampoco la publicación sin marca con el mismo SKU'); assert.ok(g('MAL-1'), 'la malla compatible sí');
  assert.equal(m.total.dias[0], 1); assert.equal(m.total.dias[3], 11); assert.equal(m.total.dias[4], 1); // auriculares + lámpara; solo lámpara
  assert.equal(d.pedidos[3], 11); assert.equal(d.pedidos[4], 1); // sin las ventas Casio (por marca o por SKU)
  ok('Casio afuera de las listas, del total y de la cantidad de ventas; la malla compatible queda adentro');

  // Margen: cuenta hecha a mano. 50.000: neto 41.322,31; IIBB 2.066,12; comisión 16% sin IVA 6.611,57; envío 5.000
  const r1 = 50000 / 1.21 * 0.95 - 50000 * .16 / 1.21 - 5000, r2 = 54000 / 1.21 * 0.95 - 54000 * .30 / 1.21 - 5000;
  const op = (id) => g('AUR-1').ops.find((x) => x.id === id), o1 = op('MLA1'), o2 = op('MLA2'); cerca(o1.margen, r1 / 20000 - 1, '1 pago'); cerca(o2.margen, r2 / 20000 - 1, 'cuotas');
  cerca(g('AUR-1').margen, (r1 * 11 + r2 * 30) / (20000 * 41) - 1, 'ponderado'); // MLA1 incluye la venta de su catálogo MLA13
  assert.deepEqual([g('AUR-1').ops.length, o1.u30, o1.cats.map((x) => x.id)], [2, 11, ['MLA13']]);
  cerca(C.resto({ cv: 0, cc: 0, cf: 0, env: 0 }, 163.35, { iva: 21, iibb: 0 }) / 100 - 1, .35, 'ejemplo 135/100');
  ok('margen por opción y ponderado por SKU; el catálogo sincronizado va dentro de su publicación original');

  let pa = C.pausadas(m, cfg, d.ignorados);
  assert.deepEqual(pa.lista.map((x) => [x.g.k, x.urgente]), [['MOC-1', true], ['FAN-1', true], ['LAM-1', false]]);
  assert.equal(pa.lista[0].ops[0].motivo, 'sinstock'); cerca(pa.lista[0].perdida, 40 / 24 * 26000, 'venta perdida');
  assert.equal(C.pausadas(m, { ...cfg, minStock: 4 }, {}).lista.length, 2);
  ok('pausadas con stock: urgentes primero, venta perdida y stock mínimo');

  const ba = C.bajas(m, cfg); // última: 14+7+5+1+4(mochila); anterior: 26+7+5+10+14(mochila)+2(finalizado)
  assert.equal(ba.t0, 64); assert.equal(ba.t1, 31);
  const b = Object.fromEntries(ba.lista.map((x) => [x.g.k, x]));
  assert.ok(!b['MOC-1'], 'solo con publicación activa'); assert.equal(ba.lista[0].g.k, 'REM-M'); cerca(b['REM-M'].variacion, -.9, 'variación');
  cerca(b['REM-M'].desvio, 1 / (10 * 31 / 64) - 1, 'desvío'); cerca(b['AUR-1'].variacion, 14 / 26 - 1, 'SKU suma opciones');
  assert.deepEqual((await j('/api/panel?visitas=MLA9'))['MLA9'], [35, 140]);
  const sinStock = C.armar({ ...d, sistema: { ...d.sistema, filas: d.sistema.filas.map((f) => (f[0] === 'REM-M' ? [f[0], f[1], 0, f[3]] : f)) } });
  assert.ok(!C.bajas(sinStock, cfg).lista.some((x) => x.g.k === 'REM-M'), 'sin stock en el sistema no aparece en Los que más bajaron');
  ok('bajas: variación, esperado, desvío y visitas');

  assert.deepEqual(C.porAgotarse(m, cfg).map((x) => x.k), ['MAL-1']);
  assert.ok(C.margenBajo(m, cfg).every((o) => o.margen < .1 && o.estado === 'activa'));
  ok('por quedarse sin stock y margen bajo');

  await j('/api/panel', { accion: 'ignorar', sku: 'FAN-1' });
  const ver = async () => { const a = await armado(); return C.pausadas(a.m, cfg, a.d.ignorados); };
  const con = (n) => EX.map((x) => (x[0] === 'FAN-1' ? ['FAN-1', '', n, 4] : x));
  pa = await ver(); assert.ok(!pa.lista.some((x) => x.g.k === 'FAN-1')); assert.equal(pa.ign.length, 1);
  for (const n of [3, 2]) { await j('/api/panel', { accion: 'sistema', filas: con(n) }); assert.equal((await ver()).ign.length, 1); }
  assert.equal((await j('/api/panel', { accion: 'sistema', filas: con(12) })).vuelven, 1);
  pa = await ver(); const v = pa.lista.find((x) => x.g.k === 'FAN-1'); assert.deepEqual([v.ig.stock, v.ig.ahora], [2, 12]);
  await j('/api/panel', { accion: 'sistema', filas: con(12) }); assert.ok((await ver()).lista.some((x) => x.g.k === 'FAN-1'), 'sigue alertando en la carga siguiente');
  ok('ignorar: sigue oculto si el stock queda igual o baja, vuelve solo cuando sube');

  await fetch(`${ML}/__pausar?id=MLA1`); await fetch(`${ML}/__pausar?id=MLA3&a=1`);
  const antes = (await armado()).g('AUR-1').stockHoy;
  await new Promise((r) => setTimeout(r, 61000)); // la revisión rápida se hace como mucho una vez por minuto
  await fetch(`${ML}/__vender?id=MLA2&n=3`);
  const vivo = await j('/api/panel', { accion: 'rapida' });
  assert.ok(vivo.pausadas.MLA1.t, 'fecha de pausa'); assert.ok(!vivo.pausadas.MLA3); assert.ok(!('preguntas' in vivo.vivo)); assert.equal(vivo.pedidosHoy, 4); // 1 malla + 3 auriculares; las 5 de Casio no cuentan
  ({ g } = await armado()); assert.equal(g('AUR-1').ops[0].estado, 'pausada'); assert.equal(g('MOC-1').ops[0].estado, 'activa');
  assert.equal(antes, 100); assert.equal(g('AUR-1').stockHoy, 97);
  ok('revisión rápida: detecta pausas, reactivaciones y ventas de hoy, sin Casio');

  // Cambiar el stock desde "Pausadas con stock": se reactiva y la fila se actualiza sola
  const sk = await j('/api/update-stock', { itemId: 'MLA6', mode: 'apply', quantity: 5, confirm: true, expected: 0 });
  assert.deepEqual([sk.ok, sk.nuevo, sk.estado], [true, 5, 'active']);
  await j('/api/panel', { accion: 'refrescar', ids: ['MLA6'] });
  ({ d, g } = await armado()); assert.ok(!d.pausadas.MLA6); assert.deepEqual([g('FAN-1').ops[0].estado, g('FAN-1').ops[0].st], ['activa', 5]);
  assert.deepEqual(C.vendidosHoy(C.armar(d)).map((x) => [x.k, x.dias[0]]), [['AUR-1', 3], ['MAL-1', 1]]);
  // Después de cambiar un precio, "refrescar" vuelve a leer precio y comisión
  await fetch(`${ML}/__precio?id=MLA2&p=60000`);
  await j('/api/panel', { accion: 'refrescar', ids: ['MLA2'] });
  ({ g } = await armado()); assert.equal(g('AUR-1').ops.find((o) => o.id === 'MLA2').p, 60000);
  ok('vendidos hoy y precio releído después de un cambio');
  ok('stock cambiado desde el panel: la publicación se reactiva y la fila se actualiza sin "Actualizar todo"');
  await sync(); assert.equal((await armado()).d.pausadas.MLA1.t, vivo.pausadas.MLA1.t);
  ok('la fecha de pausa se conserva en la actualización siguiente');

  // Los tres paneles en la misma base: ninguno pisa los datos de otro
  const corre = async (url, skus) => { let r, n = 0; do { r = await j(url, n ? { restart: false } : { restart: true, skus }); n++; } while (!r.finished && n < 100); };
  await j('/api/system', { fileName: 'casio.xlsx', rows: [{ sku: 'CAS-F91', nombre: 'F-91W', fecha: '2026-12-15', stock: 9, ingreso: 5, costo: 12 }] });
  await corre('/api/sync', ['CAS-F91']); await corre('/api/margenes', ['AUR-1']);
  const dc = await j('/api/data'), dm = await j('/api/margenes'), dp = await j('/api/panel');
  assert.deepEqual([...new Set(dc.rows.map((x) => x.sku))], ['CAS-F91']); assert.equal(dc.sys.length, 1);
  assert.deepEqual(dm.rows.map((x) => [x.itemId, x.ventas, x.cat, x.rel]).sort(), [['MLA1', 10, false, []], ['MLA13', 1, true, ['MLA1']], ['MLA2', 33, false, []]]); assert.deepEqual(dm.skus, ['AUR-1']);
  assert.equal(dp.sistema.filas.length, 7); assert.ok(dc.connected && dm.connected && dp.conectado);
  const fm = (id) => dm.rows.find((x) => x.itemId === id);
  assert.deepEqual([fm('MLA1').estado, fm('MLA1').envio], ['pausada', 5000]); // pausada, pero con su costo de envío
  await call('/api/margenes', null, 'GET');
  await fetch(`${ML}/__vender?id=MLA2&n=0`);
  const ra = await j('/api/margenes', { refrescar: ['MLA2'] });
  assert.deepEqual(ra.rows.map((x) => [x.itemId, x.ventas, x.precio]), [['MLA2', 33, 60000]]);
  assert.equal((await j('/api/margenes')).rows.length, 3);
  await corre('/api/margenes', ['AUR-1', 'REM-M', 'MOC-1']); // REM-M está en una variación; MOC-1 está pausada
  const dm2 = await j('/api/margenes');
  assert.deepEqual(dm2.rows.filter((x) => x.sku !== 'AUR-1').map((x) => [x.key, x.sku, x.estado]).sort(), [['MLA3', 'MOC-1', 'activa'], ['MLA9:91', 'REM-M', 'activa']]);
  await fetch(`${ML}/__pausar?id=MLA3`); await corre('/api/margenes', ['MOC-1']);
  assert.deepEqual((await j('/api/margenes')).rows.map((x) => [x.key, x.estado]), [['MLA3', 'pausada']]);
  ok('Márgenes encuentra SKU de variaciones y publicaciones pausadas');
  ok('Márgenes: envío también en pausadas; refrescar una publicación conserva sus ventas y no duplica filas');
  ok('Ingreso Casio, Márgenes y Panel principal comparten la conexión y guardan sus datos por separado');

  // Recuperar precios de una promoción terminada
  const rec = await j('/api/panel?recuperar=1', null, 'GET');
  const pr = (k) => rec.pubs.find((x) => x.k === k);
  assert.deepEqual(rec.fuentes.map((x) => x.nombre), ['Panel principal', 'Márgenes', 'Ingreso Casio', 'Ventas guardadas']);
  assert.ok(pr('MLA1:').fotos.some((f) => f.f === 'Panel principal' && f.p > 0) && pr('MLA3:').fotos.some((f) => f.f === 'Márgenes' && f.p > 0));
  assert.ok(pr('MLA2:').ventas.length > 0 && pr('MLA2:').ventas.every((v) => v.length === 3 && v[2] > 0));
  const cs = (await j('/api/panel', { accion: 'campanias' })).campanias;
  assert.deepEqual(cs.map((c) => [c.nombre, c.estado]), [['Navidad', 'finished'], ['Otra', 'finished']]);
  let pg = null, todos = [];
  do { const r = await j('/api/panel', { accion: 'campania', id: 'P-NAV', tipo: 'DEAL', pagina: pg }); todos = todos.concat(r.items); pg = r.sigue; } while (pg);
  assert.deepEqual(todos.map((x) => [x.id, x.precio, x.lista]), [['MLA1', 51000, 60000], ['MLA2', 44000, 50000]]);
  const otra = await j('/api/panel', { accion: 'campania', id: 'P-OTRA', tipo: 'DEAL' });
  assert.deepEqual(otra.items, []); assert.ok(otra.error);
  const te = await j('/api/panel', { accion: 'terminadas', ids: ['MLA3', 'MLA1'] });
  assert.deepEqual([te.MLA3[0].precio, te.MLA3[0].nombre, te.MLA1], [33000, 'Otra', []]);
  ok('recuperar precios: fotos guardadas, ventas, campaña terminada y promociones por publicación');

  // Panel CASIO: solo los SKU del Excel de Ingreso Casio, con su stock y su costo
  const dcas = await j('/api/panel?modo=casio'), mc = C.armar(dcas); C.margenes(mc, cfg);
  assert.deepEqual(mc.skus.map((x) => x.k), ['CAS-F91']);
  // MLA7 y MLA11: mismo SKU y misma opción de pago, sin sincronizar -> una sola línea (la activa adelante)
  assert.deepEqual([mc.skus[0].sis.stock, mc.skus[0].sis.costo, mc.skus[0].ops.map((o) => [o.id, (o.dups || []).map((x) => x.id), o.u30])], [9, 12, [['MLA11', ['MLA7'], 63]]]);
  assert.equal(dcas.ventas.every((v) => ['MLA7', 'MLA11'].includes(v[0].split(':')[0])), true);
  assert.equal(dcas.pedidos[3], 50); // las 50 del F-91W; nada de otros productos
  await j('/api/panel', { accion: 'ignorar', sku: 'CAS-F91', modo: 'casio' });
  assert.ok((await j('/api/panel?modo=casio')).ignorados['CAS-F91']); assert.ok(!(await j('/api/panel')).ignorados['CAS-F91']);
  await j('/api/system', { fileName: 'casio2.xlsx', rows: [{ sku: 'CAS-F91', nombre: 'F-91W', fecha: '2026-12-15', stock: 20, ingreso: 11, costo: 12 }] });
  assert.deepEqual((await j('/api/panel?modo=casio')).ignorados['CAS-F91'].ahora, 20);
  const dpr = await j('/api/panel'); assert.ok(!C.armar(dpr).skus.some((x) => x.k === 'CAS-F91')); assert.ok(dpr.ventas.every((v) => !['MLA7', 'MLA11'].includes(v[0].split(':')[0])));
  await j('/api/system', { fileName: 'casio3.xlsx', rows: [{ sku: 'CAS-F91', nombre: 'F-91W', fecha: '2026-12-15', stock: 20, ingreso: 11, costo: 12 }, { sku: 'CAS-NUEVO', nombre: 'Casio nuevo', fecha: '2026-12-20', stock: 4, ingreso: 4, costo: 30 }, { sku: 'CAS-CERO', nombre: 'Casio sin stock', fecha: '2026-12-01', stock: 0, ingreso: 0, costo: 10 }] });
  const sp = C.sinPublicar(C.armar(await j('/api/panel?modo=casio')));
  assert.deepEqual(sp.map((x) => [x.sku, x.stock, x.fecha]), [['CAS-NUEVO', 4, '2026-12-20'], ['CAS-CERO', 0, '2026-12-01']]);
  ok('panel CASIO: Sin publicar lista los SKU del Excel sin publicación, primero los de más stock');
  ok('panel CASIO: solo los SKU de Ingreso Casio, con su stock, costo, ventas e ignorados propios; el principal sigue sin Casio');

  const X = [['Listado de stock'], [], ['Código', 'Descripción', 'Stock', 'Costo USD'], ['A1', 'x', '1.234', 'U$S 5,65'], ['a1 ', '', 6, ''], ['Total', '', '', ''], ['007', 'y', 2, 1.5]];
  const dt = C.detectar(X), ex = C.extraer(X, dt.fila, dt.col);
  assert.deepEqual(ex.filas, [['A1', 'x', 1240, 5.65], ['007', 'y', 2, 1.5]]); assert.equal(ex.repetidos, 1); assert.equal(ex.omitidas, 1);
  ok('Excel: títulos en cualquier fila, números argentinos, SKU repetidos y ceros a la izquierda');
  // Autorización revocada: se pide reconectar (se prueba la librería directo, con el acceso ya vencido)
  Object.assign(process.env, { ML_API_BASE: ML, ML_CLIENT_ID: '1', ML_CLIENT_SECRET: 's' });
  const almacen = await import('../lib/store.js'), mlib = await import('../lib/ml.js');
  await almacen.set('ml:tokens', { access_token: 'x', refresh_token: 'revocado', expires_at: 0, user_id: 777001 });
  await assert.rejects(mlib.validTokens(), (e) => e.status === 401 && /volver a autorizarla/.test(e.message));
  ok('si Mercado Libre ya no acepta la autorización, el panel pide reconectar');
  console.log('\nTodo en orden.'); process.exit(0);
} catch (e) { console.error('\nFALLÓ:', e.stack); process.exit(1); }
