const V = window.Validate;
const ICONS = {"list": "<path d=\"M8 6h13M8 12h13M8 18h13\"/><path d=\"M3 6h.01M3 12h.01M3 18h.01\"/>", "download": "<path d=\"M12 4v11\"/><path d=\"M7 11l5 5 5-5\"/><path d=\"M5 20h14\"/>", "plus": "<path d=\"M12 5v14M5 12h14\"/>", "check": "<path d=\"M5 12.5l4.5 4.5L19 7\"/>", "minus": "<path d=\"M5 12h14\"/>", "x": "<path d=\"M6 6l12 12M18 6L6 18\"/>", "back": "<path d=\"M19 12H5\"/><path d=\"M11 6l-6 6 6 6\"/>", "chev": "<path d=\"M6 9l6 6 6-6\"/>", "edit": "<path d=\"M4 20h4L19 9l-4-4L4 16z\"/>", "cal": "<rect x=\"4\" y=\"5\" width=\"16\" height=\"15\" rx=\"2\"/><path d=\"M8 3v4M16 3v4M4 10h16\"/>"};
const ic = n => `<svg class="ic" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n]}</svg>`;
const SEED = [
  { name: 'Chicken Cheese Croquette (3 nos)', price: 100 },
  { name: 'Chicken Meat Loaf Sandwich', price: 75 },
  { name: 'Chicken Meat Loaf Bar (450 gms)', price: 500 },
  { name: 'Prawn (Kardi) Potato Chops (3 nos)', price: 120 }
];
const PALETTE = [
  ['#FFD6E8', '#C73B85'], ['#CFF1DD', '#26784A'], ['#D3E8FF', '#2B6CB0'], ['#FFF0B8', '#7A6100'],
  ['#E5DBFF', '#6B46C1'], ['#FFDCC7', '#A9440F'], ['#C9F0F0', '#0F766E'], ['#E3F3C2', '#4F6F0D']
];
const EMPTY = { orders: [], products: [], history: [], days: [], prevMenu: null, day: '', currentDay: '', week: '', currentWeek: '', status: 'synced' };
let state = { ...EMPTY };
let store = null, unsubscribe = null;
function setStore(next) {
  if (unsubscribe) unsubscribe();
  store = next; unsubscribe = null; MenuView.setStore(next);
  if (!next) { state = { ...EMPTY }; render(); return; }
  unsubscribe = next.subscribe(snap => {
    state = snap;
    Auth.setSyncStatus(snap.status, next.kind);
    MenuView.update(snap);
    render();
    const pl = document.getElementById('plist');
    if (pdlg.open && !(pl && pl.contains(document.activeElement))) renderProducts();
  });
}
const $ = (s, r = document) => r.querySelector(s);
const FLOW = ['new', 'ready', 'delivered'];
const NEXT_LABEL = { new: 'Mark ready', ready: 'Delivered' };
const money = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const colorOf = (n, c) => {
  if (Number.isInteger(c)) return PALETTE[c % PALETTE.length];
  const p = state.products.find(x => x.name === n) || (state.history || []).find(x => x.name === n);
  if (p && Number.isInteger(p.c)) return PALETTE[p.c % PALETTE.length];
  let h = 0; for (const ch of String(n)) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[h % PALETTE.length];
};
const colorStyle = (n, c) => { const [bg, ac] = colorOf(n, c); return `--bg:${bg};--ac:${ac}`; };
const menuColour = n => (state.products.find(p => p.name === n) || {}).c;
const productPrice = n => (state.products.find(p => p.name === n) || {}).price || 0;
const orderTotal = o => Store.orderTotal(o);
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
function fmt(t) { return new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }

