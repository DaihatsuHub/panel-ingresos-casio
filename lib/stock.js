// Consulta y cambio del stock publicado en Mercado Libre (de una publicación o de una de sus variaciones).
import { ml, mlWrite, MlError } from './ml.js';

async function leer(itemId, variationId, tokens) {
  const it = await ml(`/items/${itemId}`, tokens);
  let actual = it.available_quantity, nombre = it.title;
  if (variationId) {
    const v = (it.variations || []).find((x) => String(x.id) === String(variationId));
    if (!v) throw new MlError('Esa variación ya no existe en la publicación. Actualizá los datos.', 404);
    actual = v.available_quantity;
  }
  if (!Number.isFinite(Number(actual))) throw new MlError('No pude leer el stock de la publicación.', 502);
  return { actual: Number(actual), estado: it.status, nombre };
}

export async function revisarStock(itemId, variationId, tokens) {
  const r = await leer(itemId, variationId, tokens);
  return { ok: true, itemId, variationId: variationId || null, ...r };
}

// expected (opcional): el stock que estaba viendo quien hace el cambio. Si en Mercado Libre ya es otro
// (por ejemplo, hubo una venta), no se cambia nada y se avisa.
export async function cambiarStock(itemId, variationId, cantidad, tokens, expected = null) {
  const antes = await leer(itemId, variationId, tokens);
  // Ya tiene ese stock (por ejemplo, una publicación de catálogo sincronizada que Mercado Libre ya actualizó).
  if (antes.actual === cantidad) return { ok: true, sinCambio: true, anterior: antes.actual, nuevo: cantidad, coincide: true, estado: antes.estado, estadoAntes: antes.estado };
  if (expected != null && antes.actual !== expected) {
    return { ok: false, cambio: true, anterior: antes.actual, estado: antes.estado, motivo: `El stock en Mercado Libre cambió: ahora es ${antes.actual} y vos veías ${expected}. No se modificó nada; revisá y volvé a enviar.` };
  }
  const cuerpo = variationId ? { variations: [{ id: Number(variationId), available_quantity: cantidad }] } : { available_quantity: cantidad };
  try { await mlWrite('PUT', `/items/${itemId}`, cuerpo, tokens); }
  catch (e) {
    return { ok: false, anterior: antes.actual, motivo: e.status === 403
      ? 'Mercado Libre no permitió modificar la publicación: falta el permiso de escritura de publicaciones en la aplicación o hay que volver a conectar la cuenta.'
      : `Mercado Libre no aceptó el cambio y el stock quedó como estaba (${antes.actual}): ${e.message}` };
  }
  let despues = null, estado = antes.estado;
  try { const d = await leer(itemId, variationId, tokens); despues = d.actual; estado = d.estado; } catch { /* el cambio ya se hizo */ }
  return { ok: true, anterior: antes.actual, nuevo: despues ?? cantidad, coincide: despues == null ? null : despues === cantidad, estado, estadoAntes: antes.estado };
}
