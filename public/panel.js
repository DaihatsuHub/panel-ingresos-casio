import * as C from './calc.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const nf = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 0 }), n1 = new Intl.NumberFormat('es-AR', { maximumFractionDigits: 1 });
const mf = new Intl.NumberFormat('es-AR', { style: 'currency', currency: 'ARS', maximumFractionDigits: 0 });
const NA = '<span class="muted">—</span>';
const plata = (x) => (x == null || isNaN(x) ? NA : mf.format(x));
const pct = (x, signo) => (x == null ? NA : (signo && x > 0 ? '+' : '') + n1.format(x * 100).replace('-', '−') + '%');
const plural = (n, a, b) => `${nf.format(n)} ${n === 1 ? a : b}`;
const fecha = (iso) => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
const CUOTAS = { 0: '1 pago', 3: '3 cuotas', 6: '6 cuotas', 9: '9 cuotas', 12: '12 cuotas', '3-12': '3 a 12 cuotas' };
const MOTIVO = { sinstock: 'Sin stock publicado', manual: 'Pausada a mano', moderacion: 'Moderación de ML', vencida: 'Venció la publicación' };

/* ---------- Configuración: el tipo de cambio, IVA e ingresos brutos se comparten con la solapa Márgenes ---------- */
const LS_M = 'panel-margenes-v2', LS = 'panel-principal-v1';
const lee = (k) => { try { return JSON.parse(localStorage.getItem(k) || '{}') || {}; } catch { return {}; } };
const escribe = (k, o) => { try { localStorage.setItem(k, JSON.stringify({ ...lee(k), ...o })); } catch { /* sin almacenamiento */ } };
const cfg = { minStock: 1, margenMin: 10, diasStock: 7, minVentas: 5, minSemana: 5, tcTipo: 'manual', ...lee(LS).cfg, tc: 1450, iva: 21, iibb: 5 };
for (const k of ['tc', 'iva', 'iibb']) if (typeof lee(LS_M)[k] === 'number') cfg[k] = lee(LS_M)[k];
const guardaCfg = () => { const { tc, iva, iibb, ...r } = cfg; escribe(LS, { cfg: r }); escribe(LS_M, { tc }); };

let D = null, M = null, vis = {}, filtro = 'todas', ampliado = null;
const abiertos = new Set(), largo = {};

async function api(url, body) {
  const r = await fetch(url, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && j.error === 'No autorizado') { mostrarLogin(); throw new Error('La sesión venció. Volvé a entrar.'); }
  if (!r.ok) throw new Error(j.error || `El servidor respondió con un error (${r.status}).`);
  return j;
}
const msg = (id, t, mal) => { $(id).textContent = t; $(id).className = 'msg' + (mal ? ' err' : ''); };

