// Aplicar un precio en una promoción de una publicación.
//
// Promociones en las que el vendedor elige el precio:
//  - DEAL (campañas tradicionales de Mercado Libre, p. ej. "Navidad") y SELLER_CAMPAIGN: para bajar el precio se
//    cambia con PUT; para subirlo (Mercado Libre solo deja bajar) se saca la publicación y se vuelve a sumar con
//    el precio nuevo. Si es candidata, se suma con POST.
//  - PRICE_DISCOUNT (descuento propio): no se edita; se elimina y se vuelve a crear (con restauración si falla).
//  - SIN_PROMO: sacar la publicación de sus promociones editables y dejar el precio nuevo como precio de venta,
//    sin descuento (para cuando el precio no entra en ninguna promoción). Si algo falla, se restauran.
// El resto (campañas con aporte de Mercado Libre, ofertas del día, relámpago, pre-negociadas, etc.) solo se
// aceptan o rechazan, así que se muestran pero no se pueden usar.
import { ml, mlWrite, MlError } from './ml.js';

// Si hay otras promociones vigentes a un precio igual o menor, quedan este monto por encima del precio elegido,
// para que la promoción elegida sea la que define el precio final.
export const EXTRA = 1000;
const EDITABLES = ['DEAL', 'SELLER_CAMPAIGN', 'PRICE_DISCOUNT'];
const NO_EDITABLES = {
  MARKETPLACE_CAMPAIGN: 'campaña con aporte de Mercado Libre: el precio lo define Mercado Libre',
  DOD: 'Oferta del día: el precio lo define Mercado Libre',
  LIGHTNING: 'Oferta relámpago: no se maneja desde este panel',
  PRE_NEGOTIATED: 'descuento pre-acordado: el precio ya está definido',
  SMART: 'campaña automática de Mercado Libre: el precio lo define Mercado Libre',
  PRICE_MATCHING: 'campaña de precios competitivos: el precio lo define Mercado Libre',
  UNHEALTHY_STOCK: 'campaña de stock: el precio lo define Mercado Libre',
  VOLUME: 'promoción por volumen: no se maneja desde este panel',
};
const MIN_DESC = 5, MAX_DESC = 80, MAX_DIAS = 14;
const enc = encodeURIComponent;
const fechaML = (d) => d.toISOString().slice(0, 19);
const pesos = (n) => '$ ' + Math.round(n).toLocaleString('es-AR');
const num = (x) => (typeof x === 'number' && isFinite(x) ? x : (x != null && x !== '' && isFinite(Number(x)) ? Number(x) : null));

async function listar(itemId, tokens) {
  let lista;
  try { lista = await ml(`/seller-promotions/items/${itemId}?app_version=v2`, tokens); }
  catch (e) {
    if (e.status === 403 || e.status === 401) throw new MlError('Mercado Libre no deja consultar las promociones: falta el permiso en la aplicación o hay que volver a conectar la cuenta (botón "Reconectar cuenta").', e.status);
    try { lista = await ml(`/marketplace/seller-promotions/items/${itemId}?user_id=${tokens.user_id}`, tokens, 2, { version: 'v2' }); }
    catch { throw e; }
  }
  return Array.isArray(lista) ? lista : (lista?.results || []);
}

// Datos de la publicación dentro de una campaña (precio en la campaña, precio de lista y rango permitido, si Mercado Libre los informa).
async function rangoDeal(promoId, itemId, tokens, tipo = 'DEAL') {
  try {
    const d = await ml(`/seller-promotions/promotions/${enc(promoId)}/items?promotion_type=${tipo}&item_id=${itemId}&app_version=v2`, tokens, 2);
    const arr = Array.isArray(d) ? d : (d?.results || []);
    const it = arr.find((x) => String(x.id) === String(itemId)) || arr[0];
    if (!it) return null;
    return { min: num(it.min_discounted_price), max: num(it.max_discounted_price), sugerido: num(it.suggested_discounted_price), lista: num(it.original_price), precio: num(it.price), estadoItem: it.status || null };
  } catch { return null; }
}

async function leerPrecio(itemId, tokens) {
  const sp = await ml(`/items/${itemId}/sale_price?context=channel_marketplace`, tokens);
  const actual = num(sp?.amount);
  if (!(actual > 0)) throw new MlError('No pude leer el precio final de la publicación.', 502);
  return { actual, regular: num(sp.regular_amount) };
}

