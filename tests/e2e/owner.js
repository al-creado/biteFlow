// Owner page in a real browser: Firebase Auth and Firestore are faked. Run: NODE_PATH=$(npm root -g) node tests/e2e/owner.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');

const fake = fs.readFileSync(path.resolve(__dirname, '../helpers/fake-fb.js'), 'utf8');
const STUB = `(function(){ const module={exports:{}}; ${fake}
  const server = module.exports.createFakeServer(); const client = server.createClient();
  window.__server = server; window.__client = client; let cb = null, user = null; window.__signOuts = 0;
  (window.__seed || []).forEach(([k, v]) => server.data.set(k, v));
  client.deny = (p, op) => (!!window.__notOwner && (p === 'siteDays' || p.startsWith('siteDays/')) && op === 'list') || (!!window.__denyOrders && p === 'orders' && op === 'list');
  window.FB = Object.assign({}, client.fb, {
    initializeApp: () => ({}), getAuth: () => ({}), getFirestore: () => client.db,
    onAuthStateChanged: (a, f) => { cb = f; setTimeout(() => f(user), 0); return () => {}; },
    signInWithEmailAndPassword: async (a, e, p) => { if (p !== 'good') { const x = new Error('bad'); x.code = 'auth/invalid-credential'; throw x; } user = { email: e }; cb(user); },
    signOut: async () => { window.__signOuts++; user = null; cb(null); },
    getDocs: async q => { if (window.__netDown) throw Object.assign(new Error('offline'), { code: 'unavailable' }); return client.fb.getDocs(q); }
  });
})();`;
const CONFIG = "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};";
const FRI = '2026-12-04', SAT = '2026-12-05';

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const open = async ({ width = 1200, seed = [], notOwner = false, netDown = false, signIn = true, denyOrders = false } = {}) => {
    const srv = await serve({ 'firebase-config.js': CONFIG, 'vendor/firebase.js': STUB });
    const ctx = await b.newContext({ viewport: { width, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(([s, n, d, o]) => { window.__seed = s; window.__notOwner = n; window.__netDown = d; window.__denyOrders = o; }, [seed, notOwner, netDown, denyOrders]);
    await p.clock.setFixedTime(new Date(2026, 11, 3, 10, 0));
    await p.goto(srv.url + 'order/owner.html');
    await p.waitForSelector('#loginForm', { state: 'visible' });
    if (signIn) { await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'good'); await p.click('#loginSubmit'); }
    return { p, srv };
  };
  const text = (p, s) => p.textContent(s);
  const ready = p => p.waitForSelector('#app:not([hidden])');
  const doc = (p, k) => p.evaluate(key => window.__server.get(key), k);
  const row = (p, name) => p.locator('.pick', { hasText: name });

  // 1. first sign-in: the poster menu is added to the item list, tomorrow is ready to plan
  let { p, srv } = await open();
  await ready(p);
  assert.equal(await p.evaluate(() => window.__server.count('siteItems')), 7);
  assert.equal(await text(p, '#dRel'), 'Tomorrow');
  assert.equal(await text(p, '#dLabel'), 'Friday, 4 Dec');
  assert.equal(await p.locator('#specialPicks .pick').count(), 3);
  assert.equal(await p.locator('#everydayPicks .pick').count(), 4);
  assert.equal(await p.locator('#everydayPicks [data-on]:checked').count(), 4);       // every-day items start ticked
  assert.equal(await p.locator('#specialPicks [data-on]:checked').count(), 0);
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  assert.equal(await text(p, '#summary'), '4 items on the menu.');
  assert.equal(await p.locator('#publish').textContent(), 'Publish');
  assert.equal(await p.locator('#unpublish').isVisible(), false);
  assert.equal(await p.locator('#specialPicks .opts').first().isVisible(), false);      // price and sold-out only show once ticked

  // 2. tick a special with its own price, mark one sold out, publish
  await row(p, 'Chicken Croquette').locator('[data-on]').check();
  await row(p, 'Chicken Croquette').locator('[data-price]').fill('25');
  await row(p, 'Chicken Mayo Sandwich').locator('[data-sold]').check();
  assert.equal(await text(p, '#summary'), '5 items on the menu (1 sold out).');
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  await p.click('#publish');
  await p.waitForFunction(() => document.querySelector('#status').textContent === 'Live on the website');
  assert.match(await text(p, '#msg'), /Published\. Customers can order for Friday, 4 Dec now\./);
  const day = await doc(p, 'siteDays/' + FRI);
  assert.equal(day.published, true); assert.equal(day.cutoff, '09:00'); assert.equal(typeof day.updatedAt, 'number');
  assert.deepEqual(day.items, [
    { id: 'seed-chicken-junglee-sandwich', name: 'Chicken Junglee Sandwich', price: 60, kind: 'everyday', soldOut: false },
    { id: 'seed-chicken-mayo-sandwich', name: 'Chicken Mayo Sandwich', price: 60, kind: 'everyday', soldOut: true },
    { id: 'seed-chicken-masala-salami-sandwich', name: 'Chicken Masala Salami Sandwich', price: 60, kind: 'everyday', soldOut: false },
    { id: 'seed-chicken-ham-n-cheese-sandwich', name: 'Chicken Ham n Cheese Sandwich', price: 100, kind: 'everyday', soldOut: false },
    { id: 'seed-chicken-croquette', name: 'Chicken Croquette', price: 25, kind: 'special', soldOut: false }]);
  assert.equal(await p.locator('#publish').isDisabled(), true);
  assert.equal(await p.locator('#unpublish').isVisible(), true);

  // 3. any later edit shows as an unpublished change, and publishing it updates the day
  await row(p, 'Chicken Croquette').locator('[data-price]').fill('30');
  assert.equal(await text(p, '#status'), 'Changes not published');
  assert.equal(await p.locator('#publish').textContent(), 'Publish changes');
  await row(p, 'Chicken Croquette').locator('[data-price]').fill('25');
  assert.equal(await text(p, '#status'), 'Live on the website');                       // put back: nothing to publish
  await p.fill('#cutoff', '10:30');
  assert.equal(await text(p, '#status'), 'Changes not published');
  await p.click('#publish');
  await p.waitForFunction(() => document.querySelector('#status').textContent === 'Live on the website');
  assert.equal((await doc(p, 'siteDays/' + FRI)).cutoff, '10:30');

  // 4. unpublish takes it off the website but keeps the picks
  await p.click('#unpublish');
  await p.waitForFunction(() => document.querySelector('#status').textContent === 'Draft · not posted yet');
  assert.equal((await doc(p, 'siteDays/' + FRI)).published, false);
  assert.equal((await doc(p, 'siteDays/' + FRI)).items.length, 5);
  assert.equal(await p.locator('#unpublish').isVisible(), false);
  await p.click('#publish');
  await p.waitForFunction(() => document.querySelector('#status').textContent === 'Live on the website');

  // 5. add a new item: it is saved, listed, and ticked for this day
  await p.click('#addBox summary');
  await p.fill('#aName', 'Brownie Box'); await p.fill('#aPrice', '250'); await p.click('#addForm [type=submit]');
  assert.equal(await row(p, 'Brownie Box').locator('[data-on]').isChecked(), true);
  assert.equal(await p.locator('#specialPicks .pick', { hasText: 'Brownie Box' }).count(), 1);
  const ids = await p.evaluate(() => [...window.__server.data].filter(([k, v]) => k.startsWith('siteItems/item-')).map(([, v]) => v));
  assert.deepEqual(ids.map(v => [v.name, v.price, v.everyday, v.active, v.sort]), [['Brownie Box', 250, false, true, 140]]);
  assert.equal(await text(p, '#status'), 'Changes not published');
  await p.fill('#aName', 'brownie box'); await p.fill('#aPrice', '10'); await p.click('#addForm [type=submit]');
  assert.equal(await text(p, '#addErr'), 'That item is already in the list.');
  await p.fill('#aName', ''); await p.click('#addForm [type=submit]');
  assert.equal(await text(p, '#addErr'), 'Please type a name.');
  await p.click('#publish'); await p.waitForFunction(() => document.querySelector('#status').textContent === 'Live on the website');

  // 6. another day starts fresh; copying fills the picks from a chosen day but does not publish
  await p.click('#dNext');
  assert.equal(await text(p, '#dLabel'), 'Saturday, 5 Dec');
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  assert.equal(await p.locator('.pick.on').count(), 4);
  await p.click('#copyLast');                                                           // 28 Nov: nothing saved there
  assert.match(await text(p, '#msg'), /There is no menu saved for Saturday, 28 Nov\./);
  await p.fill('#copyDate', FRI); await p.click('#copyBtn');
  assert.match(await text(p, '#msg'), /Copied the picks from Friday, 4 Dec/);
  assert.equal(await p.locator('.pick.on').count(), 6);                                 // 4 every-day + croquette + brownie
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  assert.equal(await doc(p, 'siteDays/' + SAT), undefined);
  await p.click('#dPrev'); assert.equal(await text(p, '#dLabel'), 'Friday, 4 Dec');
  assert.equal(await text(p, '#status'), 'Live on the website');
  await p.fill('#dPick', '2026-12-03');
  assert.equal(await text(p, '#dRel'), 'Today');

  // 7. manage items: rename, change every-day, hide and show again; published days keep what they were published with
  await p.fill('#dPick', FRI);
  await p.locator('#manageList .mrow', { hasText: '' }).filter({ has: p.locator('input[value="Chicken Croquette"]') }).locator('[data-name]').fill('Chicken Croquette (2 nos)');
  await p.locator('#manageList [data-name]').first().press('Tab');
  await p.waitForSelector('.pick:has-text("Chicken Croquette (2 nos)")');
  assert.equal((await doc(p, 'siteItems/seed-chicken-croquette')).name, 'Chicken Croquette (2 nos)');
  assert.equal((await doc(p, 'siteDays/' + FRI)).items.find(i => i.id === 'seed-chicken-croquette').name, 'Chicken Croquette');
  await p.locator('#manageList .mrow', { has: p.locator('input[value="Custard Caramel"]') }).locator('[data-every]').check();
  await p.waitForSelector('#everydayPicks .pick:has-text("Custard Caramel")');
  assert.equal((await doc(p, 'siteItems/seed-custard-caramel')).everyday, true);
  await p.locator('#manageList .mrow', { has: p.locator('input[value="Meat Loaf Sandwich"]') }).locator('[data-hide]').click();
  await p.waitForFunction(() => !document.querySelector('.pick .nm') || ![...document.querySelectorAll('.pick .nm')].some(n => n.textContent.includes('Meat Loaf')));
  assert.equal((await doc(p, 'siteItems/seed-meat-loaf-sandwich')).active, false);
  assert.equal(await p.locator('#hiddenList .mrow', { hasText: 'Meat Loaf Sandwich' }).count(), 1);
  await p.click('#hiddenList [data-show]');
  await p.waitForSelector('.pick:has-text("Meat Loaf Sandwich")');
  assert.equal((await doc(p, 'siteItems/seed-meat-loaf-sandwich')).active, true);
  await srv.close();

  // 8. an account that is not on the list is refused and signed out
  ({ p, srv } = await open({ notOwner: true }));
  await p.waitForFunction(() => /not allowed/.test(document.querySelector('#loginErr').textContent));
  assert.equal(await text(p, '#loginErr'), 'This account is not allowed to use Amylicious.');
  assert.equal(await p.evaluate(() => window.__signOuts), 1);
  assert.equal(await p.locator('#app').isVisible(), false);
  await srv.close();

  // 9. no connection while loading: a message and a Try again button, then it works
  ({ p, srv } = await open({ netDown: true }));
  await p.waitForSelector('#retry', { state: 'visible' });
  assert.match(await text(p, '#gateMsg'), /Could not load/);
  await p.evaluate(() => { window.__netDown = false; });
  await p.click('#retry'); await ready(p);
  assert.equal(await p.locator('#specialPicks .pick').count(), 3);
  // a refused write says so
  await p.evaluate(() => { window.__client.deny = (path, op) => op === 'write'; const f = window.FB.setDoc; window.FB.setDoc = () => Promise.reject(Object.assign(new Error('no'), { code: 'permission-denied' })); });
  await p.click('#publish');
  await p.waitForFunction(() => /not allowed/.test(document.querySelector('#msg').textContent));
  assert.equal(await p.locator('#msg.err-note').count(), 1);
  assert.equal(await p.locator('#publish').isDisabled(), false);                        // can try again
  await srv.close();

  // 10. a wrong password shows a clear message
  ({ p, srv } = await open({ signIn: false }));
  await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'nope'); await p.click('#loginSubmit');
  await p.waitForFunction(() => document.querySelector('#loginErr').textContent.length > 0);
  assert.equal(await text(p, '#loginErr'), 'Wrong email or password.');
  assert.equal(await p.locator('#googleBtn').count(), 0);                               // email and password only
  assert.equal(await p.locator('#orLine').count(), 0);
  await srv.close();

  // 11. phone: no sideways scrolling, tap targets are big enough
  ({ p, srv } = await open({ width: 360 }));
  await ready(p);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'no horizontal scroll');
  const box = await p.locator('.pick .chk').first().boundingBox();
  assert.ok(box.height >= 44, 'tick rows are at least 44px tall: ' + box.height);
  // the account row (customer page link + Sign out) sits above the day navigation, side by side, never wrapping below it
  const link = await p.locator('a.linkbtn').boundingBox(), out = await p.locator('#signOut').boundingBox(), prev = await p.locator('#dPrev').boundingBox();
  assert.ok(Math.abs(link.y - out.y) < 6, 'link and Sign out share a row');
  assert.ok(out.y + out.height <= prev.y, 'the account row is above the day navigation');
  assert.ok(link.height >= 44 && out.height >= 44, 'both are real buttons');
  assert.ok(link.height <= 56 && out.height <= 56, 'labels stay on one line: ' + link.height);
  assert.equal(await p.getAttribute('a.linkbtn', 'href'), './'); assert.equal(await p.getAttribute('a.linkbtn', 'target'), '_blank');
  assert.match(await p.getAttribute('a.linkbtn', 'rel'), /noopener/);
  assert.match(await text(p, 'a.linkbtn'), /View customer page/);
  for (const sel of ['#dPrev', '#dNext', '#publish']) { const bb = await p.locator(sel).boundingBox(); assert.ok(bb.height >= 44 && bb.width >= 44, sel + ' too small'); }
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/owner-phone.png', fullPage: true });
  await srv.close();
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  { const l2 = await p.locator('a.linkbtn').boundingBox(), o2 = await p.locator('#signOut').boundingBox(), d2 = await p.locator('#dPrev').boundingBox(), c2 = await p.locator('#status').boundingBox();
    assert.ok(Math.abs(l2.y - o2.y) < 6 && o2.y + o2.height <= d2.y, 'same layout on a wide screen');
    assert.ok(Math.abs(c2.y - d2.y) < 40, 'the day navigation stays on one row'); }
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/owner-desktop.png' });
  await srv.close();

  // 12. best sellers: worked out from recent orders, published as names only, tagged in the picker, rewritten only when it changes
  const D = 24 * 3600 * 1000, T0 = new Date(2026, 11, 3, 10, 0).getTime();
  const o = (back, ...items) => ({ status: 'delivered', created: T0 - back * D, week: '2026-12-06', name: 'x', notes: '', phone: '9876543210', items: items.map(([name, qty]) => ({ name, qty, price: 10 })) });
  const ORDERS = [
    ['orders/a', o(1, ['Chicken Mayo Sandwich', 4], ['Custard Caramel', 2])],
    ['orders/b', o(2, ['Chicken Mayo Sandwich', 3], ['Chicken Croquette', 6])],
    ['orders/c', o(3, ['Chicken Junglee Sandwich', 5], ['Meat Loaf Sandwich', 1])],
    ['orders/d', o(4, ['Chicken Ham n Cheese Sandwich', 4])],
    ['orders/e', o(90, ['Old Favourite', 99])]
  ];
  ({ p, srv } = await open({ seed: ORDERS }));
  await ready(p);
  await p.waitForFunction(() => window.__server.get('siteDays/best-sellers'));
  const best = await doc(p, 'siteDays/best-sellers');
  assert.deepEqual(Object.keys(best).sort(), ['kind', 'names', 'published', 'updatedAt', 'windowDays']);   // names only, no sales figures
  assert.deepEqual([best.published, best.kind, best.windowDays, typeof best.updatedAt], [true, 'bestSellers', 60, 'number']);
  assert.deepEqual(best.names, ['Chicken Mayo Sandwich', 'Chicken Croquette', 'Chicken Junglee Sandwich']);
  assert.equal(await p.locator('.pick .best').count(), 3);
  assert.equal(await p.locator('.pick', { hasText: 'Chicken Croquette' }).locator('.best').textContent(), 'Best seller');
  assert.equal(await p.locator('.pick', { hasText: 'Custard Caramel' }).locator('.best').count(), 0);
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');                       // the list is not a menu day
  assert.equal(await p.locator('#dRel').textContent(), 'Tomorrow');
  await srv.close();
  // already up to date: nothing is rewritten; out of date: it is
  const same = ['siteDays/best-sellers', { published: true, kind: 'bestSellers', names: ['chicken croquette', 'Chicken Mayo Sandwich', 'CHICKEN JUNGLEE SANDWICH'], windowDays: 60, updatedAt: 1 }];
  ({ p, srv } = await open({ seed: ORDERS.concat([same]) }));
  await ready(p); await p.waitForSelector('.pick .best');
  assert.equal(await p.evaluate(() => window.__server.log.filter(x => x.path === 'siteDays/best-sellers').length), 0);
  assert.equal((await doc(p, 'siteDays/best-sellers')).updatedAt, 1);
  await srv.close();
  const stale = ['siteDays/best-sellers', { published: true, kind: 'bestSellers', names: ['Custard Caramel'], windowDays: 60, updatedAt: 1 }];
  ({ p, srv } = await open({ seed: ORDERS.concat([stale]) }));
  await ready(p);
  await p.waitForFunction(() => window.__server.get('siteDays/best-sellers').names.length === 3);
  assert.equal(await p.locator('.pick', { hasText: 'Custard Caramel' }).locator('.best').count(), 0);
  await srv.close();
  // too few sales: no best sellers at all. Orders that cannot be read: the page still works and keeps the old list.
  ({ p, srv } = await open({ seed: [['orders/a', o(1, ['Chicken Mayo Sandwich', 2])]] }));
  await ready(p); await p.waitForFunction(() => window.__server.get('siteDays/best-sellers'));
  assert.deepEqual((await doc(p, 'siteDays/best-sellers')).names, []);
  assert.equal(await p.locator('.pick .best').count(), 0);
  await srv.close();
  ({ p, srv } = await open({ denyOrders: true, seed: [['siteDays/best-sellers', { published: true, kind: 'bestSellers', names: ['Chicken Croquette'], updatedAt: 1 }]] }));
  await ready(p); await p.waitForSelector('.pick .best');
  assert.equal(await p.locator('.pick .best').count(), 1);                              // the saved list is still shown
  assert.equal(await p.evaluate(() => window.__server.log.filter(x => x.path === 'siteDays/best-sellers').length), 0);
  await srv.close();

  assert.deepEqual(errs, []);
  await b.close();
  console.log('owner OK');
})().catch(e => { console.error(e); process.exit(1); });
