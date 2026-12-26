// Mercado Libre simulado para probar el panel principal (no se despliega).
import http from 'node:http';
const U = 777001, H = 36e5, DIA = 864e5;
const dia = (n) => new Date(Date.now() - 3 * H - n * DIA).toISOString().slice(0, 10);
const items = new Map(), orders = []; let oid = 1000; const stats = { bulk: 0, uno: 0, refresh: 0, refreshMal: 0 };
function item(id, sku, title, price, o = {}) {
  items.set(id, { id, title, price, status: o.status || 'active', sub_status: o.sub || [], tags: o.tags || [], listing_type_id: o.pro ? 'gold_pro' : 'gold_special', category_id: 'MLA1', available_quantity: o.st ?? 10, permalink: `https://articulo.mercadolibre.com.ar/${id}`, catalog_listing: false,
    attributes: [{ id: 'BRAND', value_name: o.marca || 'Genérica' }, ...(sku ? [{ id: 'SELLER_SKU', value_name: sku }] : [])], shipping: { free_shipping: price > 30000, mode: 'me2' }, ...(o.vars ? { variations: o.vars } : {}) });
}
// ventas por día: { días atrás: unidades }
function venta(id, porDia, precio, v = null) { for (const [d, q] of Object.entries(porDia)) for (let i = 0; i < q; i++) orders.push({ id: ++oid, status: 'paid', date_created: d === '0' ? new Date().toISOString() : `${dia(d)}T12:00:00.000-03:00`, order_items: [{ item: { id, variation_id: v }, quantity: 1, unit_price: precio ?? items.get(id).price }] }); }
const rango = (a, b, q) => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [a + i, q]));

item('MLA1', 'AUR-1', 'Auriculares Bluetooth BT-20', 50000); item('MLA2', 'AUR-1', 'Auriculares Bluetooth BT-20', 54000, { pro: true });
venta('MLA1', { 2: 4, 9: 6 }); venta('MLA2', { 3: 10, 10: 20 });                                  // 10 y 30 en 30 días... semana: 14 vs 26
item('MLA3', 'MOC-1', 'Mochila antirrobo 18 L', 26000, { status: 'paused', sub: ['out_of_stock'], st: 0 }); venta('MLA3', rango(6, 25, 2)); // todo pausado
item('MLA4', 'LAM-1', 'Lámpara de escritorio LED', 18000); item('MLA5', 'LAM-1', 'Lámpara de escritorio LED', 20000, { pro: true, status: 'paused' }); venta('MLA4', rango(1, 14, 1)); // una pausada
item('MLA6', 'FAN-1', 'Producto con stock que no existe', 9000, { status: 'paused', sub: ['out_of_stock'], st: 0 }); // para ignorar
item('MLA7', 'CAS-F91', 'Reloj Casio F-91W', 40000, { marca: 'Casio', status: 'paused' }); venta('MLA7', { 0: 5, 3: 50, 10: 5 });
item('MLA8', 'MAL-1', 'Malla compatible con reloj Casio F-91W', 6000); venta('MLA8', { 0: 1, 1: 5, 8: 5 });
item('MLA9', null, 'Remera con talles', 15000, { vars: [{ id: 91, available_quantity: 3, attribute_combinations: [{ value_name: 'M' }], attributes: [{ id: 'SELLER_SKU', value_name: 'REM-M' }] }, { id: 92, available_quantity: 0, attribute_combinations: [{ value_name: 'L' }], attributes: [{ id: 'SELLER_SKU', value_name: 'REM-L' }] }] });
venta('MLA9', { 2: 1, 9: 10 }, null, 91);
item('MLA10', null, 'Publicación sin SKU', 7000); item('MLA11', 'CAS-F91', 'Reloj digital F-91W sin marca cargada', 41000, { marca: 'Sin marca' }); venta('MLA11', { 4: 3 });
item('MLA12', 'VIE-1', 'Producto finalizado', 5000, { status: 'closed' }); venta('MLA12', { 12: 2 });
item('MLA13', 'AUR-1', 'Auriculares Bluetooth BT-20 (catálogo)', 50000); Object.assign(items.get('MLA13'), { catalog_listing: true, item_relations: [{ id: 'MLA1', variation_id: null, stock_relation: 1 }] }); venta('MLA13', { 20: 1 });
for (let i = 100; i < 350; i++) item(`MLA${i}`, `REL-${i}`, `Producto de relleno ${i}`, 8000 + i * 10);

