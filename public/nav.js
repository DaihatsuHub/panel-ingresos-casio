// Menú de arriba: el desplegable se abre al pasar el cursor; en pantallas táctiles, con la flechita.
(function () {
  var grupos = document.querySelectorAll('.menu .mg');
  grupos.forEach(function (g) {
    var b = g.querySelector('.mc');
    b.addEventListener('click', function (e) {
      e.stopPropagation();
      var abrir = !g.classList.contains('abierto');
      grupos.forEach(function (x) { x.classList.remove('abierto'); x.querySelector('.mc').setAttribute('aria-expanded', 'false'); });
      g.classList.toggle('abierto', abrir); g.classList.remove('cerrado'); b.setAttribute('aria-expanded', String(abrir));
    });
    g.addEventListener('mouseleave', function () { g.classList.remove('cerrado'); });
  });
  document.addEventListener('click', function () { grupos.forEach(function (x) { x.classList.remove('abierto'); x.querySelector('.mc').setAttribute('aria-expanded', 'false'); }); });
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    grupos.forEach(function (x) { if (x.contains(document.activeElement) || x.classList.contains('abierto')) { x.classList.remove('abierto'); x.classList.add('cerrado'); x.querySelector('.mc').focus(); } });
  });
})();
