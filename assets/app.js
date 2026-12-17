// Akurati site: a locked view of the accounts workbook (docs/Akurati accounts.xlsx, kept on the owner's computer).
// tools/publish.py reads the workbook and locks it: data/site.enc.json holds the figures and data/img/<name>.bin each
// picture (12-byte IV + AES-GCM of a JPEG). One password opens both (PBKDF2-SHA256 -> AES-256-GCM).
// The page only shows the workbook. The gold rate and the markup can be tried out on the Products tab; nothing typed
// is saved, and a reload goes back to the workbook's figures. Any lasting change is made in the workbook and published.
// The guide tab is static HTML in index.html; the workbook's own gold and diamond figures are added to it once unlocked.
'use strict';

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const inr = n => (n < 0 ? '-₹' : '₹') + Math.abs(Math.round(n)).toLocaleString('en-IN');
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pct = x => Math.round(x * 100) + '%';
const g3 = x => (+x).toFixed(3);
const num = x => typeof x === 'number' && isFinite(x);
const dayTxt = iso => iso ? new Date(iso + 'T00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
const store = {   // only the remembered password lives on the device
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* private mode */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* private mode */ } },
};
const S = { data: null, key: null, rate: 0, markup: 1.5, pics: '' };

// ---------------------------------------------------------------- tabs
const TABS = ['products', 'vendor', 'sales', 'pictures', 'guide'];
const OLD = { costs: 'products', inputs: 'pictures' };   // links to the old tabs still land somewhere sensible
const LOCK_TEXT = {   // the password form moves into whichever private tab is open
  products: ['Cost prices are private', 'Enter the password to see what each piece cost and the price to quote.'],
  vendor: ["The maker's account is private", 'Enter the password to see the gold bought and used, the bills and the payments.'],
  sales: ['Sales are private', 'Enter the password to see what was sold, to whom, and the profit.'],
  pictures: ['The pictures are private', "Enter the password to see the maker's drawings, quotes, bills and photos."],
};

function tabOf(hash) {
  const h = hash.replace(/^#/, '');
  if (h.startsWith('p-')) return 'products';
  const t = OLD[h] || h;
  return TABS.includes(t) ? t : 'products';
}

function showTab() {
  const tab = tabOf(location.hash);
  $$('[data-tab]').forEach(a => a.setAttribute('aria-selected', a.dataset.tab === tab));
  $$('.tab-panel').forEach(p => { p.hidden = p.id !== tab; });
  if (LOCK_TEXT[tab]) {
    const lock = $('#lock');
    $('#' + tab).prepend(lock);
    [$('h1', lock).textContent, $('p', lock).textContent] = LOCK_TEXT[tab];
  }
  const card = location.hash.startsWith('#p-') && document.getElementById(location.hash.slice(1));
  if (card) card.scrollIntoView({ block: 'start' }); else scrollTo(0, 0);
}
addEventListener('hashchange', showTab);
showTab();

// ---------------------------------------------------------------- pictures: locked one by one, fetched when shown
const urls = new Map();
function imgURL(id) {
  if (!urls.has(id)) {
    urls.set(id, (async () => {
      const r = await fetch(`data/img/${id}.bin`);
      if (!r.ok) throw new Error(id);
      const buf = await r.arrayBuffer();
      const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.slice(0, 12) }, S.key, buf.slice(12));
      return URL.createObjectURL(new Blob([plain], { type: 'image/jpeg' }));
    })());
    urls.get(id).catch(() => urls.delete(id));
  }
  return urls.get(id);
}
const seen = new IntersectionObserver(entries => entries.forEach(e => {
  if (!e.isIntersecting) return;
  seen.unobserve(e.target);
  imgURL(e.target.dataset.img).then(u => { e.target.src = u; }, () => e.target.classList.add('broken'));
}), { rootMargin: '600px 0px' });
const pic = (id, alt) => id ? `<img data-img="${esc(id)}" alt="${esc(alt)}">` : '';
const hydrate = (root = document) => $$('img[data-img]:not([src])', root).forEach(i => seen.observe(i));

