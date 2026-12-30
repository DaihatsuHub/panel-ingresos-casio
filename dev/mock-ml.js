// Servidor que imita a Mercado Libre, solo para probar localmente (no se despliega).
// Publicaciones de relojes Casio con SKU, comisiones, cuotas, envíos, stock y promociones.
import http from 'node:http';
import crypto from 'node:crypto';

const USER_ID = 777001;
const P = (id, sku, title, price, qty, extra = {}) => ({
  id, title, price, available_quantity: qty, status: 'active', listing_type_id: 'gold_special',
  category_id: 'MLA1442', domain_id: 'MLA-WRISTWATCHES', seller_custom_field: sku, attributes: [], tags: [],
  permalink: `https://articulo.mercadolibre.com.ar/${id.replace('MLA', 'MLA-')}`,
  shipping: { free_shipping: price >= 33000, mode: 'me2' }, ...extra,
});
export const items = [
  P('MLA2001', 'GA-2100-1A', 'Reloj Casio G-Shock GA-2100-1A', 189000, 4),
  P('MLA2002', 'GA-2100-1A', 'Reloj Casio G-Shock GA-2100-1A 6 cuotas', 209000, 4, { listing_type_id: 'gold_pro' }),
  P('MLA2003', null, 'Reloj Casio F-91W Clásico', 39900, 12, { attributes: [{ id: 'SELLER_SKU', value_name: 'F-91W-1' }] }),
  P('MLA2004', 'A168WA-1', 'Reloj Casio Vintage A168WA-1', 74900, 0, { status: 'paused' }),
  P('MLA2005', 'MTP-V002D-7B', 'Reloj Casio MTP-V002D-7B', 59900, 6, { tags: ['cuota-simple-3'] }),
  P('MLA2006', 'LA670WA-1', 'Reloj Casio Mujer LA670WA-1', 54900, 3),
  P('MLA2007', null, 'Reloj Casio W-218H (colores)', 29900, 0, {
    seller_custom_field: null,
    variations: [
      { id: 71, seller_custom_field: 'W-218H-1A', available_quantity: 5, attributes: [] },
      { id: 72, seller_custom_field: 'W-218H-2A', available_quantity: 2, attributes: [] },
    ],
  }),
  P('MLA2008', 'AE-1200WH-1A', 'Reloj Casio AE-1200WH-1A World Time', 64900, 8),
  P('MLA2011', null, 'Reloj Casio DB36 Data Bank (colores)', 59900, 0, {
    seller_custom_field: null,
    variations: [
      { id: 81, seller_custom_field: null, available_quantity: 3, attributes: [{ id: 'SELLER_SKU', value_name: 'DB36-1A' }] },
      { id: 82, seller_custom_field: null, available_quantity: 2, attributes: [{ id: 'SELLER_SKU', value_name: 'DB36-9A' }] },
    ],
  }),
  // Para probar varias promociones vigentes a la vez (ver promos)
  ...['MLA2020', 'MLA2021', 'MLA2022', 'MLA2023', 'MLA2024', 'MLA2025'].map((id) => P(id, 'PROMO-' + id.slice(3), 'Reloj de prueba ' + id, 100000, 5)),
  P('MLA2010', 'F-91W-1', 'Reloj Casio F-91W Clásico', 39900, 12, { catalog_listing: true, item_relations: [{ id: 'MLA2003', variation_id: null, stock_relation: 1 }] }),
];
// Catálogo sincronizado: el stock de MLA2003 y MLA2010 es el mismo.
const twinOf = { MLA2003: 'MLA2010', MLA2010: 'MLA2003' };
// Productos de catálogo de algunos modelos.
const PID = { MLA2001: 'MLA19001', MLA2002: 'MLA19001', MLA2003: 'MLA19003', MLA2010: 'MLA19003', MLA2005: 'MLA19005', MLA2006: 'MLA19006' };
for (const it of items) if (PID[it.id]) it.catalog_product_id = PID[it.id];
items.find((x) => x.id === 'MLA2011').variations[0].catalog_product_id = 'MLA19011';
// Competidores: vendedores 888001 (RELOJESYA) y 888002 (TIEMPO_SHOP).
const users = { 888001: 'RELOJESYA', 888002: 'TIEMPO_SHOP', 888003: 'OTRO_VENDEDOR', 888004: 'PLANETA_ZENOK', [777001]: 'MI_TIENDA' };
const others = [
  { id: 'MLA9001', seller_id: 888001, catalog_product_id: 'MLA19001', price: 175000, original_price: 199000 },
  { id: 'MLA9002', seller_id: 888001, catalog_product_id: 'MLA19003', price: 41500, original_price: null },
  { id: 'MLA9005', seller_id: 888001, catalog_product_id: 'MLA19011', price: 62000, original_price: null },
  { id: 'MLA9101', seller_id: 888002, catalog_product_id: 'MLA19001', price: 182000, original_price: null },
  { id: 'MLA9102', seller_id: 888002, catalog_product_id: 'MLA19001', price: 179000, original_price: null },
  { id: 'MLA9201', seller_id: 888003, catalog_product_id: 'MLA19003', price: 35000, original_price: null },
  // fuera del catálogo: solo se encuentran buscando entre las publicaciones del vendedor
  { id: 'MLA9301', seller_id: 888004, catalog_product_id: null, price: 71000, original_price: 79000, title: 'Reloj Casio Vintage A168WA-1 Plateado' },
  { id: 'MLA9302', seller_id: 888004, catalog_product_id: 'MLA19003', price: 40900, original_price: null, title: 'Casio F-91W-1' },
];
for (const it of items) if (it.variations) it.available_quantity = it.variations.reduce((a, v) => a + v.available_quantity, 0);

