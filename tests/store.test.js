const test = require('node:test');
const assert = require('node:assert/strict');
const Store = require('../app/store.js');

const memStorage = (init) => {
  const m = new Map(Object.entries(init || {}));
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), _m: m };
};
const SEED = [{ name: 'Croquette', price: 100 }, { name: 'Sandwich', price: 75 }];
const FIXED = new Date(2026, 10, 21, 12, 0).getTime();      // Saturday 21 Nov 2026
const WEEK = '2026-11-22', PREV = '2026-11-15', NEXT = '2026-11-29';
const TODAY = '2026-11-21', TOMORROW = '2026-11-22';      // FIXED is Saturday 21 Nov: the board opens on that day
const mk = (init, now = FIXED) => Store.createLocalStore({ storage: memStorage(init), seed: SEED, now: () => now });
const last = () => { let s; return { cb: x => { s = x; }, get: () => s }; };

test('normalizeLegacy converts string items and completed status', () => {
  const n = Store.normalizeLegacy({
    next: 3,
    products: ['Croquette', { name: 'Sandwich', price: 75 }],
    orders: [{ id: 7, num: 2, status: 'completed', created: 5, name: 'Ann', notes: '', items: ['2x Croquette', 'Cola'] }]
  });
  assert.equal(n.orders[0].status, 'delivered');
  assert.equal(n.orders[0].id, '7');
  assert.deepEqual(n.orders[0].items, [{ name: 'Croquette', qty: 2, price: 0 }, { name: 'Cola', qty: 1, price: 0 }]);
  assert.equal(n.products[0].name, 'Croquette');
  assert.equal(typeof n.products[0].id, 'string');
  assert.equal(n.products[1].price, 75);
  assert.equal(n.next, 3);
});

test('assignColors gives distinct c to the first 8 products and keeps existing c', () => {
  const ps = Array.from({ length: 8 }, (_, i) => ({ id: 'p' + i, name: 'P' + i, price: 0 }));
  ps[3].c = 5;
  Store.assignColors(ps);
  assert.equal(ps[3].c, 5);
  assert.equal(new Set(ps.map(p => p.c)).size, 8);
});

test('local store addOrder numbers sequentially from 1', async () => {
  const s = mk();
  const a = await s.addOrder({ name: 'A', items: [{ name: 'Croquette', qty: 2, price: 100 }], notes: '' });
  const b = await s.addOrder({ name: 'B', items: [{ name: 'Sandwich', qty: 1, price: 75 }], notes: '' });
  assert.deepEqual([a.num, b.num], [1, 2]);
  assert.equal(a.status, 'new');
  assert.equal(typeof a.id, 'string');
});

test('local store setStatus moves new->ready and only changes status', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const o = await s.addOrder({ name: 'A', items: [{ name: 'Croquette', qty: 2, price: 100 }], notes: 'x' });
  await s.setStatus(o.id, 'ready');
  const got = l.get().orders[0];
  assert.equal(got.status, 'ready');
  assert.deepEqual({ ...got, status: 'new' }, o);
});

test('local store upsertProduct matches name case-insensitively and updates price', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  await s.upsertProduct({ name: 'croquette', price: 120 });
  const ps = l.get().products;
  assert.equal(ps.filter(p => p.name.toLowerCase() === 'croquette').length, 1);
  assert.equal(ps.find(p => p.name === 'Croquette').price, 120);
  const created = await s.upsertProduct({ name: 'Brownie', price: 60 });
  assert.equal(typeof created.c, 'number');
});

test('local store persists to storage and reloads', async () => {
  const storage = memStorage();
  const s1 = Store.createLocalStore({ storage, seed: SEED, now: () => FIXED });
  await s1.addOrder({ name: 'A', items: [{ name: 'Croquette', qty: 1, price: 100 }], notes: '' });
  const s2 = Store.createLocalStore({ storage, seed: SEED, now: () => FIXED }); const l = last(); s2.subscribe(l.cb);
  assert.equal(l.get().orders.length, 1);
  assert.equal(l.get().products.length, 2);
  const o2 = await s2.addOrder({ name: 'B', items: [{ name: 'Sandwich', qty: 1, price: 75 }], notes: '' });
  assert.equal(o2.num, 2);
});

test('local store subscribe emits immediately and after each write', async () => {
  const s = mk(); const seen = [];
  const un = s.subscribe(x => seen.push(x.orders.length));
  await s.addOrder({ name: 'A', items: [{ name: 'Croquette', qty: 1, price: 100 }], notes: '' });
  await s.addOrder({ name: 'B', items: [{ name: 'Croquette', qty: 1, price: 100 }], notes: '' });
  un();
  await s.addOrder({ name: 'C', items: [{ name: 'Croquette', qty: 1, price: 100 }], notes: '' });
  assert.deepEqual(seen, [0, 1, 2]);
  assert.equal(s.kind, 'local');
});

// ---------- cloud store (against the in-memory Firestore) ----------
const { createFakeServer } = require('./helpers/fake-fb.js');
const tick = async (n = 4) => { for (let i = 0; i < n; i++) await new Promise(r => setTimeout(r, 0)); };
const cloud = (server, opts) => {
  const client = server.createClient(opts);
  const store = Store.createCloudStore({ fb: client.fb, db: client.db, now: () => (opts && opts.now) || FIXED });
  const l = last(); store.subscribe(l.cb);
  return { client, store, snap: l.get };
};
const item = (name = 'Croquette', qty = 1, price = 100) => ({ name, qty, price });

test('cloud addOrder from two stores gets distinct numbers', async () => {
  const server = createFakeServer();
  const A = cloud(server), B = cloud(server);
  await tick();
  const [a, b] = await Promise.all([
    A.store.addOrder({ name: 'A', items: [item()], notes: '' }),
    B.store.addOrder({ name: 'B', items: [item()], notes: '' })
  ]);
  await tick(10);
  assert.deepEqual(A.snap().orders.map(o => o.num), [1, 2]);
  assert.ok(A.snap().orders.every(o => !o.provisional));
  assert.equal(server.get('meta/dcounter-' + TODAY).next, 3);
  assert.ok(a.id !== b.id);
});