// a wide picture (several designs side by side) gets a wide card, so none of it is cut off
document.addEventListener('load', e => {
  const i = e.target;
  if (i.matches && i.matches('.dcard img') && i.naturalWidth > i.naturalHeight * 1.2) i.closest('.dcard').classList.add('wide');
}, true);

document.addEventListener('click', async e => {
  const z = e.target.closest('[data-full]');
  if (z) {                              // a picture or an "Open picture" link: show it big
    e.preventDefault();
    const dlg = $('#zoom'), img = $('img', dlg);
    img.removeAttribute('src');
    dlg.showModal();
    try { img.src = await imgURL(z.dataset.full); } catch { dlg.close(); }
    return;
  }
  const p = e.target.closest('[data-pics]');
  if (p) {                              // "Pictures (5)" on a product: open the Pictures tab on that product
    S.pics = S.data.pictures.find(x => x.product.startsWith(p.dataset.pics + ' '))?.product || '';
    renderPictures();
  }
});
$('#zoom').addEventListener('click', e => e.currentTarget.close());

// ---------------------------------------------------------------- unlock
const b64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function unlock(password, remember) {
  const msg = $('#lock-msg');
  msg.textContent = 'Unlocking…';
  let file;
  try {
    file = await (await fetch('data/site.enc.json', { cache: 'no-cache' })).json();
  } catch {
    msg.textContent = 'Could not load the data. Open the site through its web address, not as a file.';
    return;
  }
  try {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
    S.key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(file.salt), iterations: file.iter },
      base, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(file.iv) }, S.key, b64(file.data));
    S.data = JSON.parse(new TextDecoder().decode(plain));
  } catch {
    msg.textContent = 'That password is not right.';
    store.del('akurati-pw');
    return;
  }
  if (remember) store.set('akurati-pw', password);
  msg.textContent = '';
  $('#lock').hidden = true;
  $$('.locked-app').forEach(el => { el.hidden = false; });
  start();
  showTab();
}

$('#lock').addEventListener('submit', e => {
  e.preventDefault();
  unlock($('#pw').value, $('#remember').checked);
});
const saved = store.get('akurati-pw');
if (saved) unlock(saved, true);

function start() {
  S.rate = S.data.settings.rate995;
  S.markup = S.data.settings.markup;
  renderProducts();
  renderVendor();
  renderSales();
  renderPictures();
  renderInfo();
  hydrate();
}

// ---------------------------------------------------------------- tab 1: products
const byId = id => S.data.products.find(p => p.id === id);
const isMade = p => num(p.cost);
const isNew = p => /not in the shop yet/.test(p.desc || '');     // a design we have only drawn: see newTile
const karat = p => (p.touch === 59.5 ? '14K' : p.touch === 92 ? '22K' : `${p.touch}%`);

// The price follows today's gold rate: the piece's cost with its gold at today's rate (what it would cost to make
// again), × the markup, + GST if registered, rounded to ₹100. The profit is against what it really cost.
function quote(p) {
  const s = S.data.settings, gst = s.registered ? s.gst : 0;
  const rk = S.rate * p.touch / 99.5;
  const today = p.cost + p.net * (rk - p.rate_g);
  const marked = today * S.markup;
  const price = Math.round(marked * (1 + gst) / 100) * 100;
  const base = price / (1 + gst), profit = base - p.cost;
  return { rk, today, marked, price, profit, margin: base ? profit / base : 0, gst };
}