/* ---------- Piezas ---------- */
const nombreOp = (o) => (CUOTAS[o.cu] || 'Sin dato de cuotas') + (o.v ? ` · ${o.v}` : '') + (o.cat ? ' · catálogo' : '');
const linkOp = (o) => (/^https:\/\//.test(o.u) ? `<a href="${esc(o.u)}" target="_blank" rel="noopener">${esc(o.id)}</a>` : esc(o.id));
function prod(g, sec, abre) {
  const k = `${sec}|${g.k}`, ab = abiertos.has(k);
  return `<div class="pr${abre ? '' : ' solo'}">${abre ? `<button type="button" class="tgl" data-abrir="${esc(k)}" aria-expanded="${ab}" aria-label="${ab ? 'Ocultar' : 'Ver'} las opciones de venta de ${esc(g.sku || g.nombre)}">${ab ? '−' : '+'}</button>` : ''}<div><div class="sku">${esc(g.sku) || 'Sin SKU en ML'}</div><div class="nm" title="${esc(g.nombre)}">${esc(g.nombre)}</div></div></div>`;
}
const estadoOp = (o) => (o.estado === 'activa' ? '<span class="pill good">Activa</span>' : o.estado === 'pausada' ? '<span class="pill warn">Pausada</span>' : '<span class="pill mute">Finalizada</span>');
const cM = (x) => (x == null ? '' : x < 0 ? 't-bad' : x < cfg.margenMin / 100 ? 't-warn' : 't-good');
const margenTd = (x, o) => `<td class="${cM(x)}">${pct(x)}${o?.sinEnvio ? '<span class="s2">sin costo de envío</span>' : ''}</td>`;
const diasTxt = (g) => (g.stockHoy == null ? NA : g.stockHoy <= 0 ? '<span class="t-bad">Sin stock</span>' : g.diasStock == null ? NA : g.diasStock > 365 ? 'más de 1 año' : plural(Math.floor(g.diasStock), 'día', 'días'));

function seccion(id, titulo, [corta, larga], ctl, cab, filas, vacio) {
  const n = largo[id] || 25;
  const cuerpo = filas.length ? `<div class="tw" data-tw="${id}" tabindex="0" role="region" aria-label="${titulo}"><table><thead><tr>${cab}</tr></thead><tbody>${filas.slice(0, n).join('')}</tbody></table>${filas.length > n ? `<button type="button" class="btn mini mas" data-mas="${id}">Ver ${Math.min(25, filas.length - n)} más de ${nf.format(filas.length)}</button>` : ''}</div>` : `<p class="vacio">${vacio}</p>`;
  const sel = ampliado === id;
  return `<section id="s-${id}"${sel ? ' class="sel"' : ''}><div class="sh"><div><h2>${titulo}</h2><p class="corto">${corta}</p><p class="largo">${larga}</p></div><button type="button" class="btn mini" data-amp="${id}" aria-label="${sel ? 'Volver a los cinco cuadros' : `Ampliar ${titulo}`}">${sel ? 'Volver a los 5 cuadros' : 'Ampliar'}</button></div>${ctl ? `<div class="ctl">${ctl}</div>` : ''}${cuerpo}</section>`;
}
const ajuste = (k, antes, despues) => `<label class="aj">${antes}<input type="number" min="0" step="1" data-cfg="${k}" value="${cfg[k]}">${despues}</label>`;
const th = (t) => t.map(([x, l]) => `<th scope="col"${l ? ' class="l"' : ''}>${x}</th>`).join('');

/* ---------- Dibujo ---------- */
function dibujar() {
  if (!D) return;
  C.margenes(M, cfg);
  const haySis = Boolean(D.sistema), hayMl = Boolean(D.actualizado);
  const foco = document.activeElement?.dataset?.cfg;
  const falta = !hayMl ? (D.conectado ? 'Todavía no hay datos de Mercado Libre. Tocá “Actualizar todo” para traerlos.' : 'Conectá Mercado Libre para ver esta sección.') : 'Cargá el Excel de tu sistema para ver esta sección.';

  // Encabezado
  if (!/^Reconectar/.test($('conectar').textContent)) $('conectar').hidden = D.conectado;
  $('sync').hidden = !D.conectado;
  $('estado').textContent = (hayMl ? `Todos los productos, sin Casio. Última revisión: ${fecha(D.vivo?.at > D.actualizado ? D.vivo.at : D.actualizado)}. Precios y publicaciones nuevas: ${fecha(D.actualizado)}.` : 'Todos los productos, sin Casio.');
  const av = [];
  if (D.sistema) {
    const d = C.diasDesde(D.sistema.at), sinCosto = M.skus.filter((g) => g.u30 > 0 && g.sis && !(g.sis.costo > 0)).length;
    const sinSku = M.skus.filter((g) => !g.sku && g.ops.some((o) => o.estado !== 'otra')).length, noEsta = M.skus.filter((g) => g.sku && !g.sis && g.ops.some((o) => o.estado !== 'otra')).length;
    if (d > 1) av.push(`<b>El Excel tiene ${plural(Math.floor(d), 'día', 'días')}.</b> El stock y los costos pueden estar desactualizados: cargá uno nuevo.`);
    if (hayMl && (noEsta || sinSku || sinCosto)) av.push(`<b>No se pueden cruzar todos los productos:</b> ${[noEsta && `${plural(noEsta, 'SKU no está', 'SKU no están')} en el Excel`, sinSku && `${plural(sinSku, 'publicación no tiene', 'publicaciones no tienen')} SKU`, sinCosto && `${plural(sinCosto, 'producto con ventas no tiene', 'productos con ventas no tienen')} costo`].filter(Boolean).join(', ')}. <button type="button" class="btn mini" data-ver="cruce">Ver cuáles</button>`);
  }
  if (D.sinLeer) av.push(`<b>${plural(D.sinLeer, 'publicación no se pudo leer', 'publicaciones no se pudieron leer')}</b> en la última actualización.`);
  $('avisos').innerHTML = av.map((x) => `<p>${x}</p>`).join('');

  // Franja superior
  const pa = C.pausadas(M, cfg, D.ignorados), urg = pa.lista.filter((x) => x.urgente).length;
  const v = D.vivo || {}, kp = (t, b, s) => `<div><dt>${t}</dt><dd><b>${b}</b><span>${s}</span></dd></div>`;
  $('kpis').innerHTML =
    kp('Ventas de hoy', hayMl ? mf.format(M.total.fact[0]) : '—', hayMl ? `${plural(M.total.dias[0], 'unidad', 'unidades')} · ayer completo: ${mf.format(M.total.fact[1])}` : 'sin datos todavía') +
    kp('Preguntas sin responder', v.preguntas?.n ?? '—', v.preguntas?.error || (v.preguntas?.vieja ? `la más vieja, del ${fecha(v.preguntas.vieja)}` : v.preguntas ? 'todo respondido' : 'sin datos todavía')) +
    kp('Reclamos abiertos', v.reclamos?.n ?? '—', v.reclamos?.error || (v.reclamos ? 'en Mercado Libre' : 'sin datos todavía')) +
    kp('Sin ninguna opción activa', hayMl && haySis ? nf.format(urg) : '—', 'productos con stock y todo pausado');

  let h = '';
  // 1. Pausadas con stock
  {
    const L = { todas: pa.lista, urgentes: pa.lista.filter((x) => x.urgente), parciales: pa.lista.filter((x) => !x.urgente), ignorados: pa.ign };
    const chips = `<div class="chips" role="group" aria-label="Filtrar pausadas">${[['todas', 'Todas'], ['urgentes', 'Nada activo'], ['parciales', 'Alguna activa'], ['ignorados', 'Ignorados']].map(([k, t]) => `<button type="button" class="chip" data-filtro="${k}" aria-pressed="${filtro === k}">${t}<b>${L[k].length}</b></button>`).join('')}</div>`;
    const ig = filtro === 'ignorados';
    const filas = L[filtro].map((x) => {
      const g = x.g, uno = x.ops.length === 1 ? x.ops[0] : null, mot = [...new Set(x.ops.map((o) => MOTIVO[o.motivo]))].join(' · ');
      const des = x.ops.map((o) => o.pausadaDesde).filter(Boolean).sort()[0];
      const fila = `<tr><td>${prod(g, 'pa', g.ops.length > 1)}</td>
        <td class="l">${x.urgente ? '<span class="pill bad">Nada activo</span>' : `<span class="pill warn">${plural(x.ops.length, 'opción pausada', 'opciones pausadas')}</span>`}<span class="s2">${uno && g.ops.length > 1 ? esc(nombreOp(uno)) : uno ? linkOp(uno) : `${x.ops.length} de ${g.ops.length} opciones`}</span></td>
        <td class="l">${esc(mot)}<span class="s2">${des ? `desde el ${fecha(des)}` : 'desde antes de usar el panel'}</span></td>
        <td>${nf.format(g.stockHoy)}${g.desde ? `<span class="s2">Excel: ${nf.format(g.stock)}</span>` : ''}${x.ig?.volvio ? `<span class="s2 t-warn">ignorado con ${nf.format(x.ig.stock)}, ahora ${nf.format(x.ig.ahora)}</span>` : ''}</td>
        <td>${nf.format(x.ops.reduce((a, o) => a + o.u30, 0))}</td>
        <td>${x.perdida ? mf.format(x.perdida) : NA}</td>
        <td>${ig ? `<span class="s2">ignorado el ${fecha(x.ig.at)}</span><button type="button" class="btn mini" data-ig="0" data-sku="${esc(g.k)}">Volver a alertar</button>` : g.sku ? `<button type="button" class="btn mini" data-ig="1" data-sku="${esc(g.k)}" title="No avisa más hasta que un Excel traiga más stock" aria-label="Ignorar ${esc(g.sku)} hasta que entre stock">Ignorar</button>` : ''}</td></tr>`;
      return fila + (abiertos.has(`pa|${g.k}`) ? g.ops.map((o) => `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td class="l">${estadoOp(o)}</td><td class="l">${o.estado === 'pausada' ? MOTIVO[o.motivo] : NA}</td><td><span class="s2">publicado: ${o.st ?? '—'}</span></td><td>${nf.format(o.u30)}</td><td>${NA}</td><td></td></tr>`).join('') : '');
    });
    h += seccion('pa', 'Pausadas con stock', ig ? ['Vuelven solos cuando entra stock', 'Vuelven solos a la lista cuando un Excel nuevo trae más stock que el último cargado.'] : ['Primero, lo que más venta te hace perder', 'Tu sistema dice que hay stock, pero la publicación está pausada. Primero, lo que más venta te hace perder.'], chips + ajuste('minStock', 'Desde', 'unidades'),
      th([['Producto'], ['Situación', 1], ['Motivo', 1], ['Stock real'], ['Ventas 30 d<br>de lo pausado'], ['Perdés por<br>día (est.)'], ['']]), filas, !hayMl || !haySis ? falta : ig ? 'No hay productos ignorados.' : 'No hay publicaciones pausadas con stock en este filtro.');
  }
  // 2. Más vendidos
  h += seccion('mv', 'Más vendidos en 30 días', ['Tocá + para ver cada opción de venta', 'Suma todas las opciones de venta de cada SKU. El margen del SKU se pondera por las ventas de cada opción; desplegalo para ver cada una.'], '',
    th([['Producto'], ['Ventas 30 d'], ['Facturación 30 d'], ['Precio actual'], ['Margen'], ['Stock alcanza para']]),
    C.masVendidos(M).slice(0, 300).map((g) => {
      const ps = g.ops.filter((o) => o.estado === 'activa' && o.p > 0).map((o) => o.p), a = Math.min(...ps), b = Math.max(...ps);
      return `<tr><td>${prod(g, 'mv', g.ops.length > 1)}</td><td>${nf.format(g.u30)}</td><td>${plata(g.f30)}</td><td>${!ps.length ? '<span class="pill warn">Nada activo</span>' : a === b ? plata(a) : `${plata(a)} a ${plata(b)}`}</td>${margenTd(g.margen, g.ops.length === 1 ? g.ops[0] : null)}<td>${diasTxt(g)}</td></tr>` +
        (abiertos.has(`mv|${g.k}`) ? g.ops.map((o) => `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td>${nf.format(o.u30)}</td><td>${plata(o.f30)}</td><td>${plata(o.p)}${o.pl > o.p ? `<span class="s2">lista ${mf.format(o.pl)}</span>` : ''}</td>${margenTd(o.margen, o)}<td>${estadoOp(o)}</td></tr>`).join('') : '');
    }), !hayMl ? falta : 'No hubo ventas en los últimos 30 días.');
  // 3. Por quedarse sin stock
  h += seccion('ag', 'Por quedarse sin stock', ['Según lo vendido en 30 días', `Vendieron ${cfg.minVentas} unidades o más en 30 días y, a ese ritmo, les queda menos de lo que indicás.`], ajuste('diasStock', 'Avisar con menos de', 'días'),
    th([['Producto'], ['Stock real'], ['Ventas 30 d'], ['Ventas por día'], ['Alcanza para']]),
    C.porAgotarse(M, cfg).map((g) => `<tr><td>${prod(g, 'ag')}</td><td>${nf.format(g.stockHoy)}</td><td>${nf.format(g.u30)}</td><td>${n1.format(g.u30 / 30)}</td><td class="${g.diasStock < 3 ? 't-bad' : 't-warn'}">${diasTxt(g)}</td></tr>`),
    !hayMl || !haySis ? falta : 'Ningún producto está por quedarse sin stock.');
  // 4. Los que más bajaron
  const ba = C.bajas(M, cfg);
  h += seccion('ba', 'Los que más bajaron', [ba.vt == null ? 'Última semana contra la anterior' : `Última semana contra la anterior. Total: ${pct(ba.vt, 1)}`, ba.vt == null ? 'Últimos 7 días completos contra los 7 anteriores.' : `Últimos 7 días completos contra los 7 anteriores. El total sin Casio pasó de ${nf.format(ba.t0)} a ${nf.format(ba.t1)} unidades (${pct(ba.vt, 1)}). El desvío compara cada producto con lo que habría vendido si seguía al total.`], ajuste('minSemana', 'Con al menos', 'ventas previas'),
    th([['Producto'], ['Semana<br>anterior'], ['Última<br>semana'], ['Variación'], ['Esperadas'], ['Desvío'], ['Posible causa', 1]]),
    ba.lista.map((x) => {
      const g = x.g, ps = g.ops.filter((o) => o.estado === 'pausada'), ca = [];
      if (g.stockHoy === 0) ca.push('Sin stock en tu sistema');
      if (ps.length) ca.push(plural(ps.length, 'opción pausada', 'opciones pausadas'));
      if (x.precio > 0.03) ca.push(`Precio promedio ${pct(x.precio, 1)}`);
      const vv = visitasDe(g); if (vv && vv[1] >= 20 && vv[0] / vv[1] - 1 < -0.2) ca.push(`Visitas ${pct(vv[0] / vv[1] - 1, 1)}`);
      return `<tr><td>${prod(g, 'ba', g.ops.length > 1)}</td><td>${nf.format(x.s0)}</td><td>${nf.format(x.s1)}</td><td>${pct(x.variacion)}<span class="s2 corto">${nf.format(x.s0)} → ${nf.format(x.s1)}</span></td><td>${x.esperadas == null ? NA : n1.format(x.esperadas)}</td><td class="${x.desvio <= -0.3 ? 't-bad' : ''}">${pct(x.desvio, 1)}</td><td class="l">${ca.length ? ca.map(esc).join('<br>') : '<span class="muted">Sin causa clara</span>'}</td></tr>` +
        (abiertos.has(`ba|${g.k}`) ? g.ops.map((o) => { const a = C.suma(o.dias, 8, 14), b = C.suma(o.dias, 1, 7); return `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td>${nf.format(a)}</td><td>${nf.format(b)}</td><td>${a ? pct(b / a - 1, 1) : NA}</td><td></td><td></td><td class="l">${estadoOp(o)}</td></tr>`; }).join('') : '');
    }), !hayMl ? falta : 'Ningún producto con ventas suficientes bajó respecto de la semana anterior.');
  // 5. Margen bajo o negativo
  h += seccion('mb', 'Margen bajo o negativo', ['Por opción de venta, solo activas', 'Por opción de venta: un mismo SKU puede dejar bien en 1 pago y perder plata en cuotas. Solo publicaciones activas.'], ajuste('margenMin', 'Avisar debajo de', '%'),
    th([['Producto'], ['Opción de venta', 1], ['Ventas 30 d'], ['Precio actual'], ['Costo en pesos'], ['Ganancia<br>por unidad'], ['Margen']]),
    C.margenBajo(M, cfg).map((o) => `<tr><td>${prod(o.g, 'mb')}</td><td class="l">${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td>${nf.format(o.u30)}</td><td>${plata(o.p)}</td><td>${plata(o.g.costo)}</td><td>${plata(o.ganancia)}</td>${margenTd(o.margen, o)}</tr>`),
    !hayMl || !haySis ? falta : 'Ninguna opción activa está por debajo de ese margen.');

  const pos = Object.fromEntries([...document.querySelectorAll('[data-tw]')].map((x) => [x.dataset.tw, x.scrollTop]));
  $('main').innerHTML = h; $('main').className = `cuadros${ampliado ? ' uno' : ''}`;
  for (const x of document.querySelectorAll('[data-tw]')) x.scrollTop = pos[x.dataset.tw] || 0;
  if (foco) document.querySelector(`[data-cfg="${foco}"]`)?.focus();
  pedirVisitas(ba.lista.slice(0, largo.ba || 25));
}

function visitasDe(g) {
  const ids = [...new Set(g.ops.filter((o) => o.estado !== 'otra').map((o) => o.id))];
  if (!ids.length || ids.some((id) => !vis[id])) return null;
  return ids.reduce((a, id) => [a[0] + vis[id][0], a[1] + vis[id][1]], [0, 0]);
}
let pidiendo = false;
async function pedirVisitas(lista) {
  const ids = [...new Set(lista.flatMap((x) => x.g.ops.filter((o) => o.estado !== 'otra').map((o) => o.id)))].filter((id) => !(id in vis)).slice(0, 60);
  if (!ids.length || pidiendo) return;
  pidiendo = true;
  ids.forEach((id) => { vis[id] = null; });
  try { Object.assign(vis, await api(`/api/panel?visitas=${ids.join(',')}`)); } catch { /* queda sin dato de visitas */ }
  pidiendo = false; dibujar();
}

function verCruce() {
  const act = (g) => g.ops.some((o) => o.estado !== 'otra');
  const bloque = (t, l) => (l.length ? `<div><b>${t} (${l.length})</b><div class="tw" style="max-height:200px;overflow:auto;margin-top:6px"><table><tbody>${l.slice(0, 500).map((g) => `<tr><td>${esc(g.sku) || linkOp(g.ops[0])}</td><td class="l">${esc(g.nombre)}</td></tr>`).join('')}</tbody></table></div></div>` : '');
  dialogo(`<h2 id="dlgT">Productos sin cruzar</h2>${bloque('SKU de Mercado Libre que no están en el Excel', M.skus.filter((g) => g.sku && !g.sis && act(g)))}${bloque('Publicaciones sin SKU', M.skus.filter((g) => !g.sku && act(g)))}${bloque('Con ventas y sin costo en el Excel', M.skus.filter((g) => g.u30 > 0 && g.sis && !(g.sis.costo > 0)))}<div class="acc"><button type="button" class="btn" data-cerrar>Cerrar</button></div>`);
}
function dialogo(h) { $('dlgB').innerHTML = h; if (!$('dlg').open) $('dlg').showModal(); }

/* ---------- Excel ---------- */
let hoja = null, archivo = '', det = null;
$('xls').addEventListener('change', async (e) => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  msg('msgX', 'Leyendo el archivo…');
  const buf = await f.arrayBuffer(), w = new Worker('/lector.js');
  const fin = (r) => {
    w.terminate();
    if (r.error) return msg('msgX', r.error, true);
    hoja = r.hoja; archivo = f.name; det = C.detectar(hoja);
    // Si los títulos son los mismos de la última vez, se usan las columnas que elegiste entonces
    const prev = lee(LS).cols, firma = (hoja[det.fila] || []).join('|');
    if (prev?.firma === firma) { det.col = prev.col; return cargar(); }
    msg('msgX', ''); elegir();
  };
  w.onmessage = (ev) => fin(ev.data); w.onerror = () => fin({ error: 'No pude leer el archivo.' });
  w.postMessage({ buf, nombre: f.name }, [buf]);
});
function elegir() {
  const cab = hoja[det.fila] || [], sel = (k, t) => `<label class="campo">${t}<select data-col="${k}"><option value="-1">— Elegí la columna —</option>${cab.map((c, i) => (String(c).trim() ? `<option value="${i}"${det.col[k] === i ? ' selected' : ''}>${esc(c)}</option>` : '')).join('')}</select></label>`;
  const r = [['sku', 'SKU'], ['nombre', 'Nombre'], ['stock', 'Stock'], ['costo', 'Costo USD']], val = (f, k) => (det.col[k] < 0 ? '' : k === 'sku' || k === 'nombre' ? f[det.col[k]] : (() => { const n = C.numero(f[det.col[k]]); return isNaN(n) ? 'sin dato' : n.toLocaleString('es-AR'); })());
  const ok = det.col.sku >= 0 && det.col.stock >= 0 && det.col.costo >= 0;
  dialogo(`<h2 id="dlgT">Revisá las columnas del Excel</h2><p class="muted">El costo tiene que ser en dólares y sin IVA. La próxima vez, si el archivo tiene los mismos títulos, se carga directo.</p>
    <div class="cols">${sel('sku', 'SKU')}${sel('stock', 'Stock')}${sel('costo', 'Costo en dólares, sin IVA')}${sel('nombre', 'Nombre (opcional)')}</div>
    <div class="tw"><table><thead><tr>${r.map(([, t]) => `<th>${t}</th>`).join('')}</tr></thead><tbody>${hoja.slice(det.fila + 1, det.fila + 5).map((f) => `<tr>${r.map(([k]) => `<td>${esc(val(f, k))}</td>`).join('')}</tr>`).join('')}</tbody></table></div>
    <div class="acc"><button type="button" class="btn" data-cerrar>Cancelar</button><button type="button" class="btn primary" id="cargar"${ok ? '' : ' disabled'}>Cargar</button></div>`);
}
async function cargar() {
  const x = C.extraer(hoja, det.fila, det.col);
  if (!x.filas.length) return msg('msgX', 'No encontré productos con esas columnas. Revisá el archivo.', true);
  msg('msgX', 'Guardando el Excel…');
  try {
    const r = await api('/api/panel', { accion: 'sistema', filas: x.filas, archivo });
    escribe(LS, { cols: { firma: (hoja[det.fila] || []).join('|'), col: det.col } });
    await traer();
    msg('msgX', `Listo: ${plural(r.n, 'producto cargado', 'productos cargados')}.` + (x.repetidos ? ` ${plural(x.repetidos, 'fila repetía', 'filas repetían')} un SKU: sumé su stock.` : '') + (x.sinCosto ? ` ${plural(x.sinCosto, 'producto no tiene', 'productos no tienen')} costo.` : '') + (r.vuelven ? ` ${plural(r.vuelven, 'ignorado volvió', 'ignorados volvieron')} a alertar porque entró stock.` : ''));
  } catch (e) { msg('msgX', e.message, true); }
}