test('cloud setStatus writes only the status field', async () => {
  const server = createFakeServer();
  const A = cloud(server); await tick();
  const o = await A.store.addOrder({ name: 'A', items: [item()], notes: 'n' });
  await tick(10);                                   // let the background numbering finish first
  await A.store.setStatus(o.id, 'ready'); await tick();
  const op = server.log[server.log.length - 1];
  assert.deepEqual(op, { type: 'update', path: 'orders/' + o.id, data: { status: 'ready' } });
});

test('cloud updateOrder fields do not overwrite other fields edited by another store', async () => {
  const server = createFakeServer();
  const A = cloud(server), B = cloud(server); await tick();
  const o = await A.store.addOrder({ name: 'A', items: [item()], notes: '' });
  await tick();
  await Promise.all([B.store.updateOrder(o.id, { name: 'Renamed' }), A.store.setStatus(o.id, 'ready')]);
  await tick();
  const doc = server.get('orders/' + o.id);
  assert.equal(doc.name, 'Renamed'); assert.equal(doc.status, 'ready');
});

test('cloud addOrder while offline resolves immediately with number = highest known + 1', async () => {
  const server = createFakeServer();
  const A = cloud(server); await tick();
  await A.store.addOrder({ name: '1', items: [item()], notes: '' });
  await A.store.addOrder({ name: '2', items: [item()], notes: '' });
  await tick();
  A.client.setOnline(false); await tick();
  const o = await A.store.addOrder({ name: 'offline', items: [item()], notes: '' });
  assert.equal(o.num, 3);
  await tick();
  assert.equal(A.snap().orders.length, 3);
  assert.equal(server.count('orders'), 2);
  assert.equal(A.snap().orders.find(x => x.name === 'offline').provisional, true);
});

test('cloud counter catches up after reconnect (next >= highest number + 1)', async () => {
  const server = createFakeServer();
  const A = cloud(server); await tick();
  await A.store.addOrder({ name: '1', items: [item()], notes: '' });
  await tick();
  A.client.setOnline(false); await tick();
  await A.store.addOrder({ name: 'off1', items: [item()], notes: '' });
  await A.store.addOrder({ name: 'off2', items: [item()], notes: '' });
  A.client.setOnline(true); await tick(8);
  assert.equal(server.count('orders'), 3);
  assert.ok(server.get('meta/dcounter-' + TODAY).next >= 4, 'counter was ' + JSON.stringify(server.get('meta/dcounter-' + TODAY)));
  const nxt = await A.store.addOrder({ name: 'after', items: [item()], notes: '' }); await tick(10);
  assert.equal(A.snap().orders.find(x => x.name === 'after').num, 4);
});

test('cloud clearDelivered with 1200 delivered orders deletes all of them', async () => {
  const server = createFakeServer();
  for (let i = 1; i <= 1200; i++) server.data.set('orders/d' + i, { num: i, status: 'delivered', created: FIXED, name: '', notes: '', items: [] });
  for (let i = 0; i < 3; i++) server.data.set('orders/n' + i, { num: 2000 + i, status: 'new', created: FIXED, name: '', notes: '', items: [] });
  const A = cloud(server); await tick();
  assert.equal(A.snap().orders.length, 1203);
  await A.store.clearDelivered(); await tick(8);
  assert.equal(server.count('orders'), 3);
  assert.equal(A.snap().orders.length, 3);
});

test('cloud subscribe reports status offline then synced, and syncing while writes are unacknowledged', async () => {
  const server = createFakeServer();
  const A = cloud(server); const seen = [];
  A.store.subscribe(s => seen.push(s.status)); await tick();
  assert.equal(A.snap().status, 'synced');
  const o = await A.store.addOrder({ name: 'x', items: [item()], notes: '' }); await tick();
  A.client.holdAcks(true);
  await A.store.setStatus(o.id, 'ready'); await tick();
  assert.equal(A.snap().status, 'syncing');
  A.client.holdAcks(false); await tick();
  assert.equal(A.snap().status, 'synced');
  A.client.setOnline(false); await tick();
  assert.equal(A.snap().status, 'offline');
  A.client.setOnline(true); await tick(6);
  assert.equal(A.snap().status, 'synced');
  assert.ok(seen.includes('offline') && seen.includes('synced'));
});

test('cloud store reports snapshot errors through onError', async () => {
  const server = createFakeServer(); const client = server.createClient(); const errs = [];
  Store.createCloudStore({ fb: client.fb, db: client.db, now: () => FIXED, onError: e => errs.push(e.code) });
  await tick();
  client.failSnapshots({ code: 'permission-denied' });
  assert.equal(errs.length, 5); assert.ok(errs.every(c => c === 'permission-denied'));
});

// ---------- importing a device's old local data ----------
const legacyData = () => Store.normalizeLegacy({
  next: 6,
  products: [{ name: 'Croquette', price: 100 }, { name: 'sandwich', price: 75 }],
  orders: [
    { id: 11, num: 4, status: 'ready', created: FIXED - 1000, name: 'B', notes: '', items: [{ name: 'Croquette', qty: 2, price: 100 }] },
    { id: 10, num: 3, status: 'new', created: FIXED - 2000, name: 'A', notes: 'x', items: [{ name: 'sandwich', qty: 1, price: 75 }] }
  ]
});

test('import into an empty cloud keeps legacy order numbers and sets the counter above them', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  const r = await A.store.importLegacy(legacyData()); await tick();
  assert.deepEqual(r, { orders: 2, products: 2 });
  assert.deepEqual(A.snap().orders.map(o => o.num), [3, 4]);
  assert.ok(server.get('meta/dcounter-' + TODAY).next >= 5);
  const next = await A.store.addOrder({ name: 'new', items: [item()], notes: '' });
  assert.equal(next.num, 5);
});