function renderProducts() {
  const all = S.data.products, made = all.filter(isMade), waiting = all.filter(p => !isMade(p) && !isNew(p)), fresh = all.filter(p => !isMade(p) && isNew(p));
  const lo = Math.min(1.2, S.markup), hi = Math.max(2.5, S.markup);
  $('#app').innerHTML = `
  <section class="panel controls">
    <div class="rate">
      <label for="r24">Today's 24K gold rate, ₹ a gram</label>
      <input id="r24" type="number" inputmode="decimal" min="1000" max="99999" step="1">
      <span class="small">As in the news. <a href="https://www.goodreturns.in/gold-rates/" target="_blank" rel="noopener">Check today's rate</a>.
        The maker's 99.5% bar works out to <b id="r995"></b> a gram.</span>
    </div>
    <div class="markup">
      <label for="markup">Markup</label>
      <input id="markup" type="range" min="${lo}" max="${hi}" step="0.05">
      <output id="markup-out"></output>
    </div>
    <div class="settings">
      <p id="whatif"></p>
      <button type="button" class="ghost" id="reset" hidden>Back to the workbook's figures</button>
    </div>
  </section>
  <p class="stock" id="stock"></p>
  ${made.map(productCard).join('')}
  ${fresh.length ? `<div class="section-h"><h2>New designs</h2><p>${fresh.length} designs, not in the shop yet. The costs are our own rough estimates, before the maker's quote.</p></div>
  <div class="grid">${fresh.map(newTile).join('')}</div>` : ''}
  <div class="section-h"><h2>Not made yet</h2><p>${waiting.length} designs in the shop</p></div>
  <div class="grid">${waiting.map(tile).join('')}</div>
  <div class="foot-note"><span class="small">From the workbook saved ${esc(S.data.saved)}.</span>
    <button type="button" class="ghost" id="relock">Lock this device</button></div>`;

  const setRate = v => { if (v >= 1000) { S.rate = v; update(); } };
  $('#r24').addEventListener('input', e => setRate(Number(e.target.value) * 0.995 / 0.999));
  $('#markup').addEventListener('input', e => { S.markup = Number(e.target.value); update(); });
  $('#reset').addEventListener('click', () => { S.rate = S.data.settings.rate995; S.markup = S.data.settings.markup; update(true); });
  $('#relock').addEventListener('click', () => { store.del('akurati-pw'); location.reload(); });
  update(true);
}

function update(all = false) {
  const s = S.data.settings, changed = Math.round(S.rate) !== Math.round(s.rate995) || S.markup !== s.markup;
  $('#r995').textContent = inr(S.rate);
  if (all || document.activeElement !== $('#r24')) $('#r24').value = Math.round(S.rate * 0.999 / 0.995);
  $('#markup').value = S.markup;
  $('#markup-out').textContent = `×${S.markup.toFixed(2)} · ${Math.round((S.markup - 1) * 100)}% on cost`;
  $('#whatif').innerHTML = `14K gold today: <b>${inr(S.rate * 59.5 / 99.5)}</b> a gram · 22K: <b>${inr(S.rate * 92 / 99.5)}</b> a gram.<br>
    <span class="small">${changed ? '<b>Trying out other figures.</b> ' : ''}The workbook says 24K ${inr(s.rate995 * 0.999 / 0.995)} (99.5% bar ${inr(s.rate995)}) on
    ${dayTxt(s.rate_date)} and ×${(+s.markup).toFixed(2)}, ${s.registered ? 'GST-registered' : 'not GST-registered (no GST in the price)'}.
    Changes here are only for checking: nothing is saved.</span>`;
  $('#reset').hidden = !changed;
  $$('[data-price]').forEach(el => { el.innerHTML = priceBox(byId(el.dataset.price)); });
  const stock = S.data.products.filter(p => p.status === 'In stock'), sold = S.data.products.filter(p => p.status === 'Sold');
  const cost = stock.reduce((a, p) => a + p.cost, 0), worth = stock.reduce((a, p) => a + quote(p).price, 0);
  $('#stock').innerHTML = `<b>In stock: ${stock.length} pieces</b>, cost ${inr(cost)}; at these figures they would sell for
    <b>${inr(worth)}</b> (profit ${inr(worth - cost)}). Sold: ${sold.length}.`;
}

