// Run with the Firestore emulator listening (default 127.0.0.1:8080):
//   cd tests/rules && npm install && node --test rules.test.js
const test = require('node:test');
const fs = require('node:fs');
const net = require('node:net');
const path = require('node:path');
const { initializeTestEnvironment, assertFails, assertSucceeds } = require('@firebase/rules-unit-testing');
const { doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs } = require('firebase/firestore');

const HOST = '127.0.0.1', PORT = Number(process.env.FIRESTORE_EMULATOR_PORT || 8080);
const OWNER = 'owner@example.com';
let env;

const waitForEmulator = async () => {
  for (let i = 0; i < 60; i++) {
    const ok = await new Promise(r => { const s = net.connect(PORT, HOST); s.on('connect', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
    if (ok) return;
    await new Promise(r => setTimeout(r, 500));
  }
  throw new Error('Firestore emulator not reachable on ' + HOST + ':' + PORT);
};

test.before(async () => {
  await waitForEmulator();
  const rules = fs.readFileSync(path.resolve(__dirname, '../../firestore.rules'), 'utf8').replaceAll('OWNER_EMAIL', OWNER);
  env = await initializeTestEnvironment({ projectId: 'amylicious-rules', firestore: { rules, host: HOST, port: PORT } });
});
test.after(async () => { if (env) await env.cleanup(); });

const owner = () => env.authenticatedContext('u1', { email: OWNER }).firestore();
const other = () => env.authenticatedContext('u2', { email: 'other@example.com' }).firestore();
const anon = () => env.unauthenticatedContext().firestore();

for (const col of ['orders', 'products', 'meta']) {
  test(`signed-out visitors cannot read or write ${col}`, async () => {
    await assertFails(getDoc(doc(anon(), col, 'x')));
    await assertFails(setDoc(doc(anon(), col, 'x'), { a: 1 }));
    await assertFails(getDocs(collection(anon(), col)));
  });
  test(`a signed-in account that is not on the list cannot read or write ${col}`, async () => {
    await assertFails(getDoc(doc(other(), col, 'x')));
    await assertFails(setDoc(doc(other(), col, 'x'), { a: 1 }));
    await assertFails(getDocs(collection(other(), col)));
  });
  test(`the listed owner can read and write ${col}`, async () => {
    await assertSucceeds(setDoc(doc(owner(), col, 'x'), { a: 1 }));
    await assertSucceeds(getDoc(doc(owner(), col, 'x')));
    await assertSucceeds(getDocs(collection(owner(), col)));
  });
}

test('even the owner cannot use any other collection', async () => {
  await assertFails(setDoc(doc(owner(), 'secrets', 'x'), { a: 1 }));
  await assertFails(getDoc(doc(owner(), 'secrets', 'x')));
});


// ---------- website orders and the public menu ----------
const validOrder = (over = {}) => ({
  status: 'new', provisional: true, num: 0, source: 'website', created: Date.now(), forDate: '2026-12-03', week: '2026-12-06',
  name: 'Priya', phone: '9876543210', notes: 'Website order for Thu 3 Dec · 98765 43210',
  items: [{ name: 'Chicken Mayo Sandwich', qty: 2, price: 60 }], ...over
});
let orderSeq = 0;
const newId = () => 'web-test-' + (++orderSeq);

test('a website visitor can add one well-formed order', async () => {
  await assertSucceeds(setDoc(doc(anon(), 'orders', newId()), validOrder()));
  const noNotes = validOrder(); delete noNotes.notes;
  await assertSucceeds(setDoc(doc(anon(), 'orders', newId()), noNotes));
  // the website no longer asks for a name or phone: an order without them is fine (and so is one from an older cached page that has them)
  const anonymous = validOrder({ notes: 'Website order for Thu 3 Dec' }); delete anonymous.name; delete anonymous.phone;
  await assertSucceeds(setDoc(doc(anon(), 'orders', newId()), anonymous));
});

test('a website visitor cannot add an order that is not exactly the expected shape', async () => {
  const bad = {
    'extra field': validOrder({ extra: 1 }),
    'status ready': validOrder({ status: 'ready' }),
    'status delivered': validOrder({ status: 'delivered' }),
    'a real number': validOrder({ num: 5 }),
    'not provisional': validOrder({ provisional: false }),
    'another source': validOrder({ source: 'app' }),
    'empty name': validOrder({ name: '' }),
    'name too long': validOrder({ name: 'x'.repeat(61) }),
    'bad phone': validOrder({ phone: '12345' }),
    'phone with letters': validOrder({ phone: '98765abcde' }),
    'no items': validOrder({ items: [] }),
    'too many items': validOrder({ items: Array.from({ length: 21 }, () => ({ name: 'x', qty: 1, price: 1 })) }),
    'items not a list': validOrder({ items: 'lots' }),
    'created an hour ago': validOrder({ created: Date.now() - 3600000 }),
    'created in an hour': validOrder({ created: Date.now() + 3600000 }),
    'created as text': validOrder({ created: String(Date.now()) }),
    'bad forDate': validOrder({ forDate: 'Thursday' }),
    'bad week': validOrder({ week: '06/12/2026' }),
    'notes too long': validOrder({ notes: 'x'.repeat(301) }),
    'notes not text': validOrder({ notes: 5 })
  };
  for (const [why, data] of Object.entries(bad)) {
    await assertFails(setDoc(doc(anon(), 'orders', newId()), data), why);
  }
  for (const key of ['status', 'provisional', 'num', 'source', 'created', 'forDate', 'week', 'items']) {
    const d = validOrder(); delete d[key];
    await assertFails(setDoc(doc(anon(), 'orders', newId()), d), 'missing ' + key);
  }
});

test('a website visitor can never read, change or delete orders, not even the one they just added', async () => {
  const id = newId();
  await assertSucceeds(setDoc(doc(anon(), 'orders', id), validOrder()));
  await assertFails(getDoc(doc(anon(), 'orders', id)));
  await assertFails(getDocs(collection(anon(), 'orders')));
  await assertFails(updateDoc(doc(anon(), 'orders', id), { status: 'delivered' }));
  await assertFails(setDoc(doc(anon(), 'orders', id), validOrder({ name: 'Someone else' })));   // a retry cannot overwrite it either
  await assertFails(deleteDoc(doc(anon(), 'orders', id)));
});

test('a signed-in account that is not on the list gets no extra rights on orders', async () => {
  await assertFails(getDoc(doc(other(), 'orders', 'x')));
  await assertFails(updateDoc(doc(other(), 'orders', 'x'), { status: 'delivered' }));
  await assertFails(deleteDoc(doc(other(), 'orders', 'x')));
});

test('the owner can still add, change and delete orders', async () => {
  const id = newId();
  await assertSucceeds(setDoc(doc(owner(), 'orders', id), { num: 3, status: 'new', week: '2026-12-06', name: 'A', items: [] }));
  await assertSucceeds(updateDoc(doc(owner(), 'orders', id), { status: 'ready' }));
  await assertSucceeds(deleteDoc(doc(owner(), 'orders', id)));
});

test('siteItems: anyone can read, only the owner can write', async () => {
  await env.withSecurityRulesDisabled(async ctx => { await setDoc(doc(ctx.firestore(), 'siteItems', 'i1'), { name: 'Chicken Croquette', price: 20, everyday: false, active: true, sort: 10 }); });
  await assertSucceeds(getDoc(doc(anon(), 'siteItems', 'i1')));
  await assertSucceeds(getDocs(collection(anon(), 'siteItems')));
  await assertFails(setDoc(doc(anon(), 'siteItems', 'i2'), { name: 'x', price: 1 }));
  await assertFails(updateDoc(doc(anon(), 'siteItems', 'i1'), { price: 1 }));
  await assertFails(deleteDoc(doc(anon(), 'siteItems', 'i1')));
  await assertFails(setDoc(doc(other(), 'siteItems', 'i2'), { name: 'x', price: 1 }));
  await assertSucceeds(setDoc(doc(owner(), 'siteItems', 'i2'), { name: 'Custard Caramel', price: 50, everyday: false, active: true, sort: 30 }));
  await assertSucceeds(updateDoc(doc(owner(), 'siteItems', 'i2'), { price: 55 }));
});

test('siteDays: a published day can be fetched by anyone, an unpublished or missing one cannot, nobody but the owner can list or write', async () => {
  await env.withSecurityRulesDisabled(async ctx => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'siteDays', '2026-12-03'), { published: true, cutoff: '09:00', items: [], updatedAt: 1 });
    await setDoc(doc(db, 'siteDays', '2026-12-04'), { published: false, cutoff: '09:00', items: [], updatedAt: 1 });
  });
  await assertSucceeds(getDoc(doc(anon(), 'siteDays', '2026-12-03')));
  await assertFails(getDoc(doc(anon(), 'siteDays', '2026-12-04')));            // unpublished
  await assertFails(getDoc(doc(anon(), 'siteDays', '2026-12-05')));            // does not exist
  await assertFails(getDocs(collection(anon(), 'siteDays')));                  // no listing
  await assertFails(setDoc(doc(anon(), 'siteDays', '2026-12-05'), { published: true, items: [] }));
  await assertFails(updateDoc(doc(anon(), 'siteDays', '2026-12-03'), { published: false }));
  await assertFails(deleteDoc(doc(anon(), 'siteDays', '2026-12-03')));
  await assertFails(getDoc(doc(other(), 'siteDays', '2026-12-04')));
  await assertFails(getDocs(collection(other(), 'siteDays')));
  await assertSucceeds(getDoc(doc(owner(), 'siteDays', '2026-12-04')));       // the owner sees drafts
  await assertSucceeds(getDocs(collection(owner(), 'siteDays')));
  await assertSucceeds(setDoc(doc(owner(), 'siteDays', '2026-12-05'), { published: true, cutoff: '09:00', items: [], updatedAt: 2 }));
  await assertSucceeds(updateDoc(doc(owner(), 'siteDays', '2026-12-05'), { published: false }));
});
