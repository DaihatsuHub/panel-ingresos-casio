// Ventana "Aplicar precio" (Márgenes e Ingreso Casio): qué pasa con las otras promociones vigentes.
window.Ajustes = (function () {
  function tipoDe(j, promoId) { var o = (j.opciones || []).filter(function (x) { return x.promoId === promoId; })[0]; return o ? o.tipo : ''; }
  // Con una campaña de Mercado Libre, la campaña propia del mes ("12 ene") se maneja sola: queda programada.
  function conPropia(j, promoId) { return !!j.propia && tipoDe(j, promoId) === 'DEAL'; }
  function otras(j, promoId) { var cp = conPropia(j, promoId); return promoId === 'SIN_PROMO' ? [] : (j.frenan || []).filter(function (f) { return f.promoId !== promoId && !(cp && f.propia); }); }
  function sacadas(caja) { return Array.prototype.map.call(caja.querySelectorAll('[data-sacar]:checked'), function (x) { return x.value; }); }

  function dibujar(caja, j, promoId, m, esc) {
    var marcadas = sacadas(caja), l = otras(j, promoId), h = '', quedan = [];
    l.forEach(function (f) {
      var t = '<b>' + esc(f.nombre) + '</b>, hoy a ' + m(f.precio) + ': ';
      if (f.puede) h += '<li>' + t + 'pasa a <b>' + m(f.precioAjuste) + '</b>.</li>';
      else if (f.editable) {
        var on = marcadas.indexOf(f.promoId) > -1;
        if (!on) quedan.push(f);
        h += '<li>' + t + 'no puede pasar a ' + m(f.precioAjuste) + '. ' + esc(f.motivo) + '<label class="aj-ck"><input type="checkbox" data-sacar value="' + esc(f.promoId) + '"' + (on ? ' checked' : '') + '> Sacar la publicación de esta promoción</label></li>';
      } else { quedan.push(f); h += '<li>' + t + 'la maneja Mercado Libre y no se puede cambiar desde acá.</li>'; }
    });
    if (h) h = '<p>Otras promociones vigentes que taparían tu precio:</p><ul>' + h + '</ul>';
    if (conPropia(j, promoId)) {
      var pp = j.propia;
      h += pp.puede ? '<p class="aj-si"><b>“' + esc(pp.nombre) + '”:</b> ' + esc(pp.texto) + '</p>'
        : '<p class="aj-no"><b>“' + esc(pp.nombre) + '”:</b> no se va a poder dejar programada. ' + esc(pp.motivo) + ' Al entrar a esta campaña, Mercado Libre la saca de “' + esc(pp.nombre) + '”.</p>';
    }
    if (promoId !== 'SIN_PROMO') (j.programadas || []).forEach(function (p) { h += '<p class="aj-no">“' + esc(p.nombre) + '” está programada a ' + m(p.precio) + ': cuando empiece, el precio va a bajar.</p>'; });
    var bajo = quedan.sort(function (a, b) { return a.precio - b.precio; })[0];
    h += bajo && bajo.precio < j.precioNuevo
      ? '<p class="aj-no"><b>Va a seguir en ' + m(bajo.precio) + '</b> por “' + esc(bajo.nombre) + '”.</p>'
      : '<p class="aj-si">Precio final estimado: <b>' + m(j.precioNuevo) + '</b></p>';
    caja.innerHTML = h;
  }
  // Muestra el detalle dentro de la ventana y lo actualiza al cambiar de promoción o tildar una casilla.
  function iniciar(cuerpo, j, m, esc) {
    var caja = cuerpo.querySelector('[data-ajustes]'); if (!caja) return;
    var ver = function () { var s = cuerpo.querySelector('input[name="promo"]:checked'); if (s) dibujar(caja, j, s.value, m, esc); };
    cuerpo.onchange = ver; ver();
  }
  function pedido(cuerpo, j, promoId) {
    var caja = cuerpo.querySelector('[data-ajustes]');
    return { ajustar: otras(j, promoId).filter(function (f) { return f.puede; }).map(function (f) { return f.promoId; }), sacar: caja ? sacadas(caja) : [] };
  }
  function resultado(j, m, esc) {
    var pp = j.propia, est = { pending: 'programada', started: 'activa' };
    var hp = !pp ? '' : pp.ok ? '<p class="good">“' + esc(pp.nombre) + '”: quedó a ' + m(pp.precio) + (pp.estado ? ', ' + (est[pp.estado] || pp.estado) : '') + '.</p>'
      : '<p class="bad">“' + esc(pp.nombre) + '”: ' + esc(pp.motivo) + '</p>';
    return hp + (j.ajustes || []).map(function (a) {
      return a.ok ? '<p class="warn">“' + esc(a.nombre) + '”: ' + (a.sacada ? 'se sacó la publicación' : 'pasó de ' + m(a.antes) + ' a ' + m(a.precio)) + '.</p>'
        : '<p class="bad">“' + esc(a.nombre) + '” no se pudo ' + (a.sacada ? 'sacar' : 'cambiar') + ': ' + esc(a.motivo) + '</p>';
    }).join('');
  }
  return { iniciar: iniciar, pedido: pedido, resultado: resultado };
})();