let refresh = 'R0', acceso = 'A0', nAcc = 0;
const json = (res, s, b) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(b)); };
http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname, q = u.searchParams; let m;
  if (p === '/authorization') { const b = new URL(q.get('redirect_uri')); b.searchParams.set('code', 'C'); b.searchParams.set('state', q.get('state')); res.writeHead(302, { Location: b.toString() }); return res.end(); }
  if (p === '/oauth/token') {
    let raw = ''; for await (const c of req) raw += c; const f = new URLSearchParams(raw);
    if (f.get('grant_type') === 'refresh_token') { if (f.get('refresh_token') !== refresh) { stats.refreshMal++; return json(res, 400, { message: 'refresh ya usado' }); } stats.refresh++; await new Promise((r) => setTimeout(r, 200)); }
    refresh = `R${++nAcc}`; acceso = `A${nAcc}`;
    return json(res, 200, { access_token: acceso, refresh_token: refresh, user_id: U, expires_in: nAcc === 1 ? 60 : 10800 });
  }
  if (p === '/__precio') { items.get(q.get('id')).price = Number(q.get('p')); return json(res, 200, {}); }
  if (p === '/__stats') return json(res, 200, stats);
  if (p === '/__pausar') { Object.assign(items.get(q.get('id')), { status: q.get('a') === '1' ? 'active' : 'paused', sub_status: q.get('a') === '1' ? [] : ['out_of_stock'] }); return json(res, 200, {}); }
  if (p === '/__vender') { venta(q.get('id'), { 0: Number(q.get('n')) }); return json(res, 200, {}); }
  if (req.headers.authorization !== `Bearer ${acceso}`) return json(res, 401, { message: 'invalid_token' });
  if (Math.random() < 0.02) return json(res, 429, { message: 'too many requests' });
  if (p === `/users/${U}/items/search` && (q.get('seller_sku') || q.get('sku'))) return json(res, 200, { results: q.get('sku') ? [] : [...items.values()].filter((i) => (q.get('status') ? i.status === q.get('status') : i.status === 'active') && [i, ...(i.variations || [])].some((o) => (o.attributes || []).some((a) => a.id === 'SELLER_SKU' && a.value_name === q.get('seller_sku')))).map((i) => i.id) });
  if (p === `/users/${U}/items/search`) { const l = [...items.values()].filter((i) => i.status === q.get('status')).map((i) => i.id), s = Number(q.get('scroll_id') || 0), r = l.slice(s, s + 100); return json(res, 200, { results: r, scroll_id: r.length ? String(s + 100) : null }); }
  if (p === '/items/bulk') { stats.bulk++; if (process.env.SIN_BULK) return json(res, 404, {}); return json(res, 200, q.get('ids').split(',').map((id) => ({ status_code: items.has(id) ? 200 : 404, body: items.get(id) || {} }))); }
  if (p === '/orders/search') {
    const a = Date.parse(q.get('order.date_created.from')), b = Date.parse(q.get('order.date_created.to')) || Infinity, l = orders.filter((o) => { const t = Date.parse(o.date_created); return t >= a && t <= b; }), o = Number(q.get('offset'));
    return json(res, 200, { results: l.slice(o, o + 50), paging: { total: l.length } });
  }
  if (p.endsWith('/listing_prices')) return json(res, 200, { listing_type_id: q.get('listing_type_id'), sale_fee_details: q.get('listing_type_id') === 'gold_pro' ? { percentage_fee: 30, meli_percentage_fee: 16, financing_add_on_fee: 14, fixed_fee: 0 } : { percentage_fee: 16, meli_percentage_fee: 16, financing_add_on_fee: 0, fixed_fee: 0 } });
  if (p.endsWith('/shipping_options/free')) return json(res, 200, { coverage: { all_country: { list_cost: 5000 } } });
  if (p === '/questions/search') return json(res, 200, { total: 3, questions: Number(q.get('offset')) ? [] : [{ item_id: 'MLA1', date_created: '2026-12-20T10:00:00.000-04:00' }, { item_id: 'MLA7', date_created: '2026-12-19T10:00:00.000-04:00' }, { item_id: 'MLA8', date_created: '2026-12-21T10:00:00.000-04:00' }] });
  if (p === '/post-purchase/v1/claims/search') { if (process.env.SIN_RECLAMOS) return json(res, 403, { message: 'forbidden' }); const c = orders.find((o) => o.order_items[0].item.id === 'MLA7').id, n = orders[0].id; return json(res, 200, { paging: { total: 2 }, data: [{ resource: 'order', resource_id: c }, { resource: 'order', resource_id: n }] }); }
  if ((m = p.match(/^\/items\/(\w+)\/visits\/time_window$/))) return json(res, 200, { results: Array.from({ length: 15 }, (_, i) => ({ date: `${dia(i)}T00:00:00Z`, total: m[1] === 'MLA9' ? (i < 8 ? 5 : 20) : 10 })) });
  if (p.startsWith('/seller-promotions/users/')) return json(res, 200, { results: [
    { id: 'P-NAV', type: 'DEAL', name: 'Navidad', status: 'finished', start_date: '2026-12-15T03:00:00Z', finish_date: '2026-12-26T02:59:59Z' },
    { id: 'P-OTRA', type: 'DEAL', name: 'Otra', status: 'finished', start_date: '2026-11-01T03:00:00Z', finish_date: '2026-11-10T02:59:59Z' }] });
  if (p === '/seller-promotions/promotions/P-NAV/items') {
    if (u.searchParams.get('status') !== 'finished') return json(res, 200, { results: [], paging: {} });
    const after = Number(u.searchParams.get('search_after') || 0);
    const todos = [{ id: 'MLA1', price: 51000, original_price: 60000, status: 'finished' }, { id: 'MLA2', price: 44000, original_price: 50000, status: 'finished' }];
    return json(res, 200, { results: todos.slice(after, after + 1).concat(todos.length > 50 ? [] : []), paging: { searchAfter: after + 1 < todos.length ? String(after + 1) : null } });
  }
  if (p === '/seller-promotions/promotions/P-OTRA/items') return json(res, 404, { message: 'not found' });
  if (p.startsWith('/seller-promotions/items/')) return json(res, 200, p.endsWith('/MLA3') ? [{ id: 'P-OTRA', type: 'DEAL', name: 'Otra', status: 'finished', price: 33000, original_price: 40000 }] : []);
  if ((m = p.match(/^\/items\/(\w+)\/sale_price$/))) { const it = items.get(m[1]); return json(res, 200, { amount: it.price, regular_amount: null }); }
  if ((m = p.match(/^\/items\/(\w+)$/)) && req.method === 'PUT') {
    let raw = ''; for await (const c of req) raw += c; const b = JSON.parse(raw || '{}'), it = items.get(m[1]);
    if (b.price) it.price = b.price;
    if (b.available_quantity != null) { it.available_quantity = b.available_quantity; if (b.available_quantity > 0 && it.sub_status.includes('out_of_stock')) Object.assign(it, { status: 'active', sub_status: [] }); }
    return json(res, 200, it);
  }
  if ((m = p.match(/^\/items\/(\w+)$/))) { stats.uno++; if (!items.has(m[1])) return json(res, 404, {}); const it = items.get(m[1]); return json(res, 200, q.get('include_attributes') === 'all' || !it.variations ? it : { ...it, variations: it.variations.map(({ attributes, ...v }) => v) }); }
  json(res, 404, { message: p });
}).listen(Number(process.env.MOCK_PORT || 4020), () => console.log('Mock listo'));