function priceBox(p) {
  if (p.status === 'Sold') return `<div class="pricebox one"><div class="pb"><b>Sold</b><span>See the <a href="#sales">Sales</a> tab</span></div></div>`;
  const q = quote(p);
  return `
    <div class="pricebox">
      <div class="pb tag"><b>${inr(q.price)}</b><span>price to quote${q.gst ? `, with ${pct(q.gst)} GST` : ' · no GST'}</span></div>
      <div class="pb"><b>${inr(q.profit)}</b><span>profit · ${pct(q.margin)} of the price</span></div>
    </div>
    <p class="small fnote">Made today, with ${karat(p)} gold at ${inr(q.rk)} a gram, it would cost ${inr(q.today)}.
      × ${S.markup.toFixed(2)} markup = ${inr(q.marked)}${q.gst ? ` + GST` : ''}, rounded to ₹100.</p>`;
}

function productCard(p) {
  const n = p.notes || {}, note = k => (n[k] ? `<div class="how note">${esc(n[k])}</div>` : '');
  const nPics = S.data.pictures.filter(x => x.product.startsWith(p.id + ' ')).length;
  const billed = p.stones.find(s => s.billed), quoted = p.stones.filter(s => !s.billed);
  const row = (what, how, amt, extra = '') => `<tr><td><div class="what">${what}</div>${how ? `<div class="how">${how}</div>` : ''}${extra}</td><td>${inr(amt)}</td></tr>`;
  const others = [['Design (CAD)', p.cad, 'cad'], ['Certificate (IGI)', p.igi, 'igi'], ['Courier', p.courier, 'courier'],
    ['Hallmark and other', p.other, 'other']].filter(([, v, k]) => num(v) && (v || n[k]));
  const stoneRows = p.stones.length ? `
    <table class="stones"><thead><tr><th>Diamonds</th><th>How many</th><th>Carats</th><th>₹ per carat</th><th>Cost</th></tr></thead><tbody>
      ${p.stones.map(s => `<tr class="${s.billed ? 'b' : 'q'}"><td>${esc(s.what)}</td><td>${s.count ?? ''}</td>
        <td>${num(s.ct) ? s.ct.toFixed(2) : ''}</td><td>${num(s.rate) ? inr(s.rate) : ''}</td><td>${num(s.amount) ? inr(s.amount) : ''}</td></tr>`).join('')}
    </tbody></table>` : '';
  return `
  <article class="qcard" id="p-${esc(p.id)}">
    <div class="qhead">
      <h3>${esc(p.name)} <span class="badge ${p.status === 'Sold' ? 'sold' : 'stock'}">${esc(p.status)}</span></h3>
      <div class="sub"><span>${esc(p.id)}</span></div>
    </div>
    <p class="desc">${esc(p.desc)}</p>
    <div class="qgrid">
      <div class="pics">
        <figure class="made"><button type="button" class="zoomer" data-full="${esc(p.img)}">${pic(p.img, p.name)}</button></figure>
        ${nPics ? `<a class="small" href="#pictures" data-pics="${esc(p.id)}">All its pictures (${nPics}): drawings, quote, photos</a>` : ''}
        <dl class="facts">
          <dt>Weight of piece</dt><dd>${g3(p.gross)} g</dd>
          <dt>Gold weight</dt><dd>${g3(p.net)} g</dd>
          <dt>Gold % charged</dt><dd>${p.touch}% (${karat(p)})</dd>
          <dt>Pure gold used</dt><dd>${g3(p.pure)} g</dd>
        </dl>
      </div>
      <div>
        <table class="ct"><tbody>
          ${row(`${karat(p)} gold`, `${g3(p.net)} g × ${inr(p.rate_g)} a gram (${g3(p.pure)} g of pure gold at ${inr(p.bar ?? S.rate)})`, p.gold, note('bar') + note('touch'))}
          ${row('Diamonds', billed ? `${billed.ct} ct as billed, ${inr(billed.rate)} a carat` : quoted.some(s => num(s.amount)) ? 'as quoted' : 'none', p.dia, stoneRows)}
          ${row('Making', `${g3(p.net)} g × ${inr(p.labour_g)} a gram`, p.labour, note('labour_g'))}
          ${others.map(([what, v, k]) => row(what, '', v, note(k))).join('')}
          <tr class="sum"><td>Total cost</td><td>${inr(p.cost)}</td></tr>
        </tbody></table>
        <div data-price="${esc(p.id)}"></div>
      </div>
    </div>
  </article>`;
}