/* ---------- Datos ---------- */
async function traer() { D = await api('/api/panel'); M = C.armar(D); dibujar(); }

let sincronizando = false;
async function sincronizar() {
  if (sincronizando) return;
  sincronizando = true; $('sync').disabled = true; $('sync').textContent = 'Actualizando…';
  let reiniciar = true, fallos = 0;
  try {
    for (;;) {
      let r;
      try { r = await api('/api/panel', { accion: 'actualizar', reiniciar }); fallos = 0; } catch (e) { if (++fallos >= 3) throw e; await new Promise((x) => setTimeout(x, 4000)); continue; }
      if (r.ocupado) { msg('msg', 'Ya hay una actualización en marcha. Esperando que avance…'); await new Promise((x) => setTimeout(x, 5000)); reiniciar = false; continue; }
      reiniciar = false;
      const a = r.avance;
      if (r.listo) break;
      msg('msg', a.fase === 'ventas' ? `Leyendo ventas: día ${Math.min(a.dia + 1, a.dias)} de ${a.dias}…` : a.fase === 'items' ? `Leyendo publicaciones, precios y comisiones: ${nf.format(Math.min(a.tanda * 100, a.ids))} de ${nf.format(a.ids)}…` : 'Buscando tus publicaciones…');
    }
    await traer(); msg('msg', '');
    await rapida();
  } catch (e) { if (!reconectar(e)) msg('msg', `${e.message} Tocá “Actualizar todo” para seguir donde quedó.`, true); }
  sincronizando = false; $('sync').disabled = false; $('sync').textContent = 'Actualizar todo';
}