test('import into a cloud that already has orders renumbers the imported ones from the counter in created order', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  await A.store.addOrder({ name: 'existing', items: [item()], notes: '' });
  await A.store.addOrder({ name: 'existing2', items: [item()], notes: '' }); await tick();
  await A.store.importLegacy(legacyData()); await tick();
  const byName = Object.fromEntries(A.snap().orders.map(o => [o.name, o.num]));
  assert.deepEqual([byName.existing, byName.existing2, byName.A, byName.B], [1, 2, 3, 4]);
  assert.ok(server.get('meta/dcounter-' + TODAY).next >= 5);
});

test('import adds the device\'s products to the shared item list, merged by name without caring about capitals', async () => {
  const server = createFakeServer();
  server.data.set('siteItems/sx', { name: 'SANDWICH', price: 0, active: true, sort: 10 });
  const A = cloud(server); await tick(10);
  const r = await A.store.importLegacy(legacyData()); await tick(10);
  assert.equal(r.products, 1);                                                          // Croquette is new, sandwich was already there
  assert.deepEqual(A.snap().products.map(p => [p.name, p.price]), [['SANDWICH', 75], ['Croquette', 100]]);   // the empty price was filled in
  assert.equal(A.snap().products.length, 2);
  const added = server.get('siteItems/bf-croquette');
  assert.deepEqual([added.name, added.price, added.active, 'everyday' in added], ['Croquette', 100, true, false]);
});


test('importing the same legacy data twice, or from two devices, does not duplicate orders', async () => {
  const server = createFakeServer(); const A = cloud(server), B = cloud(server); await tick();
  await A.store.importLegacy(legacyData()); await tick();
  const again = await A.store.importLegacy(legacyData()); await tick();
  await B.store.importLegacy(legacyData()); await tick();
  assert.deepEqual(again, { orders: 0, products: 0 });
  assert.equal(server.count('orders'), 2);
  assert.equal(server.count('siteItems'), 2);
});

test('cloud addOrder returns at once and shows the order even when transactions never finish', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  A.client.hangTransactions(true);
  const o = await Promise.race([A.store.addOrder({ name: 'x', items: [item()], notes: '' }), new Promise(r => setTimeout(() => r('hung'), 200))]);
  assert.notEqual(o, 'hung');
  await tick();
  assert.equal(A.snap().orders.length, 1);
});

test('an order numbered offline is renumbered after reconnect when another device took the same number', async () => {
  const server = createFakeServer(); const A = cloud(server), B = cloud(server); await tick();
  await A.store.addOrder({ name: 'first', items: [item()], notes: '' }); await tick(8);
  A.client.setOnline(false); await tick();
  const off = await A.store.addOrder({ name: 'offline', items: [item()], notes: '' });
  const on = await B.store.addOrder({ name: 'online', items: [item()], notes: '' }); await tick(8);
  assert.equal(off.num, on.num);                       // both picked the next number while A could not see B
  A.client.setOnline(true); await tick(12);
  const nums = A.snap().orders.map(o => o.num).sort();
  assert.deepEqual(nums, [1, 2, 3]);
  assert.ok(A.snap().orders.every(o => !o.provisional));
  assert.ok(server.get('meta/dcounter-' + TODAY).next >= 4);
});

test('cloud store status follows connectivity even when no document changes (needs metadata events)', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  await A.store.addOrder({ name: 'x', items: [item()], notes: '' }); await tick(8);
  assert.equal(A.snap().status, 'synced');
  A.client.setOnline(false); await tick();
  assert.equal(A.snap().status, 'offline');
  A.client.setOnline(true); await tick(8);
  assert.equal(A.snap().status, 'synced');
});

test('cloud store restart() listens again after a snapshot error', async () => {
  const server = createFakeServer(); const client = server.createClient(); const errs = [];
  const store = Store.createCloudStore({ fb: client.fb, db: client.db, now: () => FIXED, onError: e => errs.push(e.code) });
  const l = last(); store.subscribe(l.cb); await tick();
  client.failSnapshots({ code: 'resource-exhausted' });
  server.data.set('orders/z', { num: 1, status: 'new', created: FIXED, name: 'late', notes: '', items: [] }); server.notify(); await tick();
  assert.equal(l.get().orders.length, 0);              // listener is dead, board is stale
  store.restart(); await tick();
  assert.equal(l.get().orders.length, 1);
  assert.equal(errs.length, 5); assert.ok(errs.every(c => c === 'resource-exhausted'));
});

test('imported orders get readable ids built from the device id and creation time (no hash collisions)', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  await A.store.importLegacy(legacyData()); await tick();
  const ids = [...server.data.keys()].filter(k => k.startsWith('orders/')).sort();
  assert.deepEqual(ids, ['orders/legacy-10-' + (FIXED - 2000), 'orders/legacy-11-' + (FIXED - 1000)]);
});


// ---------- previous menu (history of every product ever added) ----------
const onMenu = (snap, name) => snap.products.some(p => p.name === name);
const inHistory = (snap, name) => snap.history.find(h => h.name === name);

test('historyId is stable, case-insensitive and safe for document ids', () => {
  assert.equal(Store.historyId('Chicken (3 nos)'), 'menu-chicken%20(3%20nos)');
  assert.equal(Store.historyId('CROQUETTE'), Store.historyId('croquette'));
  assert.ok(!Store.historyId('A/B').slice(5).includes('/'));
});

test('local store keeps every product in the previous menu with its latest price after it is removed', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const b = await s.upsertProduct({ name: 'Brownie', price: 60 });
  await s.setProductPrice(b.id, 70);
  await s.removeProduct(b.id);
  assert.equal(onMenu(l.get(), 'Brownie'), false);
  assert.equal(inHistory(l.get(), 'Brownie').price, 70);
  assert.ok(inHistory(l.get(), 'Croquette'), 'products already on the menu are in the list too');
});