// Promociones por publicación. regular = precio de lista; la promo vigente más baja define el precio final.
const promos = {
  MLA2001: [{ id: 'P-DEAL-NAV', type: 'DEAL', status: 'started', name: 'Navidad', price: 169000, original_price: 189000, min: 120000, max: 180000, finish_date: '2026-12-26T02:59:59Z' }],
  MLA2005: [{ id: 'PD-1', type: 'PRICE_DISCOUNT', status: 'started', name: 'Descuento propio', price: 53900, original_price: 59900, finish_date: new Date(Date.now() + 10 * 86400000).toISOString() }],
  MLA2006: [{ id: 'P-DEAL-NAV', type: 'DEAL', status: 'candidate', name: 'Navidad', original_price: 54900, min: 38000, max: 52000, finish_date: '2026-12-26T02:59:59Z' },
    { id: 'P-DOD', type: 'DOD', status: 'candidate', name: 'Oferta del día' }],
  // campaña a 70.000 y descuento propio a 65.000
  MLA2020: [{ id: 'P-DEAL-NAV', type: 'DEAL', status: 'started', name: 'Navidad', price: 70000, original_price: 100000, min: 40000, max: 95000 }, { id: 'PD-20', type: 'PRICE_DISCOUNT', status: 'started', price: 65000, original_price: 100000, finish_date: '2099-01-01T00:00:00Z' }],
  // además, una automática de Mercado Libre a 60.000
  MLA2021: [{ id: 'P-DEAL-NAV', type: 'DEAL', status: 'started', name: 'Navidad', price: 70000, original_price: 100000, min: 40000, max: 95000 }, { id: 'P-SMART', type: 'SMART', status: 'started', name: 'Automática', price: 60000 }],
  // el descuento propio no puede llegar al precio + 1.000 (menos de 5% de descuento)
  MLA2022: [{ id: 'P-DEAL-NAV', type: 'DEAL', status: 'started', name: 'Navidad', price: 70000, original_price: 100000, min: 40000, max: 95000 }, { id: 'PD-22', type: 'PRICE_DISCOUNT', status: 'started', price: 65000, original_price: 100000, finish_date: '2099-01-01T00:00:00Z' }],
  // Campaña propia "12 ene" (SELLER_CAMPAIGN) y campaña "Verano" de Mercado Libre (DEAL) para sumarse.
  // MLA2023: sin promociones (la campaña propia ni figura en la publicación).
  MLA2023: [{ id: 'P-VER', type: 'DEAL', status: 'candidate', name: 'Verano', original_price: 100000, min: 40000, max: 95000 }],
  // MLA2024 y MLA2025: en "12 ene" a 80.000
  MLA2024: [{ id: 'P-VER', type: 'DEAL', status: 'candidate', name: 'Verano', original_price: 100000, min: 40000, max: 95000 },
    { id: 'S-12ENE', type: 'SELLER_CAMPAIGN', sub_type: 'FLEXIBLE_PERCENTAGE', status: 'started', name: '12 ene', price: 80000, original_price: 100000 }],
  MLA2025: [{ id: 'P-VER', type: 'DEAL', status: 'candidate', name: 'Verano', original_price: 100000, min: 40000, max: 95000 },
    { id: 'S-12ENE', type: 'SELLER_CAMPAIGN', sub_type: 'FLEXIBLE_PERCENTAGE', status: 'started', name: '12 ene', price: 80000, original_price: 100000 }],
};
// Campañas del vendedor (GET /seller-promotions/users/:id)
const campaniasUsuario = [
  { id: 'S-12DIC', type: 'SELLER_CAMPAIGN', sub_type: 'FLEXIBLE_PERCENTAGE', name: '12 dic', status: 'finished', start_date: '2026-11-12T03:00:00Z', finish_date: '2026-12-12T02:59:59Z' },
  { id: 'S-12ENE', type: 'SELLER_CAMPAIGN', sub_type: 'FLEXIBLE_PERCENTAGE', name: '12 ene', status: 'started', start_date: '2026-12-12T03:00:00Z', finish_date: '2027-01-12T02:59:59Z' },
  { id: 'P-VER', type: 'DEAL', name: 'Verano', status: 'started', start_date: '2026-12-20T03:00:00Z', finish_date: '2027-02-28T02:59:59Z' },
];
const finalPrice = (it) => {
  const vig = (promos[it.id] || []).filter((p) => p.status === 'started' && p.price);
  return vig.length ? Math.min(...vig.map((p) => p.price)) : it.price;
};

