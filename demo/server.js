// Local mock of a vinted.com.au search page that runs the real extension files.
//   node demo/server.js  ->  http://localhost:8931/catalog
// Ports 8931 to 8938 all serve the same thing. Each has its own saved settings.
// Add ?scenario=blocked (lookups get 429), ?scenario=unreadable (no price data) or
// ?scenario=offline (connection dropped).
const http = require('http');
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
// Loads whatever manifest.json lists, so the mock runs what Chrome runs.
const listed = () => JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8')).content_scripts[0];
// ?scenario=loggedin has no log-in button, and $2.49 where a visitor sees $0.00.
const PRICES = [[5.65, 0], [11.5, 11.5], [6.79, 6.79], [15.2, 15.2], [5.09, 0], [8.95, 8.95], ['free'], [5.65, 5.65], ['pickup'], [22.4, 22.4], [6.79, 0], ['unknown']];

const text = (cls, t, attrs = '') => `<span class="${cls}" ${attrs}>${t}</span>`;
const CHEVRON = '<svg fill="none" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M2.47 4.47a.75.75 0 0 1 1.06 0L8 8.94l4.47-4.47a.75.75 0 1 1 1.06 1.06l-5 5a.75.75 0 0 1-1.06 0l-5-5a.75.75 0 0 1 0-1.06"></path></svg>';
// Same nesting, test ids and measurements as the real page (31 Dec 2026).
const card = (id, i) => { const t = `product-item-id-${id}`; return `<div data-testid="grid-item" class="cell"><div><div><div data-testid="${t}">
  <div class="img" style="background:hsl(${(i * 47) % 360} 30% 65%)"><a class="overlay" href="/items/${id}-nike-hoodie-${i}?referrer=catalog" aria-label="Nike hoodie ${i}"></a><button class="fav">♡ ${i % 23}</button></div>
  <div class="summary" data-testid="${t}--summary"><p>Nike${i % 5 === 1 ? '<b>Bumped</b>' : ''}</p><p>${['S', 'M / AU 12-14', 'L', 'XL'][i % 4]} · Very good</p>
  <div class="prices"><div><span class="old" data-testid="${t}--price-text">$${(5 + i * 3).toFixed(2)}</span></div>
  <div data-testid="${t}--breakdown"><div class="row"><button type="button" class="incl" aria-label="includes Vinted fee"><span data-testid="total-combined-price">$${(6 + i * 3.1).toFixed(2)}</span><small>incl.</small></button></div><div style="height:4px"></div></div></div></div></div></div></div></div>`; };
const trigger = (name, label) => `<div class="slot"><div><div class="rel"><button class="chip" type="button" data-testid="catalog--${name}-filter--trigger" aria-expanded="false">${text('', label)}${CHEVRON}</button></div></div></div>`;