test('local restoreProduct keeps the saved price and colour when the colour is free, else picks a unique one', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const b = await s.upsertProduct({ name: 'Brownie', price: 60 });
  await s.removeProduct(b.id);
  const back = await s.restoreProduct(inHistory(l.get(), 'Brownie').id);          // nothing took its colour meanwhile
  assert.equal(back.name, 'Brownie'); assert.equal(back.price, 60); assert.equal(back.c, b.c);
  await s.removeProduct(back.id);
  const cake = await s.upsertProduct({ name: 'Cake', price: 10 });                // takes the colour Brownie had
  assert.equal(cake.c, b.c);
  await s.restoreProduct(inHistory(l.get(), 'Brownie').id);
  assert.equal(new Set(l.get().products.map(p => p.c)).size, l.get().products.length);
  assert.equal(await s.restoreProduct(inHistory(l.get(), 'Brownie').id), null);   // already on the menu: nothing to do
});

test('local restoreAll restores only what is missing, and forgetHistory drops a removed entry', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  for (const p of [...l.get().products]) await s.removeProduct(p.id);
  assert.equal(l.get().products.length, 0);
  assert.equal(await s.restoreAll(), 2);
  assert.equal(l.get().products.length, 2);
  assert.equal(await s.restoreAll(), 0);
  const p = l.get().products[0];
  await s.removeProduct(p.id);
  await s.forgetHistory(inHistory(l.get(), p.name).id);
  assert.equal(inHistory(l.get(), p.name), undefined);
  await s.forgetHistory(inHistory(l.get(), l.get().products[0].name).id);   // on the menu: kept
  assert.ok(inHistory(l.get(), l.get().products[0].name));
});

test('local store builds the previous menu for products saved before this feature existed', () => {
  const s = mk({ 'biteflow.v1': JSON.stringify({ next: 1, orders: [], products: [{ id: 'p1', name: 'Old Item', price: 5, c: 2 }] }) });
  const l = last(); s.subscribe(l.cb);
  assert.deepEqual(l.get().history.map(h => [h.name, h.price, h.c]), [['Old Item', 5, 2]]);
});


// ---------- weekends ----------
const sat = (y, m, d, h = 12, min = 0) => new Date(y, m - 1, d, h, min).getTime();

test('weekKeyOf puts every day of Mon-Sun into the weekend that ends on Sunday', () => {
  assert.equal(Store.weekKeyOf(sat(2026, 11, 21)), WEEK);            // Saturday
  assert.equal(Store.weekKeyOf(sat(2026, 11, 22, 23, 30)), WEEK);    // Sunday night is still that Sunday
  assert.equal(Store.weekKeyOf(sat(2026, 11, 23, 0, 5)), NEXT);      // Monday just after midnight starts the next weekend
  assert.equal(Store.weekKeyOf(sat(2026, 11, 16)), WEEK);            // Monday of the same week
  assert.equal(Store.weekKeyOf(sat(2026, 12, 31)), '2027-01-03');    // crosses the year
});

test('addWeeks and weekLabel work on weekend keys', () => {
  assert.equal(Store.addWeeks(WEEK, -1), PREV);
  assert.equal(Store.addWeeks(WEEK, 1), NEXT);
  assert.equal(Store.addWeeks('2026-12-27', 1), '2027-01-03');
  assert.equal(Store.weekLabel(WEEK), 'Sun 22 Nov');
});

test('local store: the board shows one day, and numbers restart each day', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  assert.equal(l.get().day, TODAY); assert.equal(l.get().currentDay, TODAY); assert.equal(l.get().week, WEEK);
  const a = await s.addOrder({ name: 'A', items: [item()], notes: '' });
  const b = await s.addOrder({ name: 'B', items: [item()], notes: '' });
  assert.deepEqual([a.num, b.num], [1, 2]); assert.equal(a.forDate, TODAY); assert.equal(a.week, WEEK);
  s.setDay(TOMORROW);
  assert.equal(l.get().day, TOMORROW); assert.equal(l.get().orders.length, 0);
  const c = await s.addOrder({ name: 'C', items: [item()], notes: '' });                      // goes to the day on screen
  assert.equal(c.num, 1); assert.equal(c.forDate, TOMORROW);
  const d = await s.addOrder({ name: 'D', items: [item()], notes: '', forDate: TODAY });      // or the day it is told
  assert.equal(d.num, 3); assert.equal(d.forDate, TODAY);
  s.setDay(TODAY);
  assert.deepEqual(l.get().orders.map(o => o.name), ['A', 'B', 'D']);
  s.setDay('not a day'); assert.equal(l.get().day, TODAY);                                     // junk is ignored
});

test('local store: clear delivered only clears the day on screen', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const a = await s.addOrder({ name: 'A', items: [item()], notes: '' }); await s.setStatus(a.id, 'delivered');
  const b = await s.addOrder({ name: 'B', items: [item()], notes: '', forDate: TOMORROW }); await s.setStatus(b.id, 'delivered');
  await s.clearDelivered(); assert.equal(l.get().orders.length, 0);
  s.setDay(TOMORROW); assert.equal(l.get().orders.length, 1);
});

test('local store: every weekend has its own menu (the one the day on screen falls in), and the days list summarises orders and totals', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  await s.addOrder({ name: 'A', items: [item('Croquette', 2, 100)], notes: '' });
  s.setDay(NEXT);
  assert.deepEqual(l.get().products, []);                               // nothing on next weekend's menu yet
  await s.upsertProduct({ name: 'Brownie', price: 60 });
  assert.deepEqual(l.get().products.map(p => p.name), ['Brownie']);
  s.setDay(TODAY);
  assert.deepEqual(l.get().products.map(p => p.name).sort(), ['Croquette', 'Sandwich']);
  const d = Object.fromEntries(l.get().days.map(x => [x.key, x]));
  assert.deepEqual([d[TODAY].orders, d[TODAY].total], [1, 200]);
  assert.deepEqual(l.get().days.map(x => x.key), [TODAY]);               // days with orders, plus today and the day on screen
});