function tile(p) {
  return `<article class="dcard">${pic(p.img, p.name)}<div><h3>${esc(p.name)}</h3>
    <span class="small">${esc(p.id)} · ${esc((p.desc || '').split(' · ')[0])}</span></div></article>`;
}

// ---------------------------------------------------------------- tabs 2 and 3: the maker's account, sales
// A new design: its description in the workbook reads "kind · collection · "meaning" · new design (date), not in the shop yet,
// not made yet. What it is. Size. Rough cost to make: about ₹… a pair, …"
function newTile(p) {
  const d = p.desc || '', m = d.match(/not made yet\. (.*?) Rough cost to make: about (₹[\d,]+(?:-[\d,]+)?)/);
  return `<article class="dcard"><button type="button" class="zoomer" data-full="${esc(p.img)}">${pic(p.img, p.name)}</button>
    <div><h3>${esc(p.name)}</h3><span class="small">${esc(p.id)} · ${esc(d.split(' · ')[0])}</span>
    ${m ? `<p class="rough"><b>about ${esc(m[2])}</b> to make</p><span class="small">${esc(m[1])}</span>` : ''}</div></article>`;
}
const tiles = list => `<div class="tiles">${list.map(([l, v]) => `<div class="tile"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join('')}</div>`;

function sheetTable(t, cls = '') {
  const pidAt = t.head.indexOf('Product ID');
  const td = (c, h, r) => {
    let body = esc(c.t);
    if (c.img) body = `<button type="button" class="link" data-full="${esc(c.img)}">${esc(c.t || 'Open')}</button>`;
    else if (c.t && (h === 'Product ID' || h === 'Product') && pidAt >= 0 && byId(r[pidAt].t)) body = `<a href="#p-${esc(r[pidAt].t)}">${body}</a>`;
    if (!c.t && c.fill) body = '<span class="tofill">to fill</span>';
    const wide = c.t.length > 50 ? 'wide' : '';
    return `<td class="${[c.n && 'num', c.fill && 'fill', wide].filter(Boolean).join(' ')}">${body}</td>`;
  };
  const key = (t.notes || []).map((n, i) => (n ? `<dt>${esc(t.head[i])}</dt><dd>${esc(n)}</dd>` : '')).join('');
  return `
    ${key ? `<details class="key"><summary>What the columns mean</summary><dl>${key}</dl></details>` : ''}
    <div class="tablewrap"><table class="sheet ${cls}">
      <thead><tr>${t.head.map(h => `<th>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${t.rows.map(r => `<tr>${r.map((c, i) => td(c, t.head[i], r)).join('')}</tr>`).join('')}</tbody>
    </table></div>`;
}

// A column with the same text in every row (the vendor's name) says nothing row by row: leave it out.
function dropSame(t, name) {
  const i = t.head.indexOf(name);
  if (i < 0 || new Set(t.rows.map(r => r[i].t)).size > 1) return t;
  return { head: t.head.filter((_, j) => j !== i), notes: (t.notes || []).filter((_, j) => j !== i),
    rows: t.rows.map(r => r.filter((_, j) => j !== i)) };
}

function renderVendor() {
  const v = { ...S.data.vendor, table: dropSame(S.data.vendor.table, 'Vendor') };
  $('#vendor-app').innerHTML = `
    <div class="section-h"><h2>Vendor and gold</h2><p>Our account with ${esc(S.data.vendor.table.rows[0]?.[S.data.vendor.table.head.indexOf('Vendor')]?.t || 'the maker')}: gold bought and used, bills, payments</p></div>
    ${tiles(v.summary)}
    ${sheetTable(v.table, 'vendor')}
    <p class="small">Gold is counted in grams of pure (99.5%) gold bar, as the maker does. A yellow cell is still to fill in
      the workbook. "Open picture" shows the bill or slip.</p>
    ${v.check ? `<section class="panel check"><h3>${esc(v.check.title)}</h3><table class="ct"><tbody>
      ${v.check.rows.map(([l, x]) => (x ? `<tr><td>${esc(l)}</td><td>${esc(x)}</td></tr>` : `<tr><td colspan="2" class="small">${esc(l)}</td></tr>`)).join('')}
    </tbody></table></section>` : ''}`;
}

function renderSales() {
  const s = S.data.sales;
  $('#sales-app').innerHTML = `
    <div class="section-h"><h2>Sales</h2><p>One row for each piece sold</p></div>
    ${tiles(s.summary)}
    ${s.table.rows.length ? sheetTable(s.table, 'sales') : '<p>No sales yet.</p>'}
    <p class="small">A yellow cell is still to fill in the workbook. The product's name opens it on the Products tab.</p>`;
}

// ---------------------------------------------------------------- tab 4: pictures, by product
function renderPictures() {
  const all = S.data.pictures, groups = [...new Set(all.map(p => p.product))];
  if (!groups.includes(S.pics)) S.pics = '';
  const show = S.pics ? [S.pics] : groups;
  const fig = p => `
    <figure class="pcard">
      <button type="button" class="zoomer" data-full="${esc(p.full)}">${pic(p.thumb, p.what)}</button>
      <figcaption><b>${esc(p.what)}</b><span>${esc(p.date)} · ${esc(p.by)}</span>${p.note ? `<span class="note">${esc(p.note)}</span>` : ''}</figcaption>
    </figure>`;
  $('#pictures-app').innerHTML = `
    <div class="section-h"><h2>Pictures</h2>
      <label class="pick">Show <select id="pic-pick"><option value="">All products (${all.length})</option>
        ${groups.map(g => `<option value="${esc(g)}"${g === S.pics ? ' selected' : ''}>${esc(g)} (${all.filter(p => p.product === g).length})</option>`).join('')}
      </select></label></div>
    ${show.map(g => `<h3 class="pgroup">${esc(g)}</h3><div class="pgrid">${all.filter(p => p.product === g).map(fig).join('')}</div>`).join('')}
    <p class="small">Tap a picture to see it full size.</p>`;
  $('#pic-pick').addEventListener('change', e => { S.pics = e.target.value; renderPictures(); scrollTo(0, 0); });
  hydrate($('#pictures-app'));
}

// ---------------------------------------------------------------- tab 5: the workbook's own figures, above the guide
function renderInfo() {
  $('#info-app').innerHTML = `
    <section class="panel info">
      <h2>Our own figures</h2>
      <p class="small">From the accounts workbook. Shown only after unlocking; the picture guide below is for everyone.</p>
      ${S.data.info.map(sec => {
        const used = sec.rows.reduce((u, r) => { r.cells.forEach((c, i) => { if (c) u.add(i); }); return u; }, new Set());
        const cols = [...used].sort((a, b) => a - b);
        return `<h3>${esc(sec.title)}</h3><div class="tablewrap"><table class="sheet info-t"><tbody>
          ${sec.rows.map(r => `<tr>${cols.map(i => (r.head ? `<th>${esc(r.cells[i])}</th>` : `<td class="${i === 0 ? 'k' : ''}">${esc(r.cells[i])}</td>`)).join('')}</tr>`).join('')}
        </tbody></table></div>`;
      }).join('')}
    </section>`;
}