const catalog = (page) => `<!doctype html><html lang="en-AU"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Mock Vinted search</title>
${listed().css.map((f) => `<link rel="stylesheet" href="/${f}">`).join('')}<style>
*{box-sizing:border-box} body{margin:0;font:13px/16.25px Inter,"Helvetica Neue",Arial,sans-serif;color:#5a6566;background:#fff} button{font:inherit;color:inherit;cursor:pointer}
header{position:sticky;top:0;background:#fff;border-bottom:1px solid #e4e7e7;padding:14px 20px;z-index:50;color:#007782;font-size:20px}
main{max-width:884px;margin:auto;padding:16px 20px 40px} h1{font:500 22px/28px inherit;font-size:22px;color:#15191a;margin:8px 0 16px}
.filters{display:flex;flex-wrap:wrap;border-top:1px solid #e4e7e7;padding-top:12px} .slot{margin:0 8px 8px 0} .rel{position:relative}
.chip{display:inline-flex;align-items:center;gap:8px;height:36px;padding:8px 12px;border:1px solid #b6bebf;border-radius:999px;background:#fff;font-size:14px;line-height:18px} .chip span{color:#15191a}
.chip:hover{background:#edf2f2} .chip.filled{background:#edf2f2} .selected{display:flex;flex-wrap:wrap;align-items:center;border-bottom:1px solid #e4e7e7;padding-bottom:4px;margin-bottom:12px}
.phone{display:none;justify-content:flex-end} .note{position:sticky;top:53px;z-index:10;background:#fff;padding:16px;border:1px solid #e4e7e7;border-radius:6px;margin:12px 0;font-size:14px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:16px 14px} .cell{min-width:0}
.img{position:relative;aspect-ratio:2/3;border-radius:6px} .overlay{position:absolute;inset:0} .fav{position:absolute;right:8px;bottom:8px;border:0;border-radius:20px;background:#fff;padding:8px 12px;font-size:12px}
.summary{padding:8px 4px;font-size:12px;line-height:16px} p{margin:0;display:flex;justify-content:space-between;white-space:nowrap;overflow:hidden} p b{color:#15191a;font-weight:400} .prices{padding-top:8px}
.incl{display:flex;align-items:baseline;gap:2px;border:0;background:none;padding:0;color:#007782;font-size:14px;line-height:18px} .incl small{font-size:12px}
@media(max-width:900px){.grid{grid-template-columns:repeat(3,1fr)}} @media(max-width:600px){.grid{grid-template-columns:repeat(2,1fr);gap:8px} main{padding:12px 10px} .filters,.selected{display:none} .phone{display:flex}}
nav{text-align:center;padding:30px;font-size:18px} nav a{margin:8px}</style></head><body>
<header><span data-testid="header-logo-id">Mock Vinted</span> <small data-testid="header--login-button">Sign up | Log in</small></header><main><h1>Items</h1>
<div class="filters">${[['catalog', 'Category'], ['size', 'Size'], ['brand', 'Brand'], ['status', 'Condition'], ['color', 'Colour'], ['price', 'Price'], ['material', 'Material'], ['sort_by', 'Sort by']].map(([n, l]) => trigger(n, l)).join('')}</div>
<div class="selected"><div class="slot"><button class="chip filled" type="button" data-testid="catalog--selected-filter-query-nike hoodie" aria-label="Remove filter: nike hoodie">${text('', 'nike hoodie')}✕</button></div></div>
<div class="phone"><button class="chip" type="button" data-testid="trigger">${text('', 'Filters')}</button></div>
<div>500+ results</div><div class="note" data-testid="shipping-fees-applied-banner">Shipping fees will be added at checkout</div>
<div class="grid">${Array.from({ length: 96 }, (_, i) => card(1000 * page + i, i)).join('')}</div>
<nav><a href="?page=1">1</a><a href="?page=2">2</a></nav></main>
<script>
// Like Vinted, page links swap the results without reloading the document.
document.querySelector('nav').addEventListener('click', async (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  e.preventDefault();
  const url = new URL(location.href);
  url.searchParams.set('page', new URL(a.href).searchParams.get('page'));
  const html = await (await fetch(url)).text();
  history.pushState(null, '', url);
  document.querySelector('.grid').replaceChildren(...new DOMParser().parseFromString(html, 'text/html').querySelector('.grid').children);
  scrollTo(0, 0);
});
// Like Vinted, only one of the two filter layouts exists at a time, and changing
// between them (or ?rerender=1, every 3 s) throws away the row and builds it again.
const narrow = matchMedia('(max-width: 600px)');
const both = { row: document.querySelector('.filters').outerHTML + document.querySelector('.selected').outerHTML, phone: document.querySelector('.phone').outerHTML };
if (location.search.includes('loggedin')) document.querySelector('[data-testid="header--login-button"]').remove();
const layout = () => {
  document.querySelectorAll('.filters, .selected, .phone').forEach((e) => e.remove());
  document.querySelector('h1').insertAdjacentHTML('afterend', narrow.matches ? both.phone : both.row);
};
layout();
narrow.addEventListener('change', layout);
if (location.search.includes('rerender')) setInterval(layout, 3000);
const read = () => JSON.parse(localStorage.vpfDemo || '{}');
const write = (v) => { localStorage.vpfDemo = JSON.stringify(v); };
const listeners = [];
const tell = (before, after) => {
  const changes = {};
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) changes[k] = { oldValue: before[k], newValue: after[k] };
  }
  if (Object.keys(changes).length) listeners.forEach((f) => f(changes, 'local'));
};
const update = (change) => { const before = read(); const after = { ...before }; change(after); write(after); setTimeout(() => tell(before, after)); };
addEventListener('storage', (e) => { if (e.key === 'vpfDemo') tell(JSON.parse(e.oldValue || '{}'), JSON.parse(e.newValue || '{}')); });
const pickKeys = (d, k) => k == null ? d : typeof k === 'string' || Array.isArray(k)
  ? Object.fromEntries([].concat(k).filter((x) => x in d).map((x) => [x, d[x]])) : { ...k, ...Object.fromEntries(Object.keys(k).filter((x) => x in d).map((x) => [x, d[x]])) };
// Send price lookups here instead of to Vinted.
const realFetch = window.fetch;
window.fetch = (url, options) => realFetch(String(url).replace('https://api.edge.vinted.com.au', ''), options);
window.chrome = { storage: {
  local: {
    get: async (k) => pickKeys(read(), k),
    set: async (v) => update((d) => Object.assign(d, v)),
    remove: async (keys) => update((d) => [].concat(keys).forEach((k) => delete d[k])),
  },
  onChanged: { addListener: (f) => listeners.push(f) },
} };
</script>${listed().js.map((f) => `<script src="/${f}"></script>`).join('')}</body></html>`;

