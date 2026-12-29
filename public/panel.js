import * as C from './calc.js';

const $ = (id) => document.getElementById(id);
// La misma página sirve para el panel principal (todo menos Casio) y para el panel CASIO (los SKU del Excel de Ingreso Casio).
const ES_C = document.body.dataset.modo === 'casio', MODO = ES_C ? 'casio' : 'principal', AMBITO = ES_C ? 'solo Casio' : 'sin Casio';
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

let D = null, M = null, vis = {}, filtro = 'todas', ampliado = null, filtroSp = 'stock', vistaMv = '30';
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
const link1 = (o) => (/^https:\/\//.test(o.u) ? `<a href="${esc(o.u)}" target="_blank" rel="noopener">${esc(o.id)}</a>` : esc(o.id));
// Las de catálogo sincronizadas se muestran junto a su publicación original
const linkOp = (o) => link1(o) + (o.dups || []).map((x) => ` <span class="catl" title="Otra publicación del mismo SKU y la misma opción de pago, no sincronizada. Sus ventas se suman acá.">+ ${link1(x)}${x.p && o.p && Math.abs(x.p - o.p) > 1 ? ` · a ${mf.format(x.p)}` : ''}${x.estado !== o.estado ? ` · ${x.estado === 'otra' ? 'finalizada' : x.estado}` : ''}</span>`).join('') + (o.cats || []).map((c) => ` <span class="catl" title="Catálogo sincronizado con ${esc(o.id)}. Sus ventas se suman a esta opción.">+ catálogo ${link1(c)}${c.p && o.p && Math.abs(c.p - o.p) > 1 ? ` · a ${mf.format(c.p)}` : ''}${c.e !== o.e ? ` · ${c.e === 'otra' ? 'finalizada' : c.e}` : ''}</span>`).join('');
function prod(g, sec, abre) {
  const k = `${sec}|${g.k}`, ab = abiertos.has(k);
  return `<div class="pr${abre ? '' : ' solo'}">${abre ? `<button type="button" class="tgl" data-abrir="${esc(k)}" aria-expanded="${ab}" aria-label="${ab ? 'Ocultar' : 'Ver'} las opciones de venta de ${esc(g.sku || g.nombre)}">${ab ? '−' : '+'}</button>` : ''}<div><div class="sku">${esc(g.sku) || 'Sin SKU en ML'}</div><div class="nm" title="${esc(g.nombre)}">${esc(g.nombre)}</div>${g.ops.length === 1 && g.ops[0].dups ? `<span class="s2">${linkOp(g.ops[0])}</span>` : ''}</div></div>`;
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
  const falta = !hayMl ? (D.conectado ? 'Todavía no hay datos de Mercado Libre. Tocá “Actualizar todo” para traerlos.' : 'Conectá Mercado Libre para ver esta sección.') : ES_C ? 'Cargá el Excel en Ingreso Casio para ver esta sección.' : 'Cargá el Excel de tu sistema para ver esta sección.';

  // Encabezado
  if (!/^Reconectar/.test($('conectar').textContent)) $('conectar').hidden = D.conectado;
  $('sync').hidden = !D.conectado;
  $('estado').textContent = (hayMl ? `${ES_C ? 'Solo los SKU del Excel de Ingreso Casio' : 'Todos los productos, sin Casio'}. Última revisión: ${fecha(D.vivo?.at > D.actualizado ? D.vivo.at : D.actualizado)}. Precios y publicaciones nuevas: ${fecha(D.actualizado)}.` : (ES_C ? 'Solo los SKU del Excel de Ingreso Casio.' : 'Todos los productos, sin Casio.'));
  const av = [];
  if (D.sistema) {
    const d = C.diasDesde(D.sistema.at), sinCosto = M.skus.filter((g) => g.u30 > 0 && g.sis && !(g.sis.costo > 0)).length;
    const sinSku = M.skus.filter((g) => !g.sku && g.ops.some((o) => o.estado !== 'otra')).length, noEsta = M.skus.filter((g) => g.sku && !g.sis && g.ops.some((o) => o.estado !== 'otra')).length;
    if (d > 1) av.push(`<b>El Excel ${ES_C ? 'de Ingreso Casio ' : ''}tiene ${plural(Math.floor(d), 'día', 'días')}.</b> El stock y los costos pueden estar desactualizados: cargá uno nuevo${ES_C ? ' en Ingreso Casio' : ''}.`);
    if (hayMl && (noEsta || sinSku || sinCosto)) av.push(`<b>No se pueden cruzar todos los productos:</b> ${[noEsta && `${plural(noEsta, 'SKU no está', 'SKU no están')} en el Excel`, sinSku && `${plural(sinSku, 'publicación no tiene', 'publicaciones no tienen')} SKU`, sinCosto && `${plural(sinCosto, 'producto con ventas no tiene', 'productos con ventas no tienen')} costo`].filter(Boolean).join(', ')}. <button type="button" class="btn mini" data-ver="cruce">Ver cuáles</button>`);
  }
  if (D.sinLeer) av.push(`<b>${plural(D.sinLeer, 'publicación no se pudo leer', 'publicaciones no se pudieron leer')}</b> en la última actualización.`);
  $('avisos').innerHTML = av.map((x) => `<p>${x}</p>`).join('');

  // Franja superior
  const pa = C.pausadas(M, cfg, D.ignorados), urg = pa.lista.filter((x) => x.urgente).length;
  const kp = (t, b, s) => `<div><dt>${t}</dt><dd><b>${b}</b><span>${s}</span></dd></div>`;
  const ped30 = C.suma(D.pedidos || [], 0, 29), fac30 = C.suma(M.total.fact, 0, 29), ped0 = (D.pedidos || [])[0] || 0;
  $('kpis').innerHTML =
    kp('Ventas de hoy', hayMl ? mf.format(M.total.fact[0]) : '—', hayMl ? `${plural(ped0, 'venta', 'ventas')} · ${plural(M.total.dias[0], 'unidad', 'unidades')}` : 'sin datos todavía') +
    kp('Facturación 30 días', hayMl ? mf.format(fac30) : '—', hayMl ? `${plural(ped30, 'venta', 'ventas')} · ${plural(C.suma(M.total.dias, 0, 29), 'unidad', 'unidades')}` : 'sin datos todavía') +
    kp('Ticket promedio 30 días', hayMl && ped30 ? mf.format(fac30 / ped30) : '—', 'facturación ÷ cantidad de ventas') +
    (ES_C ? kp('Sin publicar con stock', hayMl && haySis ? nf.format(C.sinPublicar(M).filter((x) => x.stock > 0).length) : '—', 'SKU de Casio sin ninguna publicación')
      : kp('Sin ninguna opción activa', hayMl && haySis ? nf.format(urg) : '—', 'productos con stock y todo pausado'));

  let h = '';
  // 1. Pausadas con stock (principal) o Sin publicar (CASIO)
  if (ES_C) {
    const todos = C.sinPublicar(M), conStock = todos.filter((x) => x.stock > 0), L = filtroSp === 'stock' ? conStock : todos;
    const chips = `<div class="chips" role="group" aria-label="Filtrar sin publicar">${[['stock', 'Con stock', conStock.length], ['todos', 'Todos', todos.length]].map(([k, t, n]) => `<button type="button" class="chip" data-fsp="${k}" aria-pressed="${filtroSp === k}">${t}<b>${n}</b></button>`).join('')}</div>`;
    h += seccion('sp', 'Sin publicar', ['SKU de Casio sin ninguna publicación activa ni pausada', 'SKU del Excel de Ingreso Casio que no tienen ninguna publicación activa ni pausada en Mercado Libre. Primero los que tienen más stock.'], chips,
      th([['Producto'], ['Stock'], ['Último ingreso'], ['Costo USD'], ['']]),
      L.map((x) => `<tr><td><div class="pr solo"><div><div class="sku">${esc(x.sku)}</div><div class="nm" title="${esc(x.nombre)}">${esc(x.nombre)}</div></div></div></td><td>${nf.format(x.stock || 0)}</td><td>${x.fecha ? esc(fechaCorta(x.fecha)) : NA}</td><td>${x.costo > 0 ? `US$ ${x.costo.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : NA}</td><td><a class="btn mini" href="${esc(buscarMl(x.sku))}" target="_blank" rel="noopener" title="Buscar ${esc(x.sku)} en Mercado Libre">Buscar en ML</a></td></tr>`),
      !hayMl || !haySis ? falta : filtroSp === 'stock' ? 'Todos los SKU con stock tienen publicación.' : 'Todos los SKU tienen publicación.');
  } else {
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
        <td>${uno ? stockCelda(uno) : '<span class="s2">Desplegá para cambiar cada una</span>'}</td>
        <td>${ig ? `<span class="s2">ignorado el ${fecha(x.ig.at)}</span><button type="button" class="btn mini" data-ig="0" data-sku="${esc(g.k)}">Volver a alertar</button>` : g.sku ? `<button type="button" class="btn mini" data-ig="1" data-sku="${esc(g.k)}" title="No avisa más hasta que un Excel traiga más stock" aria-label="Ignorar ${esc(g.sku)} hasta que entre stock">Ignorar</button>` : ''}</td></tr>`;
      return fila + (abiertos.has(`pa|${g.k}`) ? g.ops.map((o) => `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td class="l">${estadoOp(o)}</td><td class="l">${o.estado === 'pausada' ? MOTIVO[o.motivo] : NA}</td><td></td><td>${nf.format(o.u30)}</td><td>${o.estado === 'pausada' ? stockCelda(o) : nf.format(o.st ?? 0)}</td><td></td></tr>`).join('') : '');
    });
    h += seccion('pa', 'Pausadas con stock', ig ? ['Vuelven solos cuando entra stock', 'Vuelven solos a la lista cuando un Excel nuevo trae más stock que el último cargado.'] : ['Primero, lo que más venta te hace perder', 'Tu sistema dice que hay stock, pero la publicación está pausada. Primero, lo que más venta te hace perder. Si la pausa es por falta de stock, al cargar stock en Mercado Libre se reactiva sola.'], chips + ajuste('minStock', 'Desde', 'unidades'),
      th([['Producto'], ['Situación', 1], ['Motivo', 1], ['Stock real'], ['Ventas 30 d<br>de lo pausado'], ['Stock en<br>Mercado Libre'], ['']]), filas, !hayMl || !haySis ? falta : ig ? 'No hay productos ignorados.' : 'No hay publicaciones pausadas con stock en este filtro.');
  }
  // 2. Más vendidos (30 días u hoy)
  {
    const hoy = vistaMv === 'hoy';
    const chips = `<div class="chips" role="group" aria-label="Período">${[['30', 'Últimos 30 días'], ['hoy', 'Hoy']].map(([k, t]) => `<button type="button" class="chip" data-vmv="${k}" aria-pressed="${vistaMv === k}">${t}</button>`).join('')}</div>`;
    const lista = hoy ? C.vendidosHoy(M) : C.masVendidos(M);
    h += seccion('mv', hoy ? 'Vendidos hoy' : 'Más vendidos en 30 días', hoy ? ['Lo vendido en el día, hasta ahora', `Unidades vendidas hoy, ${AMBITO}, hasta este momento. Se actualiza solo cada 3 minutos con la página abierta.`] : ['Tocá + para ver cada opción de venta', 'Suma todas las opciones de venta de cada SKU. El margen del SKU se pondera por las ventas de cada opción; desplegalo para ver cada una.'], chips,
      th([['Producto'], [hoy ? 'Vendidas hoy' : 'Ventas 30 d'], [hoy ? 'Facturación hoy' : 'Facturación 30 d'], ['Precio actual'], ['Margen'], ['Stock alcanza para']]),
      lista.slice(0, 300).map((g) => {
        const ps = g.ops.filter((o) => o.estado === 'activa' && o.p > 0).map((o) => o.p), a = Math.min(...ps), b = Math.max(...ps);
        const u = hoy ? g.dias[0] : g.u30, f = hoy ? g.fact[0] : g.f30;
        return `<tr><td>${prod(g, 'mv', g.ops.length > 1)}</td><td>${nf.format(u)}</td><td>${plata(f)}</td><td>${!ps.length ? '<span class="pill warn">Nada activo</span>' : a === b ? plata(a) : `${plata(a)} a ${plata(b)}`}</td>${margenTd(g.margen, g.ops.length === 1 ? g.ops[0] : null)}<td>${diasTxt(g)}</td></tr>` +
          (abiertos.has(`mv|${g.k}`) ? g.ops.map((o) => `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td>${nf.format(hoy ? o.dias[0] : o.u30)}</td><td>${plata(hoy ? o.fact[0] : o.f30)}</td><td>${plata(o.p)}${o.pl > o.p ? `<span class="s2">lista ${mf.format(o.pl)}</span>` : ''}</td>${margenTd(o.margen, o)}<td>${estadoOp(o)}</td></tr>`).join('') : '');
      }), !hayMl ? falta : hoy ? 'Todavía no hubo ventas hoy.' : 'No hubo ventas en los últimos 30 días.');
  }
  // Gráficos por día
  {
    const dias = Array.from({ length: 31 }, (_, i) => 30 - i); // de hace 30 días a hoy
    const ped = D.pedidos || [];
    const pts = dias.map((d) => ({ d, f: diaTxt(d), v: ped[d] || 0, u: M.total.dias[d], fa: M.total.fact[d], t: ped[d] ? M.total.fact[d] / ped[d] : null }));
    h += cuadroGrafico('gv', 'Ventas por día', `Cantidad de ventas de cada día, ${AMBITO}. Hoy va hasta este momento.`, !hayMl ? '' : graficoBarras(pts), !hayMl ? falta : '', pts, (p) => [nf.format(p.v), plural(p.u, 'unidad', 'unidades')]);
    h += cuadroGrafico('gt', 'Ticket promedio por día', `Facturación del día ÷ cantidad de ventas, ${AMBITO}.`, !hayMl ? '' : graficoLinea(pts), !hayMl ? falta : '', pts, (p) => [p.t == null ? '—' : mf.format(p.t), plural(p.v, 'venta', 'ventas')]);
  }
  // 4. Los que más bajaron
  const ba = C.bajas(M, cfg);
  h += seccion('ba', 'Los que más bajaron', [ba.vt == null ? 'Última semana contra la anterior' : `Última semana contra la anterior. Total: ${pct(ba.vt, 1)}`, ba.vt == null ? 'Últimos 7 días completos contra los 7 anteriores.' : `Últimos 7 días completos contra los 7 anteriores. El total (${AMBITO}) pasó de ${nf.format(ba.t0)} a ${nf.format(ba.t1)} unidades (${pct(ba.vt, 1)}). El desvío compara cada producto con lo que habría vendido si seguía al total. Solo productos con stock en tu sistema.`], ajuste('minSemana', 'Con al menos', 'ventas previas'),
    th([['Producto'], ['Semana<br>anterior'], ['Última<br>semana'], ['Variación'], ['Esperadas'], ['Desvío'], ['Posible causa', 1], ['Precio nuevo']]),
    ba.lista.map((x) => {
      const g = x.g, ps = g.ops.filter((o) => o.estado === 'pausada'), ca = [];
      if (g.stockHoy === 0) ca.push('Sin stock en tu sistema');
      if (ps.length) ca.push(plural(ps.length, 'opción pausada', 'opciones pausadas'));
      if (x.precio > 0.03) ca.push(`Precio promedio ${pct(x.precio, 1)}`);
      const vv = visitasDe(g); if (vv && vv[1] >= 20 && vv[0] / vv[1] - 1 < -0.2) ca.push(`Visitas ${pct(vv[0] / vv[1] - 1, 1)}`);
      return `<tr><td>${prod(g, 'ba', g.ops.length > 1)}</td><td>${nf.format(x.s0)}</td><td>${nf.format(x.s1)}</td><td>${pct(x.variacion)}<span class="s2 corto">${nf.format(x.s0)} → ${nf.format(x.s1)}</span></td><td>${x.esperadas == null ? NA : n1.format(x.esperadas)}</td><td class="${x.desvio <= -0.3 ? 't-bad' : ''}">${pct(x.desvio, 1)}</td><td class="l">${ca.length ? ca.map(esc).join('<br>') : '<span class="muted">Sin causa clara</span>'}</td><td>${g.ops.length === 1 ? precioCelda(g.ops[0]) : '<span class="s2">Desplegá para elegir la opción</span>'}</td></tr>` +
        (abiertos.has(`ba|${g.k}`) ? g.ops.map((o) => { const a = C.suma(o.dias, 8, 14), b = C.suma(o.dias, 1, 7); return `<tr class="op"><td>${esc(nombreOp(o))}<span class="s2">${linkOp(o)}</span></td><td>${nf.format(a)}</td><td>${nf.format(b)}</td><td>${a ? pct(b / a - 1, 1) : NA}</td><td></td><td></td><td class="l">${estadoOp(o)}</td><td>${precioCelda(o)}</td></tr>`; }).join('') : '');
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

/* ---------- Gráficos ---------- */
const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
function diaTxt(d) { const x = new Date(Date.parse(D.hoy + 'T12:00:00-03:00') - d * 864e5); return `${x.getUTCDate()} ${MESES[x.getUTCMonth()]}`; }
const GW = 640, GH = 230, GL = 64, GR = 12, GT = 14, GB = 30; // tamaño y márgenes del dibujo
function escalaY(max) {
  const paso = [1, 2, 2.5, 5, 10].map((k) => k * 10 ** Math.floor(Math.log10(Math.max(max, 1) / 4))).find((k) => max / k <= 4) || 1;
  const tope = Math.max(paso, Math.ceil(max / paso) * paso);
  return { tope, marcas: Array.from({ length: Math.round(tope / paso) + 1 }, (_, i) => i * paso) };
}
function ejes(pts, esc, fmt) {
  const y = (v) => GT + (GH - GT - GB) * (1 - v / esc.tope), x = (i) => GL + ((GW - GL - GR) * (i + 0.5)) / pts.length;
  const grid = esc.marcas.map((v) => `<line x1="${GL}" x2="${GW - GR}" y1="${y(v)}" y2="${y(v)}" class="g-grid"/><text x="${GL - 8}" y="${y(v) + 4}" class="g-ax" text-anchor="end">${fmt(v)}</text>`).join('');
  const etq = pts.map((p, i) => ((pts.length - 1 - i) % 5 === 0 ? `<text x="${x(i)}" y="${GH - 10}" class="g-ax" text-anchor="middle">${p.d === 0 ? 'hoy' : p.f}</text>` : '')).join('');
  return { y, x, base: grid + etq };
}
const corto = (v) => (v >= 1e6 ? `${n1.format(v / 1e6)} M` : v >= 1e3 ? `${nf.format(v / 1e3)} mil` : nf.format(v));
function graficoBarras(pts) {
  const esc = escalaY(Math.max(...pts.map((p) => p.v))), e = ejes(pts, esc, nf.format);
  const ancho = (GW - GL - GR) / pts.length - 2, b0 = e.y(0);
  const barras = pts.map((p, i) => {
    const top = e.y(p.v), alto = Math.max(0, b0 - top), r = Math.min(4, alto, ancho / 2), x0 = e.x(i) - ancho / 2;
    return alto ? `<path class="g-bar${p.d === 0 ? ' hoy' : ''}" d="M${x0},${b0}V${top + r}q0,-${r} ${r},-${r}H${x0 + ancho - r}q${r},0 ${r},${r}V${b0}Z"/>` : '';
  }).join('');
  return svg(e.base + barras + `<line x1="${GL}" x2="${GW - GR}" y1="${b0}" y2="${b0}" class="g-base"/>`, pts, e);
}
function graficoLinea(pts) {
  const con = pts.map((p, i) => [p, i]).filter(([p]) => p.t != null);
  if (!con.length) return '';
  const esc = escalaY(Math.max(...con.map(([p]) => p.t))), e = ejes(pts, esc, corto);
  const completos = con.filter(([p]) => p.d > 0), hoy = con.find(([p]) => p.d === 0);
  const linea = completos.map(([p, i], n) => `${n ? 'L' : 'M'}${e.x(i)},${e.y(p.t)}`).join('');
  const ult = completos[completos.length - 1];
  const parcial = hoy && ult ? `<path class="g-line parcial" d="M${e.x(ult[1])},${e.y(ult[0].t)}L${e.x(hoy[1])},${e.y(hoy[0].t)}"/><circle class="g-hoy" cx="${e.x(hoy[1])}" cy="${e.y(hoy[0].t)}" r="4.5"/>` : '';
  return svg(e.base + `<line x1="${GL}" x2="${GW - GR}" y1="${e.y(0)}" y2="${e.y(0)}" class="g-base"/><path class="g-line" d="${linea}"/>` + parcial + '<circle class="g-punto" r="5" cx="-20" cy="-20"/>', pts, e, (i) => (pts[i].t == null ? null : e.y(pts[i].t)));
}
// Zonas invisibles, una por día, para el detalle al pasar el mouse o tocar
function svg(cuerpo, pts, e, yPunto) {
  const w = (GW - GL - GR) / pts.length;
  const zonas = pts.map((p, i) => `<rect class="g-zona" data-i="${i}" x="${e.x(i) - w / 2}" y="${GT}" width="${w}" height="${GH - GT - GB}"${yPunto ? ` data-y="${yPunto(i) ?? ''}"` : ''}/>`).join('');
  return `<svg viewBox="0 0 ${GW} ${GH}" class="g" role="img" aria-hidden="true"><line class="g-cruz" x1="-20" x2="-20" y1="${GT}" y2="${GH - GB}"/>${cuerpo}${zonas}</svg>`;
}
function cuadroGrafico(id, titulo, desc, dibujo, vacio, pts, detalle) {
  const tabla = `<table class="sr"><caption>${titulo}</caption><thead><tr><th scope="col">Día</th><th scope="col">${titulo.split(' por ')[0]}</th></tr></thead><tbody>${pts.map((p) => `<tr><td>${p.f}</td><td>${detalle(p)[0]}</td></tr>`).join('')}</tbody></table>`;
  graficos[id] = { pts, detalle };
  return `<section id="s-${id}" class="graf"><div class="sh"><div><h2>${titulo}</h2><p>${desc}</p></div></div>${dibujo ? `<div class="gw" data-g="${id}">${dibujo}<div class="g-tip" hidden></div></div>${tabla}` : `<p class="vacio">${vacio || 'Todavía no hay ventas para mostrar.'}</p>`}</section>`;
}
const graficos = {};
function moverGrafico(e) {
  const z = e.target.closest?.('.g-zona'), cont = e.target.closest?.('.gw');
  document.querySelectorAll('.gw').forEach((c) => { if (c !== cont) ocultarTip(c); });
  if (!z || !cont) return;
  const g = graficos[cont.dataset.g], p = g.pts[z.dataset.i], [a, b] = g.detalle(p), sv = cont.querySelector('svg');
  const cx = Number(z.getAttribute('x')) + Number(z.getAttribute('width')) / 2;
  const cr = sv.querySelector('.g-cruz'); cr.setAttribute('x1', cx); cr.setAttribute('x2', cx);
  const pu = sv.querySelector('.g-punto'); if (pu) { pu.setAttribute('cx', z.dataset.y ? cx : -20); pu.setAttribute('cy', z.dataset.y || -20); }
  const tip = cont.querySelector('.g-tip'); tip.hidden = false;
  tip.innerHTML = `<b>${a}</b><span>${p.d === 0 ? 'hoy, hasta ahora' : p.f} · ${b}</span>`;
  const k = sv.getBoundingClientRect().width / GW, izq = cx * k;
  tip.style.left = `${Math.min(Math.max(izq - tip.offsetWidth / 2, 0), cont.clientWidth - tip.offsetWidth)}px`;
}
function ocultarTip(c) { const t = c.querySelector('.g-tip'); if (t) t.hidden = true; c.querySelectorAll('.g-cruz').forEach((l) => { l.setAttribute('x1', -20); l.setAttribute('x2', -20); }); c.querySelectorAll('.g-punto').forEach((x) => x.setAttribute('cx', -20)); }
document.addEventListener('pointermove', moverGrafico);
document.addEventListener('pointerdown', moverGrafico);

/* ---------- Búsquedas y fechas ---------- */
function buscarMl(q) { return 'https://listado.mercadolibre.com.ar/' + encodeURIComponent(String(q).trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')); }
function fechaCorta(f) { const m = String(f).match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : String(f); }

/* ---------- Cambiar el precio eligiendo la promoción (igual que en Márgenes) ---------- */
const precios = {}; // precio escrito por opción, para no perderlo al repintar
function precioCelda(o) {
  if (o.estado !== 'activa' && o.estado !== 'pausada') return '';
  return `<div class="stk"><input type="number" inputmode="numeric" min="1" step="1" placeholder="${o.p ? Math.round(o.p) : ''}" value="${precios[o.k] ?? ''}" data-pr="${esc(o.k)}" aria-label="Precio nuevo de ${esc(o.id)}"><button type="button" class="btn mini" data-apr="${esc(o.k)}">Aplicar</button></div>`;
}
document.addEventListener('input', (e) => { if (e.target.dataset?.pr) precios[e.target.dataset.pr] = e.target.value; });
const TIPO = { SIN_PROMO: 'Sin descuento', DEAL: 'Campaña de Mercado Libre', PRICE_DISCOUNT: 'Descuento propio', MARKETPLACE_CAMPAIGN: 'Campaña con aporte de ML', DOD: 'Oferta del día', LIGHTNING: 'Oferta relámpago', PRE_NEGOTIATED: 'Pre-acordada', SELLER_CAMPAIGN: 'Campaña del vendedor', SMART: 'Campaña automática', VOLUME: 'Descuento por volumen' };
const EST = { started: 'vigente', candidate: 'disponible para sumarse', pending: 'programada' };
const ACC = { lista: 'Dejar este precio sin descuento', cambiar: 'Cambiar el precio de esta publicación dentro de la campaña', sumar: 'Sumar esta publicación a la campaña con este precio', recrear: 'Reemplazar tu descuento propio por uno con este precio' };
function opcionPromo(o, primera) {
  const rango = o.min != null || o.max != null ? `<span class="s2">Precio permitido en esta campaña: ${o.min != null ? mf.format(o.min) : '—'} a ${o.max != null ? mf.format(o.max) : '—'}</span>` : '';
  return `<label class="opt${o.puede ? '' : ' off'}"><input type="radio" name="promo" value="${esc(o.promoId)}"${o.puede ? (primera ? ' checked' : '') : ' disabled'}><span><b>${esc(o.nombre)}</b> <span class="muted">${esc(TIPO[o.tipo] || o.tipo)}${o.estado ? ' · ' + esc(EST[o.estado] || o.estado) : ''}</span>${o.puede ? `<span class="s2">${esc(o.accionTexto || ACC[o.accion] || '')}</span>${rango}${o.nota ? `<span class="s2">${esc(o.nota)}</span>` : ''}` : `<span class="s2 t-bad">${esc(o.motivo)}</span>${rango}`}</span></label>`;
}
let aplicando = null;
const buscarOp = (k) => { for (const g of M.skus) for (const o of g.ops) { if (o.k === k) return { o, g }; for (const x of o.dups || []) if (x.k === k) return { o: x, g, de: o }; } return {}; };
async function pedirPrecio(k, fijo) {
  const { o, g } = buscarOp(k), precio = Math.round(fijo || Number(precios[k]));
  if (!o) return;
  if (!(precio > 0)) { const i = [...document.querySelectorAll('[data-pr]')].find((x) => x.dataset.pr === k); if (i) { i.classList.add('mal'); i.focus(); } return; }
  aplicando = { k, id: o.id, precio, g };
  dialogo(`<h2 id="dlgT">Aplicar precio</h2><p>Consultando las promociones de ${esc(o.id)} en Mercado Libre…</p>`);
  let j;
  try { j = await api('/api/apply-price', { itemId: o.id, price: precio, mode: 'preview' }); } catch (e) { j = { error: e.message }; }
  if (aplicando?.k !== k) return;
  if (j.error) return dialogo(`<h2 id="dlgT">Aplicar precio</h2><p class="err">${esc(j.error)}</p><div class="acc"><button type="button" class="btn" data-cerrar>Cerrar</button></div>`);
  aplicando.esperado = j.precioActual; aplicando.info = j;
  const costo = g.costo, r = costo ? C.resto(o, precio, cfg) : null, mg = r != null ? r / costo - 1 : null;
  let primera = true;
  const opciones = (j.opciones || []).map((x) => { const h = opcionPromo(x, x.puede && primera); if (x.puede) primera = false; return h; }).join('');
  dialogo(`<h2 id="dlgT">Aplicar precio</h2><p><b>${esc(g.sku || g.nombre)}</b> · ${esc(o.id)} · ${esc(nombreOp(o))}</p>
    <table class="pre"><tbody><tr><td class="l">Precio final actual</td><td>${plata(j.precioActual)}</td></tr><tr><td class="l">Precio que querés aplicar</td><td><b>${plata(j.precioNuevo)}</b></td></tr><tr><td class="l">Margen con ese precio</td><td class="${cM(mg)}">${pct(mg)}</td></tr></tbody></table>
    ${j.ok ? '<p>Elegí cómo aplicar el precio:</p>' : `<p class="err">${esc(j.motivo)}</p>`}<div class="opts">${opciones}</div>${j.ok ? '<div class="ajustes" data-ajustes></div>' : ''}
    <div class="acc"><button type="button" class="btn" data-cerrar>${j.ok ? 'Cancelar' : 'Cerrar'}</button>${j.ok ? '<button type="button" class="btn primary" data-prgo>Aplicar en la opción elegida</button>' : ''}</div>`);
  window.Ajustes?.iniciar($('dlgB'), j, plata, esc);
}
async function confirmarPrecio() {
  const a = aplicando, sel = $('dlgB').querySelector('input[name="promo"]:checked');
  if (!a || !sel) return;
  const aj = window.Ajustes ? window.Ajustes.pedido($('dlgB'), a.info, sel.value) : { ajustar: [], sacar: [] };
  dialogo('<h2 id="dlgT">Aplicar precio</h2><p>Aplicando el precio en Mercado Libre… no cierres esta ventana.</p>');
  let j;
  try { j = await api('/api/apply-price', { itemId: a.id, price: a.precio, mode: 'apply', promoId: sel.value, confirm: true, expected: a.esperado, ajustar: aj.ajustar, sacar: aj.sacar }); } catch (e) { j = { error: e.message }; }
  aplicando = null;
  if (!(j.ok && j.aplicado)) return dialogo(`<h2 id="dlgT">Aplicar precio</h2><p class="err">${esc(j.motivo || j.error || 'No se pudo aplicar.')}</p><div class="acc"><button type="button" class="btn" data-cerrar>Cerrar</button></div>`);
  delete precios[a.k];
  const nom = j.opcion ? ` en “${esc(j.opcion.nombre)}”` : '';
  // Otras publicaciones iguales (misma opción de pago, no sincronizadas): se ofrece el mismo precio
  const { o } = buscarOp(a.k), base = o?.dups ? o : null, otras = base ? base.dups : [];
  const ofrecer = otras.map((x) => `<button type="button" class="btn" data-prdup="${esc(x.k)}" data-precio="${a.precio}">Aplicar ${mf.format(a.precio)} también en ${esc(x.id)}</button>`).join('');
  dialogo(`<h2 id="dlgT">Aplicar precio</h2>${j.coincide === false ? `<p class="t-warn">Se aplicó el precio${nom}, pero Mercado Libre muestra ahora ${mf.format(j.precioFinal)}: hay otra promoción vigente con un precio menor.</p>` : `<p class="t-good">Listo: el precio final quedó en ${mf.format(j.precioFinal || a.precio)}${j.sinPromo ? ', sin promoción' : nom}.</p>`}
    ${window.Ajustes ? window.Ajustes.resultado(j, plata, esc) : ''}${ofrecer ? `<p>Este SKU tiene otra publicación con la misma opción de pago:</p><div class="acc" style="justify-content:flex-start">${ofrecer}</div>` : ''}
    <p class="muted" data-refresco>Actualizando los datos de este SKU…</p><div class="acc"><button type="button" class="btn primary" data-cerrar>Cerrar</button></div>`);
  const ids = [...new Set(a.g.ops.flatMap((x) => [x.id, ...(x.dups || []).map((y) => y.id), ...(x.cats || []).map((y) => y.id)]))].slice(0, 20);
  try { await api('/api/panel', { accion: 'refrescar', ids }); await traer(); const el = $('dlgB').querySelector('[data-refresco]'); if (el) { el.textContent = 'Los datos de este SKU ya están actualizados.'; el.className = 't-good'; } }
  catch { const el = $('dlgB').querySelector('[data-refresco]'); if (el) el.textContent = 'No se pudieron actualizar los datos: tocá “Actualizar todo” más tarde.'; }
}

/* ---------- Stock desde "Pausadas con stock" ---------- */
function stockCelda(o) {
  return `<div class="stk"><input type="number" inputmode="numeric" min="0" step="1" value="${o.st ?? ''}" data-st="${esc(o.k)}" aria-label="Stock en Mercado Libre de ${esc(o.id)}${o.v ? ` (${esc(o.v)})` : ''}"><button type="button" class="btn mini" data-gst="${esc(o.k)}">Guardar</button></div>`;
}
async function guardarStock(k, boton) {
  const o = M.skus.flatMap((g) => g.ops).find((x) => x.k === k), inp = [...document.querySelectorAll('[data-st]')].find((x) => x.dataset.st === k);
  const q = Number(inp?.value);
  if (!o || !Number.isInteger(q) || q < 0) { if (inp) inp.classList.add('mal'); return; }
  const [itemId, variationId] = k.split(':');
  boton.disabled = true; boton.textContent = 'Guardando…';
  try {
    const j = await api('/api/update-stock', { itemId, variationId, mode: 'apply', quantity: q, confirm: true, expected: o.st ?? undefined });
    if (!j.ok) throw new Error(j.motivo || 'Mercado Libre no aceptó el cambio.');
    const ids = [...new Set(o.g.ops.map((x) => x.id))].slice(0, 20); // el SKU completo: las sincronizadas también cambian
    await api('/api/panel', { accion: 'refrescar', ids }).catch(() => {});
    if (ids.length > 1) setTimeout(() => api('/api/panel', { accion: 'refrescar', ids }).then(traer).catch(() => {}), 12000);
    await traer();
    msg('msg', j.sinCambio ? `${itemId} ya tenía ${nf.format(q)} de stock.`
      : `Listo: el stock de ${itemId}${o.v ? ` (${o.v})` : ''} pasó de ${nf.format(j.anterior)} a ${nf.format(j.nuevo)}.` + (j.estado === 'active' ? ' La publicación quedó activa.' : j.estado === 'paused' && q > 0 ? ' Sigue pausada: estaba pausada a mano, hay que reactivarla en Mercado Libre.' : ''));
  } catch (e) { boton.disabled = false; boton.textContent = 'Guardar'; msg('msg', e.message, true); }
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
    if (det.fijo) return cargar(); // formato actual del sistema: columnas fijas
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
async function traer() { D = await api(`/api/panel${ES_C ? '?modo=casio' : ''}`); M = C.armar(D); dibujar(); }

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
  if (document.activeElement?.dataset?.st || document.activeElement?.dataset?.pr || $('dlg').open) return; // no se repinta mientras escribís o con una ventana abierta
  try {
    const r = await api('/api/panel', { accion: 'rapida', modo: MODO });
    if (r.sinDatos) return;
    if (r.corrida !== D.corrida || r.hoy !== D.hoy) return await traer();
    Object.assign(D, { pausadas: r.pausadas, vivo: r.vivo, ventasHoy: r.ventasHoy, desdeHoy: r.desdeHoy });
    if (D.pedidos) D.pedidos[0] = r.pedidosHoy ?? D.pedidos[0];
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
    try { D.ignorados = (await api('/api/panel', { accion: d.ig === '1' ? 'ignorar' : 'reactivar', sku: d.sku, modo: MODO })).ignorados; dibujar(); } catch (err) { t.disabled = false; msg('msg', err.message, true); }
  }
  else if (d.gst) guardarStock(d.gst, t);
  else if (d.apr) pedirPrecio(d.apr);
  else if (d.fsp) { filtroSp = d.fsp; dibujar(); document.querySelector(`[data-fsp="${filtroSp}"]`)?.focus(); }
  else if (d.vmv) { vistaMv = d.vmv; dibujar(); document.querySelector(`[data-vmv="${vistaMv}"]`)?.focus(); }
  else if (d.prgo != null) confirmarPrecio();
  else if (d.prdup) pedirPrecio(d.prdup, Number(d.precio));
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
document.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.dataset?.pr) { e.preventDefault(); pedirPrecio(e.target.dataset.pr); return; } if (e.key === 'Enter' && e.target.dataset?.st) { const b = [...document.querySelectorAll('[data-gst]')].find((x) => x.dataset.gst === e.target.dataset.st); if (b) guardarStock(e.target.dataset.st, b); } });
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
  if (q.has('ml_error') || q.has('conectado')) history.replaceState(null, '', location.pathname);
  try { await traer(); } catch (e) { return msg('msg', e.message, true); }
  if (q.get('ml_error')) msg('msg', q.get('ml_error'), true);
  cotizar();
  if (!D.conectado) return;
  // La primera vez, o si los precios tienen más de 12 horas, se actualiza todo; si no, alcanza la revisión rápida
  if (!D.actualizado || D.pendiente || C.diasDesde(D.actualizado) > 0.5) sincronizar(); else rapida();
}
iniciar();
