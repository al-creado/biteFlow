/* Amylicious owner page: choose each day's menu from the item list and publish it to the website. */
(function () {
  'use strict';
  const V = window.Validate;
  const Core = window.OrderCore, FB = window.FB, cfg = window.FIREBASE_CONFIG, Auth = window.Auth;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const WRITE_WAIT_MS = 10000;
  const state = { items: [], days: {}, dayKey: '', picks: {}, cutoff: Core.DEFAULT_CUTOFF, best: new Set() };
  const STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z"/></svg>';
  let db = null, auth = null, pendingMsg = '';
  // date and time pickers in the page's own style (not the browser's boxes)
  const dayPicker = Pickers.createDatePicker({ button: $('#dPick'), label: 'Jump to a date', onChange: key => setDay(key) });
  const copyPicker = Pickers.createDatePicker({ button: $('#copyDate'), label: 'Copy from' });
  const cutoffPicker = Pickers.createTimePicker({ button: $('#cutoff'), label: 'Orders close at', value: Core.DEFAULT_CUTOFF, onChange: v => { state.cutoff = v; renderStatus(); } });

  const show = (el, on) => { el.hidden = !on; };
  const today = () => Core.dateKey(new Date());
  // a write that never confirms (no connection) must not leave the page stuck
  const withTimeout = p => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), WRITE_WAIT_MS);
    Promise.resolve(p).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
  function say(text, bad) {
    const m = $('#msg'); m.textContent = text; m.hidden = !text; m.classList.toggle('err-note', !!bad);
  }
  function problem(e) {
    return e && e.code === 'permission-denied' ? 'This account is not allowed to change the menu.'
      : e && e.code === 'timeout' ? 'Could not confirm. Check your connection, then try again.' : 'Something went wrong. Please try again.';
  }

  // ---------- sign-in gate ----------
  function gate(msg, opts) {
    opts = opts || {};
    show($('#gate'), true); show($('#app'), false);
    $('#gateMsg').textContent = msg || ''; show($('#gateMsg'), !!msg);
    show($('#retry'), !!opts.retry); show($('#loginForm'), !!opts.login);
    if (opts.login) { $('#loginErr').textContent = pendingMsg; pendingMsg = ''; }
  }
  function wireLogin() {
    const busy = b => { $('#loginSubmit').disabled = b; };
    const fail = e => { $('#loginErr').textContent = Auth.errorMessage(e && e.code); };
    $('#loginForm').addEventListener('submit', e => {
      e.preventDefault(); $('#loginErr').textContent = ''; busy(true);
      FB.signInWithEmailAndPassword(auth, $('#loginEmail').value.trim(), $('#loginPass').value).catch(fail).finally(() => busy(false));
    });
    $('#retry').addEventListener('click', enter);
    $('#signOut').addEventListener('click', () => FB.signOut(auth));
  }

  async function enter() {
    gate('Loading…');
    try {
      // listing the days is allowed for the owner only, so it doubles as the "is this account allowed" check
      const [daysSnap, itemsSnap] = await Promise.all([FB.getDocs(FB.collection(db, 'siteDays')), FB.getDocs(FB.collection(db, 'siteItems'))]);
      state.days = {}; daysSnap.docs.forEach(d => { state.days[d.id] = d.data(); });
      state.items = itemsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
      if (!state.items.length) {                                    // first time: start from the poster menu
        await withTimeout(Promise.all(Core.SEED_ITEMS.map(i => FB.setDoc(FB.doc(db, 'siteItems', i.id), { name: i.name, price: i.price, everyday: i.everyday, active: i.active, sort: i.sort }))));
        state.items = Core.SEED_ITEMS.map(i => ({ ...i }));
      }
    } catch (e) {
      if (e && e.code === 'permission-denied') { pendingMsg = Auth.errorMessage('permission-denied'); FB.signOut(auth); return; }
      gate('Could not load the menu list. Check your connection and try again.', { retry: true });
      return;
    }
    state.best = Core.bestSellerSet((state.days['best-sellers'] || {}).names);
    show($('#gate'), false); show($('#app'), true);
    setDay(Core.addDays(today(), 1));                                // planning starts with tomorrow
    refreshBestSellers();
  }

  // ---------- best sellers ----------
  // Customers cannot read orders, so the list of best-selling names is worked out here and published
  // as siteDays/best-sellers (names only, no sales figures). It is rewritten only when it changes.
  async function refreshBestSellers() {
    try {
      const since = Date.now() - Core.BEST_SELLER_DAYS * 24 * 3600 * 1000;
      const snap = await FB.getDocs(FB.query(FB.collection(db, 'orders'), FB.where('created', '>=', since)));
      const names = Core.bestSellers(snap.docs.map(d => d.data()), Date.now());
      const saved = state.days['best-sellers'];
      state.best = Core.bestSellerSet(names); renderPicks();
      if (!saved || saved.published !== true || !Core.sameNames(saved.names, names)) {
        const list = { published: true, kind: 'bestSellers', names, windowDays: Core.BEST_SELLER_DAYS, updatedAt: Date.now() };
        await withTimeout(FB.setDoc(FB.doc(db, 'siteDays', 'best-sellers'), list));
        state.days['best-sellers'] = list;
      }
    } catch (e) { /* the tags are a bonus: keep the saved list and try again next time */ }
  }

  // ---------- sales for the day ----------
  // Orders are read here (the owner can; customers cannot). An order belongs to the day it is FOR (`forDate`); older orders
  // with no day belong to the day they were made, so both kinds are asked for and each is counted once.
  let salesToken = 0;
  async function loadSales() {
    const key = state.dayKey, token = ++salesToken;
    const [y, m, d] = key.split('-').map(Number);
    const start = new Date(y, m - 1, d).getTime(), end = new Date(y, m - 1, d + 1).getTime();
    $('#salesNote').hidden = true;
    try {
      const [byDay, byMade] = await Promise.all([
        FB.getDocs(FB.query(FB.collection(db, 'orders'), FB.where('forDate', '==', key))),
        FB.getDocs(FB.query(FB.collection(db, 'orders'), FB.where('created', '>=', start), FB.where('created', '<', end)))
      ]);
      if (token !== salesToken) return;                               // another day was chosen meanwhile
      const seen = new Map();
      [...byDay.docs, ...byMade.docs].forEach(doc => seen.set(doc.id, doc.data()));
      const orders = [...seen.values()].filter(o => Array.isArray(o.items) && window.Store.orderDay(o) === key);
      paintSales(window.Store.daySummary(orders));
    } catch (e) {
      if (token !== salesToken) return;
      paintSales(window.Store.daySummary([]), true);
      $('#salesNote').textContent = 'Could not load the sales for this day. Check your connection and press Refresh.'; $('#salesNote').hidden = false;
    }
  }
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function paintSales(sm, failed) {
    $('#salesSold').textContent = Core.money(sm.sold.total); $('#salesSoldN').textContent = failed ? '–' : sm.sold.orders + ' delivered';
    $('#salesPend').textContent = Core.money(sm.pending.total); $('#salesPendN').textContent = failed ? '–' : plural(sm.pending.orders, 'order');
    $('#salesAll').textContent = Core.money(sm.total); $('#salesAllN').textContent = failed ? '–' : plural(sm.orders, 'order');
    const sold = sm.total ? Math.round(sm.sold.total / sm.total * 100) : 0, pend = sm.total ? 100 - sold : 0, bar = $('#salesBar');
    $('.ds-bs', bar).style.width = sold + '%'; $('.ds-bp', bar).style.width = pend + '%';
    bar.setAttribute('aria-label', sm.total ? sold + '% of the day is sold, ' + pend + '% is still to deliver' : 'Nothing sold yet');
    $('#salesItems').innerHTML = sm.items.length
      ? sm.items.map(i => `<li><span class="sn">${esc(i.name)}</span><span class="sq">${i.qty}×</span><b>${Core.money(i.total)}</b></li>`).join('')
      : '<li class="none">No orders yet</li>';
  }
  $('#salesRefresh').addEventListener('click', loadSales);
  // All days at once, as counts of orders and items (no money, no customers): every order is read, then added up day by day.
  $('#salesExport').addEventListener('click', async () => {
    const btn = $('#salesExport'); btn.disabled = true;
    try {
      const snap = await FB.getDocs(FB.collection(db, 'orders'));
      const orders = snap.docs.map(d => d.data()).filter(o => Array.isArray(o.items));
      const rows = window.Store.dayTotalsRows(window.Store.daysFromOrders(orders));
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([window.Store.csvText(rows, [1, 2, 3, 4])], { type: 'text/csv;charset=utf-8' }));
      a.download = 'amylicious-totals-' + today() + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      $('#salesNote').hidden = true;
    } catch (e) {
      $('#salesNote').textContent = 'Could not export. Check your connection and try again.'; $('#salesNote').hidden = false;
    }
    btn.disabled = false;
  });

  // ---------- the day being planned ----------
  function loadPicks() {
    const day = state.days[state.dayKey];
    state.picks = day ? Core.picksFromDay(day) : Core.defaultPicks(state.items);
    state.cutoff = (day && day.cutoff) || Core.DEFAULT_CUTOFF;
    cutoffPicker.setValue(state.cutoff);
  }
  function setDay(key) {
    state.dayKey = key; say('');
    loadPicks(); renderAll();
    $('#salesAllN').textContent = '…'; loadSales();
  }
  const itemById = id => state.items.find(i => i.id === id);
  const pickerList = () => Core.pickerItems(state.items, { items: Object.keys(state.picks).map(id => ({ id })) });

  function pickRow(it) {
    const p = state.picks[it.id], on = !!p;
    return `<li class="pick${on ? ' on' : ''}" data-id="${esc(it.id)}"><label class="chk"><input type="checkbox" data-on${on ? ' checked' : ''}><span class="nm">${esc(it.name)}${it.active ? '' : ' <small>(hidden)</small>'}${state.best.has(Core.nameKey(it.name)) ? ' <span class="best">' + STAR + 'Best seller</span>' : ''}</span><small class="base">${Core.money(it.price)}</small></label>`
      + `<div class="opts"${on ? '' : ' hidden'}><label>₹ <input type="text" inputmode="decimal" autocomplete="off" data-price value="${p ? p.price : it.price}" aria-label="Price of ${esc(it.name)} on this day"></label><label><input type="checkbox" data-sold${p && p.soldOut ? ' checked' : ''}> Sold out</label></div></li>`;
  }
  function renderPicks() {
    const list = pickerList(), specials = list.filter(i => !i.everyday), every = list.filter(i => i.everyday);
    $('#specialPicks').innerHTML = specials.map(pickRow).join(''); show($('#noSpecials'), !specials.length);
    $('#everydayPicks').innerHTML = every.map(pickRow).join(''); show($('#noEveryday'), !every.length);
  }
  function renderStatus() {
    const key = state.dayKey, saved = state.days[key];
    const built = Core.buildDay(state.items, state.picks, state.cutoff, 0);
    const st = Core.dayStatus(saved, built);
    const chip = $('#status'); chip.dataset.kind = st;
    chip.textContent = st === 'live' ? 'Live on the website' : st === 'changed' ? 'Changes not published' : 'Draft · not posted yet';
    const pub = $('#publish');
    pub.textContent = st === 'changed' ? 'Publish changes' : st === 'live' ? 'Published' : 'Publish';
    pub.disabled = st === 'live';
    show($('#unpublish'), !!(saved && saved.published));
    const sold = built.items.filter(i => i.soldOut).length;
    $('#summary').textContent = built.items.length + (built.items.length === 1 ? ' item' : ' items') + ' on the menu' + (sold ? ' (' + sold + ' sold out)' : '') + '.';
  }
  function renderDay() {
    const key = state.dayKey, t = today();
    $('#dLabel').textContent = Core.dayLabel(key);
    $('#dRel').textContent = key === t ? 'Today' : key === Core.addDays(t, 1) ? 'Tomorrow' : key === Core.addDays(t, -1) ? 'Yesterday' : 'Menu for';
    dayPicker.setValue(key);
    copyPicker.setValue(Core.addDays(key, -7));
  }
  function renderManage() {
    const active = state.items.filter(i => i.active).sort((a, b) => (a.sort || 0) - (b.sort || 0) || a.name.localeCompare(b.name));
    const hidden = state.items.filter(i => !i.active);
    $('#manageList').innerHTML = active.map(i => `<li class="mrow" data-id="${esc(i.id)}"><input type="text" data-name value="${esc(i.name)}" maxlength="80" aria-label="Name"><input type="text" inputmode="decimal" autocomplete="off" data-base value="${Number(i.price) || 0}" aria-label="Usual price of ${esc(i.name)}"><div class="mopts"><label><input type="checkbox" data-every${i.everyday ? ' checked' : ''}> Every day</label><button class="ghost hide" type="button" data-hide>Hide</button></div></li>`).join('');
    $('#hiddenList').innerHTML = hidden.map(i => `<li class="mrow hidden-row" data-id="${esc(i.id)}"><span>${esc(i.name)} · ${Core.money(i.price)}</span><button class="ghost" type="button" data-show>Show again</button></li>`).join('');
    show($('#hiddenTitle'), hidden.length > 0);
  }
  function renderAll() { renderDay(); renderPicks(); renderStatus(); renderManage(); }

  // ---------- picking ----------
  $('#app').addEventListener('change', e => {
    const row = e.target.closest('.pick'); if (!row) return;
    const id = row.dataset.id, it = itemById(id);
    if (e.target.matches('[data-on]')) {
      if (e.target.checked) state.picks[id] = { price: Number(it.price) || 0, soldOut: false }; else delete state.picks[id];
      row.classList.toggle('on', e.target.checked); $('.opts', row).hidden = !e.target.checked;
      if (e.target.checked) $('[data-price]', row).value = state.picks[id].price;
    } else if (e.target.matches('[data-sold]') && state.picks[id]) state.picks[id].soldOut = e.target.checked;
    renderStatus();
  });
  $('#app').addEventListener('input', e => {
    const row = e.target.closest('.pick');
    if (row && e.target.matches('[data-price]') && state.picks[row.dataset.id]) {
      const c = V.cleanPrice(e.target.value); if (c !== e.target.value) e.target.value = c;
      state.picks[row.dataset.id].price = c; renderStatus();
    }
  });
  $('#app').addEventListener('focusout', e => {                       // an empty price goes back to the item's usual price
    const row = e.target.closest && e.target.closest('.pick');
    if (!row || !e.target.matches('[data-price]') || !state.picks[row.dataset.id]) return;
    if (V.priceError(e.target.value)) { const it = itemById(row.dataset.id); e.target.value = String(Number(it.price) || 0); state.picks[row.dataset.id].price = Number(it.price) || 0; renderStatus(); }
  });

  // ---------- day navigation ----------
  $('#dPrev').addEventListener('click', () => setDay(Core.addDays(state.dayKey, -1)));
  $('#dNext').addEventListener('click', () => setDay(Core.addDays(state.dayKey, 1)));

  // ---------- publish / unpublish ----------
  let working = false;
  async function publish() {
    if (working) return;
    const key = state.dayKey, built = Core.buildDay(state.items, state.picks, state.cutoff, Date.now());
    if (!built.items.length) { say('Tick at least one item first.', true); return; }
    working = true; $('#publish').disabled = true; say('Publishing…');
    try {
      await withTimeout(FB.setDoc(FB.doc(db, 'siteDays', key), built));
      state.days[key] = built; say('Published. Customers can order for ' + Core.dayLabel(key) + ' now.');
    } catch (e) { say(problem(e), true); }
    working = false; renderStatus();
  }
  async function unpublish() {
    if (working) return;
    const key = state.dayKey, saved = state.days[key]; if (!saved) return;
    working = true; say('Taking it off the website…');
    try {
      const patch = { published: false, updatedAt: Date.now() };
      await withTimeout(FB.updateDoc(FB.doc(db, 'siteDays', key), patch));
      state.days[key] = { ...saved, ...patch }; say('Unpublished. Customers no longer see ' + Core.dayLabel(key) + '.');
    } catch (e) { say(problem(e), true); }
    working = false; renderStatus();
  }
  $('#publish').addEventListener('click', publish);
  $('#unpublish').addEventListener('click', unpublish);

  // ---------- copy from another day ----------
  async function copyFrom(key) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(key || '')) { say('Pick a day to copy from.', true); return; }
    let day = state.days[key];
    if (!day) { try { const s = await FB.getDoc(FB.doc(db, 'siteDays', key)); day = s.exists() ? s.data() : null; } catch (e) { day = null; } }
    if (!day || !(day.items || []).length) { say('There is no menu saved for ' + Core.dayLabel(key) + '.', true); return; }
    state.picks = Core.picksFromDay(day); state.cutoff = day.cutoff || Core.DEFAULT_CUTOFF; cutoffPicker.setValue(state.cutoff);
    renderPicks(); renderStatus(); say('Copied the picks from ' + Core.dayLabel(key) + '. Press Publish to put them on the website.');
  }
  $('#copyBtn').addEventListener('click', () => copyFrom(copyPicker.getValue()));
  $('#copyLast').addEventListener('click', () => copyFrom(Core.addDays(state.dayKey, -7)));

  // ---------- add a new item ----------
  const aName = $('#aName'), aPrice = $('#aPrice');
  V.bind(aName, { clean: raw => V.cleanText(raw, V.MAX_ITEM_NAME) });
  V.bind(aPrice, { clean: V.cleanPrice });
  let addErrFor = null;
  function addError(msg, box) {                                           // one message under the form, with the box it is about marked
    $('#addErr').textContent = msg; addErrFor = msg ? box : null;
    [aName, aPrice].forEach(i => { const bad = !!msg && i === box; i.classList.toggle('invalid', bad); i.setAttribute('aria-invalid', bad ? 'true' : 'false'); });
    if (msg && box) box.focus();
  }
  aName.addEventListener('input', () => { if (addErrFor === aName && aName.value.trim()) addError('', null); });
  aPrice.addEventListener('input', () => { if (addErrFor === aPrice && !V.priceError(aPrice.value)) addError('', null); });
  $('#addForm').addEventListener('submit', async e => {
    e.preventDefault();
    const name = aName.value.trim();
    if (!name) { addError('Please type a name.', aName); return; }
    const priceMsg = V.priceError(aPrice.value);
    if (priceMsg) { addError(priceMsg, aPrice); return; }
    if (state.items.some(i => i.active && i.name.toLowerCase() === name.toLowerCase())) { addError('That item is already in the list.', aName); return; }
    addError('', null);
    const price = V.priceNumber(aPrice.value);
    const id = Core.makeItemId(Date.now()), everyday = $('#addForm [name=aKind]:checked').value === 'everyday';
    const data = { name, price, everyday, active: true, sort: Core.nextSort(state.items) };
    try { await withTimeout(FB.setDoc(FB.doc(db, 'siteItems', id), data)); } catch (x) { addError(problem(x), null); return; }
    state.items.push({ id, ...data }); state.picks[id] = { price, soldOut: false };
    $('#addForm').reset(); renderAll();
  });

  // ---------- manage items ----------
  async function saveItem(id, patch) {
    const it = itemById(id); if (!it) return;
    try { await withTimeout(FB.updateDoc(FB.doc(db, 'siteItems', id), patch)); Object.assign(it, patch); renderPicks(); renderStatus(); renderManage(); }
    catch (e) { say(problem(e), true); renderManage(); }
  }
  $('#manage').addEventListener('input', e => {
    if (e.target.matches('[data-base]')) { const c = V.cleanPrice(e.target.value); if (c !== e.target.value) e.target.value = c; }
    else if (e.target.matches('[data-name]')) { const c = V.cleanText(e.target.value, V.MAX_ITEM_NAME); if (c !== e.target.value) e.target.value = c; }
  });
  $('#manage').addEventListener('change', e => {
    const row = e.target.closest('.mrow'); if (!row) return;
    const id = row.dataset.id, it = itemById(id);
    if (e.target.matches('[data-name]')) {
      const name = e.target.value.trim();
      if (!name) { e.target.value = it.name; return; }
      if (name !== it.name) saveItem(id, { name });
    } else if (e.target.matches('[data-base]')) {
      const price = V.priceNumber(e.target.value);
      if (V.priceError(e.target.value)) { e.target.value = it.price; return; }
      if (price !== it.price) saveItem(id, { price });
    } else if (e.target.matches('[data-every]')) saveItem(id, { everyday: e.target.checked });
  });
  $('#manage').addEventListener('click', e => {
    const row = e.target.closest('.mrow'); if (!row) return;
    if (e.target.closest('[data-hide]')) saveItem(row.dataset.id, { active: false });
    else if (e.target.closest('[data-show]')) saveItem(row.dataset.id, { active: true });
  });

  // ---------- start ----------
  function start() {
    if (!cfg || !FB) { gate('The menu planner is not set up yet.'); return; }
    try { const app = FB.initializeApp(cfg); auth = FB.getAuth(app); db = FB.getFirestore(app); } catch (e) { gate('Could not start. Please reload the page.'); return; }
    wireLogin();
    FB.onAuthStateChanged(auth, user => { if (user) enter(); else gate('', { login: true }); });
  }
  start();
})();