let rechazaConPromo = false; // si es true, imita una cuenta donde ML no deja cambiar el precio con promoción vigente
const codes = new Map();
let refreshToken = 'TG-initial';
let accessCounter = 0;
let currentAccess = null;
const stats = { calls: 0, retries429: 0, refreshes: 0, writes: [] };
const flaky = process.env.MOCK_FLAKY !== '0';

function json(res, status, body) { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); }
async function body(req) { let raw = ''; for await (const c of req) raw += c; try { return JSON.parse(raw || '{}'); } catch { return {}; } }

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  const p = u.pathname;

  if (p === '/authorization') {
    const ch = u.searchParams.get('code_challenge');
    const code = 'CODE' + crypto.randomBytes(4).toString('hex');
    codes.set(code, ch);
    const back = new URL(u.searchParams.get('redirect_uri'));
    back.searchParams.set('code', code);
    back.searchParams.set('state', u.searchParams.get('state'));
    res.writeHead(302, { Location: back.toString() });
    return res.end();
  }

  if (p === '/oauth/token' && req.method === 'POST') {
    let raw = ''; for await (const c of req) raw += c;
    const f = new URLSearchParams(raw);
    if (f.get('client_id') !== '123' || f.get('client_secret') !== 'secreto') return json(res, 401, { message: 'invalid client' });
    if (f.get('grant_type') === 'authorization_code') {
      const ch = codes.get(f.get('code'));
      if (ch === undefined) return json(res, 400, { message: 'invalid code' });
      if (ch && crypto.createHash('sha256').update(f.get('code_verifier') || '').digest('base64url') !== ch) return json(res, 400, { message: 'invalid code_verifier' });
      codes.delete(f.get('code'));
    } else if (f.get('grant_type') === 'refresh_token') {
      if (f.get('refresh_token') !== refreshToken) return json(res, 400, { message: 'invalid refresh_token (ya usado)' });
      stats.refreshes++;
    } else return json(res, 400, { message: 'bad grant' });
    refreshToken = 'TG-' + crypto.randomBytes(4).toString('hex');
    currentAccess = 'APP_USR-' + (++accessCounter);
    return json(res, 200, { access_token: currentAccess, token_type: 'bearer', expires_in: Number(process.env.MOCK_EXPIRES || 10800), scope: 'offline_access read write', user_id: USER_ID, refresh_token: refreshToken });
  }

  if (p === '/__stats') return json(res, 200, stats);
  if (p === '/__promos') return json(res, 200, promos[u.searchParams.get('id')] || []);
  if (p === '/__rechazar') { rechazaConPromo = u.searchParams.get('v') === '1'; return json(res, 200, { rechazaConPromo }); }
  if (p === '/__item') return json(res, 200, items.find((x) => x.id === u.searchParams.get('id')) || null);

  // --- API (requiere token) ---
  stats.calls++;
  if (req.headers.authorization !== `Bearer ${currentAccess}`) return json(res, 401, { message: 'invalid_token' });
  if (flaky && req.method === 'GET' && Math.random() < 0.04) { stats.retries429++; return json(res, 429, { message: 'too many requests' }); }

  let m;
  if ((m = p.match(/^\/users\/(\d+)\/items\/search$/))) {
    const want = (u.searchParams.get('seller_sku') || u.searchParams.get('sku') || '').toUpperCase();
    const bySellerSku = u.searchParams.has('seller_sku');
    const hits = items.filter((it) => {
      const attr = (it.attributes || []).find((a) => a.id === 'SELLER_SKU')?.value_name;
      const vAttr = (v) => (v.attributes || []).find((a) => a.id === 'SELLER_SKU')?.value_name;
      const codes2 = [...(bySellerSku ? [attr] : [it.seller_custom_field]), ...(it.variations || []).map((v) => (bySellerSku ? vAttr(v) : v.seller_custom_field))];
      return codes2.some((c) => c && c.toUpperCase() === want);
    }).map((it) => it.id);
    return json(res, 200, { results: hits, paging: { total: hits.length } });
  }
  if ((m = p.match(/^\/items\/(MLA\d+)\/sale_price$/))) {
    const it = items.find((x) => x.id === m[1]);
    if (!it) return json(res, 404, { message: 'not found' });
    const fp = finalPrice(it), pr = (promos[it.id] || []).find((x) => x.status === 'started' && x.price === fp);
    return json(res, 200, { amount: fp, regular_amount: fp < it.price ? it.price : null, promotion_id: pr?.id || null, promotion_type: pr?.type || null });
  }
  if ((m = p.match(/^\/items\/(MLA\d+)$/))) {
    const it = items.find((x) => x.id === m[1]);
    const ot = others.find((x) => x.id === m[1]);
    if (!it && ot) return json(res, 403, { message: 'Access to the requested resource is forbidden' }); // como el real
    if (!it) return json(res, 404, { message: 'not found' });
    if (req.method === 'GET' && u.searchParams.get('include_attributes') !== 'all' && it.variations) {
      return json(res, 200, { ...it, variations: it.variations.map(({ attributes, ...v }) => v) }); // como ML: sin atributos de variación
    }
    if (req.method === 'PUT') {
      const b = await body(req);
      stats.writes.push({ path: p, body: b });
      if (Array.isArray(b.variations)) {
        for (const v of b.variations) { const vv = it.variations?.find((x) => x.id === v.id); if (!vv) return json(res, 400, { message: 'variation not found' }); vv.available_quantity = v.available_quantity; }
        it.available_quantity = it.variations.reduce((a, v) => a + v.available_quantity, 0);
      } else if (b.price !== undefined) {
        const vig = (promos[it.id] || []).filter((x) => x.status === 'started' && ['DEAL', 'PRICE_DISCOUNT'].includes(x.type));
        if (rechazaConPromo && vig.length) return json(res, 400, { message: 'item in promotion: price cannot be modified' });
        // Como Mercado Libre: la promoción que queda igual o por encima del precio nuevo se cae; las otras siguen.
        for (const x of vig) {
          if (x.price >= b.price) { if (x.type === 'PRICE_DISCOUNT') promos[it.id].splice(promos[it.id].indexOf(x), 1); else { x.status = 'candidate'; delete x.price; } }
          else x.original_price = b.price;
        }
        it.price = b.price;
      } else if (b.available_quantity !== undefined) {
        it.available_quantity = b.available_quantity;
        const tw = items.find((x) => x.id === twinOf[it.id]); if (tw) tw.available_quantity = b.available_quantity;
      }
      if (it.available_quantity === 0 && it.status === 'active') it.status = 'paused';
      return json(res, 200, it);
    }
    return json(res, 200, it);
  }
  if ((m = p.match(/^\/products\/(MLA\d+)\/items$/))) {
    const sid = Number(u.searchParams.get('seller_id')) || null;
    const ours = items.filter((it) => it.catalog_product_id === m[1] && it.catalog_listing).map((it) => ({ item_id: it.id, seller_id: USER_ID, price: finalPrice(it), original_price: null }));
    const res2 = [...ours, ...others.filter((o) => o.catalog_product_id === m[1]).map((o) => ({ item_id: o.id, seller_id: o.seller_id, price: o.price, original_price: o.original_price }))]
      .filter((x) => !sid || x.seller_id === sid);
    if (!res2.length && !sid) return json(res, 404, { message: 'product without items' });
    return json(res, 200, { paging: { total: res2.length, offset: 0, limit: 100 }, results: res2 });
  }
  if ((m = p.match(/^\/sites\/MLA\/search$/))) {
    const nick = u.searchParams.get('nickname');
    if (nick) {
      const id = Object.keys(users).find((k) => users[k] === nick.toUpperCase());
      return json(res, 200, id ? { seller: { id: Number(id), nickname: users[id] }, results: [] } : { results: [] });
    }
    const sid = Number(u.searchParams.get('seller_id')), q = String(u.searchParams.get('q') || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const r2 = others.filter((o) => o.seller_id === sid && String(o.title || '').toLowerCase().replace(/[^a-z0-9]/g, '').includes(q))
      .map((o) => ({ id: o.id, title: o.title, price: o.price, original_price: o.original_price, seller: { id: o.seller_id } }));
    return json(res, 200, { results: r2 });
  }
  if ((m = p.match(/^\/users\/(\d+)$/))) {
    return users[m[1]] ? json(res, 200, { id: Number(m[1]), nickname: users[m[1]] }) : json(res, 404, { message: 'user not found' });
  }
  if ((m = p.match(/^\/sites\/(\w+)\/listing_prices$/))) {
    const price = Number(u.searchParams.get('price')), lt = u.searchParams.get('listing_type_id');
    const venta = 14, cuotas = lt === 'gold_pro' ? 8.5 : (String(u.searchParams.get('tags') || '').includes('cuota-simple-3') ? 4.5 : 0);
    const fixed = price < 33000 ? 2400 : 0;
    return json(res, 200, [{ listing_type_id: lt, sale_fee_amount: Math.round(price * (venta + cuotas) / 100 + fixed), sale_fee_details: { percentage_fee: venta + cuotas, meli_percentage_fee: venta, financing_add_on_fee: cuotas, fixed_fee: fixed } }]);
  }
  if ((m = p.match(/^\/users\/(\d+)\/shipping_options\/free$/))) {
    const id = u.searchParams.get('item_id');
    if (!items.find((x) => x.id === id)) return json(res, 404, { message: 'item not found' });
    return json(res, 200, { coverage: { all_country: { list_cost: 6900 + (Number(id.slice(3)) % 3) * 500, currency_id: 'ARS' } } });
  }

  // --- Promociones ---
  if ((m = p.match(/^\/seller-promotions\/users\/\d+$/))) return json(res, 200, { results: campaniasUsuario });
  if ((m = p.match(/^\/seller-promotions\/items\/(MLA\d+)$/))) {
    const id = m[1], list = promos[id] || (promos[id] = []);
    if (req.method === 'GET') return json(res, 200, list.map(({ min, max, ...x }) => x));
    const b = req.method === 'DELETE' ? {} : await body(req);
    stats.writes.push({ method: req.method, path: p, query: Object.fromEntries(u.searchParams), body: b });
    if (req.method === 'DELETE') {
      const t = u.searchParams.get('promotion_type'), pid = u.searchParams.get('promotion_id');
      const i = list.findIndex((x) => x.type === t && (!pid || x.id === pid));
      if (i < 0) return json(res, 404, { message: 'promotion not found' });
      if (t === 'PRICE_DISCOUNT') list.splice(i, 1); else { list[i].status = 'candidate'; delete list[i].price; }
      return json(res, 200, {});
    }
    if (b.promotion_type === 'DEAL') {
      const pr = list.find((x) => x.id === b.promotion_id);
      if (!pr) return json(res, 404, { message: 'promotion not found' });
      if (b.deal_price < pr.min || b.deal_price > pr.max) return json(res, 400, { message: 'deal_price out of range' });
      if (req.method === 'POST' && pr.status !== 'candidate') return json(res, 400, { message: 'item already in promotion' });
      if (req.method === 'PUT' && pr.status !== 'started') return json(res, 400, { message: 'item not in promotion' });
      if (req.method === 'PUT' && b.deal_price > pr.price) return json(res, 400, { message: 'deal_price can only be lowered' });
      pr.status = 'started'; pr.price = b.deal_price;
      // Como pasa en Mercado Libre: al entrar a una campaña de Mercado Libre, la publicación sale de la campaña propia.
      for (const x of list) if (x.type === 'SELLER_CAMPAIGN' && x.status !== 'candidate') { x.status = 'candidate'; delete x.price; }
      return json(res, 200, { price: b.deal_price });
    }
    if (b.promotion_type === 'SELLER_CAMPAIGN' && req.method === 'POST') {
      const it = items.find((x) => x.id === id);
      let pr = list.find((x) => x.id === b.promotion_id);
      const c = campaniasUsuario.find((x) => x.id === b.promotion_id);
      if (!pr && !c) return json(res, 404, { message: 'promotion not found' });
      if (pr && pr.status !== 'candidate') return json(res, 400, { message: 'item already in promotion' });
      if (b.deal_price > it.price * 0.9) return json(res, 400, { message: 'discount must be at least 10%' });
      if (!pr) list.push((pr = { id: c.id, type: c.type, sub_type: c.sub_type, name: c.name, original_price: it.price }));
      // Si ya hay otra promoción vigente más baja, esta queda programada.
      const otra = list.find((x) => x !== pr && x.status === 'started' && x.price && x.price < b.deal_price);
      pr.status = otra ? 'pending' : 'started'; pr.price = b.deal_price;
      return json(res, 200, { price: b.deal_price });
    }
    if (b.promotion_type === 'PRICE_DISCOUNT' && req.method === 'POST') {
      const it = items.find((x) => x.id === id);
      const price = Math.round(it.price * (1 - b.discount_percent / 100));
      list.push({ id: 'PD-' + Date.now(), type: 'PRICE_DISCOUNT', status: 'started', name: 'Descuento propio', price, original_price: it.price, finish_date: b.finish_date + 'Z' });
      return json(res, 200, { price });
    }
    return json(res, 400, { message: 'unsupported' });
  }
  if ((m = p.match(/^\/seller-promotions\/promotions\/([^/]+)\/items$/))) {
    const id = u.searchParams.get('item_id'), pr = (promos[id] || []).find((x) => x.id === decodeURIComponent(m[1]));
    if (!pr) return json(res, 200, { results: [] });
    return json(res, 200, { results: [{ id, status: pr.status, price: pr.price, original_price: pr.original_price, min_discounted_price: pr.min, max_discounted_price: pr.max }] });
  }
  return json(res, 404, { message: 'not found ' + p });
});

const PORT = Number(process.env.MOCK_PORT || 4010);
server.listen(PORT, () => console.log(`Mercado Libre simulado en http://localhost:${PORT}`));