// Qué se puede hacer con una promoción para dejarla en precioNuevo.
async function armarOpcion(p, precioNuevo, itemId, regular, tokens) {
  const tipo = String(p.type || '');
  const estado = String(p.status || '');
  const o = {
    promoId: String(p.id), tipo, estado, nombre: p.name || p.id,
    desde: p.start_date || null, hasta: p.finish_date || p.end_date || null,
    puede: false, motivo: '', accion: null, _p: p,
  };
  if (tipo === 'DEAL' || tipo === 'SELLER_CAMPAIGN') {
    o.accion = estado === 'candidate' ? 'sumar' : 'cambiar';
    const r = await rangoDeal(o.promoId, itemId, tokens, tipo);
    if (r) { o.min = r.min; o.max = r.max; o.sugerido = r.sugerido; o.lista = r.lista; }
    const lista = r?.lista || regular;
    o.puede = true;
    o.precioCampania = r?.precio ?? num(p.price);
    if (tipo === 'SELLER_CAMPAIGN') {
      o.nombre = p.name || o.promoId;
      if (p.sub_type && p.sub_type !== 'FLEXIBLE_PERCENTAGE') { o.puede = false; o.motivo = 'Es una campaña de descuento fijo: Mercado Libre no permite modificar los precios de sus publicaciones.'; }
      else if (lista && precioNuevo < lista * 0.2) { o.puede = false; o.motivo = 'Mercado Libre no admite un descuento tan grande en una campaña del vendedor.'; }
      else if (lista && (1 - precioNuevo / lista) * 100 < 10) { o.puede = false; o.motivo = `Las campañas del vendedor piden un descuento de al menos 10% sobre el precio de lista (${pesos(lista)}): el precio tendría que ser ${pesos(lista * 0.9)} o menos.`; }
    }
    if (o.puede && estado === 'started' && precioNuevo > (o.precioCampania || 0) + 0.5) {
      if (!(o.precioCampania > 0)) { o.puede = false; o.motivo = 'No pude leer el precio actual de la publicación en la campaña.'; }
      else {
        o.accion = 'recrear';
        o.accionTexto = 'Subir el precio: se saca esta publicación de la campaña y se vuelve a sumar con el precio nuevo';
        o.nota = 'Mercado Libre solo deja bajar el precio de una publicación que ya está en la campaña. Para subirlo se saca solo esta publicación y se vuelve a sumar con el precio nuevo. La campaña y su fecha de fin no se tocan. Si falla, el panel intenta volver a sumarla con el precio anterior.';
      }
    }
    if (lista && precioNuevo >= lista) { o.puede = false; o.motivo = `En una campaña el precio tiene que ser menor al precio de lista (${pesos(lista)}). Para venderla a ${pesos(precioNuevo)} usá “Sin promoción”.`; }
    else if (o.min != null && precioNuevo < o.min) { o.puede = false; o.motivo = `Con ese precio el descuento es demasiado grande: el mínimo permitido en esta campaña es ${pesos(o.min)}.`; }
    else if (o.max != null && precioNuevo > o.max) { o.puede = false; o.motivo = `Con ese precio el descuento es demasiado chico: el máximo permitido en esta campaña es ${pesos(o.max)}. Para venderla a ${pesos(precioNuevo)} usá “Sin promoción”.`; }
  } else if (tipo === 'PRICE_DISCOUNT') {
    o.accion = 'recrear';
    o.accionTexto = 'Reemplazar tu descuento propio de esta publicación por uno con este precio';
    const lista = num(p.original_price) || regular;
    o.lista = lista;
    const desc = lista ? (1 - precioNuevo / lista) * 100 : NaN;
    o.descuento = Math.round(desc * 10) / 10;
    o.precioCampania = num(p.price);
    { const t = new Date(Date.now() + MAX_DIAS * 86400000 - 60000), f = p.finish_date ? new Date(p.finish_date) : null; o._finRest = !f || isNaN(f) || f > t ? t : f; }
    if (estado !== 'started') o.motivo = 'Todavía no está vigente.';
    else if (!(lista > 0)) o.motivo = 'No pude leer el precio de lista.';
    else if (precioNuevo >= lista) o.motivo = `En un descuento propio el precio tiene que ser menor al precio de lista (${pesos(lista)}). Para venderla a ${pesos(precioNuevo)} usá “Sin promoción”.`;
    else if (desc < MIN_DESC || desc > MAX_DESC) o.motivo = `Con ese precio el descuento sería ${o.descuento}% y Mercado Libre pide entre ${MIN_DESC}% y ${MAX_DESC}% sobre el precio de lista (${pesos(lista)}).`;
    else {
      const ahora = new Date();
      let fin = p.finish_date ? new Date(p.finish_date) : null;
      const tope = new Date(ahora.getTime() + MAX_DIAS * 86400000 - 60000);
      if (!fin || isNaN(fin) || fin > tope) fin = tope;
      if (fin <= new Date(ahora.getTime() + 3600000)) o.motivo = 'Vence en menos de una hora: conviene renovarla directamente en Mercado Libre.';
      else { o.puede = true; o._fin = fin; o.nota = 'Mercado Libre no deja editar un descuento propio: se elimina el de esta publicación y se vuelve a crear con el precio nuevo y la misma fecha de fin. Si falla, se intenta restaurar el anterior.'; }
    }
  } else {
    o.precioCampania = num(p.price);
    o.motivo = `Esta promoción es ${NO_EDITABLES[tipo] || 'de un tipo que no se puede cambiar de precio desde acá'}.`;
  }
  return o;
}

