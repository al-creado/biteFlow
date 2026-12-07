// Owner page in a real browser: Firebase Auth and Firestore are faked. Run: NODE_PATH=$(npm root -g) node tests/e2e/owner.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { pickDate, pickTime } = require('../helpers/pick.js');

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
  await pickTime(p, '#cutoff', '10:30');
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
  await pickDate(p, '#copyDate', FRI); await p.click('#copyBtn');
  assert.match(await text(p, '#msg'), /Copied the picks from Friday, 4 Dec/);
  assert.equal(await p.locator('.pick.on').count(), 6);                                 // 4 every-day + croquette + brownie
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  assert.equal(await doc(p, 'siteDays/' + SAT), undefined);
  await p.click('#dPrev'); assert.equal(await text(p, '#dLabel'), 'Friday, 4 Dec');
  assert.equal(await text(p, '#status'), 'Live on the website');
  await pickDate(p, '#dPick', '2026-12-03');
  assert.equal(await text(p, '#dRel'), 'Today');

  // 7. manage items: rename, change every-day, hide and show again; published days keep what they were published with
  await pickDate(p, '#dPick', FRI);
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
  const link = await p.locator('a.linkbtn[target=_blank]').boundingBox(), out = await p.locator('#signOut').boundingBox(), prev = await p.locator('#dPrev').boundingBox();
  assert.ok(Math.abs(link.y - out.y) < 6, 'link and Sign out share a row');
  assert.ok(out.y + out.height <= prev.y, 'the account row is above the day navigation');
  assert.ok(link.height >= 44 && out.height >= 44, 'both are real buttons');
  assert.ok(link.height <= 56 && out.height <= 56, 'labels stay on one line: ' + link.height);
  assert.equal(await p.getAttribute('a.linkbtn[target=_blank]', 'href'), './'); assert.equal(await p.getAttribute('a.linkbtn[target=_blank]', 'target'), '_blank');
  assert.match(await p.getAttribute('a.linkbtn[target=_blank]', 'rel'), /noopener/);
  assert.match(await text(p, 'a.linkbtn[target=_blank]'), /View customer page/);
  for (const sel of ['#dPrev', '#dNext', '#publish']) { const bb = await p.locator(sel).boundingBox(); assert.ok(bb.height >= 44 && bb.width >= 44, sel + ' too small'); }
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/owner-phone.png', fullPage: true });
  await srv.close();
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  { const l2 = await p.locator('a.linkbtn[target=_blank]').boundingBox(), o2 = await p.locator('#signOut').boundingBox(), d2 = await p.locator('#dPrev').boundingBox(), c2 = await p.locator('#status').boundingBox();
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

  // 13. the date and time pickers: in the page's style, usable with mouse, touch and keyboard
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  assert.equal(await p.locator('input[type=date], input[type=time]').count(), 0);          // none of the browser's own boxes
  const dp = p.locator('.pk-date:not([hidden])'), tp = p.locator('.pk-time:not([hidden])');
  assert.equal(await text(p, '#dPick'), 'Fri, 4 Dec 2026');
  assert.equal(await p.getAttribute('#dPick', 'data-value'), '2026-12-04');
  assert.equal(await p.getAttribute('#dPick', 'aria-label'), 'Jump to a date: Fri, 4 Dec 2026');
  assert.equal(await p.getAttribute('#dPick', 'aria-expanded'), 'false');
  assert.equal(await text(p, '#cutoff'), '9:00 am'); assert.equal(await text(p, '#copyDate'), 'Fri, 27 Nov 2026');
  await p.click('#dPick');
  assert.equal(await p.getAttribute('#dPick', 'aria-expanded'), 'true');
  assert.equal(await dp.count(), 1);
  assert.equal(await dp.locator('.pk-title').textContent(), 'December 2026');
  assert.equal(await dp.locator('.pk-day').count(), 42);
  assert.deepEqual(await dp.locator('.pk-weekdays span').allTextContents(), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
  assert.equal(await dp.locator('.pk-day.sel').textContent(), '4');                          // the chosen day is marked
  assert.equal(await dp.locator('.pk-day.sel').getAttribute('aria-pressed'), 'true');
  assert.equal(await dp.locator('.pk-day[aria-current=date]').textContent(), '3');            // today is marked
  assert.equal(await dp.locator('.pk-day[data-date="2026-12-04"]').getAttribute('aria-label'), 'Friday, 4 December 2026');
  assert.equal(await dp.locator('.pk-day.out').first().getAttribute('data-date'), '2026-11-30');   // Monday-first grid starts on 30 Nov
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-04');   // focus is on the chosen day
  // months can be stepped and the focus stays on the arrow you pressed
  await dp.locator('[data-nav="1"]').click();
  assert.equal(await dp.locator('.pk-title').textContent(), 'January 2027');
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-nav')), '1');
  await dp.locator('[data-nav="-1"]').click(); await dp.locator('[data-nav="-1"]').click();
  assert.equal(await dp.locator('.pk-title').textContent(), 'November 2026');
  // choosing a day closes it, changes the plan, and puts the focus back on the button
  await dp.locator('[data-nav="1"]').click();
  await dp.locator('[data-date="2026-12-09"]').click();
  assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  assert.equal(await text(p, '#dPick'), 'Wed, 9 Dec 2026'); assert.equal(await text(p, '#dLabel'), 'Wednesday, 9 Dec');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'dPick');
  // the Today button
  await p.click('#dPick'); await dp.locator('.pk-today').click();
  assert.equal(await p.getAttribute('#dPick', 'data-value'), '2026-12-03'); assert.equal(await text(p, '#dRel'), 'Today');
  // keyboard: open with Enter, move with the arrows, page between months, choose with Enter, leave with Escape
  await p.focus('#dPick'); await p.keyboard.press('Enter');
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-03');
  await p.keyboard.press('ArrowRight'); assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-04');
  await p.keyboard.press('ArrowDown'); assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-11');
  await p.keyboard.press('ArrowUp'); await p.keyboard.press('ArrowLeft');
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-03');
  await p.keyboard.press('Home'); assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-11-30');   // start of that week
  await p.keyboard.press('End'); assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2026-12-06');
  await p.keyboard.press('PageDown');
  assert.equal(await dp.locator('.pk-title').textContent(), 'January 2027');
  assert.equal(await p.evaluate(() => document.activeElement.getAttribute('data-date')), '2027-01-06');
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');
  await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft');                     // crossing back into December changes the month
  assert.equal(await dp.locator('.pk-title').textContent(), 'December 2026');
  await p.keyboard.press('Enter');
  assert.equal(await p.getAttribute('#dPick', 'data-value'), '2026-12-30');
  assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  await p.keyboard.press('Enter'); await p.keyboard.press('Escape');                                                                  // Escape closes without choosing and keeps the focus
  assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  assert.equal(await p.getAttribute('#dPick', 'data-value'), '2026-12-30');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'dPick');
  // clicking outside closes it; clicking the button again closes it; only one pop-up is open at a time
  await p.click('#dPick'); await p.click('#dLabel'); assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  await p.click('#dPick'); await p.click('#dPick'); assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  await p.click('#dPick'); await p.click('#cutoff');
  assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 1); assert.equal(await tp.count(), 1);
  // time picker
  assert.equal(await tp.locator('[data-h="9"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await tp.locator('[data-m="0"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await tp.locator('[data-pm="0"]').getAttribute('aria-pressed'), 'true');
  assert.equal(await tp.locator('.pk-preview').textContent(), '9:00 am');
  await tp.locator('[data-h="2"]').click(); assert.equal(await text(p, '#cutoff'), '2:00 am');
  await tp.locator('[data-pm="1"]').click(); assert.equal(await p.getAttribute('#cutoff', 'data-value'), '14:00');
  await tp.locator('[data-m="45"]').click(); assert.equal(await text(p, '#cutoff'), '2:45 pm');
  assert.equal(await tp.locator('.pk-preview').textContent(), '2:45 pm');
  await tp.locator('[data-h="12"]').click(); await tp.locator('[data-pm="0"]').click(); assert.equal(await p.getAttribute('#cutoff', 'data-value'), '00:45');   // 12 am is midnight
  await tp.locator('[data-pm="1"]').click(); assert.equal(await p.getAttribute('#cutoff', 'data-value'), '12:45');                                           // 12 pm is noon
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  // every button in the pop-ups has readable text (dark on light 7:1; white on the deep pink at least 4.5:1)
  const lum = rgb => { const [r, g, bl] = rgb.match(/\d+/g).slice(0, 3).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const contrast = (x, y) => (Math.max(lum(x), lum(y)) + 0.05) / (Math.min(lum(x), lum(y)) + 0.05);
  for (const sel of ['.pk-done', '.pk-opt.sel', '.pk-opt:not(.sel)']) {
    const [bg, fg] = await tp.locator(sel).first().evaluate(el => { const c = getComputedStyle(el); return [c.backgroundColor, c.color]; });
    assert.ok(contrast(bg, fg) >= (sel === '.pk-opt:not(.sel)' ? 7 : 4.5), sel + ' text is readable (the deep pink buttons use white text, 4.8:1): ' + bg + ' / ' + fg + ' = ' + contrast(bg, fg).toFixed(1));
  }
  await tp.locator('.pk-done').click(); assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'cutoff');
  await p.click('#cutoff'); await p.keyboard.press('Escape'); assert.equal(await p.locator('.pk-pop:not([hidden])').count(), 0);
  assert.equal(await p.getAttribute('#cutoff', 'data-value'), '12:45');                       // Escape does not undo what was already chosen
  if (process.env.SHOT_DIR) { await p.click('#dPick'); await p.screenshot({ path: process.env.SHOT_DIR + '/picker-date.png' }); await p.keyboard.press('Escape'); await p.click('#cutoff'); await p.screenshot({ path: process.env.SHOT_DIR + '/picker-time.png' }); }
  await srv.close();
  // stripes behind the whole page, the content on one cream panel (the same look as the customer page)
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  const sty = (sel, prop) => p.locator(sel).first().evaluate((el, pr) => getComputedStyle(el).getPropertyValue(pr), prop);
  assert.match(await sty('body', 'background-image'), /repeating-linear-gradient/);
  assert.equal(await p.locator('.stripes').count(), 0);                                            // the old top and bottom bands are gone
  assert.equal(await sty('main.owner', 'background-color'), 'rgb(255, 252, 245)');                  // one cream panel holds everything
  assert.notEqual(await sty('main.owner', 'border-top-left-radius'), '0px');
  assert.equal(await sty('.hero', 'background-color'), 'rgb(255, 252, 245)');
  for (const sel of ['.daybar', '.side', '.manage', '#app .card']) assert.equal(await sty(sel, 'background-color'), 'rgb(255, 241, 247)', sel + ' is a light pink card on the panel');
  const nums = rgb => rgb.match(/\d+/g).slice(0, 3).map(Number);
  const lum3 = rgb => { const [r, g, bl] = nums(rgb).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const ratio3 = (x, y) => (Math.max(lum3(x), lum3(y)) + 0.05) / (Math.min(lum3(x), lum3(y)) + 0.05);
  for (const [sel, bgSel] of [['.side h2', '.side'], ['.side .fine', '.side'], ['.side .fl', '.side'], ['.pick .nm', '.pick'], ['.dtitle b', '.daybar'], ['.dtitle small', '.daybar'], ['.manage .fine', '.manage'], ['#summary', '.side'], ['.linkbtn', 'main.owner'], ['.card h2', '.card']]) {
    const fg = await sty(sel, 'color'), bg = await sty(bgSel, 'background-color');
    assert.ok(ratio3(fg, bg) >= 4.5, sel + ' is readable: ' + fg + ' on ' + bg + ' = ' + ratio3(fg, bg).toFixed(1));
  }
  const pan = await p.locator('main.owner').boundingBox();
  assert.ok(pan.x > 20 && pan.x + pan.width < 1200 - 20, 'stripes show on both sides of the panel');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 1200));
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/owner-B-desktop.png' });
  await srv.close();
  // the sign-in card sits straight on the stripes, so it is cream
  ({ p, srv } = await open({ width: 1200, signIn: false }));
  assert.equal(await sty('.gate-card', 'background-color'), 'rgb(255, 252, 245)');
  assert.equal(await p.locator('.stripes').count(), 0);
  await srv.close();
  // phone: a stripe margin on each side of the panel and nothing wider than the screen
  ({ p, srv } = await open({ width: 360 }));
  await ready(p);
  { const pp = await p.locator('main.owner').boundingBox(); assert.ok(pp.x >= 8 && pp.x + pp.width <= 352, 'stripes frame the panel on a phone: ' + JSON.stringify(pp)); }
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360));
  await srv.close();

  // 14. the other controls are in the page's style too: tick boxes, radio buttons, price boxes, the "Add a new item" arrow, scrollbars
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  const css = (sel, prop, pseudo) => p.locator(sel).first().evaluate((el, [pr, ps]) => getComputedStyle(el, ps || null).getPropertyValue(pr), [prop, pseudo]);
  assert.equal(await css('.pick [data-on]', 'appearance'), 'none');                             // not the browser's check box
  assert.equal(await css('.pick [data-on]', 'border-top-width'), '2px');
  assert.equal(await css('.pick [data-on]', 'border-top-left-radius'), '6px');
  assert.equal(await css('.pick [data-on]:not(:checked)', 'background-color'), 'rgb(255, 255, 255)');
  assert.equal(await css('.pick [data-on]:checked', 'background-color'), 'rgb(26, 26, 26)');
  assert.match(await css('.pick [data-on]:checked', 'background-image'), /url\("data:image\/svg\+xml/);   // the tick mark is drawn
  assert.equal(await css('.opts [data-sold]', 'appearance'), 'none');
  await p.click('#addBox summary');
  assert.equal(await css('#addForm [type=radio]', 'appearance'), 'none');
  assert.equal(await css('#addForm [type=radio]', 'border-top-left-radius'), '50%');
  assert.equal(await css('#addForm [type=radio]:checked', 'background-color'), 'rgb(255, 255, 255)');
  assert.match(await css('#addForm [type=radio]:checked', 'background-image'), /radial-gradient/);   // the dot
  assert.equal(await css('#addForm [type=radio]:not(:checked)', 'background-image'), 'none');
  for (const sel of ['[data-price]', '#aPrice', '[data-base]']) {                               // prices are plain boxes (no browser up/down arrows) with a number keypad on phones
    assert.equal(await p.locator(sel).first().getAttribute('type'), 'text', sel);
    assert.equal(await p.locator(sel).first().getAttribute('inputmode'), 'decimal', sel);
  }
  assert.equal(await css('#addBox summary', 'list-style-type'), 'none');                         // no browser triangle
  assert.notEqual(await css('#addBox summary', 'content', '::after'), 'none');                   // our own arrow instead
  await p.waitForTimeout(300);                                                                   // let the little turn-over animation finish
  assert.equal(await css('#addBox[open] summary', 'transform', '::after'), 'matrix(-1, 0, 0, -1, 0, 0)');   // which turns over when open
  assert.notEqual(await css('html', 'scrollbar-color'), 'auto');                                 // the scrollbars use the page colours
  await p.locator('#addForm [value=everyday]').check();                                          // the radio buttons still work
  assert.equal(await p.locator('#addForm [value=special]').isChecked(), false);
  await p.locator('.pick', { hasText: 'Chicken Croquette' }).locator('.chk').click();           // and a tap anywhere on the row ticks it
  assert.equal(await p.locator('.pick', { hasText: 'Chicken Croquette' }).locator('[data-on]').isChecked(), true);
  await p.keyboard.press('Tab');                                                                // a ring shows where the keyboard is
  await p.focus('.pick [data-on]'); await p.keyboard.press('Shift+Tab'); await p.keyboard.press('Tab');
  assert.match(await css('.pick [data-on]:focus-visible', 'outline-width'), /^3px$/);
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/owner-controls.png' });
  await srv.close();
  // 15. text boxes are checked as you type: prices, names, and a clear message when something is missing
  ({ p, srv } = await open({ width: 1200 }));
  await ready(p);
  await p.click('#addBox summary');
  const typed = async (sel, v) => { await p.fill(sel, ''); await p.locator(sel).pressSequentially(v); return p.inputValue(sel); };
  assert.equal(await typed('#aPrice', '12.345'), '12.34');                                       // two decimals at most
  assert.equal(await typed('#aPrice', '-5'), '5');                                                // no minus
  assert.equal(await typed('#aPrice', 'abc'), '');
  assert.equal(await typed('#aPrice', '123456789'), '12345');                                     // five whole digits at most
  assert.equal(await typed('#aPrice', '1e5'), '15');
  assert.equal(await typed('#aPrice', '1.2.3'), '1.23');
  await p.fill('#aPrice', '1,200'); assert.equal(await p.inputValue('#aPrice'), '1200');
  assert.equal(await typed('#aName', 'Brownie  Box'), 'Brownie Box');                             // double spaces collapse
  await p.fill('#aName', 'x'.repeat(100)); assert.equal((await p.inputValue('#aName')).length, 80);
  await p.fill('#aName', 'Brownie\u0007 Box'); assert.equal(await p.inputValue('#aName'), 'Brownie Box');
  // a missing name or price says so under the box, and nothing is added
  await p.fill('#aName', ''); await p.fill('#aPrice', ''); await p.click('#addForm [type=submit]');
  assert.equal(await text(p, '#addErr'), 'Please type a name.');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'aName');
  await p.fill('#aName', 'Plain Roll'); await p.click('#addForm [type=submit]');
  assert.equal(await text(p, '#addErr'), 'Please enter a price.');
  assert.equal(await p.getAttribute('#aPrice', 'aria-invalid'), 'true'); assert.equal(await p.locator('#aPrice.invalid').count(), 1);
  assert.equal(await p.evaluate(() => document.activeElement.id), 'aPrice');
  await p.locator('#aPrice').pressSequentially('0');
  assert.equal(await p.getAttribute('#aPrice', 'aria-invalid'), 'false');                         // the red goes away as soon as it is right
  assert.equal(await p.evaluate(() => window.__server.count('siteItems')), 7);                    // still only the poster items
  await p.click('#addForm [type=submit]');                                                        // a price of 0 is allowed
  assert.equal(await p.locator('.pick', { hasText: 'Plain Roll' }).count(), 1);
  assert.equal(await p.evaluate(() => [...window.__server.data].find(([k, v]) => v.name === 'Plain Roll')[1].price), 0);
  // the price for one day: cleaned too, and an empty box goes back to the usual price when you leave it
  const pr = p.locator('.pick', { hasText: 'Chicken Junglee Sandwich' }).locator('[data-price]');
  assert.equal(await typed('.pick:has-text("Chicken Junglee Sandwich") [data-price]', '150.999'), '150.99');
  await pr.fill(''); await pr.blur(); assert.equal(await pr.inputValue(), '60');
  await pr.fill('abc'); assert.equal(await pr.inputValue(), '');
  await pr.blur(); assert.equal(await pr.inputValue(), '60');
  assert.equal(await text(p, '#status'), 'Draft · not posted yet');
  // manage items: names and usual prices are cleaned and saved clean
  const base = p.locator('#manageList .mrow', { has: p.locator('input[value="Custard Caramel"]') }).locator('[data-base]');
  await base.fill('99999999'); assert.equal(await base.inputValue(), '99999'); await base.press('Tab');
  await p.waitForFunction(() => window.__server.get('siteItems/seed-custard-caramel').price === 99999);
  await base.fill(''); await base.press('Tab'); assert.equal(await base.inputValue(), '99999');         // empty: back to what it was
  const nm = p.locator('#manageList [data-name]').first();
  await nm.fill('y'.repeat(120)); assert.equal((await nm.inputValue()).length, 80);
  await nm.fill('Chicken Junglee Sandwich');
  await srv.close();

  // on a phone: big touch targets, and the pop-up always fits on the screen (even near the bottom of the page)
  ({ p, srv } = await open({ width: 360 }));
  await ready(p);
  await p.click('#dPick');
  for (const [sel, what] of [['.pk-date .pk-day', 'day'], ['.pk-date .pk-nav', 'month arrow'], ['.pk-date .pk-today', 'Today']]) {
    const bb = await p.locator(sel).first().boundingBox(); assert.ok(bb.height >= 44, what + ' is at least 44px tall: ' + bb.height);
  }
  let r = await p.locator('.pk-date:not([hidden])').boundingBox();
  assert.ok(r.x >= 0 && r.x + r.width <= 360 && r.y >= 0, 'date pop-up fits across the phone: ' + JSON.stringify(r));
  await p.keyboard.press('Escape');
  await p.locator('#copyDate').scrollIntoViewIfNeeded(); await p.click('#copyDate');
  r = await p.locator('.pk-date:not([hidden])').boundingBox();
  assert.ok(r.x >= 0 && r.x + r.width <= 360 && r.y >= 0 && r.y + r.height <= 900, 'the pop-up near the bottom still fits: ' + JSON.stringify(r));
  await p.keyboard.press('Escape');
  await p.locator('#cutoff').scrollIntoViewIfNeeded(); await p.click('#cutoff');
  for (const sel of ['.pk-time .pk-opt', '.pk-time .pk-done']) { const bb = await p.locator(sel).first().boundingBox(); assert.ok(bb.height >= 44, sel + ' is at least 44px tall'); }
  r = await p.locator('.pk-time:not([hidden])').boundingBox();
  assert.ok(r.x >= 0 && r.x + r.width <= 360 && r.y >= 0 && r.y + r.height <= 900, 'time pop-up fits: ' + JSON.stringify(r));
  await srv.close();

  // 15b. the way back to biteFlow sits in the top row next to the customer page link and Sign out, and fits a phone
  ({ p, srv } = await open({ width: 360 })); await ready(p);
  assert.equal(await p.getAttribute('#toBiteFlow', 'href'), '../index.html');
  assert.equal(await p.locator('#toBiteFlow svg').count(), 0); assert.equal(await text(p, '#toBiteFlow'), 'biteFlow');     // plain text, no arrow
  const bg = sel => p.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
  assert.equal(await bg('#publish'), 'rgb(199, 59, 133)');                                       // the same pink buttons as biteFlow
  assert.equal(await bg('#toBiteFlow'), 'rgb(255, 227, 239)'); assert.equal(await bg('#signOut'), 'rgb(255, 227, 239)');
  const row3 = await Promise.all(['#toBiteFlow', '.toolbar a[target=_blank]', '#signOut'].map(sel => p.locator(sel).boundingBox()));
  assert.ok(row3.every(r => r.height >= 44 && r.x >= 0 && r.x + r.width <= 360), 'the three buttons fit: ' + JSON.stringify(row3));
  assert.ok(row3[0].x + row3[0].width <= row3[1].x && row3[1].x + row3[1].width <= row3[2].x, 'side by side, no overlap');
  assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= 360), true);
  await srv.close();

  // 16. sales for the day on the page: sold (delivered), still to deliver, the whole day, and each item
  const ms = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
  const O = (status, items, over = {}) => ({ num: 1, status, created: ms(2026, 12, 3), name: 'x', notes: '', items, ...over });
  const SALES = [
    ['orders/a', O('delivered', [{ name: 'Chicken Croquette', qty: 2, price: 20 }, { name: 'Custard Caramel', qty: 1, price: 50 }], { forDate: FRI })],
    ['orders/b', O('new', [{ name: 'Chicken Croquette', qty: 1, price: 20 }], { forDate: FRI, source: 'website' })],
    ['orders/c', O('ready', [{ name: 'chicken croquette', qty: 3, price: 20 }], { created: ms(2026, 12, 4, 9) })],       // an older order with no day: counts on the day it was made
    ['orders/d', O('delivered', [{ name: 'Custard Caramel', qty: 4, price: 50 }], { forDate: SAT })],                      // another day: not counted
    ['orders/e', O('delivered', [{ name: 'Custard Caramel', qty: 9, price: 50 }], { forDate: FRI, created: ms(2026, 12, 4, 23) })]  // counted once, not twice
  ];
  ({ p, srv } = await open({ seed: SALES })); await ready(p);
  await p.waitForFunction(() => document.querySelector('#salesAllN').textContent !== '…');
  assert.equal(await text(p, '#dLabel'), 'Friday, 4 Dec');
  assert.equal(await text(p, '#salesSold'), '₹540');                  // 40 + 50 + 450 delivered
  assert.equal(await text(p, '#salesSoldN'), '2 delivered');
  assert.equal(await text(p, '#salesPend'), '₹80');                    // 20 new + 60 ready
  assert.equal(await text(p, '#salesPendN'), '2 orders');
  assert.equal(await text(p, '#salesAll'), '₹620'); assert.equal(await text(p, '#salesAllN'), '4 orders');
  await p.click('#salesDetails summary');
  assert.match(await text(p, '#salesItems'), /Custard Caramel.*10×.*₹500.*Chicken Croquette.*6×.*₹120/s);   // biggest first, capitals ignored
  await pickDate(p, '#dPick', SAT);                                    // another day: its own figures
  await p.waitForFunction(() => document.querySelector('#salesAllN').textContent === '1 order');
  assert.equal(await text(p, '#salesAll'), '₹200'); assert.equal(await text(p, '#salesSold'), '₹200');
  await pickDate(p, '#dPick', '2026-12-20');                           // a day with nothing
  await p.waitForFunction(() => document.querySelector('#salesAllN').textContent === '0 orders');
  assert.equal(await text(p, '#salesAll'), '₹0');
  assert.match(await text(p, '#salesItems'), /No orders yet/);
  await p.evaluate(() => { window.__server.data.set('orders/z', { num: 1, status: 'delivered', created: 1, forDate: '2026-12-20', name: 'late', notes: '', items: [{ name: 'Brownie', qty: 1, price: 70 }] }); });
  await p.click('#salesRefresh');                                      // pick up orders that came in since
  await p.waitForFunction(() => document.querySelector('#salesAll').textContent === '₹70');
  // totals per day for every day (including the late order added just above on the 20th), as counts of orders and items (no money, no customers)
  const [dl] = await Promise.all([p.waitForEvent('download'), p.click('#salesExport')]);
  assert.equal(dl.suggestedFilename(), 'amylicious-totals-2026-12-03.csv');
  const ocsv = fs.readFileSync(await dl.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
  assert.deepEqual(ocsv, ['"Day","Orders","Items sold","Items to deliver","Total items"', '"2026-12-04",4,12,4,16', '"2026-12-05",1,4,0,4', '"2026-12-20",1,1,0,1', '"Total",6,17,4,21']);
  assert.ok(!ocsv.join('').includes('₹'));
  await srv.close();
  // not allowed to read orders (or offline): a quiet message, the rest of the page still works
  ({ p, srv } = await open({ denyOrders: true })); await ready(p);
  await p.waitForFunction(() => !document.querySelector('#salesNote').hidden);
  assert.match(await text(p, '#salesNote'), /Could not load/);
  await p.click('#salesExport');                                       // the export needs the orders too
  await p.waitForFunction(() => /Could not export/.test(document.querySelector('#salesNote').textContent));
  assert.equal(await p.locator('#specialPicks .pick').count(), 3);
  await srv.close();

  assert.deepEqual(errs, []);
  await b.close();
  console.log('owner OK');
})().catch(e => { console.error(e); process.exit(1); });