const titleCase = s => String(s).replace(/(^|[\s\-'])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());

let ddCount = 0, openDD = null;
function closeDD() {
  if (!openDD) return;
  openDD.list.hidden = true; openDD.btn.setAttribute('aria-expanded', 'false'); openDD = null;
}
document.addEventListener('pointerdown', e => { if (openDD && !openDD.root.contains(e.target)) closeDD(); });
window.addEventListener('resize', closeDD);
function makeDropdown(options, value, onChange) {
  const root = document.createElement('div');
  root.className = 'dd';
  const id = 'dd' + (++ddCount);
  root.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false" aria-controls="${id}"><span class="dd-val"></span>${ic('chev')}</button><ul class="dd-list" role="listbox" id="${id}" hidden></ul>`;
  const btn = $('.dd-btn', root), list = $('.dd-list', root), label = $('.dd-val', root);
  let current = value || '', active = -1;
  const self = { root, btn, list };
  function paint() {
    label.textContent = current || 'Select product';
    label.classList.toggle('ph', !current);
    list.innerHTML = options.length ? options.map((o, i) => `<li role="option" data-i="${i}" aria-selected="${o.name === current}" class="${o.name === current ? 'sel' : ''}"><span class="dd-name"><i class="dot" style="background:${colorOf(o.name, o.c)[1]}"></i><span class="dd-txt">${esc(o.name)}${o.soldOut ? ' <em class="dd-tag">sold out</em>' : o.onMenu === false ? ' <em class="dd-tag">not on menu</em>' : ''}</span></span><span class="dd-price">${o.price ? money(o.price) : ''}</span></li>`).join('') : '<li class="dd-empty">No products yet</li>';
  }
  function setActive(i) {
    active = Math.max(0, Math.min(options.length - 1, i));
    list.querySelectorAll('li').forEach((li, k) => li.classList.toggle('active', k === active));
    const li = list.children[active]; if (li) li.scrollIntoView({ block: 'nearest' });
  }
  function open() {
    closeDD(); paint();
    const r = btn.getBoundingClientRect();
    const below = innerHeight - r.bottom - 12, above = r.top - 12;
    const up = below < 170 && above > below;
    list.style.left = r.left + 'px'; list.style.width = r.width + 'px';
    list.style.maxHeight = Math.max(120, Math.min(260, up ? above : below)) + 'px';
    list.style.top = up ? 'auto' : r.bottom + 4 + 'px';
    list.style.bottom = up ? innerHeight - r.top + 4 + 'px' : 'auto';
    list.hidden = false; btn.setAttribute('aria-expanded', 'true'); openDD = self;
    setActive(Math.max(0, options.findIndex(o => o.name === current)));
  }
  function choose(i) {
    const o = options[i]; if (!o) return;
    current = o.name; closeDD(); paint(); btn.focus(); onChange(current);
  }
  btn.onclick = () => (openDD === self ? closeDD() : open());
  list.onmousedown = e => e.preventDefault();
  list.onclick = e => { const li = e.target.closest('li[data-i]'); if (li) choose(+li.dataset.i); };
  btn.onkeydown = e => {
    const isOpen = openDD === self;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) open(); else setActive(active + (e.key === 'ArrowDown' ? 1 : -1));
    } else if (e.key === 'Home' && isOpen) { e.preventDefault(); setActive(0); }
    else if (e.key === 'End' && isOpen) { e.preventDefault(); setActive(options.length - 1); }
    else if ((e.key === 'Enter' || e.key === ' ') && isOpen) { e.preventDefault(); choose(active); }
    else if (e.key === 'Escape' && isOpen) { e.preventDefault(); e.stopPropagation(); closeDD(); }
    else if (e.key === 'Tab') closeDD();
  };
  paint();
  return self;
}

const lineQty = l => V.clampQty($('.qty', l).value);
function updateTotal() {
  let total = 0;
  document.querySelectorAll('#lines .line').forEach(l => {
    const sel = l.dataset.name;
    const sub = sel ? lineQty(l) * Number(l.dataset.price || 0) : 0;
    $('.lp', l).textContent = sel && sub ? money(sub) : '';
    total += sub;
  });
  $('#dtotal').textContent = money(total);
}
const isCloud = () => !!store && store.kind === 'cloud';
let dlgDay = '';
// what can be picked on an order line: the day's menu when signed in, this weekend's products when local
function lineOptions(chosen, chosenPrice, chosenC) {
  const options = isCloud() && dlgDay
    ? Store.menuFor(state.siteItems || [], state.siteDays || {}, dlgDay).options.map(o => ({ name: o.name, price: o.price, c: o.c, onMenu: o.onMenu, soldOut: o.soldOut }))
    : state.products.map(p => ({ name: p.name, price: p.price, c: p.c }));
  if (chosen && !options.some(o => o.name === chosen)) options.push({ name: chosen, price: chosenPrice || 0, c: chosenC });
  return options;
}
function addLine(item) {
  const options = lineOptions(item.name, item.price, item.c);
  const row = document.createElement('div');
  row.className = 'line'; row._opts = options;
  row.dataset.name = item.name || '';
  const cOf = n => (Number.isInteger(menuColour(n)) ? menuColour(n) : '');
  row.dataset.c = Number.isInteger(item.c) ? item.c : cOf(item.name);
  if (item.name) row.style.cssText = colorStyle(item.name, row.dataset.c === '' ? undefined : Number(row.dataset.c));
  row.dataset.price = item.name ? (typeof item.price === 'number' ? item.price : productPrice(item.name)) : 0;
  const dd = makeDropdown(options, item.name, v => {
    const o = options.find(x => x.name === v);
    row.dataset.c = options.find(x => x.name === v) && Number.isInteger(options.find(x => x.name === v).c) ? options.find(x => x.name === v).c : '';
    row.style.cssText = colorStyle(v, row.dataset.c === '' ? undefined : Number(row.dataset.c));
    row.dataset.name = v; row.dataset.price = o ? o.price : 0;
    updateTotal();
  });
  row.appendChild(dd.root);
  const foot = document.createElement('div');
  foot.className = 'line-foot';
  foot.innerHTML = `<div class="stepper"><button type="button" class="step" data-d="-1" aria-label="Decrease quantity">${ic('minus')}</button><input class="qty" type="number" min="1" max="99" value="${item.qty}" aria-label="Quantity"><button type="button" class="step" data-d="1" aria-label="Increase quantity">${ic('plus')}</button></div>
    <span class="lp"></span><button type="button" class="x" title="Remove item" aria-label="Remove item">${ic('x')}</button>`;
  foot.onclick = e => {
    const st = e.target.closest('.step');
    if (st) { const q = $('.qty', row); q.value = Math.max(1, Math.min(99, lineQty(row) + +st.dataset.d)); updateTotal(); }
  };
  $('.qty', foot).oninput = e => { const c = V.cleanQty(e.target.value); if (c !== e.target.value) e.target.value = c; updateTotal(); };
  $('.qty', foot).onchange = e => { e.target.value = V.clampQty(e.target.value); updateTotal(); };
  $('.x', foot).onclick = () => { closeDD(); row.remove(); updateTotal(); };
  row.appendChild(foot);
  $('#lines').appendChild(row);
  updateTotal();
}
$('#addLine').onclick = () => addLine({ name: '', qty: 1 });

const pdlg = $('#pdlg');
function renderProducts() {
  $('#pTitle').textContent = 'Menu for ' + Store.weekLabel(state.week || Store.weekKeyOf(Date.now()));
  const have = new Set(state.products.map(p => p.name.toLowerCase()));
  const copyable = state.prevMenu ? state.prevMenu.items.filter(it => !have.has(it.name.toLowerCase())) : [];
  const cb = $('#copyMenu');
  cb.hidden = !copyable.length;
  if (copyable.length) cb.innerHTML = `${ic('cal')} ${state.prevMenu.week === Store.addWeeks(state.week, -1) ? "Copy last weekend's menu" : 'Copy menu from ' + Store.weekLabel(state.prevMenu.week)} <small>(${copyable.length} ${copyable.length === 1 ? 'item' : 'items'})</small>`;
  $('#plist').innerHTML = state.products.map(p => `<li><span class="pn">${esc(p.name)}</span>
    <span class="pp"><span>₹</span><input type="text" inputmode="decimal" autocomplete="off" value="${p.price}" data-id="${esc(p.id)}" aria-label="Price of ${esc(p.name)}"></span>
    <button data-id="${esc(p.id)}" data-del="1">Remove</button></li>`).join('') || '<li class="empty">No products yet</li>';
  // previous menu: every product ever added that is not on the menu right now
  const onMenu = new Set(state.products.map(p => p.name.toLowerCase()));
  const missing = (state.history || []).filter(h => !onMenu.has(h.name.toLowerCase())).sort((a, b) => a.name.localeCompare(b.name));
  $('#histWrap').hidden = !missing.length;
  $('#hlist').innerHTML = missing.map(h => `<li><span class="pn">${Number.isInteger(h.c) ? `<i class="dot" style="background:${PALETTE[h.c % PALETTE.length][1]}"></i>` : ''}${esc(h.name)}</span>
    <span class="hp">${h.price ? money(h.price) : ''}</span>
    <button data-add="${esc(h.id)}">Add</button>
    <button class="icon-btn" data-forget="${esc(h.id)}" title="Remove from previous menu" aria-label="Remove ${esc(h.name)} from previous menu">${ic('x')}</button></li>`).join('');
}
$('#prodBtn').onclick = () => {
  renderProducts(); pdlg.showModal(); $('#pName').focus();
};
$('#pClose').onclick = () => pdlg.close();
const dayPicker = Pickers.createDatePicker({ button: $('#fDay'), label: 'For day', onChange: key => setDlgDay(key) });
function setDlgDay(key) {
  dlgDay = key; dayPicker.setValue(key);
  document.querySelectorAll('#lines .line').forEach(l => {          // refresh each line's choices; what is already picked stays
    const keep = l.dataset.name, fresh = lineOptions(keep, Number(l.dataset.price) || 0, l.dataset.c === '' ? undefined : Number(l.dataset.c));
    l._opts.splice(0, l._opts.length, ...fresh);
  });
}
const dateKeyOf = ms => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
// text boxes: cleaned while typing, with a message when something is missing
V.bind($('#fName'), { clean: raw => V.cleanText(raw, V.MAX_NAME) });
V.bind($('#fNotes'), { clean: raw => V.cleanText(raw, V.MAX_NOTE) });
V.bind($('#pName'), { clean: raw => V.cleanText(raw, V.MAX_ITEM_NAME) });
V.bind($('#pPrice'), { clean: V.cleanPrice });
let pErrFor = null;
function productError(msg, box) {
  $('#pErr').textContent = msg; pErrFor = msg ? box : null;
  [$('#pName'), $('#pPrice')].forEach(i => { const bad = !!msg && i === box; i.classList.toggle('invalid', bad); i.setAttribute('aria-invalid', bad ? 'true' : 'false'); });
  if (msg && box) box.focus();
}
$('#pName').addEventListener('input', () => { if (pErrFor === $('#pName') && $('#pName').value.trim()) productError('', null); });
$('#pPrice').addEventListener('input', () => { if (pErrFor === $('#pPrice') && !V.priceError($('#pPrice').value)) productError('', null); });
$('#pform').onsubmit = async e => {
  e.preventDefault();
  const n = $('#pName').value.trim(), raw = $('#pPrice').value;
  if (!n) { productError('Please type a product name.', $('#pName')); return; }
  const msg = V.priceError(raw);
  if (msg) { productError(msg, $('#pPrice')); return; }
  productError('', null);
  await store.upsertProduct({ name: n, price: V.priceNumber(raw) }); renderProducts();
  $('#pName').value = ''; $('#pPrice').value = ''; $('#pName').focus();
};
$('#plist').onclick = async e => {
  const b = e.target.closest('button[data-del]'); if (!b) return;
  await store.removeProduct(b.dataset.id); renderProducts();
};
$('#hlist').onclick = async e => {
  const add = e.target.closest('button[data-add]'), forget = e.target.closest('button[data-forget]');
  if (add) await store.restoreProduct(add.dataset.add);
  else if (forget) await store.forgetHistory(forget.dataset.forget);
  else return;
  renderProducts();
};
$('#copyMenu').onclick = async () => { await store.copyPreviousMenu(); renderProducts(); };
$('#histAll').onclick = async () => { await store.restoreAll(); renderProducts(); };
$('#plist').oninput = e => {
  const inp = e.target.closest('input[data-id]'); if (!inp) return;
  const c = V.cleanPrice(inp.value); if (c !== inp.value) inp.value = c;
};
$('#plist').onchange = e => {
  const inp = e.target.closest('input[data-id]'); if (!inp) return;
  if (V.priceError(inp.value)) { const p = state.products.find(x => x.id === inp.dataset.id); inp.value = p ? p.price : 0; return; }   // empty goes back to what it was
  store.setProductPrice(inp.dataset.id, V.priceNumber(inp.value));
};

// The app's own question and warning windows (instead of the browser's confirm and alert boxes).
const cdlg = $('#cdlg');
function ask(message, { title = 'Are you sure?', yes = 'Delete', danger = true, cancel = true } = {}) {
  return new Promise(resolve => {
    const yesBtn = $('#cYes'), noBtn = $('#cNo');
    $('#cTitle').textContent = title; $('#cMsg').textContent = message;
    yesBtn.textContent = yes; yesBtn.className = danger ? 'danger' : 'primary'; noBtn.hidden = !cancel;
    const done = v => { cdlg.removeEventListener('cancel', onCancel); yesBtn.onclick = noBtn.onclick = null; if (cdlg.open) cdlg.close(); resolve(v); };
    const onCancel = e => { e.preventDefault(); done(false); };           // Escape counts as "no"
    cdlg.addEventListener('cancel', onCancel);
    yesBtn.onclick = () => done(true); noBtn.onclick = () => done(false);
    cdlg.showModal();
    (cancel ? noBtn : yesBtn).focus();                                     // the safe choice is focused, so Enter cannot delete by accident
  });
}
const notify = message => ask(message, { title: 'One moment', yes: 'OK', danger: false, cancel: false });

const dlg = $('#dlg'), form = $('#form');
let editingId = null;

function render() {
  renderWeek();
  for (const status of FLOW) {
    const col = $(`.col[data-status=${status}]`);
    const orders = state.orders.filter(o => o.status === status).sort((a, b) => a.num - b.num);
    if (status === 'delivered') orders.reverse();
    $('.count', col).textContent = orders.length || '';
    $('.list', col).innerHTML = orders.length ? orders.map(card).join('') : '<div class="empty">No orders</div>';
  }
}
// ---- day bar ----
function relDay(d) {
  const c = state.currentDay;
  if (d === c) return 'Today';
  if (d === Store.addDays(c, 1)) return 'Tomorrow';
  if (d === Store.addDays(c, -1)) return 'Yesterday';
  return d > c ? 'Upcoming' : 'Past';
}
// signed in, the chip says how the day's menu stands on the website; on this device alone there is no website
const MENU_CHIP = { live: 'Menu is live', changed: 'Changes not published', draft: 'No menu posted' };
const dayChip = d => (d < state.currentDay ? 'Closed' : isCloud() ? MENU_CHIP[MenuView.statusOf(d)] : d === state.currentDay ? 'Open for orders' : 'Planning ahead');
const dayKind = d => (d < state.currentDay ? 'past' : isCloud() ? MenuView.statusOf(d) : d === state.currentDay ? 'now' : 'ahead');
function renderChip() { $('#wkChip').textContent = dayChip(state.day); $('#wkChip').dataset.kind = dayKind(state.day); }
MenuView.onDraft(() => { if (state.day) renderChip(); });
// ---- Orders | Menu: two tabs over the same day ----
let view = location.hash === '#menu' ? 'menu' : 'orders';
function renderView() {
  const cloud = isCloud(), menu = cloud && view === 'menu';
  $('#tabs').hidden = !cloud; $('#prodBtn').hidden = cloud;
  $('#menuView').hidden = !menu; $('#daySum').hidden = menu; $('main').hidden = menu;
  $('#menuBar').hidden = cloud;                                    // the old weekend menu strip belongs to the device-only mode
  [['#tabOrders', !menu], ['#tabMenu', menu]].forEach(([s, on]) => { $(s).setAttribute('aria-selected', String(on)); $(s).tabIndex = on ? 0 : -1; });
}
function showView(next) {
  if (next === view) return;
  view = next; renderView();
  try { history.replaceState(null, '', view === 'menu' ? '#menu' : location.pathname + location.search); } catch (e) { /* the address is only a convenience */ }
  if (view === 'menu') MenuView.opened();
}
$('#tabOrders').onclick = () => showView('orders');
$('#tabMenu').onclick = () => showView('menu');
$('#tabs').onkeydown = e => { if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { showView(view === 'menu' ? 'orders' : 'menu'); $(view === 'menu' ? '#tabMenu' : '#tabOrders').focus(); } };
window.addEventListener('hashchange', () => showView(location.hash === '#menu' ? 'menu' : 'orders'));
function renderWeek() {
  renderView();
  if (!state.day) return;
  const d = state.day;
  $('#wkSmall').textContent = relDay(d);
  $('#wkDate').textContent = Store.dayLabel(d);
  renderChip();
  renderSummary();
  jumpPicker.setValue(d);
  $('#menuLbl').textContent = (state.week === state.currentWeek ? "This weekend's" : Store.weekLabel(state.week)) + ' menu';
  $('#menuChips').innerHTML = state.products.length
    ? state.products.map(p => `<span class="mchip" style="${colorStyle(p.name, p.c)}"><i class="dot" style="background:${colorOf(p.name, p.c)[1]}"></i>${esc(p.name)} <b>${money(p.price)}</b></span>`).join('')
    : '<span class="mnone">No menu yet. Tap Menu for this weekend to add items.</span>';
  if (!$('#wkPop').hidden) renderWeekPop();
}
const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
function paintBar(bar, sm) {                                    // sold vs still to deliver, as a share of the day
  const sold = sm.total ? Math.round(sm.sold.total / sm.total * 100) : 0, pend = sm.total ? 100 - sold : 0;
  $('.ds-bs', bar).style.width = sold + '%'; $('.ds-bp', bar).style.width = pend + '%';
  bar.setAttribute('aria-label', sm.total ? sold + '% of the day is sold, ' + pend + '% is still to deliver' : 'Nothing sold yet');
}
function renderSummary() {                                      // the day's sales: sold (delivered), still to deliver, the whole day, and each item
  const sm = Store.daySummary(state.orders);
  $('#sumSold').textContent = money(sm.sold.total); $('#sumSoldN').textContent = sm.sold.orders + ' delivered';
  $('#sumPend').textContent = money(sm.pending.total); $('#sumPendN').textContent = plural(sm.pending.orders, 'order');
  $('#sumAll').textContent = money(sm.total); $('#sumAllN').textContent = plural(sm.orders, 'order');
  paintBar($('#sumBar'), sm);
  $('#sumItems').innerHTML = sm.items.length
    ? sm.items.map(i => `<li><span class="sn"><i class="dot" style="background:${colorOf(i.name, i.c)[1]}"></i><span>${esc(i.name)}</span></span><span class="sq">${i.qty}×</span><b>${money(i.total)}</b></li>`).join('')
    : '<li class="none">No orders yet</li>';
}
function renderWeekPop() {
  const tomorrow = Store.addDays(state.currentDay, 1);
  const rows = state.days.slice();
  // tomorrow is always there, and so is every day from today on that has a menu posted
  const posted = Object.entries(state.siteDays || {}).filter(([k, v]) => Store.isDayKey(k) && k >= state.currentDay && v.published === true).map(([k]) => k);
  [tomorrow, ...posted].forEach(k => { if (!rows.some(x => x.key === k)) rows.push({ key: k, orders: 0, total: 0 }); });
  rows.sort((a, b) => (a.key < b.key ? 1 : -1));
  $('#wkPop').innerHTML = rows.map(x => `<button class="row2${x.key === state.day ? ' cur' : ''}" role="option" aria-selected="${x.key === state.day}" data-day="${x.key}">
    <span><b>${['Today', 'Tomorrow', 'Yesterday'].includes(relDay(x.key)) ? relDay(x.key) + ' · ' : ''}${Store.dayLabel(x.key)}</b><small>${dayChip(x.key)}</small></span>
    <span class="r">${x.orders} ${x.orders === 1 ? 'order' : 'orders'}<br>${money(x.total)}</span></button>`).join('')
    + '<p class="foot">Tap a day to open it, or use the calendar button for any other date. Export to Excel exports the day you are viewing.</p>';
}
function toggleWeekPop(open) {
  const pop = $('#wkPop');
  const show = open === undefined ? pop.hidden : open;
  pop.hidden = !show; $('#wkTitle').setAttribute('aria-expanded', String(show));
  if (show) renderWeekPop();
}
$('#wkTitle').onclick = () => toggleWeekPop();
$('#wkPop').onclick = e => { const b = e.target.closest('[data-day]'); if (b) { store.setDay(b.dataset.day); toggleWeekPop(false); } };
$('#wkPrev').onclick = () => store.setDay(Store.addDays(state.day, -1));
$('#wkNext').onclick = () => store.setDay(Store.addDays(state.day, 1));
const jumpPicker = Pickers.createDatePicker({ button: $('#wkJump'), label: 'Go to a date', onChange: key => store.setDay(key) });
document.addEventListener('pointerdown', e => { if (!$('#wkPop').hidden && !e.target.closest('#wkPop, #wkTitle')) toggleWeekPop(false); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#wkPop').hidden) toggleWeekPop(false); });

function card(o) {
  const items = o.items.map(i => `<li style="${colorStyle(i.name, i.c)}"><span class="q">${i.qty}×</span><span class="nm">${esc(i.name)}</span>${i.price ? `<span class="lp">${money(i.qty * i.price)}</span>` : '<span></span>'}</li>`).join('');
  const total = orderTotal(o);
  const i = FLOW.indexOf(o.status);
  return `<div class="card" data-id="${o.id}">
    <div class="top"><span class="topl"><span class="num">${o.provisional && !o.num ? 'New' : '#' + o.num}</span>${o.source === 'website' ? '<span class="webchip">Website</span>' : ''}</span><span class="time">${fmt(o.created)}</span></div>
    ${o.name ? `<div class="name">${esc(titleCase(o.name))}</div>` : ''}
    <ul>${items}</ul>
    ${total ? `<div class="ctotal"><span>Total</span><b>${money(total)}</b></div>` : ''}
    ${o.notes ? `<div class="notes">${esc(o.notes)}</div>` : ''}
    <div class="row">
      ${i > 0 ? `<button data-act="back" title="Move back" aria-label="Move back">${ic('back')}</button>` : ''}
      ${i < 2 ? `<button class="primary go" data-act="next">${ic('check')} ${NEXT_LABEL[o.status]}</button>` : '<span class="go"></span>'}
      <button data-act="edit">${ic('edit')} Edit</button>
    </div></div>`;
}

function openDlg(o) {
  editingId = o ? o.id : null;
  $('#dlgTitle').textContent = o ? `Edit order #${o.num}` : 'New order';
  const cloud = isCloud();
  $('#dlgWeek').hidden = true; $('#dayField').hidden = false;
  // an order is for a day: the one on the board (signed in you can pick another; on this device the menu belongs to the weekend on screen)
  dlgDay = o ? (o.forDate || dateKeyOf(o.created)) : state.day;
  dayPicker.setValue(dlgDay); $('#fDay').disabled = !!o || !cloud;
  $('#fName').value = o ? o.name : '';
  $('#lines').innerHTML = '';
  (o ? o.items : [{ name: '', qty: 1 }]).forEach(addLine);
  const noItems = cloud ? !(state.siteItems || []).some(i => i.active !== false) : state.products.length === 0;
  $('#noProd').textContent = cloud ? 'No products yet. Close this and open Menu to add some.' : 'This weekend has no menu yet. Close this and tap Menu for this weekend to add items.';
  $('#noProd').hidden = !noItems || !!(o && o.items.length);
  $('#fNotes').value = o ? o.notes : '';
  $('#delBtn').style.display = o ? '' : 'none';
  dlg.showModal();
}
form.addEventListener('submit', e => {
  const items = [...document.querySelectorAll('#lines .line')].map(l => ({
    name: l.dataset.name, qty: lineQty(l), price: Number(l.dataset.price) || 0, c: l.dataset.c === '' || l.dataset.c === undefined ? undefined : Number(l.dataset.c)
  })).filter(i => i.name);
  if (!items.length) { e.preventDefault(); notify('Add at least one product with a quantity.'); return; }
  const data = { name: titleCase($('#fName').value.trim()), items, notes: $('#fNotes').value.trim() };
  if (editingId) store.updateOrder(editingId, data);
  else {
    store.addOrder({ ...data, forDate: dlgDay });
    if (dlgDay !== state.day) store.setDay(dlgDay);                 // show the day the order went into
    showView('orders');
  }
});
$('#cancelBtn').onclick = () => dlg.close();
dlg.addEventListener('cancel', e => { if (openDD) e.preventDefault(); });
dlg.addEventListener('close', closeDD);
dlg.addEventListener('scroll', closeDD, true);
$('#fName').addEventListener('blur', e => { e.target.value = titleCase(e.target.value); });
$('#delBtn').onclick = async () => {
  if (!(await ask('Delete this order?', { title: 'Delete order', yes: 'Delete' }))) return;
  store.deleteOrder(editingId); dlg.close();
};
$('#newBtn').onclick = () => openDlg(null);
$('#clearBtn').onclick = async () => {
  if (!(await ask('Remove all delivered orders from ' + Store.dayLabel(state.day) + '?', { title: 'Clear delivered', yes: 'Remove' }))) return;
  store.clearDelivered();
};
// drag a card to another column (mouse right away; touch after a short press so scrolling still works)
let drag = null, justDragged = false;
const colAt = (x, y) => { const el = document.elementFromPoint(x, y); return el && el.closest('.col[data-status]'); };
const bin = $('#bin');
let binHold = false;                                                       // the bin stays up while a ball is still falling into it
const BIN_REACH = 95, BALL = 68;                                           // how close the card has to be for the bin to take it
// Only transform and opacity are animated while dragging (the browser can do these on the graphics card), and the card is
// moved with the `translate` property, so following the pointer never triggers layout.
const moveTo = (el, x, y) => { el.style.translate = x + 'px ' + y + 'px'; };
function paintDrag() {                                          // the column (or the bin) under the card lights up; near the bin the card scrunches into a paper ball
  const near = Math.hypot(drag.cx - drag.bx, drag.cy - drag.by) < BIN_REACH;
  if (near !== drag.near) {
    drag.near = near; bin.classList.toggle('open', near);
    drag.ghost.classList.toggle('crumple', near); drag.ball.classList.toggle('on', near);
  }
  const col = near ? null : colAt(drag.cx, drag.cy);
  if (col !== drag.col) {
    if (drag.col) drag.col.classList.remove('drop');
    if (col) col.classList.add('drop');
    drag.col = col;
  }
}
function endDrag() {
  if (!drag) return;
  clearTimeout(drag.timer);
  if (drag.ghost) drag.ghost.remove();
  if (drag.ball) drag.ball.remove();
  if (!binHold) { bin.hidden = true; bin.classList.remove('open', 'show'); }
  document.querySelectorAll('.col.drop').forEach(c => c.classList.remove('drop'));
  document.querySelectorAll('.card.dragging').forEach(c => c.classList.remove('dragging'));
  document.body.classList.remove('dragging-card'); drag = null;
}
function startDrag() {
  const c = drag.card; const r = c.getBoundingClientRect();
  drag.on = true; drag.dx = drag.x - r.left; drag.dy = drag.y - r.top;
  const g = c.cloneNode(true); g.classList.add('drag-ghost'); g.style.width = r.width + 'px'; g.style.height = r.height + 'px';
  g.style.transformOrigin = drag.dx + 'px ' + drag.dy + 'px';         // when it scrunches it shrinks towards the point you are holding
  document.body.appendChild(g); drag.ghost = g;
  const ball = document.createElement('div'); ball.className = 'paper-ball'; ball.setAttribute('aria-hidden', 'true');
  document.body.appendChild(ball); drag.ball = ball;
  drag.cx = drag.x; drag.cy = drag.y; moveTo(g, drag.cx - drag.dx, drag.cy - drag.dy); moveTo(ball, drag.cx - BALL / 2, drag.cy - BALL / 2);
  c.classList.add('dragging'); document.body.classList.add('dragging-card');
  binHold = false; bin.hidden = false; requestAnimationFrame(() => bin.classList.add('show'));
  drag.bx = innerWidth / 2; drag.by = innerHeight - 100 - 42;      // the bin sits fixed at the bottom centre (see .bin in style.css); it is still sliding in now, so do not measure it
  drag.near = false; drag.col = null;
  const tick = () => {                                           // near the top or bottom edge the page scrolls, so a far column can be reached
    if (!drag || !drag.on) return;
    if (drag.cy < 80 || drag.cy > innerHeight - 80) { window.scrollBy(0, drag.cy < 80 ? -14 : 14); paintDrag(); }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  if (navigator.vibrate) try { navigator.vibrate(15); } catch (e) { /* not everywhere */ }
}
document.addEventListener('pointerdown', e => {
  if ((e.pointerType === 'mouse' && e.button !== 0) || e.target.closest('button,a,input')) return;
  const c = e.target.closest('main .card'); if (!c) return;
  endDrag();
  drag = { card: c, id: c.dataset.id, x: e.clientX, y: e.clientY, on: false, touch: e.pointerType !== 'mouse', timer: null };
  if (drag.touch) drag.timer = setTimeout(() => { if (drag && !drag.on) startDrag(); }, 350);
});
document.addEventListener('pointermove', e => {
  if (!drag) return;
  if (!drag.on) {
    if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
    if (drag.touch) { endDrag(); return; }                        // moved before the hold: it is a scroll
    startDrag();
  }
  drag.cx = e.clientX; drag.cy = e.clientY;
  moveTo(drag.ghost, drag.cx - drag.dx, drag.cy - drag.dy); moveTo(drag.ball, drag.cx - BALL / 2, drag.cy - BALL / 2);
  paintDrag();
});
document.addEventListener('pointerup', e => {
  if (!drag) return;
  if (drag.on) {
    const col = colAt(e.clientX, e.clientY), o = state.orders.find(x => x.id === drag.id);
    if (o && drag.near) {                                         // let go over the bin: the paper ball drops in and the order is deleted
      const ball = drag.ball; drag.ball = null;
      const x0 = drag.cx - BALL / 2, y0 = drag.cy - BALL / 2, x1 = drag.bx - BALL / 2, y1 = drag.by - BALL / 2;
      ball.classList.add('flying');
      const fall = ball.animate([
        { translate: x0 + 'px ' + y0 + 'px', scale: 1, rotate: '0deg', opacity: 1 },
        { translate: x1 + 'px ' + (y1 - 46) + 'px', scale: 1.05, rotate: '140deg', opacity: 1, offset: .45, easing: 'cubic-bezier(.5,0,.9,.5)' },
        { translate: x1 + 'px ' + (y1 + 6) + 'px', scale: .5, rotate: '300deg', opacity: 0 }
      ], { duration: 620, easing: 'cubic-bezier(.3,.6,.4,1)', fill: 'forwards' });
      setTimeout(() => bin.classList.add('shake'), 400);
      binHold = true;
      fall.onfinish = () => {
        ball.remove(); bin.classList.remove('shake', 'open', 'show');
        setTimeout(() => { if (binHold) { bin.hidden = true; binHold = false; } }, 240);          // the bin slides away once the ball is in
      };
      store.deleteOrder(o.id);
    } else if (col && o && col.dataset.status !== o.status) store.setStatus(o.id, col.dataset.status);
    justDragged = true; setTimeout(() => { justDragged = false; }, 0);
  }
  endDrag();
});
document.addEventListener('pointercancel', endDrag);
document.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
document.addEventListener('contextmenu', e => { if (drag && drag.touch) e.preventDefault(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && drag) endDrag(); });
document.addEventListener('click', e => {
  if (justDragged) { e.stopPropagation(); return; }
  const b = e.target.closest('button[data-act]'); if (!b) return;
  const o = state.orders.find(x => x.id === b.closest('.card').dataset.id);
  if (!o) return;
  const act = b.dataset.act;
  if (act === 'edit') return openDlg(o);
  store.setStatus(o.id, FLOW[FLOW.indexOf(o.status) + (act === 'next' ? 1 : -1)]);
});
function downloadCsv(rows, filename, numberCols) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([Store.csvText(rows, numberCols)], { type: 'text/csv;charset=utf-8' }));
  a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
$('#exportBtn').onclick = () => {
  const label = { new: 'New', ready: 'Ready', delivered: 'Delivered' };
  const rows = [['Order #', 'Day', 'Status', 'Created', 'Customer', 'Items', 'Total', 'Notes']];
  for (const o of state.orders) {
    const d = new Date(o.created), p = n => String(n).padStart(2, '0');
    const when = `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
    rows.push([o.num || '', state.day, label[o.status], when, o.name, o.items.map(i => `${i.qty}x ${i.name}`).join('; '), orderTotal(o), o.notes]);
  }
  downloadCsv(rows, `amylicious-orders-${state.day || new Date().toISOString().slice(0, 10)}.csv`, [6]);
};
// just each item and how many were ordered across all days: names and quantities, no money, no customers
$('#exportTotals').onclick = () => {
  downloadCsv(Store.itemTotalsRows(state.itemTotals || []), `amylicious-items-${state.currentDay || new Date().toISOString().slice(0, 10)}.csv`, [1]);
};
const memoryStorage = (() => { const m = {}; return { getItem: k => (k in m ? m[k] : null), setItem: (k, v) => { m[k] = String(v); } }; })();
let storage = memoryStorage;
try { storage = window.localStorage; storage.getItem('biteflow.v1'); } catch (e) { storage = memoryStorage; }
Auth.start({ localFactory: () => Store.createLocalStore({ storage, seed: SEED }), onStore: next => setStore(next) });