export async function revisar(itemId, precioNuevo, tokens) {
  const { actual, regular } = await leerPrecio(itemId, tokens);
  const promos = (await listar(itemId, tokens)).filter((p) => p && p.status !== 'finished');
  const base = { itemId, precioActual: actual, precioNuevo };
  const opciones = [];
  for (const p of promos) opciones.push(await armarOpcion(p, precioNuevo, itemId, regular, tokens));
  // Sin promoción: sacar la publicación de sus promociones editables y dejar el precio nuevo como precio de venta.
  const vigentes = opciones.filter((o) => o.estado === 'started');
  const quitar = vigentes.filter((o) => EDITABLES.includes(o.tipo));
  const trabas = vigentes.filter((o) => !EDITABLES.includes(o.tipo));
  const sp = { promoId: 'SIN_PROMO', tipo: 'SIN_PROMO', estado: '', nombre: 'Sin promoción', puede: false, motivo: '', accion: 'lista', _quitar: quitar };
  let item = null;
  try { item = await ml(`/items/${itemId}`, tokens); } catch { /* se informa abajo */ }
  if (trabas.length) sp.motivo = `La publicación está en ${trabas.map((o) => `“${o.nombre}”`).join(', ')}, y esa promoción la maneja Mercado Libre. Primero sacala desde Mercado Libre.`;
  else if (!item) sp.motivo = 'No pude leer la publicación.';
  else if ((item.variations || []).length) sp.motivo = 'Es una publicación con variaciones: el precio sin promoción se cambia desde Mercado Libre.';
  else if (quitar.some((o) => !(o.precioCampania > 0))) sp.motivo = 'No pude leer el precio actual de alguna de sus promociones, así que no la saco.';
  else if (!quitar.length && Math.abs((num(item.price) || 0) - precioNuevo) < 1) sp.motivo = 'Ya está a ese precio, sin promoción.';
  else {
    sp.puede = true;
    sp.accionTexto = quitar.length
      ? `Sacar la publicación de ${quitar.map((o) => `“${o.nombre}”`).join(' y ')} y dejarla a ${pesos(precioNuevo)} sin descuento`
      : `Cambiar el precio de la publicación a ${pesos(precioNuevo)}`;
    sp.nota = quitar.length ? 'La publicación deja de mostrar descuento. Si algo falla, el panel intenta dejar las promociones como estaban.' : '';
  }
  opciones.push(sp);

  // Promociones vigentes que, con un precio igual o menor al elegido, taparían el precio nuevo.
  const nombreDe = (o) => (o.tipo === 'PRICE_DISCOUNT' ? 'Descuento propio' : o.nombre);
  const frenan = [];
  for (const o of vigentes) {
    if (!(o.precioCampania > 0) || o.precioCampania > precioNuevo + 0.5) continue;
    const f = { promoId: o.promoId, tipo: o.tipo, nombre: nombreDe(o), precio: o.precioCampania, editable: EDITABLES.includes(o.tipo), precioAjuste: precioNuevo + EXTRA, puede: false, motivo: '' };
    if (f.editable) {
      f._op = await armarOpcion(o._p, f.precioAjuste, itemId, regular, tokens);
      f.puede = f._op.puede;
      f.motivo = String(f._op.motivo || '').replace(/ Para venderla a .*$/, '');
    }
    frenan.push(f);
  }
  const programadas = opciones.filter((o) => o.estado === 'pending' && num(o._p.price) > 0 && num(o._p.price) < precioNuevo)
    .map((o) => ({ nombre: nombreDe(o), precio: num(o._p.price), desde: o.desde }));

  const diagnostico = promos.map((p) => `${p.name || p.id} (${p.type}, ${p.status})`);
  const ok = opciones.some((o) => o.puede);
  const motivo = ok ? '' : 'Ninguna opción permite poner ese precio. Mirá el detalle de cada una.';
  return { ...base, ok, motivo, opciones, frenan, programadas, extra: EXTRA, diagnostico };
}