test('local store: copyPreviousMenu copies the latest earlier menu once, keeping price and colour', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const before = l.get().products.map(p => [p.name, p.price, p.c]).sort();
  s.setWeek(NEXT);
  assert.equal(l.get().prevMenu.week, WEEK);
  assert.equal(await s.copyPreviousMenu(), 2);
  assert.deepEqual(l.get().products.map(p => [p.name, p.price, p.c]).sort(), before);
  assert.equal(await s.copyPreviousMenu(), 0);
  assert.equal(l.get().products.every(p => p.week === NEXT), true);
});

test('local store: data saved before weekends are placed by order date, and the old menu becomes this weekend\'s menu', () => {
  const old = { next: 9, products: [{ id: 'p1', name: 'Old Item', price: 5, c: 2 }],
    orders: [{ id: 1, num: 3, status: 'delivered', created: sat(2026, 11, 10), name: 'Past', notes: '', items: [{ name: 'Old Item', qty: 1, price: 5 }] },
             { id: 2, num: 4, status: 'new', created: sat(2026, 11, 19), name: 'Now', notes: '', items: [{ name: 'Old Item', qty: 2, price: 5 }] }] };
  const s = mk({ 'biteflow.v1': JSON.stringify(old) }); const l = last(); s.subscribe(l.cb);
  s.setDay('2026-11-19');
  assert.deepEqual(l.get().orders.map(o => o.name), ['Now']);
  assert.deepEqual(l.get().products.map(p => p.name), ['Old Item']);
  s.setDay('2026-11-10');
  assert.deepEqual(l.get().orders.map(o => o.name), ['Past']);
  assert.equal(l.get().orders[0].num, 3);                                // old numbers are kept
});

test('local store: a product removed from this weekend stays in the previous menu and can be added to any weekend', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  const c = l.get().products.find(p => p.name === 'Croquette');
  await s.removeProduct(c.id);
  s.setWeek(NEXT);
  assert.ok(l.get().history.find(h => h.name === 'Croquette'));
  await s.restoreProduct(l.get().history.find(h => h.name === 'Croquette').id);
  assert.deepEqual(l.get().products.map(p => [p.name, p.week]), [['Croquette', NEXT]]);
});

test('cloud: order numbers restart for each day and each day has its own counter', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  await A.store.addOrder({ name: 'a1', items: [item()], notes: '' });
  await A.store.addOrder({ name: 'a2', items: [item()], notes: '' }); await tick(10);
  A.store.setDay(TOMORROW); await tick();
  const n1 = await A.store.addOrder({ name: 'n1', items: [item()], notes: '' }); await tick(10);
  assert.equal(n1.num, 1); assert.equal(n1.forDate, TOMORROW);
  assert.equal(server.get('meta/dcounter-' + TODAY).next, 3);
  assert.equal(server.get('meta/dcounter-' + TOMORROW).next, 2);
  A.store.setDay(TODAY); await tick();
  assert.deepEqual(A.snap().orders.map(o => o.num), [1, 2]);
  assert.deepEqual(A.snap().days.map(x => [x.key, x.orders]), [[TOMORROW, 1], [TODAY, 2]]);
});

test('cloud: two devices adding to the same day still get different numbers', async () => {
  const server = createFakeServer(); const A = cloud(server), B = cloud(server); await tick();
  await Promise.all([A.store.addOrder({ name: 'A', items: [item()], notes: '' }), B.store.addOrder({ name: 'B', items: [item()], notes: '' })]);
  await tick(12);
  assert.deepEqual(A.snap().orders.map(o => o.num), [1, 2]);
  assert.ok(A.snap().orders.every(o => !o.provisional && o.week === WEEK && o.forDate === TODAY));
});

test('cloud: orders without a day (saved before this feature) are placed by the date they were made and numbering continues that day', async () => {
  const server = createFakeServer();
  server.data.set('orders/o1', { num: 7, status: 'delivered', created: sat(2026, 11, 10), name: 'Past', notes: '', items: [] });
  server.data.set('orders/o2', { num: 8, status: 'new', created: sat(2026, 11, 19), name: 'Now', notes: '', items: [] });
  const A = cloud(server); await tick();
  A.store.setDay('2026-11-19'); await tick();
  assert.deepEqual(A.snap().orders.map(o => o.name), ['Now']);
  const o = await A.store.addOrder({ name: 'next', items: [item()], notes: '' }); await tick(10);
  assert.equal(A.snap().orders.find(x => x.name === 'next').num, 9);
  A.store.setDay('2026-11-10'); await tick();
  assert.deepEqual(A.snap().orders.map(x => x.num), [7]);
});

test('cloud: a number picked offline uses the highest number of that day', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  await A.store.addOrder({ name: '1', items: [item()], notes: '' }); await tick(10);
  A.store.setDay(TOMORROW); await tick();
  A.client.setOnline(false); await tick();
  const o = await A.store.addOrder({ name: 'offline next day', items: [item()], notes: '' });
  assert.equal(o.num, 1);                                                  // not 2: it belongs to the other day
});


// ---------- previous menu recovered from past orders ----------
const pastOrders = () => [
  { id: 'o1', num: 1, status: 'delivered', created: sat(2026, 11, 3), week: '2026-11-08', name: 'A', notes: '', items: [{ name: 'Puff', qty: 2, price: 50, c: 3 }, { name: 'Croquette', qty: 1, price: 90, c: 0 }] },
  { id: 'o2', num: 2, status: 'delivered', created: sat(2026, 11, 10), week: '2026-11-15', name: 'B', notes: '', items: [{ name: 'Puff', qty: 1, price: 60, c: 3 }, { name: 'Samosa', qty: 3, price: 90 }] },
  { id: 'o3', num: 3, status: 'delivered', created: sat(2026, 11, 11), week: '2026-11-15', name: 'C', notes: '', items: [{ name: 'puff', qty: 1, price: 0 }] }
];

