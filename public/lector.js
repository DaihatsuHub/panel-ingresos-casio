// Lee el archivo del sistema en segundo plano y devuelve la primera hoja con datos como filas de celdas.
importScripts('/vendor/xlsx.full.min.js');
function csv(t) {
  t = t.replace(/^\ufeff/, '');
  const l1 = t.split(/\r?\n/).slice(0, 10).join('\n');
  const d = [';', '\t', ','].map((x) => [x, l1.split(x).length]).sort((a, b) => b[1] - a[1])[0][0];
  const out = []; let f = [], c = '', q = false;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { if (ch === '"') { if (t[i + 1] === '"') { c += '"'; i++; } else q = false; } else c += ch; }
    else if (ch === '"') q = true;
    else if (ch === d) { f.push(c); c = ''; }
    else if (ch === '\n') { f.push(c.replace(/\r$/, '')); out.push(f); f = []; c = ''; }
    else c += ch;
  }
  if (c || f.length) { f.push(c); out.push(f); }
  return out;
}
onmessage = (e) => {
  try {
    const { buf, nombre } = e.data, b = new Uint8Array(buf);
    const binario = (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf);
    if (!binario && /\.(csv|txt)$/i.test(nombre)) {
      let t = new TextDecoder('utf-8').decode(b);
      if (t.includes('\ufffd')) t = new TextDecoder('windows-1252').decode(b);
      return postMessage({ hoja: csv(t) });
    }
    const wb = XLSX.read(b, { type: 'array' });
    let mejor = null;
    for (const n of wb.SheetNames) {
      const ws = wb.Sheets[n]; if (!ws || !ws['!ref']) continue;
      const r = XLSX.utils.decode_range(ws['!ref']), hoja = [];
      for (let y = r.s.r; y <= r.e.r; y++) {
        const f = [];
        for (let x = 0; x <= Math.min(r.e.c, 80); x++) { // desde la columna A, para que las letras coincidan con el Excel
          const c = ws[XLSX.utils.encode_cell({ r: y, c: x })];
          // Un código con ceros a la izquierda se conserva como se ve en el Excel
          f.push(!c || c.v == null || c.t === 'e' ? '' : c.t === 'n' && /^0\d+$/.test(c.w || '') ? c.w : c.v);
        }
        hoja.push(f);
      }
      if (!mejor || hoja.length > mejor.length) mejor = hoja;
    }
    if (!mejor) throw new Error('vacío');
    postMessage({ hoja: mejor });
  } catch (err) { postMessage({ error: 'No pude leer el archivo. Probá guardarlo como .xlsx y cargarlo de nuevo.' }); }
};
