/* Data layer. All reads/writes go through a store (local or cloud).
   UMD: module.exports in node (tests), window.Store in the browser.

   Orders belong to a DAY ('YYYY-MM-DD'): the day they are for (`forDate`, or the day they were created for older orders).
   Each day has its own order numbers; the board always shows ONE selected day. The local (device only) menu is still kept
   per weekend (the Sunday ending the week the selected day is in); signed in, the menu is the shared one the website uses (siteItems and siteDays). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Store = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const KEY = 'biteflow.v1';
  const PALETTE_SIZE = 8;

  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const clone = v => JSON.parse(JSON.stringify(v));
  const lc = s => String(s).toLowerCase();
  // Previous-menu entries are keyed by product name (case-insensitive). The key is a valid Firestore document id.
  const historyId = name => 'menu-' + encodeURIComponent(lc(name));

  // ---- weekends: a weekend key is the date of its Sunday, 'YYYY-MM-DD' (local time) ----
  const pad = n => String(n).padStart(2, '0');
  const fmtDate = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseKey = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12, 0, 0); };
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function weekKeyOf(ms) {                                  // Monday..Sunday all belong to the Sunday that ends that week
    const d = new Date(ms); d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() + (7 - d.getDay()) % 7);
    return fmtDate(d);
  }
  function addWeeks(key, n) { const d = parseKey(key); d.setDate(d.getDate() + 7 * n); return fmtDate(d); }
  function weekLabel(key) { const d = parseKey(key); return 'Sun ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  const orderWeek = o => o.week || weekKeyOf(o.created);
  const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const isDayKey = k => /^\d{4}-\d{2}-\d{2}$/.test(String(k || ''));
  const dayKeyOf = ms => fmtDate(new Date(ms));
  const addDays = (key, n) => { const d = parseKey(key); d.setDate(d.getDate() + n); return fmtDate(d); };
  const dayLabel = key => { const d = parseKey(key); return DAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
  const weekOfDay = key => weekKeyOf(parseKey(key).getTime());
  const orderDay = o => (isDayKey(o.forDate) ? o.forDate : dayKeyOf(o.created));
  const orderTotal = o => o.items.reduce((t, i) => t + i.qty * (i.price || 0), 0);

  // The rows of the "total items" spreadsheet: each item's name and quantity, and a total. Names and numbers only.
  function itemTotalsRows(list) {
    return [['Item', 'Quantity']].concat(list.map(i => [i.name, i.qty]), [['Total', list.reduce((n, i) => n + i.qty, 0)]]);
  }
  // Text of a spreadsheet file Excel opens: a byte-order mark first, text in quotes, the chosen columns as bare numbers.
  function csvText(rows, numberCols) {
    const q = v => '"' + String(v).replace(/"/g, '""') + '"';
    return '\uFEFF' + rows.map((r, n) => r.map((v, i) => (n > 0 && numberCols.includes(i) && typeof v === 'number') ? v : q(v)).join(',')).join('\r\n');
  }
  // The day's numbers for the board: what is sold (delivered), what is still to deliver (new + ready), and each item's share.
  // Items are grouped by name without caring about capitals; the biggest first.
  function daySummary(orders) {
    const out = { orders: 0, total: 0, sold: { orders: 0, total: 0 }, pending: { orders: 0, total: 0 }, items: [] };
    const byName = new Map();
    orders.forEach(o => {
      const t = orderTotal(o), bucket = o.status === 'delivered' ? out.sold : out.pending;
      out.orders++; out.total += t; bucket.orders++; bucket.total += t;
      o.items.forEach(i => {
        const key = lc(i.name), amount = i.qty * (i.price || 0);
        let e = byName.get(key); if (!e) { e = { name: i.name, c: i.c, qty: 0, total: 0, sold: 0 }; byName.set(key, e); }
        e.qty += i.qty; e.total += amount; if (o.status === 'delivered') e.sold += amount;
        if (!Number.isInteger(e.c) && Number.isInteger(i.c)) e.c = i.c;
      });
    });
    out.items = [...byName.values()].sort((a, b) => b.total - a.total || b.qty - a.qty || a.name.localeCompare(b.name));
    return out;
  }

  function assignColors(products) {
    const used = new Set(products.filter(p => Number.isInteger(p.c)).map(p => p.c));
    products.forEach(p => {
      if (Number.isInteger(p.c)) return;
      let c = -1;
      for (let i = 0; i < PALETTE_SIZE; i++) if (!used.has(i)) { c = i; break; }
      if (c < 0) c = products.indexOf(p) % PALETTE_SIZE;
      p.c = c; used.add(c);
    });
  }

  function normalizeLegacy(raw) {
    const r = raw && typeof raw === 'object' ? raw : {};
    const products = (Array.isArray(r.products) ? r.products : []).map((p, i) => {
      const o = typeof p === 'string' ? { name: p, price: 0 } : { name: p.name, price: Number(p.price) || 0, c: p.c };
      if (p && p.week) o.week = p.week;
      o.id = p && p.id ? String(p.id) : 'p-' + (i + 1);
      return o;
    });
    assignColors(products);
    const priceOf = n => (products.find(p => p.name === n) || {}).price || 0;
    const orders = (Array.isArray(r.orders) ? r.orders : []).map(o => {
      const created = Number(o.created) || 0;
      return {
        id: String(o.id),
        num: Number(o.num) || 0,
        status: o.status === 'completed' ? 'delivered' : o.status,
        created,
        week: o.week || weekKeyOf(created),
        ...(isDayKey(o.forDate) ? { forDate: o.forDate } : {}),
        name: o.name || '',
        notes: o.notes || '',
        items: (o.items || []).map(i => {
          if (typeof i === 'string') {
            const m = i.match(/^\s*(\d+)\s*x\s*(.+)$/i);
            i = m ? { name: m[2].trim(), qty: +m[1] } : { name: i, qty: 1 };
          }
          const it = { name: i.name, qty: Number(i.qty) || 1, price: typeof i.price === 'number' ? i.price : priceOf(i.name) };
          if (Number.isInteger(i.c)) it.c = i.c;
          return it;
        })
      };
    });
    const history = (Array.isArray(r.history) ? r.history : []).filter(h => h && h.name).map(h => ({ id: historyId(h.name), name: h.name, price: Number(h.price) || 0, c: h.c }));
    const maxNum = orders.reduce((m, o) => Math.max(m, o.num), 0);
    return { next: Number(r.next) || maxNum + 1, orders, products, history, backfilled: !!r.backfilled };
  }

  // Products that appear in past orders but not in `existing` (the previous menu). Newest price and colour win;
  // the name keeps the capitalisation of the newest order that had a price.
  function historyFromOrders(orders, existing) {
    const have = new Set(existing.map(h => historyId(h.name)));
    const latest = new Map();
    [...orders].sort((a, b) => a.created - b.created).forEach(o => (o.items || []).forEach(i => {
      const id = historyId(i.name);
      if (have.has(id)) return;
      const prev = latest.get(id) || {};
      latest.set(id, {
        name: i.price ? i.name : (prev.name || i.name),
        price: i.price || prev.price || 0,
        c: Number.isInteger(i.c) ? i.c : prev.c
      });
    }));
    const out = [...latest.values()];
    const all = existing.map(e => ({ ...e })).concat(out);
    assignColors(all);                                    // colours for the ones that have none, distinct where possible
    return out;
  }

  const cleanItems = items => items.map(i => {
    const it = { name: i.name, qty: Math.max(1, Number(i.qty) || 1), price: Number(i.price) || 0 };
    if (Number.isInteger(i.c)) it.c = i.c;          // the product colour at the time, so old orders keep their look
    return it;
  });

  // ---- the shared menu: the website's item list (siteItems) and planned days (siteDays) ----
  const bySortName = (a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0) || String(a.name).localeCompare(String(b.name));
  // every item keeps one colour, by its place in the full item list (hiding or adding items never changes it)
  function itemColours(items) {
    const out = {}; [...items].sort(bySortName).forEach((it, n) => { out[it.id] = n % PALETTE_SIZE; });
    return out;
  }
  function sharedProducts(items) {
    const c = itemColours(items);
    return items.filter(i => i.active !== false).sort(bySortName).map(i => ({ id: i.id, name: i.name, price: Number(i.price) || 0, c: c[i.id] }));
  }
  // What can be ordered for one day. A posted day lists its own items first (with that day's prices), then the other
  // active items marked as off the menu; a day that is not posted offers every active item, so nothing blocks an order.
  function menuFor(items, days, dateKey) {
    const c = itemColours(items), byId = new Map(items.map(i => [i.id, i]));
    const active = items.filter(i => i.active !== false).sort(bySortName);
    const day = days && days[dateKey];
    const option = (i, onMenu, over) => ({ id: i.id, name: i.name, price: Number(i.price) || 0, c: c[i.id], onMenu, soldOut: false, ...over });
    if (!day || day.published !== true) return { posted: false, options: active.map(i => option(i, true)) };
    const listed = (day.items || []).map(d => {
      const it = byId.get(d.id) || { id: d.id, name: d.name, sort: 1e9 };
      return { sort: it.sort, name: d.name, opt: { id: d.id, name: d.name, price: Number(d.price) || 0, c: c[d.id], onMenu: true, soldOut: !!d.soldOut } };
    }).sort(bySortName).map(x => x.opt);
    const inDay = new Set(listed.map(o => o.id));
    return { posted: true, options: listed.concat(active.filter(i => !inDay.has(i.id)).map(i => option(i, false))) };
  }

  // Orders and money for each day that has orders (delivered = sold, anything else = still to deliver).
  // An order belongs to the day it is for, or, for older orders with none, the day it was made.
  function daysFromOrders(orders) {
    const byDay = new Map();
    orders.forEach(o => {
      const k = orderDay(o);
      if (!byDay.has(k)) byDay.set(k, { key: k, orders: 0, total: 0, sold: 0, pending: 0 });
      const d = byDay.get(k), t = orderTotal(o);
      d.orders++; d.total += t;
      if (o.status === 'delivered') d.sold += t; else d.pending += t;
    });
    return [...byDay.values()];
  }
  // How many of each item were ordered, across the orders given (names matched without caring about capitals; the spelling of
  // the oldest order is kept), the biggest first.
  function itemQuantities(orders) {
    const byName = new Map();
    [...orders].sort((a, b) => (a.created || 0) - (b.created || 0)).forEach(o => (o.items || []).forEach(i => {
      const key = lc(i.name);
      if (!byName.has(key)) byName.set(key, { name: i.name, qty: 0 });
      byName.get(key).qty += Number(i.qty) || 0;
    }));
    return [...byName.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
  }

  // The one shape both stores hand to the UI. `selected` and `current` are DAY keys. Products without a weekend
  // (saved before weekends) count for the weekend of `current`.
  function buildSnapshot({ orders, products, history, selected, current, status }) {
    const selWeek = weekOfDay(selected), curWeek = weekOfDay(current);
    const prods = products.map(p => (p.week ? p : { ...p, week: curWeek }));
    const withDay = orders.map(o => (o.week ? o : { ...o, week: orderWeek(o) }));
    const byDay = new Map(daysFromOrders(orders).map(d => [d.key, d]));
    const bump = k => { if (!byDay.has(k)) byDay.set(k, { key: k, orders: 0, total: 0, sold: 0, pending: 0 }); };
    bump(current); bump(selected);
    const days = [...byDay.values()].sort((a, b) => (a.key < b.key ? 1 : -1));
    let prev = null;
    prods.forEach(p => { if (p.week < selWeek && (!prev || p.week > prev)) prev = p.week; });
    return {
      day: selected, currentDay: current, week: selWeek, currentWeek: curWeek,
      orders: withDay.filter(o => orderDay(o) === selected),
      products: prods.filter(p => p.week === selWeek),
      history, days, itemTotals: itemQuantities(orders),
      prevMenu: prev ? { week: prev, items: prods.filter(p => p.week === prev).map(p => ({ name: p.name, price: p.price, c: p.c })) } : null,
      status
    };
  }

  function createLocalStore({ storage, seed, now }) {
    const clock = now || Date.now;
    let data;
    try { const raw = storage.getItem(KEY); data = raw ? normalizeLegacy(JSON.parse(raw)) : null; } catch (e) { data = null; }
    const current = () => dayKeyOf(clock());
    let selected = current();
    const selWeek = () => weekOfDay(selected);                              // the menu is per weekend
    if (!data) data = normalizeLegacy({ next: 1, orders: [], products: (seed || []).map(p => ({ ...p })) });
    data.products.forEach(p => { if (!p.week) p.week = selWeek(); });      // menu saved before weekends belongs to this weekend
    const listeners = new Set();
    const menu = () => data.products.filter(p => p.week === selWeek());
    // every product that has ever been on a menu stays in `history` (the "previous menu")
    const touchHistory = p => {
      const id = historyId(p.name);
      let h = data.history.find(x => x.id === id);
      if (!h) { h = { id }; data.history.push(h); }
      h.name = p.name; h.price = p.price; h.c = p.c;
    };
    const onMenu = name => menu().some(p => lc(p.name) === lc(name));
    const colourFree = c => Number.isInteger(c) && !menu().some(p => p.c === c);
    const bringBack = h => {
      const p = { id: uid(), name: h.name, price: h.price || 0, c: colourFree(h.c) ? h.c : undefined, week: selWeek() };
      data.products.push(p); assignColors(menu()); return p;
    };
    data.products.forEach(touchHistory);
    if (!data.backfilled) {                      // once: bring back products that only survive inside past orders
      historyFromOrders(data.orders, data.history).forEach(e => data.history.push({ id: historyId(e.name), name: e.name, price: e.price, c: e.c }));
      data.backfilled = true;
    }
    const snapshot = () => clone(buildSnapshot({ orders: data.orders, products: data.products, history: data.history, selected, current: current(), status: 'synced' }));
    const emit = () => { const snap = snapshot(); listeners.forEach(cb => cb(snap)); };
    const commit = () => {
      menu().forEach(touchHistory);
      try { storage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
      emit();
    };
    const findOrder = id => data.orders.find(o => o.id === String(id));
    const highestIn = day => data.orders.reduce((m, o) => (orderDay(o) === day ? Math.max(m, o.num) : m), 0);

    const store = {
      kind: 'local',
      subscribe(cb) { listeners.add(cb); cb(snapshot()); return () => listeners.delete(cb); },
      setDay(key) { if (isDayKey(key)) { selected = key; emit(); } },
      setWeek(key) { this.setDay(key); },                                    // a weekend's Sunday is a day too
      async addOrder({ name, items, notes, forDate }) {
        const day = isDayKey(forDate) ? forDate : selected;
        const o = { id: uid(), num: highestIn(day) + 1, status: 'new', created: clock(), forDate: day, week: weekOfDay(day), name: name || '', notes: notes || '', items: cleanItems(items) };
        data.orders.push(o); commit(); return clone(o);
      },
      async updateOrder(id, fields) {
        const o = findOrder(id); if (!o) return;
        if ('name' in fields) o.name = fields.name || '';
        if ('notes' in fields) o.notes = fields.notes || '';
        if ('items' in fields) o.items = cleanItems(fields.items);
        commit();
      },
      async setStatus(id, status) { const o = findOrder(id); if (o) { o.status = status; commit(); } },
      async deleteOrder(id) { data.orders = data.orders.filter(o => o.id !== String(id)); commit(); },
      async clearDelivered() { data.orders = data.orders.filter(o => !(orderDay(o) === selected && o.status === 'delivered')); commit(); },
      async upsertProduct({ name, price }) {
        let p = menu().find(x => lc(x.name) === lc(name));
        if (p) p.price = Number(price) || 0;
        else { p = { id: uid(), name, price: Number(price) || 0, week: selWeek() }; data.products.push(p); assignColors(menu()); }
        commit(); return clone(p);
      },
      async setProductPrice(id, price) { const p = data.products.find(x => x.id === id); if (p) { p.price = Math.max(0, Number(price) || 0); commit(); } },
      async removeProduct(id) { data.products = data.products.filter(p => p.id !== id); commit(); },
      async seedProducts(list) {
        list.forEach(s => {
          const p = menu().find(x => lc(x.name) === lc(s.name));
          if (!p) data.products.push({ id: uid(), name: s.name, price: s.price, week: selWeek() });
          else if (!p.price) p.price = s.price;
        });
        assignColors(menu()); commit();
      },
      async restoreProduct(id) {
        const h = data.history.find(x => x.id === id);
        if (!h || onMenu(h.name)) return null;
        const p = bringBack(h); commit(); return clone(p);
      },
      async restoreAll() {
        const missing = data.history.filter(h => !onMenu(h.name));
        missing.forEach(bringBack);
        if (missing.length) commit();
        return missing.length;
      },
      async forgetHistory(id) {
        const h = data.history.find(x => x.id === id);
        if (!h || onMenu(h.name)) return;
        data.history = data.history.filter(x => x.id !== id); commit();
      },
      async copyPreviousMenu() {
        const prev = snapshot().prevMenu;
        if (!prev) return 0;
        const missing = prev.items.filter(it => !onMenu(it.name));
        missing.forEach(it => bringBack(it));
        if (missing.length) commit();
        return missing.length;
      },
      async importLegacy() { return { orders: 0, products: 0 }; }
    };
    return store;
  }

  // ---------------------------------------------------------------------------
  // Cloud backend (Firestore). `fb` is the Firestore function set, `db` the database.
  // Writes are applied locally at once and are NOT awaited for server acknowledgement,
  // so the UI never hangs offline.
  // ---------------------------------------------------------------------------
  const BATCH_LIMIT = 500;

  function createCloudStore({ fb, db, onError, now }) {
    const clock = now || Date.now;
    const orders = new Map(), products = new Map(), history = new Map(), siteItems = new Map(), siteDays = new Map();
    const flags = { orders: null, products: null, meta: null, siteItems: null, siteDays: null };   // metadata of the latest snapshot of each collection
    let sharedMerged = false, mergeStarted = false;
    const listeners = new Set();
    let status = 'syncing';
    let selected = dayKeyOf(clock());
    const unsubs = [];

    const current = () => dayKeyOf(clock());
    const ordersCol = () => fb.collection(db, 'orders');
    const orderRef = id => fb.doc(db, 'orders', id);
    const productRef = id => fb.doc(db, 'products', id);
    const counterRef = day => fb.doc(db, 'meta', 'dcounter-' + day);       // each day numbers its own orders
    const quiet = p => { Promise.resolve(p).catch(() => {}); };
    const inDay = day => [...orders.values()].filter(o => orderDay(o) === day);
    const highest = day => inDay(day).reduce((m, o) => Math.max(m, o.num), 0);
    const finalHighest = day => inDay(day).reduce((m, o) => (o.provisional ? m : Math.max(m, o.num)), 0);

    function computeStatus() {
      const f = Object.values(flags).filter(Boolean);
      if (f.some(m => m.fromCache)) return 'offline';
      if (f.some(m => m.hasPendingWrites)) return 'syncing';
      return 'synced';
    }
    function snapshot() {
      const base = buildSnapshot({
        orders: [...orders.values()].sort((a, b) => a.num - b.num),
        products: [], history: [], selected, current: current(), status
      });
      const items = [...siteItems.values()];
      // the shared item list IS the product list now; the old weekend menus and previous menu are only read once, to be merged in
      return clone({ ...base, products: sharedProducts(items), history: [], prevMenu: null, siteItems: items, siteDays: Object.fromEntries(siteDays) });
    }
    const ready = () => Object.values(flags).every(Boolean);
    function emit() {
      if (!ready()) return;                                           // wait for the first data from every collection
      status = computeStatus();
      if (status === 'synced') mergeIntoSharedMenu();
      const snap = snapshot();
      listeners.forEach(cb => cb(snap));
      if (status === 'synced' && [...orders.values()].some(o => o.provisional)) assignNumbers();
    }
    function load(map, snap) {
      map.clear();
      snap.docs.forEach(d => map.set(d.id, { id: d.id, ...d.data() }));
    }

    // Once per shop: whatever was on biteFlow's own weekend menus and previous menu joins the shared item list (at the end,
    // never replacing an item that is already there). A marker document stops it from running again.
    function mergeIntoSharedMenu() {
      if (sharedMerged || mergeStarted) return;
      mergeStarted = true;
      const have = new Set([...siteItems.values()].map(i => lc(i.name)));
      let sort = [...siteItems.values()].reduce((m, i) => Math.max(m, Number(i.sort) || 0), 0);
      const candidates = [...products.values()].sort((a, b) => String(b.week || '').localeCompare(String(a.week || ''))).concat([...history.values()]);   // newest weekend's price wins
      candidates.forEach(c => {
        const key = lc(c.name || '');
        if (!key.trim() || have.has(key)) return;
        have.add(key); sort += 10;
        quiet(fb.setDoc(fb.doc(db, 'siteItems', 'bf-' + encodeURIComponent(key)), { name: String(c.name).trim(), price: Number(c.price) || 0, active: true, sort }));
      });
      // items that only survive inside past orders (a product removed long ago) come too, with their newest price
      historyFromOrders([...orders.values()], [...have].map(name => ({ name }))).forEach(c => {
        const key = lc(c.name); if (have.has(key)) return;
        have.add(key); sort += 10;
        quiet(fb.setDoc(fb.doc(db, 'siteItems', 'bf-' + encodeURIComponent(key)), { name: String(c.name).trim(), price: Number(c.price) || 0, active: true, sort }));
      });
      quiet(fb.setDoc(fb.doc(db, 'meta', 'shared-menu-v1'), { done: true, at: clock() }));
    }
    const listenOpts = { includeMetadataChanges: true };   // without this the SDK never reports offline/synced changes
    const attach = () => {
      unsubs.push(fb.onSnapshot(ordersCol(), listenOpts, snap => { load(orders, snap); flags.orders = snap.metadata; emit(); }, err => onError && onError(err)));
      unsubs.push(fb.onSnapshot(fb.collection(db, 'products'), listenOpts, snap => { load(products, snap); flags.products = snap.metadata; emit(); }, err => onError && onError(err)));
      unsubs.push(fb.onSnapshot(fb.collection(db, 'meta'), listenOpts, snap => {
        history.clear();
        snap.docs.forEach(d => { if (d.id.startsWith('menu-')) history.set(d.id, { id: d.id, ...d.data() }); });
        sharedMerged = snap.docs.some(d => d.id === 'shared-menu-v1');
        flags.meta = snap.metadata; emit();
      }, err => onError && onError(err)));
      unsubs.push(fb.onSnapshot(fb.collection(db, 'siteItems'), listenOpts, snap => { load(siteItems, snap); flags.siteItems = snap.metadata; emit(); }, err => onError && onError(err)));
      unsubs.push(fb.onSnapshot(fb.collection(db, 'siteDays'), listenOpts, snap => { load(siteDays, snap); flags.siteDays = snap.metadata; emit(); }, err => onError && onError(err)));
    };
    attach();

    // New orders are written at once with a provisional number (so the UI never waits). Whenever the
    // connection is healthy, each provisional order is given its final number from its weekend's counter.
    let assigning = false, again = false;
    async function assignNumbers() {
      if (assigning) { again = true; return; }      // a snapshot arrived mid-run: look again when this run ends
      assigning = true;
      try {
        do {
          again = false;
          const todo = [...orders.values()].filter(o => o.provisional).sort((a, b) => a.created - b.created).map(o => ({ id: o.id, week: orderDay(o) }));
          for (const { id, week } of todo) {
            await fb.runTransaction(db, async tx => {
              const o = await tx.get(orderRef(id));
              if (!o.exists() || !o.data().provisional) return;
              const c = await tx.get(counterRef(week));
              const n = Math.max(c.exists() ? c.data().next : 1, finalHighest(week) + 1);
              tx.set(counterRef(week), { next: n + 1 });
              tx.update(orderRef(id), { num: n, provisional: false });
            });
          }
        } while (again);
      } catch (e) { /* offline or busy: tried again on the next synced snapshot */ }
      assigning = false;
    }

    return {
      kind: 'cloud',
      subscribe(cb) {
        listeners.add(cb);
        if (ready()) cb(snapshot());
        return () => listeners.delete(cb);
      },
      setDay(key) { if (isDayKey(key)) { selected = key; emit(); } },
      setWeek(key) { this.setDay(key); },
      destroy() { unsubs.forEach(u => u()); unsubs.length = 0; listeners.clear(); },
      restart() { unsubs.forEach(u => u()); unsubs.length = 0; Object.keys(flags).forEach(k => { flags[k] = null; }); mergeStarted = false; attach(); },

      async addOrder({ name, items, notes, forDate }) {
        const id = uid();
        const day = isDayKey(forDate) ? forDate : selected;                         // an order is for a day (the one on screen unless told otherwise)
        const order = { status: 'new', created: clock(), forDate: day, week: weekOfDay(day), name: name || '', notes: notes || '', items: cleanItems(items), num: highest(day) + 1, provisional: true };
        quiet(fb.setDoc(orderRef(id), order));      // shown at once; the final number is assigned once the write is confirmed
        return { id, ...order };
      },
      async updateOrder(id, fields) {
        const f = {};
        if ('name' in fields) f.name = fields.name || '';
        if ('notes' in fields) f.notes = fields.notes || '';
        if ('items' in fields) f.items = cleanItems(fields.items);
        if (Object.keys(f).length) quiet(fb.updateDoc(orderRef(id), f));
      },
      async setStatus(id, st) { quiet(fb.updateDoc(orderRef(id), { status: st })); },
      async deleteOrder(id) { quiet(fb.deleteDoc(orderRef(id))); },
      async clearDelivered() {
        const ids = inDay(selected).filter(o => o.status === 'delivered').map(o => o.id);
        for (let i = 0; i < ids.length; i += BATCH_LIMIT) {
          const batch = fb.writeBatch(db);
          ids.slice(i, i + BATCH_LIMIT).forEach(id => batch.delete(orderRef(id)));
          quiet(batch.commit());
        }
      },
      // The Menu tab: the shared products and each day's posted menu. These resolve once the server has them, so the tab can
      // say when it is really live (the write itself is applied here at once, and is kept and sent later when offline).
      saveItem(id, data) { return fb.setDoc(fb.doc(db, 'siteItems', id), data); },
      patchItem(id, patch) { return fb.updateDoc(fb.doc(db, 'siteItems', id), patch); },
      saveMenuDay(key, data) { return fb.setDoc(fb.doc(db, 'siteDays', key), data); },
      patchMenuDay(key, patch) { return fb.updateDoc(fb.doc(db, 'siteDays', key), patch); },
      allOrders() { return [...orders.values()]; },                       // every day's orders, for the best sellers
      // The weekend product list below belongs to the local (device only) store.
      async upsertProduct() { return null; },
      async setProductPrice() {},
      async removeProduct() {},
      async restoreProduct() { return null; },
      async restoreAll() { return 0; },
      async forgetHistory() {},
      async copyPreviousMenu() { return 0; },
      async seedProducts() {},
      async importLegacy(legacy) {
        // products: join the shared item list (merged by name, any capitals); an empty price is filled in
        const byName = new Map([...siteItems.values()].map(i => [lc(i.name), i]));
        let sort = [...siteItems.values()].reduce((m, i) => Math.max(m, Number(i.sort) || 0), 0), createdProducts = 0;
        for (const lp of legacy.products || []) {
          const key = lc(lp.name || ''); if (!key.trim()) continue;
          const ex = byName.get(key);
          if (ex) { if (!Number(ex.price) && lp.price) { ex.price = lp.price; quiet(fb.updateDoc(fb.doc(db, 'siteItems', ex.id), { price: lp.price })); } continue; }
          sort += 10; createdProducts++;
          const id = 'bf-' + encodeURIComponent(key);
          byName.set(key, { id, name: lp.name, price: lp.price || 0 });
          quiet(fb.setDoc(fb.doc(db, 'siteItems', id), { name: String(lp.name).trim(), price: Number(lp.price) || 0, active: true, sort }));
        }
        // orders: go to the day they were made; stable ids make a repeat import (or the same data from another device) a no-op
        const importId = o => 'legacy-' + String(o.id).replace(/[^A-Za-z0-9_-]/g, '_') + '-' + o.created;
        const weekOf = o => dayKeyOf(o.created);
        const fresh = (legacy.orders || []).filter(o => !orders.has(importId(o)))
          .sort((a, b) => a.created - b.created || a.num - b.num);
        const keepNumbers = orders.size === 0;     // first device in: keep its numbers; otherwise number from each day's counter
        for (let i = 0; i < fresh.length; i += 400) {
          await fb.runTransaction(db, async tx => {
            const chunk = fresh.slice(i, i + 400);
            const weeks = [...new Set(chunk.map(weekOf))];
            const counter = {}, next = {}, top = {};
            for (const w of weeks) {
              const snap = await tx.get(counterRef(w));
              counter[w] = snap.exists() ? snap.data().next : 1;
              next[w] = keepNumbers ? counter[w] : Math.max(counter[w], highest(w) + 1);
              top[w] = 0;
            }
            chunk.forEach(o => {
              const w = weekOf(o), num = keepNumbers ? o.num : next[w]++;
              top[w] = Math.max(top[w], num);
              tx.set(orderRef(importId(o)), { num, week: weekKeyOf(o.created), forDate: w, status: o.status, created: o.created, name: o.name, notes: o.notes, items: cleanItems(o.items), importedFrom: String(o.id) });
            });
            weeks.forEach(w => tx.set(counterRef(w), { next: keepNumbers ? Math.max(counter[w], top[w] + 1) : next[w] }));
          });
        }
        return { orders: fresh.length, products: createdProducts };
      }
    };
  }

  return { KEY, PALETTE_SIZE, daySummary, daysFromOrders, itemQuantities, itemTotalsRows, csvText, orderDay, menuFor, itemColours, historyId, weekKeyOf, addWeeks, weekLabel, dayKeyOf, addDays, dayLabel, isDayKey, orderTotal, uid, clone, cleanItems, assignColors, normalizeLegacy, historyFromOrders, createLocalStore, createCloudStore };
});