const crearDescuento = (itemId, pct, fin, tokens) => mlWrite('POST', `/seller-promotions/items/${itemId}`, {
  promotion_type: 'PRICE_DISCOUNT', discount_percent: pct, start_date: fechaML(new Date()), finish_date: fechaML(fin),
}, tokens);

const permiso = (e) => e.status === 403 ? 'Mercado Libre no permitió modificar promociones: falta el permiso de escritura en la aplicación o hay que volver a conectar la cuenta.' : e.message;

const quitarDe = (o, itemId, tokens) => mlWrite('DELETE', o.tipo === 'PRICE_DISCOUNT'
  ? `/seller-promotions/items/${itemId}?promotion_type=PRICE_DISCOUNT`
  : `/seller-promotions/items/${itemId}?promotion_type=${o.tipo}&promotion_id=${enc(o.promoId)}&app_version=v2`, null, tokens);

// Deja la publicación en precioNuevo dentro de una promoción editable. Si falla, intenta dejarla como estaba.
async function ejecutar(o, precioNuevo, itemId, tokens) {
  if (o.tipo === 'DEAL' || o.tipo === 'SELLER_CAMPAIGN') {
    const cuerpo = (precio) => ({ promotion_id: o.promoId, promotion_type: o.tipo, deal_price: precio });
    const ruta = `/seller-promotions/items/${itemId}?app_version=v2`;
    if (o.accion === 'recrear') {
      const previo = o.precioCampania;
      try {
        await mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=${o.tipo}&promotion_id=${enc(o.promoId)}&app_version=v2`, null, tokens);
      } catch (e) { return { ok: false, motivo: `No se pudo sacar la publicación de la campaña, así que no se cambió nada: ${permiso(e)}` }; }
      try { await mlWrite('POST', ruta, cuerpo(precioNuevo), tokens); }
      catch (e) {
        let restaurada = false, errRest = '';
        try { await mlWrite('POST', ruta, cuerpo(previo), tokens); restaurada = true; } catch (e2) { errRest = e2.message; }
        return { ok: false, restaurada, motivo: restaurada
          ? `Mercado Libre rechazó el precio nuevo (${e.message}). Volví a sumar la publicación a “${o.nombre}” con el precio anterior, ${pesos(previo)}.`
          : `ATENCIÓN: la publicación se sacó de “${o.nombre}” pero no se pudo volver a sumar con el precio nuevo (${e.message}) ni con el anterior (${errRest}). Entrá a Mercado Libre y sumala de nuevo a la campaña con ${pesos(previo)}.` };
      }
    } else {
      try { await mlWrite(o.accion === 'sumar' ? 'POST' : 'PUT', ruta, cuerpo(precioNuevo), tokens); }
      catch (e) { return { ok: false, motivo: `Mercado Libre no aceptó el cambio y no se modificó nada: ${permiso(e)}` }; }
    }
  } else {
    const lista = o.lista, pctDe = (p) => Math.round((1 - p / lista) * 1e6) / 1e4;
    const precioPrevio = num(o._p.price) ?? o._previo;
    try {
      await mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=PRICE_DISCOUNT`, null, tokens);
    } catch (e) {
      return { ok: false, motivo: `No se pudo eliminar la promoción actual, así que no se cambió nada: ${permiso(e)}` };
    }
    try { await crearDescuento(itemId, pctDe(precioNuevo), o._fin, tokens); }
    catch (e) {
      let restaurada = false, errRest = '';
      try { await crearDescuento(itemId, pctDe(precioPrevio), o._fin, tokens); restaurada = true; } catch (e2) { errRest = e2.message; }
      return { ok: false, restaurada, motivo: restaurada
        ? `Mercado Libre rechazó el precio nuevo (${e.message}). Dejé la promoción como estaba, a ${pesos(precioPrevio)}.`
        : `ATENCIÓN: se eliminó la promoción pero no se pudo crear la nueva (${e.message}) ni restaurar la anterior (${errRest}). La publicación puede estar al precio de lista: entrá a Mercado Libre y volvé a crear la promoción de ${pesos(precioPrevio)}.` };
    }
  }
  return { ok: true };
}