test('historyFromOrders lists each product used in orders once, newest price and colour winning, skipping known ones', () => {
  const known = [{ id: Store.historyId('Croquette'), name: 'Croquette', price: 100, c: 0 }];
  const out = Store.historyFromOrders(pastOrders(), known);
  assert.deepEqual(out.map(e => e.name).sort(), ['Puff', 'Samosa']);
  const puff = out.find(e => e.name === 'Puff');
  assert.equal(puff.price, 60);                       // newest non-zero price
  assert.equal(puff.c, 3);
  const samosa = out.find(e => e.name === 'Samosa');
  assert.equal(samosa.price, 90);
  assert.ok(Number.isInteger(samosa.c) && samosa.c !== 0 && samosa.c !== 3, 'a free colour was chosen');
});

test('local store adds products from past orders to the previous menu once, and forgetting one sticks', async () => {
  const init = { 'biteflow.v1': JSON.stringify({ next: 4, products: [{ id: 'p1', name: 'Croquette', price: 100, c: 0, week: WEEK }], orders: pastOrders() }) };
  const storage = memStorage(init);
  const mkStore = () => Store.createLocalStore({ storage, seed: SEED, now: () => FIXED });
  let s = mkStore(); let l = last(); s.subscribe(l.cb);
  assert.deepEqual(l.get().history.map(h => h.name.toLowerCase()).sort(), ['croquette', 'puff', 'samosa']);
  assert.equal(l.get().products.length, 1);                                  // the menu itself is untouched
  const puff = l.get().history.find(h => h.name.toLowerCase() === 'puff');
  await s.forgetHistory(puff.id);
  s = mkStore(); l = last(); s.subscribe(l.cb);
  assert.deepEqual(l.get().history.map(h => h.name.toLowerCase()).sort(), ['croquette', 'samosa']);   // not brought back
});

// ---------- orders that arrive from the website ----------
const websiteOrder = (day, name, over = {}) => ({
  status: 'new', provisional: true, num: 0, source: 'website', created: FIXED, forDate: day, week: Store.weekKeyOf(new Date(day + 'T12:00:00').getTime()),
  name, phone: '9876543210', notes: 'Website order', items: [{ name: 'Sandwich', qty: 2, price: 60 }], ...over
});

test('a website order (number 0, provisional) gets the next number of its day when biteFlow is open', async () => {
  const server = createFakeServer();
  server.data.set('orders/o4', { num: 4, status: 'new', created: FIXED, forDate: TODAY, week: WEEK, name: 'Existing', notes: '', items: [] });
  server.data.set('meta/dcounter-' + TODAY, { next: 5 });
  server.data.set('orders/web-1', websiteOrder(TODAY, 'Priya'));
  server.data.set('orders/web-2', websiteOrder(TODAY, 'Ravi', { created: FIXED + 1000 }));
  server.data.set('orders/web-3', websiteOrder(TOMORROW, 'Next day'));
  const A = cloud(server); await tick(14);
  const byName = Object.fromEntries(A.snap().orders.map(o => [o.name, o]));
  assert.deepEqual([byName.Priya.num, byName.Ravi.num], [5, 6]);                       // in the order they were placed
  assert.ok(A.snap().orders.every(o => !o.provisional));
  assert.equal(byName.Priya.source, 'website'); assert.equal(byName.Priya.phone, '9876543210');   // the extra fields survive
  assert.equal(server.get('meta/dcounter-' + TODAY).next, 7);
  A.store.setDay(TOMORROW); await tick();
  assert.deepEqual(A.snap().orders.map(o => [o.name, o.num]), [['Next day', 1]]);   // another day counts on its own
});

test('a website order that arrives while biteFlow is open is numbered too, and the owner can change or delete it', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  server.data.set('orders/web-late', websiteOrder(TODAY, 'Late')); server.notify(); await tick(14);
  assert.equal(A.snap().orders[0].num, 1);
  await A.store.setStatus('web-late', 'ready'); await A.store.deleteOrder('web-late'); await tick();
  assert.equal(A.snap().orders.length, 0);
});

// ---------- the shared menu (siteItems + siteDays, the same data the website uses) ----------
const SITE_ITEMS = [
  { id: 'e2', name: 'Chicken Mayo Sandwich', price: 60, active: true, sort: 20 },
  { id: 'e1', name: 'Chicken Junglee Sandwich', price: 60, active: true, sort: 10 },
  { id: 's1', name: 'Chicken Croquette', price: 20, active: true, sort: 110 },
  { id: 's2', name: 'Custard Caramel', price: 50, active: true, sort: 130 },
  { id: 'old', name: 'Retired Roll', price: 40, active: false, sort: 5 }
];
const DAY = '2026-12-03';
const DAYS = { [DAY]: { published: true, cutoff: '09:00', items: [
  { id: 's1', name: 'Chicken Croquette', price: 25, soldOut: false },
  { id: 'e1', name: 'Chicken Junglee Sandwich', price: 60, soldOut: true }] } };

test('a day that is not posted offers every active item, so nothing blocks an order', () => {
  const m = Store.menuFor(SITE_ITEMS, DAYS, '2026-12-04');
  assert.equal(m.posted, false);
  assert.deepEqual(m.options.map(o => o.name), ['Chicken Junglee Sandwich', 'Chicken Mayo Sandwich', 'Chicken Croquette', 'Custard Caramel']);   // by item order, hidden items left out
  assert.ok(m.options.every(o => o.onMenu === true && o.soldOut === false));
  assert.deepEqual(m.options.map(o => o.price), [60, 60, 20, 50]);
});

test('a posted day lists its own items first with that day\'s prices, then the other active items as off the menu', () => {
  const m = Store.menuFor(SITE_ITEMS, DAYS, DAY);
  assert.equal(m.posted, true);
  assert.deepEqual(m.options.map(o => [o.name, o.price, o.onMenu, o.soldOut]), [
    ['Chicken Junglee Sandwich', 60, true, true], ['Chicken Croquette', 25, true, false],
    ['Chicken Mayo Sandwich', 60, false, false], ['Custard Caramel', 50, false, false]]);
});

test('an unpublished day counts as not posted', () => {
  const m = Store.menuFor(SITE_ITEMS, { [DAY]: { ...DAYS[DAY], published: false } }, DAY);
  assert.equal(m.posted, false);
  assert.equal(m.options.length, 4);
});

