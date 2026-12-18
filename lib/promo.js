// Aplicar un precio en una promoción de una publicación.
//
// Promociones en las que el vendedor elige el precio:
//  - DEAL (campañas tradicionales de Mercado Libre, p. ej. "Navidad"): se cambia con PUT si ya participa
//    la publicación, o se suma con POST si es candidata. No se borra nada.
//  - PRICE_DISCOUNT (descuento propio): no se edita; se elimina y se vuelve a crear (con restauración si falla).
// El resto (campañas con aporte de Mercado Libre, ofertas del día, relámpago, pre-negociadas, etc.) solo se
// aceptan o rechazan, así que se muestran pero no se pueden usar.
import { ml, mlWrite, MlError } from './ml.js';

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

export async function revisar(itemId, precioNuevo, tokens) {
  const { actual, regular } = await leerPrecio(itemId, tokens);
  const promos = (await listar(itemId, tokens)).filter((p) => p && p.status !== 'finished');
  const base = { itemId, precioActual: actual, precioNuevo };
  const opciones = [];
  for (const p of promos) {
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
        if (o.puede && estado === 'started') {
          if (!(o.precioCampania > 0)) { o.puede = false; o.motivo = 'No pude leer el precio actual de la publicación en la campaña.'; }
          else if (precioNuevo > o.precioCampania + 0.5) {
            o.accion = 'recrear';
            o.accionTexto = 'Subir el precio: se saca esta publicación de la campaña y se vuelve a sumar con el precio nuevo';
            o.nota = 'Mercado Libre solo deja bajar el precio de una publicación que ya está en la campaña. Para subirlo se saca solo esta publicación y se vuelve a sumar con el precio nuevo. La campaña y su fecha de fin no se tocan. Si falla, el panel intenta volver a sumarla con el precio anterior.';
          }
        }
      }
      if (lista && precioNuevo >= lista) { o.puede = false; o.motivo = `El precio nuevo tiene que ser menor al precio de lista (${pesos(lista)}).`; }
      else if (o.min != null && precioNuevo < o.min) { o.puede = false; o.motivo = `Con ese precio el descuento es demasiado grande: el mínimo permitido en esta campaña es ${pesos(o.min)}.`; }
      else if (o.max != null && precioNuevo > o.max) { o.puede = false; o.motivo = `Con ese precio el descuento es demasiado chico: el máximo permitido en esta campaña es ${pesos(o.max)}.`; }
    } else if (tipo === 'PRICE_DISCOUNT') {
      o.accion = 'recrear';
      o.accionTexto = 'Reemplazar tu descuento propio de esta publicación por uno con este precio';
      const lista = num(p.original_price) || regular;
      o.lista = lista;
      const desc = lista ? (1 - precioNuevo / lista) * 100 : NaN;
      o.descuento = Math.round(desc * 10) / 10;
      if (estado !== 'started') o.motivo = 'Todavía no está vigente.';
      else if (!(lista > 0)) o.motivo = 'No pude leer el precio de lista.';
      else if (precioNuevo >= lista) o.motivo = `El precio nuevo tiene que ser menor al precio de lista (${pesos(lista)}).`;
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
      o.motivo = `Esta promoción es ${NO_EDITABLES[tipo] || 'de un tipo que no se puede cambiar de precio desde acá'}.`;
    }
    opciones.push(o);
  }
  const diagnostico = promos.map((p) => `${p.name || p.id} (${p.type}, ${p.status})`);
  const ok = opciones.some((o) => o.puede);
  const motivo = ok ? '' : !promos.length
    ? 'Mercado Libre no informa ninguna promoción vigente ni disponible para esta publicación.'
    : 'Ninguna de las promociones de esta publicación permite poner ese precio. Mirá el detalle de cada una.';
  return { ...base, ok, motivo, opciones, diagnostico };
}

const crearDescuento = (itemId, pct, fin, tokens) => mlWrite('POST', `/seller-promotions/items/${itemId}`, {
  promotion_type: 'PRICE_DISCOUNT', discount_percent: pct, start_date: fechaML(new Date()), finish_date: fechaML(fin),
}, tokens);