// Si Mercado Libre ya no acepta la autorización, se muestra el botón para volver a darla.
function reconectar(e) {
  if (!/volver a autorizarla/.test(e.message)) return false;
  $('conectar').hidden = false; $('conectar').textContent = 'Reconectar con Mercado Libre';
  msg('msg', e.message, true);
  return true;
}

async function rapida() {
  if (!D?.conectado || !D.actualizado || document.hidden) return;
  try {
    const r = await api('/api/panel', { accion: 'rapida' });
    if (r.sinDatos) return;
    if (r.corrida !== D.corrida || r.hoy !== D.hoy) return await traer();
    Object.assign(D, { pausadas: r.pausadas, vivo: r.vivo, ventasHoy: r.ventasHoy, desdeHoy: r.desdeHoy });
    if (!sincronizando) msg('msg', '');
    M = C.armar(D); dibujar();
  } catch (e) { if (!reconectar(e) && !sincronizando) msg('msg', `No se pudo hacer la revisión rápida: ${e.message}`, true); }
}

/* ---------- Tipo de cambio ---------- */
async function cotizar() {
  $('tcT').value = cfg.tcTipo; $('tc').value = cfg.tc;
  const base = 'Convierte el costo en dólares a pesos. Es el mismo valor en la solapa Márgenes.';
  $('tcN').textContent = base; $('tcN').className = 'muted';
  if (cfg.tcTipo === 'manual') return;
  try {
    const r = await fetch(`https://dolarapi.com/v1/dolares/${cfg.tcTipo}`, { signal: AbortSignal.timeout(8000) }), j = await r.json();
    if (!r.ok || !(j.venta > 0)) throw 0;
    cfg.tc = j.venta; $('tc').value = cfg.tc; guardaCfg();
    $('tcN').textContent = `Cotización de dolarapi.com del ${fecha(j.fechaActualizacion)}. ${base}`;
    dibujar();
  } catch { $('tcN').textContent = 'No pude traer la cotización. Se usa el último valor: revisalo o escribilo a mano.'; $('tcN').className = 'err'; }
}
$('tcT').addEventListener('change', (e) => { cfg.tcTipo = e.target.value; guardaCfg(); cotizar(); });
$('tc').addEventListener('input', (e) => { const v = parseFloat(e.target.value); if (!(v >= 1)) return; cfg.tc = v; cfg.tcTipo = 'manual'; $('tcT').value = 'manual'; guardaCfg(); dibujar(); });