test('every item has its own colour, stable when items are hidden or added later', () => {
  const m1 = Store.menuFor(SITE_ITEMS, {}, DAY);
  const colours = Object.fromEntries(m1.options.map(o => [o.name, o.c]));
  assert.ok(Object.values(colours).every(Number.isInteger));
  assert.equal(new Set(Object.values(colours)).size, 4);
  const more = SITE_ITEMS.concat([{ id: 'x', name: 'Newest', price: 5, active: true, sort: 999 }]);
  const m2 = Store.menuFor(more, {}, DAY);
  for (const o of m2.options.filter(x => x.name !== 'Newest')) assert.equal(o.c, colours[o.name], o.name + ' keeps its colour');
  const hidden = SITE_ITEMS.map(i => (i.id === 'e1' ? { ...i, active: false } : i));
  for (const o of Store.menuFor(hidden, {}, DAY).options) assert.equal(o.c, colours[o.name], o.name + ' keeps its colour when another item is hidden');
});

test('cloud store shows the shared items as its products and keeps the days for the menu', async () => {
  const server = createFakeServer();
  SITE_ITEMS.forEach(i => { const { id, ...d } = i; server.data.set('siteItems/' + id, d); });
  server.data.set('siteDays/' + DAY, DAYS[DAY]);
  server.data.set('siteDays/best-sellers', { published: true, names: ['x'] });
  const A = cloud(server); await tick(10);
  assert.deepEqual(A.snap().products.map(p => p.name), ['Chicken Junglee Sandwich', 'Chicken Mayo Sandwich', 'Chicken Croquette', 'Custard Caramel']);
  assert.ok(A.snap().products.every(p => Number.isInteger(p.c) && p.id));
  assert.equal(A.snap().siteItems.length, 5);
  assert.deepEqual(Object.keys(A.snap().siteDays).sort(), ['2026-12-03', 'best-sellers']);
  assert.deepEqual(A.snap().history, []); assert.equal(A.snap().prevMenu, null);
});

test('an order made for a day belongs to that day and is numbered there', async () => {
  const server = createFakeServer(); const A = cloud(server); await tick();
  const o = await A.store.addOrder({ name: 'A', items: [item()], notes: '', forDate: '2026-12-10' });          // Thursday of a later week
  assert.equal(o.forDate, '2026-12-10'); assert.equal(o.week, '2026-12-13');
  await tick(10);
  assert.equal(A.snap().orders.length, 0);                                                                    // the board is still on today
  A.store.setDay('2026-12-10'); await tick();
  assert.deepEqual(A.snap().orders.map(x => [x.name, x.num, x.forDate]), [['A', 1, '2026-12-10']]);
  const same = await A.store.addOrder({ name: 'B', items: [item()], notes: '' });                              // no day given: the day on screen
  assert.equal(same.forDate, '2026-12-10'); assert.equal(same.num, 2);
});

