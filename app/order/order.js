/* Amylicious customer website: pick a day's menu, then send the order on WhatsApp.
   The order is also saved into biteFlow's `orders` collection, but that never delays or blocks WhatsApp. */
(function () {
  'use strict';
  const Core = window.OrderCore, FB = window.FB, cfg = window.FIREBASE_CONFIG;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const SAVE_WAIT_MS = 2500;
  const MAX_QTY = 20;
  const BOW = '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M32 33C22 20 7 19 9 29c2 10 16 8 23 4z"/><path d="M32 33C42 20 57 19 55 29c-2 10-16 8-23 4z"/><path d="M32 33c-4 9-8 17-10 25"/><path d="M32 33c4 9 8 17 10 25"/></svg>';
  const MINUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M5 12h14"/></svg>';
  const PLUS = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';

  const V = window.Validate;
  const state = {
    keys: [], dayKey: '',
    days: {},            // date key -> { published, cutoff, items } or null when nothing is posted
    everyday: null,      // every-day items from the owner's list, used when a day is not posted
    everydayFailed: false,
    best: new Set(),     // names of the best sellers (the owner page publishes them)
    cart: {},            // date key -> { itemId: qty }
    loaded: false, sending: false, waLink: ''
  };
  let db = null;

  // ---------- data ----------
  async function loadDay(key) {
    try {
      const snap = await FB.getDoc(FB.doc(db, 'siteDays', key));
      return snap.exists() ? snap.data() : null;
    } catch (e) { return null; }                 // denied and missing both mean "not posted yet"
  }
  async function loadBest() {
    try {
      const snap = await FB.getDoc(FB.doc(db, 'siteDays', 'best-sellers'));
      const d = snap.exists() ? snap.data() : null;
      return d && d.published === true && Array.isArray(d.names) ? Core.bestSellerSet(d.names.slice(0, 10)) : new Set();
    } catch (e) { return new Set(); }              // no list yet, or not readable: simply no tags
  }
  async function loadEveryday() {
    try {
      const snap = await FB.getDocs(FB.query(FB.collection(db, 'siteItems'), FB.where('everyday', '==', true), FB.where('active', '==', true)));
      const items = [];
      snap.docs.forEach(d => { const v = d.data(); items.push({ id: d.id, name: v.name, price: Number(v.price) || 0, kind: 'everyday', soldOut: false, sort: Number(v.sort) || 0 }); });
      items.sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name));
      return items;
    } catch (e) { state.everydayFailed = true; return []; }
  }

  // ---------- what a day offers ----------
  const dayDoc = key => state.days[key];
  const isPosted = key => !!(dayDoc(key) && dayDoc(key).published === true);
  const cutoffOf = key => (dayDoc(key) && dayDoc(key).cutoff) || Core.DEFAULT_CUTOFF;
  function menuOf(key) {
    if (isPosted(key)) {
      const items = (dayDoc(key).items || []).map(i => ({ id: i.id, name: i.name, price: Number(i.price) || 0, kind: i.kind === 'special' ? 'special' : 'everyday', soldOut: !!i.soldOut }));
      return { specials: items.filter(i => i.kind === 'special'), everyday: items.filter(i => i.kind === 'everyday') };
    }
    return { specials: [], everyday: state.everyday || [] };
  }
  const allItems = key => { const m = menuOf(key); return m.specials.concat(m.everyday); };
  const isOpenNow = key => Core.isOpen(key, cutoffOf(key), Date.now());
  const cartOf = key => (state.cart[key] = state.cart[key] || {});
  const linesOf = key => Core.cartLines(allItems(key), cartOf(key));

  // ---------- drawing ----------
  function renderDays() {
    const today = state.keys[0];
    $('#days').innerHTML = state.keys.map(k => {
      const label = k === today ? 'Today' : Core.shortDayLabel(k).slice(0, 3);
      const date = Core.shortDayLabel(k).split(' ').slice(1).join(' ');
      return `<button class="day" type="button" data-day="${k}" aria-pressed="${k === state.dayKey}"><small>${esc(label)}</small><b>${esc(date)}</b></button>`;
    }).join('');
  }
  const STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z"/></svg>';
  const bestTag = it => (state.best.has(Core.nameKey(it.name)) ? ' <span class="best">' + STAR + 'Best seller</span>' : '');
  function itemRow(it, key, open) {
    const qty = cartOf(key)[it.id] || 0;
    let ctl;
    if (it.soldOut) ctl = '<span class="sold">Sold out</span>';
    else if (!open) ctl = '<button class="add" type="button" disabled>Add</button>';
    else if (!qty) ctl = `<button class="add" type="button" data-add="${esc(it.id)}" aria-label="Add ${esc(it.name)}">Add</button>`;
    else ctl = `<button class="step" type="button" data-dec="${esc(it.id)}" aria-label="One less ${esc(it.name)}">${MINUS}</button><span class="qty" aria-live="polite">${qty}</span><button class="step" type="button" data-inc="${esc(it.id)}" aria-label="One more ${esc(it.name)}">${PLUS}</button>`;
    return `<li class="item"><span class="tile">${BOW}</span><span class="info"><span class="nm">${esc(it.name)}${bestTag(it)}</span><span class="pr">${Core.money(it.price)}</span></span><span class="ctl">${ctl}</span></li>`;
  }
  function renderMenu() {
    const key = state.dayKey, open = isOpenNow(key), m = menuOf(key), today = state.keys[0];
    $('#loading').hidden = state.loaded;
    const cut = $('#cutoff');
    cut.textContent = open ? Core.cutoffLabel(key, cutoffOf(key)) : (key === today ? 'Orders for today are closed (they closed at ' + Core.formatTime(cutoffOf(key)) + '). Try another day.' : 'Orders for this day are closed.');
    cut.classList.toggle('closed', !open);
    cut.hidden = !state.loaded;
    $('#specialsWrap').hidden = !state.loaded;
    $('#specialsTitle').textContent = key === today ? "Today's Specials" : 'Specials for ' + Core.shortDayLabel(key);
    $('#notPosted').hidden = isPosted(key);
    $('#specialList').innerHTML = m.specials.map(i => itemRow(i, key, open)).join('');
    $('#everydayWrap').hidden = !state.loaded || !m.everyday.length;
    $('#everydayList').innerHTML = m.everyday.map(i => itemRow(i, key, open)).join('');
    const empty = state.loaded && !m.specials.length && !m.everyday.length;
    const problem = $('#problem');
    problem.hidden = !empty;
    if (empty) problem.textContent = state.everydayFailed
      ? "We couldn't load the menu. Please check your connection, or message us on WhatsApp."
      : 'The menu for this day is not posted yet. Message us on WhatsApp to ask what is cooking.';
  }
  function renderOrder() {
    const key = state.dayKey, lines = linesOf(key), total = Core.cartTotal(lines);
    $('#orderDay').textContent = 'For ' + Core.dayLabel(key);
    $('#lines').innerHTML = lines.map(l => `<li><span><span class="lq">${l.qty} ×</span> ${esc(l.name)}</span><span>${Core.money(l.qty * l.price)}</span></li>`).join('');
    $('#emptyLines').hidden = lines.length > 0;
    $('#total').textContent = Core.money(total);
    const count = lines.reduce((n, l) => n + l.qty, 0);
    $('#cartBar').hidden = !count || !$('#done').hidden;
    $('#barCount').textContent = count + (count === 1 ? ' item' : ' items');
    $('#barTotal').textContent = Core.money(total);
  }
  function renderAll() { renderDays(); renderMenu(); renderOrder(); }

  // ---------- actions ----------
  function setQty(id, delta) {
    const c = cartOf(state.dayKey), item = allItems(state.dayKey).find(i => i.id === id);
    if (!item || item.soldOut || !isOpenNow(state.dayKey)) return;
    const next = Math.max(0, Math.min(MAX_QTY, (c[id] || 0) + delta));
    if (next) c[id] = next; else delete c[id];
    renderMenu(); renderOrder();
  }
  const sleep = ms => new Promise(r => setTimeout(r, ms));

  async function send(e) {
    e.preventDefault();
    if (state.sending) return;
    const key = state.dayKey, lines = linesOf(key);
    const nameOk = nameBox.check(), phoneOk = phoneBox.check();
    const v = Core.validateOrderForm({ name: $('#fName').value, phone: $('#fPhone').value, lines, open: isOpenNow(key) });
    $('#formErr').textContent = v.errors.closed || v.errors.lines || '';
    if (!nameOk || !phoneOk || !v.ok) {
      if (!nameOk) $('#fName').focus(); else if (!phoneOk) $('#fPhone').focus();
      return;
    }
    remember($('#fName').value.trim(), v.phone);
    state.sending = true;
    const btn = $('#sendBtn'); btn.disabled = true; $('span', btn).textContent = 'Opening WhatsApp…';
    const now = Date.now(), note = $('#fNote').value;
    const message = Core.whatsappMessage({ forDate: key, name: $('#fName').value, phone: v.phone, note, lines });
    const link = Core.whatsappLink(Core.WHATSAPP_NUMBER, message);
    // 1. keep a copy for biteFlow, but 2. never wait for it longer than SAVE_WAIT_MS and never let it stop WhatsApp
    let saved = Promise.resolve();
    try {
      if (db) {
        const order = Core.buildOrder({ forDate: key, name: $('#fName').value, phone: v.phone, note, lines, now });
        saved = Promise.resolve(FB.setDoc(FB.doc(db, 'orders', Core.makeOrderId(now)), order)).catch(() => {});
      }
    } catch (err) { saved = Promise.resolve(); }
    await Promise.race([saved, sleep(SAVE_WAIT_MS)]);
    state.waLink = link;
    showDone(link);
    window.location.href = link;
  }
  function showDone(link) {
    $('#orderForm').hidden = true; $('#done').hidden = false; $('#cartBar').hidden = true;
    $('#waAgain').href = link;
    $('#done').scrollIntoView({ block: 'nearest' });
  }
  function newOrder() {
    state.cart[state.dayKey] = {}; state.sending = false;
    $('#done').hidden = true; $('#orderForm').hidden = false;
    const btn = $('#sendBtn'); btn.disabled = false; $('span', btn).textContent = 'Order on WhatsApp';
    $('#fNote').value = ''; noteBox.reset(); $('#formErr').textContent = '';
    renderAll();
  }

  // text boxes: cleaned while typing, with a message under them when something is wrong
  const nameBox = V.bind($('#fName'), { clean: V.cleanName, validate: V.nameError, errorEl: $('#nameErr') });
  const phoneBox = V.bind($('#fPhone'), { clean: V.cleanPhone, validate: V.phoneError, errorEl: $('#phoneErr'), counterEl: $('#phoneCount'), max: 10 });
  const noteBox = V.bind($('#fNote'), { clean: raw => V.cleanText(raw, V.MAX_NOTE), counterEl: $('#noteCount'), max: V.MAX_NOTE });

  // ---------- remembered details (on this device only, never sent anywhere) ----------
  const MEMORY_KEY = 'amy-customer';
  function recall() {
    try { const m = JSON.parse(localStorage.getItem(MEMORY_KEY) || 'null'); return m && typeof m === 'object' ? m : null; } catch (e) { return null; }
  }
  function remember(name, phone) {
    try { localStorage.setItem(MEMORY_KEY, JSON.stringify({ name, phone })); } catch (e) { /* private mode: just do not remember */ }
    $('#savedBox').hidden = false;
  }
  function forget() {
    try { localStorage.removeItem(MEMORY_KEY); } catch (e) { /* nothing to do */ }
    for (const [sel, box] of [['#fName', nameBox], ['#fPhone', phoneBox]]) { $(sel).value = ''; box.reset(); }
    $('#savedBox').hidden = true;
  }
  function prefill() {
    const m = recall(); if (!m) return;
    const name = V.cleanName(String(m.name || '')).trim(), phone = V.cleanPhone(String(m.phone || ''), '');
    if (!name && !phone) return;
    $('#fName').value = name; $('#fPhone').value = phone;
    $('#fPhone').dispatchEvent(new Event('input', { bubbles: true }));          // refresh the 0/10 counter
    $('#savedBox').hidden = false;
  }
  $('#forgetBtn').addEventListener('click', forget);
  prefill();

  // ---------- wiring ----------
  $('#days').addEventListener('click', e => {
    const b = e.target.closest('[data-day]'); if (!b) return;
    state.dayKey = b.dataset.day; $('#formErr').textContent = '';
    renderAll();
  });
  document.addEventListener('click', e => {
    const t = e.target.closest('[data-add],[data-inc],[data-dec]'); if (!t) return;
    if (t.dataset.add) setQty(t.dataset.add, 1);
    else if (t.dataset.inc) setQty(t.dataset.inc, 1);
    else setQty(t.dataset.dec, -1);
  });
  $('#form').addEventListener('submit', send);
  $('#newOrder').addEventListener('click', newOrder);
  $('#barBtn').addEventListener('click', () => $('#orderBox').scrollIntoView({ behavior: 'smooth', block: 'start' }));
  [['#phone1', Core.SHOP_PHONES[0]], ['#phone2', Core.SHOP_PHONES[1]]].forEach(([sel, p]) => {
    const a = $(sel); a.textContent = Core.formatPhone(p); a.href = 'tel:+91' + p;
  });

  async function start() {
    const now = Date.now();
    state.keys = Core.dayTabs(now, 7);
    state.dayKey = state.keys[0];
    renderAll();
    if (cfg && FB) {
      try {
        const app = FB.initializeApp(cfg);
        db = FB.getFirestore(app);
        // the owner link shows only where the owner is already signed in (e.g. on the owner's own phone); there is no sign-in here
        if (FB.getAuth && FB.onAuthStateChanged) FB.onAuthStateChanged(FB.getAuth(app), u => { $('#ownerLink').hidden = !u; });
      } catch (e) { db = db || null; }
    }
    if (db) {
      const [docs, best] = await Promise.all([Promise.all(state.keys.map(loadDay)), loadBest()]);
      state.keys.forEach((k, i) => { state.days[k] = docs[i]; });
      state.best = best;
      if (state.keys.some(k => !isPosted(k))) state.everyday = await loadEveryday();
    } else {
      state.everydayFailed = true; state.everyday = [];
    }
    state.dayKey = Core.startDay(state.keys, cutoffOf, Date.now());
    state.loaded = true;
    renderAll();
    setInterval(() => { if (!state.sending) { renderMenu(); renderOrder(); } }, 30000);   // the cut-off can pass while the page is open
  }
  start();
})();