/* ---------- Eventos ---------- */
document.addEventListener('click', async (e) => {
  const t = e.target.closest('button'); if (!t) return;
  const d = t.dataset;
  if (d.abrir) { abiertos.has(d.abrir) ? abiertos.delete(d.abrir) : abiertos.add(d.abrir); dibujar(); [...document.querySelectorAll('[data-abrir]')].find((b) => b.dataset.abrir === d.abrir)?.focus(); }
  else if (d.amp) { ampliado = ampliado ? null : d.amp; dibujar(); document.querySelector(`[data-amp="${d.amp}"]`)?.focus(); }
  else if (d.mas) { largo[d.mas] = (largo[d.mas] || 25) + 25; dibujar(); }
  else if (d.filtro) { filtro = d.filtro; dibujar(); document.querySelector(`[data-filtro="${filtro}"]`)?.focus(); }
  else if (d.ig) {
    t.disabled = true;
    try { D.ignorados = (await api('/api/panel', { accion: d.ig === '1' ? 'ignorar' : 'reactivar', sku: d.sku })).ignorados; dibujar(); } catch (err) { t.disabled = false; msg('msg', err.message, true); }
  }
  else if (d.ver) verCruce();
  else if ('cerrar' in d) $('dlg').close();
  else if (t.id === 'cargar') { $('dlg').close(); cargar(); }
  else if (t.id === 'sync') sincronizar();
  else if (t.id === 'salir') { await fetch('/api/session', { method: 'DELETE' }).catch(() => {}); location.reload(); }
});
document.addEventListener('change', (e) => {
  const d = e.target.dataset;
  if (d.cfg) { const v = parseFloat(e.target.value); if (v >= 0) { cfg[d.cfg] = v; guardaCfg(); } dibujar(); }
  else if (d.col) { det.col[d.col] = Number(e.target.value); elegir(); $('dlgB').querySelector(`[data-col="${d.col}"]`).focus(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) rapida(); });
setInterval(rapida, 3 * 60000);

function mostrarLogin() { $('login').hidden = false; $('app').hidden = true; $('pw').focus(); }
$('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault(); $('loginErr').textContent = '';
  try {
    const r = await fetch('/api/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: $('pw').value }) }), j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || 'No se pudo entrar.');
    $('pw').value = ''; $('login').hidden = true; iniciar();
  } catch (err) { $('loginErr').textContent = err.message; }
});

async function iniciar() {
  const s = await fetch('/api/session').then((r) => r.json()).catch(() => ({}));
  if (!s.authed) return mostrarLogin();
  $('app').hidden = false;
  const q = new URLSearchParams(location.search);
  if (q.has('ml_error') || q.has('conectado')) history.replaceState(null, '', '/');
  try { await traer(); } catch (e) { return msg('msg', e.message, true); }
  if (q.get('ml_error')) msg('msg', q.get('ml_error'), true);
  cotizar();
  if (!D.conectado) return;
  // La primera vez, o si los precios tienen más de 12 horas, se actualiza todo; si no, alcanza la revisión rápida
  if (!D.actualizado || D.pendiente || C.diasDesde(D.actualizado) > 0.5) sincronizar(); else rapida();
}
iniciar();