// ajustar: promociones que quedan EXTRA pesos por encima; sacar: las que no admiten ese precio y se aceptó sacar.
export async function aplicar(itemId, promoId, precioNuevo, esperado, tokens, ajustar = [], sacar = []) {
  const r = await revisar(itemId, precioNuevo, tokens);
  const o = r.opciones.find((x) => x.promoId === String(promoId));
  const sal = (extra) => { const { opciones, frenan, ...resto } = r; return { ...resto, ...extra, opcion: o ? { promoId: o.promoId, nombre: o.nombre, tipo: o.tipo } : null }; };
  if (!o) return sal({ ok: false, aplicado: false, motivo: 'Esa promoción ya no figura en la publicación. Volvé a consultar.' });
  if (!o.puede) return sal({ ok: false, aplicado: false, motivo: o.motivo || 'Esa promoción no permite este precio.' });
  if (Math.abs(r.precioActual - esperado) > 0.5) return sal({ ok: false, aplicado: false, motivo: `El precio final cambió mientras tanto: ahora es ${pesos(r.precioActual)} y vos veías ${pesos(esperado)}. Volvé a consultar.` });

  if (o.tipo === 'SIN_PROMO') {
    const sacar = (q) => q.tipo === 'PRICE_DISCOUNT'
      ? mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=PRICE_DISCOUNT`, null, tokens)
      : mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=${q.tipo}&promotion_id=${enc(q.promoId)}&app_version=v2`, null, tokens);
    const volver = (q) => q.tipo === 'PRICE_DISCOUNT'
      ? crearDescuento(itemId, Math.round((1 - q.precioCampania / q.lista) * 1e6) / 1e4, q._finRest, tokens)
      : mlWrite('POST', `/seller-promotions/items/${itemId}?app_version=v2`, { promotion_id: q.promoId, promotion_type: q.tipo, deal_price: q.precioCampania }, tokens);
    const fuera = [];
    const restaurar = async () => {
      const mal = [];
      for (const q of fuera) { try { await volver(q); } catch (e) { mal.push(`“${q.nombre}” (${pesos(q.precioCampania)})`); } }
      return mal;
    };
    const falla = async (texto, e) => {
      const mal = await restaurar();
      return sal({ ok: false, aplicado: false, motivo: mal.length
        ? `ATENCIÓN: ${texto} (${permiso(e)}) y no se pudo volver a sumar la publicación a ${mal.join(', ')}. Entrá a Mercado Libre y sumala de nuevo.`
        : `${texto} (${permiso(e)}). ${fuera.length ? 'La publicación quedó en sus promociones como estaba.' : 'No se cambió nada.'}` });
    };
    for (const q of o._quitar) {
      try { await sacar(q); fuera.push(q); } catch (e) { return falla(`No se pudo sacar la publicación de “${q.nombre}”`, e); }
    }
    try { await mlWrite('PUT', `/items/${itemId}`, { price: precioNuevo }, tokens); }
    catch (e) { return falla('Mercado Libre no aceptó el precio nuevo', e); }
    let final = null;
    try { final = (await leerPrecio(itemId, tokens)).actual; } catch { /* el cambio ya se hizo */ }
    return sal({ ok: true, aplicado: true, sinPromo: true, precioFinal: final, coincide: final != null ? Math.abs(final - precioNuevo) <= 1 : null });
  }

  o._previo = r.precioActual; // para restaurar, si Mercado Libre no informa el precio de la promoción
  const hecho = await ejecutar(o, precioNuevo, itemId, tokens);
  if (!hecho.ok) return sal({ ...hecho, aplicado: false });

  // Recién con el precio elegido puesto se tocan las otras: así la publicación nunca pasa por el precio de lista.
  const ajustes = [];
  for (const f of r.frenan) {
    if (!f.editable || f.promoId === o.promoId) continue;
    const base = { nombre: f.nombre, antes: f.precio };
    if (f.puede && ajustar.includes(f.promoId)) {
      const x = await ejecutar(f._op, f.precioAjuste, itemId, tokens);
      ajustes.push({ ...base, ok: x.ok, precio: f.precioAjuste, motivo: x.motivo || '' });
    } else if (!f.puede && sacar.includes(f.promoId)) {
      try { await quitarDe(f._op, itemId, tokens); ajustes.push({ ...base, ok: true, sacada: true }); }
      catch (e) { ajustes.push({ ...base, ok: false, sacada: true, motivo: permiso(e) }); }
    }
  }
  // Mercado Libre puede demorar un instante en mostrar el precio nuevo.
  let final = null;
  for (let n = 0; n < 3; n++) {
    if (n) await new Promise((ok) => setTimeout(ok, 1500));
    try { final = (await leerPrecio(itemId, tokens)).actual; } catch { /* el cambio ya se hizo */ }
    if (final != null && Math.abs(final - precioNuevo) <= 1) break;
  }
  return sal({ ok: true, aplicado: true, ajustes, precioFinal: final, coincide: final != null ? Math.abs(final - precioNuevo) <= 1 : null });
}
