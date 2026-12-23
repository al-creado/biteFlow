// The Menu tab of biteFlow (signed in): one app, one day bar, products that are on a day's menu or not.
// Run: NODE_PATH=$(npm root -g) node tests/e2e/menu.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { pickDate, pickTime } = require('../helpers/pick.js');

const fake = fs.readFileSync(path.resolve(__dirname, '../helpers/fake-fb.js'), 'utf8');
const STUB = `(function(){ const module={exports:{}}; ${fake}
  const server = module.exports.createFakeServer(); const client = server.createClient();
  window.__server = server; window.__client = client; let cb = null, user = null;
  (window.__seed || []).forEach(([k, v]) => server.data.set(k, v));
  const guard = f => (ref, d) => (window.__refuse && ref.path.startsWith('site') ? Promise.reject(Object.assign(new Error('no'), { code: 'permission-denied' })) : f(ref, d));
  window.FB = Object.assign({}, client.fb, {
    setDoc: guard(client.fb.setDoc), updateDoc: guard(client.fb.updateDoc),
    initializeApp: () => ({}), getAuth: () => ({}),
    onAuthStateChanged: (a, f) => { cb = f; setTimeout(() => f(user), 0); return () => {}; },
    signInWithEmailAndPassword: async (a, e) => { user = { email: e }; cb(user); },
    signOut: async () => { user = null; cb(null); },
    initializeFirestore: () => client.db, getFirestore: () => client.db,
    persistentLocalCache: () => ({}), persistentMultipleTabManager: () => ({}), sendPasswordResetEmail: async () => {}
  });
})();`;
const CONFIG = "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};";
const THU = '2026-12-03', FRI = '2026-12-04', SAT = '2026-12-05';
const SEED = [
  ['siteItems/ju', { name: 'Chicken Junglee Sandwich', price: 60, everyday: true, active: true, sort: 10 }],     // "everyday" is left over from earlier versions
  ['siteItems/ma', { name: 'Chicken Mayo Sandwich', price: 60, everyday: true, active: true, sort: 20 }],
  ['siteItems/cr', { name: 'Chicken Croquette', price: 20, everyday: false, active: true, sort: 110 }],
  ['siteItems/old', { name: 'Retired Roll', price: 40, everyday: true, active: false, sort: 5 }],
  ['siteDays/' + THU, { published: true, cutoff: '10:30', updatedAt: 1, items: [
    { id: 'ju', name: 'Chicken Junglee Sandwich', price: 65, kind: 'everyday', soldOut: false },
    { id: 'cr', name: 'Chicken Croquette', price: 20, kind: 'special', soldOut: true }] }],
  ['orders/o1', { num: 1, status: 'new', created: new Date(2026, 11, 3, 9).getTime(), forDate: THU, week: '2026-12-06', name: 'Anna', notes: '', items: [{ name: 'Chicken Junglee Sandwich', qty: 6, price: 65 }] }],
  ['meta/shared-menu-v1', { done: true }]
];

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const open = async ({ seed = SEED, width = 1200, at = '' } = {}) => {
    const srv = await serve({ 'firebase-config.js': CONFIG, 'vendor/firebase.js': STUB });
    const ctx = await b.newContext({ viewport: { width, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(s => { window.__seed = s; }, seed);
    await p.clock.setFixedTime(new Date(2026, 11, 3, 10, 0));
    await p.goto(srv.url + at);
    await p.waitForSelector('#loginForm', { state: 'visible' });
    await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'x'); await p.click('#loginSubmit');
    await p.waitForSelector('#login', { state: 'hidden' });
    await p.waitForFunction(() => document.querySelector('#syncPill .pill-t').textContent === 'Synced');
    return { p, srv };
  };
  const text = (p, s) => p.textContent(s);
  const doc = (p, k) => p.evaluate(key => window.__server.get(key), k);
  const row = (p, name) => p.locator('#menuList .mp', { hasText: name });
  const ticked = p => p.locator('#menuList .mp.on .mp-nm').evaluateAll(els => els.map(e => e.firstChild.textContent.trim()));
  const said = (p, re) => p.waitForFunction(src => new RegExp(src).test(document.querySelector('#menuMsg').textContent), re.source);
  const shot = async (p, name) => { if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/' + name + '.png', fullPage: true }); };

  // 1. two tabs over the same day; the page never changes, and nothing says daily, special or every day
  let { p, srv } = await open();
  const url = p.url();
  assert.equal(await p.locator('#tabs').isVisible(), true); assert.equal(await p.locator('#prodBtn').isVisible(), false);
  assert.equal(await p.locator('main .card').count(), 1); assert.equal(await p.locator('#menuView').isVisible(), false);
  assert.equal(await text(p, '#wkChip'), 'Menu is live');                                      // a day posted by an earlier version still counts as unchanged
  await shot(p, 'orders-tab');
  await p.click('#tabMenu');
  assert.equal(await p.locator('#menuView').isVisible(), true);
  for (const s of ['main', '#daySum']) assert.equal(await p.locator(s).isVisible(), false);
  assert.equal(await p.getAttribute('#tabMenu', 'aria-selected'), 'true');
  assert.equal(p.url(), url + '#menu');
  assert.equal(await text(p, '#menuDay'), 'Thursday, 3 Dec');
  const words = await p.evaluate(() => document.body.innerText + [...document.querySelectorAll('[aria-label],[title],[placeholder]')].map(e => [e.ariaLabel, e.title, e.placeholder].join(' ')).join(' '));
  assert.ok(!/daily|special|every[ -]?day/i.test(words), 'found: ' + (words.match(/.{0,30}(daily|special|every[ -]?day).{0,30}/i) || [''])[0]);

  // 2. one list of products: on the menu or not
  assert.deepEqual(await p.locator('#menuList .mp-nm').evaluateAll(els => els.map(e => e.firstChild.textContent.trim())), ['Chicken Junglee Sandwich', 'Chicken Mayo Sandwich', 'Chicken Croquette']);
  assert.deepEqual(await ticked(p), ['Chicken Junglee Sandwich', 'Chicken Croquette']);
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '65');            // that day's price
  assert.equal(await row(p, 'Croquette').locator('[data-sold]').isChecked(), true);
  assert.equal(await text(p, '#menuCount'), '2 products on the menu (1 sold out).');
  assert.equal(await text(p, '#publish'), 'Published'); assert.equal(await p.locator('#publish').isDisabled(), true);
  assert.equal(await row(p, 'Junglee').locator('.best').count(), 1);                           // six ordered: worked out and posted when biteFlow opened
  assert.deepEqual((await doc(p, 'siteDays/best-sellers')).names, ['Chicken Junglee Sandwich']);

  // 3. a day nobody planned starts with the last posted menu at the usual prices; publishing writes just the products
  await p.click('#wkNext');
  assert.equal(await text(p, '#menuDay'), 'Friday, 4 Dec'); assert.equal(await text(p, '#wkChip'), 'No menu posted');
  assert.deepEqual(await ticked(p), ['Chicken Junglee Sandwich', 'Chicken Croquette']);
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '60');
  assert.equal(await row(p, 'Croquette').locator('[data-sold]').isChecked(), false);
  assert.equal(await doc(p, 'siteDays/' + FRI), undefined);                                    // only a suggestion: nothing is posted
  await row(p, 'Croquette').locator('[data-on]').click(); await row(p, 'Mayo').locator('[data-on]').click();
  await row(p, 'Mayo').locator('[data-price]').fill('7x5.505'); await pickTime(p, '#cutoff', '14:30');
  assert.equal(await row(p, 'Mayo').locator('[data-price]').inputValue(), '75.50');
  // changes survive going to the orders and to another day and back
  await p.click('#tabOrders'); assert.equal(await p.locator('main').isVisible(), true); assert.equal(await text(p, '#wkDate'), 'Fri 4 Dec'); assert.equal(p.url(), url);
  await p.click('#wkNext'); await p.click('#tabMenu'); assert.equal(await text(p, '#menuDay'), 'Saturday, 5 Dec'); await p.click('#wkPrev');
  assert.deepEqual(await ticked(p), ['Chicken Junglee Sandwich', 'Chicken Mayo Sandwich']);
  await p.click('#publish'); await said(p, /^Published\. Customers can order for Friday, 4 Dec now\.$/);
  const fri = await doc(p, 'siteDays/' + FRI);
  assert.deepEqual([fri.published, fri.cutoff, fri.items], [true, '14:30', [{ id: 'ju', name: 'Chicken Junglee Sandwich', price: 60, soldOut: false }, { id: 'ma', name: 'Chicken Mayo Sandwich', price: 75.5, soldOut: false }]]);
  assert.equal(await text(p, '#wkChip'), 'Menu is live');

  // 4. later changes are flagged until published; an emptied price goes back to the usual one; an empty menu is refused
  await row(p, 'Mayo').locator('[data-sold]').click();
  assert.equal(await text(p, '#wkChip'), 'Changes not published'); assert.equal(await text(p, '#publish'), 'Publish changes');
  assert.equal((await doc(p, 'siteDays/' + FRI)).items[1].soldOut, false);
  await p.click('#publish'); await said(p, /^Published/);
  assert.equal((await doc(p, 'siteDays/' + FRI)).items[1].soldOut, true);
  await row(p, 'Mayo').locator('[data-price]').fill(''); await p.keyboard.press('Tab');
  assert.equal(await row(p, 'Mayo').locator('[data-price]').inputValue(), '60');
  await row(p, 'Mayo').locator('[data-on]').click(); await row(p, 'Junglee').locator('[data-on]').click();
  await p.click('#publish'); await said(p, /Tick at least one product first/);
  assert.equal((await doc(p, 'siteDays/' + FRI)).items.length, 2);

  // 5. copy another day's menu (its prices too), and take a day off the website
  await pickDate(p, '#copyDate', THU); await p.click('#copyBtn'); await said(p, /^Copied from Thursday, 3 Dec/);
  assert.deepEqual(await ticked(p), ['Chicken Junglee Sandwich', 'Chicken Croquette']);
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '65');
  assert.equal((await doc(p, 'siteDays/' + FRI)).items.length, 2);                             // still only a draft
  await pickDate(p, '#copyDate', '2026-11-30'); await p.click('#copyBtn'); await said(p, /There is no menu saved for Monday, 30 Nov/);
  await p.click('#unpublish'); await said(p, /^Unpublished/);
  assert.equal((await doc(p, 'siteDays/' + FRI)).published, false); assert.equal(await text(p, '#wkChip'), 'No menu posted');
  assert.equal(await p.locator('#unpublish').isVisible(), false);

  // 6. products: add (checked first), rename, change the usual price, remove, bring back
  await p.click('#addForm button'); assert.equal(await text(p, '#addErr'), 'Please type a name.');
  await p.fill('#aName', 'chicken MAYO sandwich'); await p.fill('#aPrice', '10'); await p.click('#addForm button');
  assert.equal(await text(p, '#addErr'), 'That product is already in the list.');
  await p.fill('#aName', 'Brownie'); await p.fill('#aPrice', '70'); await p.click('#addForm button');
  await row(p, 'Brownie').waitFor();
  assert.ok((await ticked(p)).includes('Brownie'));                                            // ticked for this day
  const added = (await p.evaluate(() => [...window.__server.data].filter(([k]) => k.startsWith('siteItems/item-')).map(([, v]) => v)))[0];
  assert.deepEqual(added, { name: 'Brownie', price: 70, active: true, sort: 120 });
  await row(p, 'Brownie').locator('[data-edit]').click();
  assert.equal(await p.evaluate(() => document.activeElement.hasAttribute('data-name')), true);
  await p.locator('[data-name]').fill('Fudge Brownie'); await p.locator('[data-base]').fill('80');
  await p.waitForFunction(() => [...window.__server.data.values()].some(v => v.name === 'Fudge Brownie'));
  await p.locator('.mp [data-edit][aria-expanded=true]').click();                              // one tap both saves the box and closes the editor
  await p.waitForFunction(() => [...window.__server.data.values()].some(v => v.name === 'Fudge Brownie' && v.price === 80));
  assert.equal(await p.locator('.mp-edit').count(), 0);
  assert.equal(await row(p, 'Fudge Brownie').locator('[data-price]').inputValue(), '80');      // a menu not posted yet follows the usual price
  await row(p, 'Fudge Brownie').locator('[data-edit]').click();
  await p.locator('[data-name]').fill('Chicken Croquette'); await p.keyboard.press('Enter');
  await said(p, /already a product called Chicken Croquette/);
  await p.locator('[data-remove]').click();
  await p.waitForFunction(() => ![...document.querySelectorAll('#menuList .mp')].some(li => /Fudge/.test(li.textContent)));
  await p.click('#goneBox summary');
  assert.match(await p.locator('#goneList').innerText(), /Fudge Brownie[\s\S]*Retired Roll/);
  await p.locator('#goneList li', { hasText: 'Retired Roll' }).locator('button').click();
  await row(p, 'Retired Roll').waitFor(); assert.equal(await row(p, 'Retired Roll').locator('[data-on]').isChecked(), false);

  // 7. changes from another device arrive live, but never wipe a box being typed in
  await row(p, 'Junglee').locator('[data-price]').fill('6');
  await p.evaluate(() => { window.__server.data.set('siteItems/far', { name: 'From The Phone', price: 5, active: true, sort: 1 }); window.__server.notify(); });
  await p.keyboard.type('9');
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '69'); assert.equal(await row(p, 'From The Phone').count(), 0);
  await p.keyboard.press('Tab'); await row(p, 'From The Phone').waitFor();
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '69');

  // leaving the name box saves it; the price box the cursor lands in must survive the redraw that save causes (checked repeatedly: it is a race)
  await row(p, 'Mayo').locator('[data-edit]').click();
  for (let i = 0; i < 15; i++) {
    await p.locator('[data-name]').fill('Mayo ' + i); await p.keyboard.press('Tab'); await p.keyboard.press('Control+A'); await p.keyboard.type(String(100 + i));
    assert.equal(await p.locator('[data-base]').inputValue(), String(100 + i), 'round ' + i);
    await p.locator('[data-name]').focus();
    await p.waitForFunction(n => { const v = window.__server.get('siteItems/ma'); return v.name === 'Mayo ' + n && v.price === 100 + n; }, i, { timeout: 3000 });
  }
  await p.locator('.mp [data-edit][aria-expanded=true]').click();

  // 8. a refused save keeps the work and says so; an order made from the Menu tab shows on the Orders tab
  await p.evaluate(() => { window.__refuse = true; });
  await p.click('#publish'); await said(p, /not allowed to change the menu/);
  assert.equal(await row(p, 'Junglee').locator('[data-price]').inputValue(), '69'); assert.equal(await p.locator('#publish').isDisabled(), false);
  await p.evaluate(() => { window.__refuse = false; });
  await p.click('#newBtn'); await p.fill('#fName', 'Ben'); await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)'); await p.click('#dlg button[type=submit]');
  await p.waitForSelector('main .card'); assert.equal(await p.getAttribute('#tabOrders', 'aria-selected'), 'true');
  // the list of days shows how each day's menu stands
  await p.click('#wkTitle');
  assert.match(await p.locator('#wkPop [data-day="' + THU + '"]').innerText(), /Menu is live/); assert.match(await p.locator('#wkPop [data-day="' + FRI + '"]').innerText(), /No menu posted/);
  await srv.close();

  // 9. offline: it is kept, and the page says it goes live later instead of claiming it is published
  ({ p, srv } = await open()); await p.click('#tabMenu'); await p.click('#wkNext');
  await p.evaluate(() => window.__client.setOnline(false));
  await p.click('#publish'); await said(p, /No connection\. This is saved on this device/);
  assert.equal(await doc(p, 'siteDays/' + FRI), undefined);
  await p.evaluate(() => window.__client.setOnline(true));
  await p.waitForFunction(k => (window.__server.get(k) || {}).published === true, 'siteDays/' + FRI);
  await srv.close();

  // 10. old links to the owner page land on the Menu tab after signing in
  ({ p, srv } = await open({ at: 'order/owner.html' }));
  assert.match(p.url(), /\/index\.html#menu$/); assert.equal(await p.locator('#menuView').isVisible(), true);
  assert.equal(await p.getAttribute('#siteLink', 'href'), 'order/');
  await srv.close();

  // 11. phone: nothing sideways, big tap targets, no products yet says so
  ({ p, srv } = await open({ width: 360 })); await shot(p, 'orders-phone'); await p.click('#tabMenu');
  await row(p, 'Junglee').locator('[data-edit]').click();
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'no horizontal scroll');
  for (const s of ['#tabOrders', '#tabMenu', '.mp-chk', '[data-edit]', '[data-base]', '#publish', '#cutoff', '#copyBtn', '#siteLink', '#addForm button']) {
    const r = await p.locator(s).first().boundingBox(); assert.ok(r.height >= 44 && r.x >= 0 && r.x + r.width <= 360, s + ' ' + JSON.stringify(r));
  }
  const spill = await p.locator('#menuView button:visible, #tabs button').evaluateAll(els => els.filter(e => e.scrollWidth > e.clientWidth + 1).map(e => e.textContent));
  assert.deepEqual(spill, [], 'no label runs out of its button');
  await shot(p, 'menu-phone'); await srv.close();
  ({ p, srv } = await open({ seed: [['meta/shared-menu-v1', { done: true }]] })); await p.click('#tabMenu');
  assert.equal(await p.locator('#menuNone').isVisible(), true);
  await srv.close();
  if (process.env.SHOT_DIR) { ({ p, srv } = await open()); await p.click('#tabMenu'); await row(p, 'Mayo').locator('[data-edit]').click(); await shot(p, 'menu-tab'); await srv.close(); }

  assert.deepEqual(errs, []);
  await b.close();
  console.log('menu OK');
})().catch(e => { console.error(e); process.exit(1); });