export async function aplicar(itemId, promoId, precioNuevo, esperado, tokens) {
  const r = await revisar(itemId, precioNuevo, tokens);
  const o = r.opciones.find((x) => x.promoId === String(promoId));
  const sal = (extra) => { const { opciones, ...resto } = r; return { ...resto, ...extra, opcion: o ? { promoId: o.promoId, nombre: o.nombre, tipo: o.tipo } : null }; };
  if (!o) return sal({ ok: false, aplicado: false, motivo: 'Esa promoción ya no figura en la publicación. Volvé a consultar.' });
  if (!o.puede) return sal({ ok: false, aplicado: false, motivo: o.motivo || 'Esa promoción no permite este precio.' });
  if (Math.abs(r.precioActual - esperado) > 0.5) return sal({ ok: false, aplicado: false, motivo: `El precio final cambió mientras tanto: ahora es ${pesos(r.precioActual)} y vos veías ${pesos(esperado)}. Volvé a consultar.` });
  const permiso = (e) => e.status === 403 ? 'Mercado Libre no permitió modificar promociones: falta el permiso de escritura en la aplicación o hay que volver a conectar la cuenta.' : e.message;

  if (o.tipo === 'DEAL' || o.tipo === 'SELLER_CAMPAIGN') {
    const cuerpo = (precio) => ({ promotion_id: o.promoId, promotion_type: o.tipo, deal_price: precio });
    const ruta = `/seller-promotions/items/${itemId}?app_version=v2`;
    if (o.accion === 'recrear') {
      const previo = o.precioCampania;
      try {
        await mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=${o.tipo}&promotion_id=${enc(o.promoId)}&app_version=v2`, null, tokens);
      } catch (e) { return sal({ ok: false, aplicado: false, motivo: `No se pudo sacar la publicación de la campaña, así que no se cambió nada: ${permiso(e)}` }); }
      try { await mlWrite('POST', ruta, cuerpo(precioNuevo), tokens); }
      catch (e) {
        let restaurada = false, errRest = '';
        try { await mlWrite('POST', ruta, cuerpo(previo), tokens); restaurada = true; } catch (e2) { errRest = e2.message; }
        return sal({ ok: false, aplicado: false, restaurada, motivo: restaurada
          ? `Mercado Libre rechazó el precio nuevo (${e.message}). Volví a sumar la publicación a “${o.nombre}” con el precio anterior, ${pesos(previo)}.`
          : `ATENCIÓN: la publicación se sacó de “${o.nombre}” pero no se pudo volver a sumar con el precio nuevo (${e.message}) ni con el anterior (${errRest}). Entrá a Mercado Libre y sumala de nuevo a la campaña con ${pesos(previo)}.` });
      }
    } else {
      try { await mlWrite(o.accion === 'sumar' ? 'POST' : 'PUT', ruta, cuerpo(precioNuevo), tokens); }
      catch (e) { return sal({ ok: false, aplicado: false, motivo: `Mercado Libre no aceptó el cambio y no se modificó nada: ${permiso(e)}` }); }
    }
  } else {
    const lista = o.lista, pctDe = (p) => Math.round((1 - p / lista) * 1e6) / 1e4;
    const precioPrevio = num(o._p.price) ?? r.precioActual;
    try {
      await mlWrite('DELETE', `/seller-promotions/items/${itemId}?promotion_type=PRICE_DISCOUNT`, null, tokens);
    } catch (e) {
      return sal({ ok: false, aplicado: false, motivo: `No se pudo eliminar la promoción actual, así que no se cambió nada: ${permiso(e)}` });
    }
    try { await crearDescuento(itemId, pctDe(precioNuevo), o._fin, tokens); }
    catch (e) {
      let restaurada = false, errRest = '';
      try { await crearDescuento(itemId, pctDe(precioPrevio), o._fin, tokens); restaurada = true; } catch (e2) { errRest = e2.message; }
      return sal({ ok: false, aplicado: false, restaurada, motivo: restaurada
        ? `Mercado Libre rechazó el precio nuevo (${e.message}). Dejé la promoción como estaba, a ${pesos(precioPrevio)}.`
        : `ATENCIÓN: se eliminó la promoción pero no se pudo crear la nueva (${e.message}) ni restaurar la anterior (${errRest}). La publicación puede estar al precio de lista: entrá a Mercado Libre y volvé a crear la promoción de ${pesos(precioPrevio)}.` });
    }
  }
  let final = null;
  try { final = (await leerPrecio(itemId, tokens)).actual; } catch { /* el cambio ya se hizo */ }
  return sal({ ok: true, aplicado: true, precioFinal: final, coincide: final != null ? Math.abs(final - precioNuevo) <= 1 : null });
}