// Same shape as the real price address.
function item(id, loggedIn) {
  const p = PRICES[(id % 1000) % PRICES.length];
  if (p[0] === 'unknown') return '{}';
  if (p[0] === 'pickup') return '{"services":{"pickup_only":true,"shipping":null}}';
  const free = p[0] === 'free';
  let [o, f] = free ? [5.65, 0] : p;
  if (loggedIn && !free && f === 0) f = 2.49;
  const aud = (n) => ({ amount: String(n), currency_code: 'AUD' });
  return JSON.stringify({ services: { pickup_only: false, shipping: { original_price: aud(o), final_price: aud(f),
    pricing_rule: { additional_info: { multiple_shipping_options_available: !free } } } } });
}

const handler = (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const send = (code, type, body) => { res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' }); res.end(body); };
  const file = url.pathname.slice(1);
  if ([...listed().js, ...listed().css].includes(file)) {
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) return send(404, 'text/plain', 'missing');
    return send(200, file.endsWith('.css') ? 'text/css' : 'text/javascript', fs.readFileSync(full));
  }
  if (/^(popup\.(html|js|css)|icons\/[\w-]+\.(png|svg))$/.test(file) && fs.existsSync(path.join(ROOT, file))) {
    const type = { html: 'text/html', js: 'text/javascript', css: 'text/css', png: 'image/png', svg: 'image/svg+xml' }[file.split('.').pop()];
    return send(200, type, fs.readFileSync(path.join(ROOT, file)));
  }
  if (url.pathname.startsWith('/catalog')) return send(200, 'text/html', catalog(Number(url.searchParams.get('page')) || 1));
  const id = (url.pathname.match(/^\/pricing\/public\/api\/v1\/items\/(\d+)\/services$/) || [])[1];
  if (!id) return send(404, 'text/plain', 'not found');
  const from = new URL(req.headers.referer || 'http://localhost').searchParams.get('scenario');
  setTimeout(() => from === 'offline' ? req.socket.destroy() : from === 'blocked' ? send(429, 'text/plain', 'slow down')
    : send(200, 'application/json', from === 'unreadable' ? '{}' : item(Number(id), from === 'loggedin')), 600);
};
for (let port = 8931; port <= 8938; port++) http.createServer(handler).listen(port, '127.0.0.1');