test('day helpers', () => {
  assert.equal(Store.dayKeyOf(FIXED), TODAY);
  assert.equal(Store.addDays(TODAY, 1), TOMORROW); assert.equal(Store.addDays('2026-12-31', 1), '2027-01-01'); assert.equal(Store.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(Store.dayLabel(TODAY), 'Sat 21 Nov');
  assert.ok(Store.isDayKey('2026-11-21') && !Store.isDayKey('2026-1-21') && !Store.isDayKey(''));
});

test('products from biteFlow\'s own menus and previous menu are added to the shared items once', async () => {
  const server = createFakeServer();
  server.data.set('siteItems/e1', { name: 'Chicken Junglee Sandwich', price: 60, active: true, sort: 10 });
  server.data.set('products/p1', { name: 'chicken junglee sandwich', price: 61, c: 0, week: WEEK });         // already a shared item (same name, any capitals)
  server.data.set('products/p2', { name: 'Brownie Box', price: 250, c: 1, week: WEEK });
  server.data.set('products/p3', { name: 'Brownie Box', price: 260, c: 1, week: PREV });                    // the same product on another weekend
  server.data.set('meta/' + Store.historyId('Retired Roll'), { name: 'Retired Roll', price: 40, c: 2 });
  const A = cloud(server); await tick(14);
  const items = [...server.data].filter(([k]) => k.startsWith('siteItems/')).map(([k, v]) => [k.slice(10), v]);
  assert.equal(items.length, 3);
  const brownie = items.find(([, v]) => v.name === 'Brownie Box')[1];
  assert.deepEqual([brownie.price, brownie.active, 'everyday' in brownie], [250, true, false]);
  const roll = items.find(([, v]) => v.name === 'Retired Roll')[1];
  assert.deepEqual([roll.price, roll.active, 'everyday' in roll], [40, true, false]);
  assert.ok(brownie.sort > 10 && roll.sort > 10 && brownie.sort !== roll.sort);                             // listed after the existing items
  assert.ok(server.get('meta/shared-menu-v1'));
  const writes = server.log.filter(op => op.path.startsWith('siteItems/')).length;
  const B = cloud(server); await tick(14);                                                                    // another device: nothing more is written
  assert.equal(server.log.filter(op => op.path.startsWith('siteItems/')).length, writes);
  assert.equal(B.snap().products.length, 3);
});

test('the merge waits until the data is fully synced, so a partial copy cannot write half a list', async () => {
  const server = createFakeServer();
  server.data.set('products/p2', { name: 'Brownie Box', price: 250, c: 1, week: WEEK });
  const A = cloud(server, { online: false }); await tick(10);
  assert.equal(server.get('meta/shared-menu-v1'), undefined);
  A.client.setOnline(true); await tick(12);
  assert.ok(server.get('meta/shared-menu-v1'));
});

test('items that only exist inside past orders join the shared items too, with their newest price', async () => {
  const server = createFakeServer();
  server.data.set('orders/o1', { num: 1, status: 'delivered', created: FIXED - 3 * 86400000, week: WEEK, name: 'A', notes: '', items: [{ name: 'Orders Only', qty: 2, price: 30 }, { name: 'Brownie Box', qty: 1, price: 250 }] });
  server.data.set('orders/o2', { num: 2, status: 'delivered', created: FIXED - 1 * 86400000, week: WEEK, name: 'B', notes: '', items: [{ name: 'orders only', qty: 1, price: 35 }] });
  server.data.set('products/p2', { name: 'Brownie Box', price: 260, c: 1, week: WEEK });
  const A = cloud(server); await tick(14);
  assert.deepEqual(A.snap().products.map(p => [p.name, p.price]).sort(), [['Brownie Box', 260], ['orders only', 35]].sort());
  assert.equal(server.count('siteItems'), 2);                                              // Brownie Box once: it was on a menu, so the menu price wins
});

// ---------- the day's totals ----------
test('daySummary: sold = delivered orders, still to deliver = new + ready, plus a per-item breakdown', () => {
  const o = (status, items) => ({ id: Math.random(), status, items });
  const s = Store.daySummary([
    o('delivered', [{ name: 'Croquette', qty: 2, price: 100, c: 0 }, { name: 'Sandwich', qty: 1, price: 75, c: 1 }]),
    o('new', [{ name: 'Croquette', qty: 1, price: 100, c: 0 }]),
    o('ready', [{ name: 'Sandwich', qty: 2, price: 75, c: 1 }, { name: 'Free Sample', qty: 1, price: 0 }]),
    o('delivered', [{ name: 'croquette', qty: 3, price: 100 }])
  ]);
  assert.deepEqual([s.sold.orders, s.sold.total], [2, 575]);
  assert.deepEqual([s.pending.orders, s.pending.total], [2, 250]);
  assert.deepEqual([s.orders, s.total], [4, 825]);
  assert.deepEqual(s.items.map(i => [i.name, i.qty, i.total, i.sold]), [['Croquette', 6, 600, 500], ['Sandwich', 3, 225, 75], ['Free Sample', 1, 0, 0]]);   // grouped by name ignoring capitals, biggest first
  assert.equal(s.items[0].c, 0);
});
test('daySummary of an empty day is all zeros', () => {
  assert.deepEqual(Store.daySummary([]), { orders: 0, total: 0, sold: { orders: 0, total: 0 }, pending: { orders: 0, total: 0 }, items: [] });
});

// ---------- total items (for the Excel export): each item's name and how many were ordered ----------
test('itemQuantities adds up each item across orders, ignoring capitals, biggest first', () => {
  const o = (created, ...items) => ({ id: Math.random(), status: 'new', created, items: items.map(([name, qty]) => ({ name, qty, price: 10 })) });
  const q = Store.itemQuantities([
    o(3, ['chicken croquette', 3], ['Custard Caramel', 1]),
    o(1, ['Chicken Croquette', 2]),                         // the oldest order's spelling is the one kept
    o(2, ['Custard Caramel', 5], ['Brownie', 1])
  ]);
  assert.deepEqual(q, [{ name: 'Custard Caramel', qty: 6 }, { name: 'Chicken Croquette', qty: 5 }, { name: 'Brownie', qty: 1 }]);
  assert.deepEqual(Store.itemQuantities([]), []);
  assert.deepEqual(Store.itemQuantities([o(1, ['B', 2], ['A', 2])]).map(x => x.name), ['A', 'B']);                 // ties: by name
});
test('itemTotalsRows: a header, one row per item, and a total; names and quantities only', () => {
  assert.deepEqual(Store.itemTotalsRows([{ name: 'Custard Caramel', qty: 6, price: 50 }, { name: 'Brownie', qty: 1 }]), [['Item', 'Quantity'], ['Custard Caramel', 6], ['Brownie', 1], ['Total', 7]]);
  assert.deepEqual(Store.itemTotalsRows([]), [['Item', 'Quantity'], ['Total', 0]]);
});
test('the snapshot carries the item totals of every day, not just the day on screen', async () => {
  const s = mk(); const l = last(); s.subscribe(l.cb);
  await s.addOrder({ name: 'A', items: [item('Croquette', 2, 100)], notes: '' });
  await s.addOrder({ name: 'B', items: [item('Croquette', 1, 100), item('Sandwich', 4, 75)], notes: '', forDate: TOMORROW });
  assert.equal(l.get().orders.length, 1);                                                                          // the board shows one day
  assert.deepEqual(l.get().itemTotals, [{ name: 'Sandwich', qty: 4 }, { name: 'Croquette', qty: 3 }]);
});
test('csvText quotes text, leaves chosen number columns bare, starts with the Excel byte-order mark', () => {
  const csv = Store.csvText([['Day', 'Orders'], ['a "b"', 3]], [1]);
  assert.equal(csv, '﻿"Day","Orders"\r\n"a ""b""",3');
});

// ---------- the Menu tab writes through the store ----------
test('cloud store saves menus and products, and hands over every order for the best sellers', async () => {
  const server = createFakeServer(); const A = cloud(server), B = cloud(server); await tick();
  await A.store.saveItem('p1', { name: 'Brownie', price: 70, active: true, sort: 10 });
  await A.store.patchItem('p1', { price: 80 });
  await A.store.saveMenuDay(TOMORROW, { published: true, cutoff: '09:00', updatedAt: 1, items: [{ id: 'p1', name: 'Brownie', price: 80, soldOut: false }] });
  await tick();
  assert.equal(B.snap().products[0].price, 80);                                   // the other device sees both at once
  assert.equal(B.snap().siteDays[TOMORROW].published, true);
  await A.store.patchMenuDay(TOMORROW, { published: false }); await tick();
  assert.deepEqual([B.snap().siteDays[TOMORROW].published, B.snap().siteDays[TOMORROW].items.length], [false, 1]);
  await A.store.addOrder({ name: 'A', items: [item()], notes: '' });
  await A.store.addOrder({ name: 'B', items: [item()], notes: '', forDate: TOMORROW }); await tick(10);
  assert.deepEqual(A.store.allOrders().map(o => o.name).sort(), ['A', 'B']);      // not just the day on screen
});
