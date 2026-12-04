// biteFlow (signed in) uses the same menu as the website: the shared item list and the planned days.
// Run: NODE_PATH=$(npm root -g) node tests/e2e/shared-menu.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');
const { pickDate } = require('../helpers/pick.js');

const fake = fs.readFileSync(path.resolve(__dirname, '../helpers/fake-fb.js'), 'utf8');
const STUB = `(function(){ const module={exports:{}}; ${fake}
  const server = module.exports.createFakeServer(); const client = server.createClient();
  window.__server = server; window.__client = client; let cb = null, user = null;
  (window.__seed || []).forEach(([k, v]) => server.data.set(k, v));
  window.FB = Object.assign({}, client.fb, {
    initializeApp: () => ({}), getAuth: () => ({}),
    onAuthStateChanged: (a, f) => { cb = f; setTimeout(() => f(user), 0); return () => {}; },
    signInWithEmailAndPassword: async (a, e, p) => { user = { email: e }; cb(user); },
    signOut: async () => { user = null; cb(null); },
    initializeFirestore: () => client.db, getFirestore: () => client.db,
    persistentLocalCache: () => ({}), persistentMultipleTabManager: () => ({}), sendPasswordResetEmail: async () => {}
  });
})();`;
const CONFIG = "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};";
const WEEK = '2026-12-06', NEXT = '2026-12-13';
const SEED = [
  ['siteItems/e1', { name: 'Chicken Junglee Sandwich', price: 60, everyday: true, active: true, sort: 10 }],
  ['siteItems/e2', { name: 'Chicken Mayo Sandwich', price: 60, everyday: true, active: true, sort: 20 }],
  ['siteItems/s1', { name: 'Chicken Croquette', price: 20, everyday: false, active: true, sort: 110 }],
  ['siteItems/s2', { name: 'Custard Caramel', price: 50, everyday: false, active: true, sort: 130 }],
  ['siteItems/old', { name: 'Retired Roll', price: 40, everyday: true, active: false, sort: 5 }],
  ['siteDays/2026-12-03', { published: true, cutoff: '09:00', updatedAt: 1, items: [
    { id: 's1', name: 'Chicken Croquette', price: 25, kind: 'special', soldOut: false },
    { id: 'e1', name: 'Chicken Junglee Sandwich', price: 60, kind: 'everyday', soldOut: true }] }],
  ['meta/shared-menu-v1', { done: true }]
];

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const open = async ({ seed = SEED, width = 1200 } = {}) => {
    const srv = await serve({ 'firebase-config.js': CONFIG, 'vendor/firebase.js': STUB });
    const ctx = await b.newContext({ viewport: { width, height: 900 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.addInitScript(s => { window.__seed = s; }, seed);
    await p.clock.setFixedTime(new Date(2026, 11, 3, 10, 0));
    await p.goto(srv.url);
    await p.waitForSelector('#loginForm', { state: 'visible' });
    await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'x'); await p.click('#loginSubmit');
    await p.waitForSelector('#login', { state: 'hidden' });
    await p.waitForFunction(() => document.querySelector('#syncPill .pill-t').textContent === 'Synced');
    return { p, srv };
  };
  const text = (p, s) => p.textContent(s);
  const listText = async p => (await p.locator('.dd-list:not([hidden]) li').allInnerTexts()).map(t => t.replace(/\s+/g, ' ').trim());
  const doc = (p, k) => p.evaluate(key => window.__server.get(key), k);

  // 1. the menu button opens the planner inside biteFlow, and the old weekend menu pieces are gone
  let { p, srv } = await open();
  assert.equal(await p.locator('#menuBar').isVisible(), false);
  assert.match(await text(p, '#prodBtn'), /Daily menu/);
  await p.click('#prodBtn');
  assert.equal(await p.locator('#pldlg[open]').count(), 1);
  assert.match(await p.getAttribute('#plFrame', 'src'), /order\/owner\.html\?embed=1$/);
  assert.equal(await p.locator('#pdlg[open]').count(), 0);                                    // not the old products window
  assert.equal(await p.getAttribute('#plSite', 'href'), 'order/');                          // the way to the customer page from here
  assert.equal(await p.getAttribute('#plSite', 'target'), '_blank');
  await p.click('#plClose'); assert.equal(await p.locator('#pldlg[open]').count(), 0);

  // 2. a new order is for a day (today by default); that day's menu comes first, the rest is marked "not on menu"
  await p.click('#newBtn');
  assert.equal(await p.locator('#dayField').isVisible(), true);
  assert.equal(await text(p, '#fDay'), 'Thu, 3 Dec 2026');
  assert.equal(await p.locator('#dlgWeek').isVisible(), false);
  await p.click('#lines .line .dd-btn');
  assert.deepEqual(await listText(p), ['Chicken Junglee Sandwich sold out ₹60', 'Chicken Croquette ₹25', 'Chicken Mayo Sandwich not on menu ₹60', 'Custard Caramel not on menu ₹50']);
  assert.ok(!(await listText(p)).some(t => /Retired Roll/.test(t)));                          // hidden items are never offered
  await p.click('.dd-list:not([hidden]) li:nth-child(2)');
  assert.equal((await text(p, '#dtotal')).replace(/\s/g, ''), '₹25');                         // the day's price, not the usual ₹20
  await p.fill('#fName', 'priya'); await p.click('#dlg button[type=submit]');
  await p.waitForSelector('.col[data-status=new] .card');
  const o1 = (await p.evaluate(() => [...window.__server.data].filter(([k]) => k.startsWith('orders/')).map(([, v]) => v)))[0];
  assert.deepEqual([o1.forDate, o1.week, o1.name], ['2026-12-03', WEEK, 'Priya']);
  assert.deepEqual(o1.items.map(i => [i.name, i.qty, i.price]), [['Chicken Croquette', 1, 25]]);
  assert.ok(Number.isInteger(o1.items[0].c), 'the item colour is stored on the order');
  assert.match(await p.locator('.card').first().innerText(), /₹25/);

  // 3. a day with nothing planned offers every active item at its usual price
  await p.click('#newBtn'); await pickDate(p, '#fDay', '2026-12-04');
  assert.equal(await text(p, '#fDay'), 'Fri, 4 Dec 2026');
  await p.click('#lines .line .dd-btn');
  assert.deepEqual(await listText(p), ['Chicken Junglee Sandwich ₹60', 'Chicken Mayo Sandwich ₹60', 'Chicken Croquette ₹20', 'Custard Caramel ₹50']);
  await p.click('.dd-list:not([hidden]) li:nth-child(3)');
  assert.equal((await text(p, '#dtotal')).replace(/\s/g, ''), '₹20');
  // changing the day afterwards refreshes the empty lines but keeps what was already chosen
  await pickDate(p, '#fDay', '2026-12-03');
  assert.equal(await text(p, '#lines .line .dd-val'), 'Chicken Croquette');
  assert.equal((await text(p, '#dtotal')).replace(/\s/g, ''), '₹20');
  await p.click('#addLine'); await p.click('#lines .line:nth-child(2) .dd-btn');
  assert.match((await listText(p))[0], /Chicken Junglee Sandwich sold out/);                   // the new line follows the new day
  await p.keyboard.press('Escape'); await p.click('#lines .line:nth-child(2) .x');
  await p.click('#dlg button[type=submit]');
  await p.waitForFunction(() => document.querySelectorAll('.col[data-status=new] .card').length === 2);

  // 4. an order for a day in another weekend moves the board to that weekend
  await p.click('#newBtn'); await pickDate(p, '#fDay', '2026-12-07');
  await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(2)');
  await p.click('#dlg button[type=submit]');
  await p.waitForFunction(() => document.querySelector('#wkSmall').textContent === 'Next weekend');
  assert.equal(await p.locator('.col[data-status=new] .card').count(), 1);
  assert.equal(await text(p, '.card .num'), '#1');                                            // numbering restarts on the new weekend
  assert.equal((await doc(p, 'meta/counter-' + NEXT)).next, 2);

  // 5. editing an existing order shows its day (it cannot be moved) and offers that day's menu
  await p.click('.card [data-act=edit]');
  assert.equal(await p.locator('#fDay').isDisabled(), true);
  assert.equal(await text(p, '#fDay'), 'Mon, 7 Dec 2026');
  await p.click('#cancelBtn');

  // 6. an item added in the planner (here: straight into the shared list) is available in biteFlow at once
  await p.evaluate(() => { window.__server.data.set('siteItems/new1', { name: 'Added In Planner', price: 99, everyday: false, active: true, sort: 500 }); window.__server.notify(); });
  await p.click('#wkPrev');
  await p.click('#newBtn'); await p.click('#lines .line .dd-btn');
  assert.ok((await listText(p)).some(t => /Added In Planner/.test(t) && /₹99/.test(t)));
  await p.keyboard.press('Escape'); await p.click('#cancelBtn');
  await srv.close();

  // 7. the first time: biteFlow's own menus, previous menu and ordered items join the shared list, once
  ({ p, srv } = await open({ seed: SEED.filter(([k]) => !k.startsWith('meta/shared')).concat([
    ['products/p9', { name: 'Brownie Box', price: 250, c: 1, week: WEEK }],
    ['meta/' + 'menu-' + encodeURIComponent('retired special'), { name: 'Retired Special', price: 40, c: 2 }],
    ['orders/o1', { num: 1, status: 'delivered', created: new Date(2026, 10, 20).getTime(), week: '2026-11-22', name: 'A', notes: '', items: [{ name: 'Orders Only Pie', qty: 2, price: 30 }] }]]) }));
  await p.waitForFunction(() => window.__server.get('meta/shared-menu-v1'));
  assert.equal(await p.evaluate(() => [...window.__server.data.keys()].filter(k => k.startsWith('siteItems/bf-')).length), 3);
  await p.click('#newBtn'); await p.click('#lines .line .dd-btn');
  const names = (await listText(p)).join(' | ');
  for (const n of ['Brownie Box', 'Retired Special', 'Orders Only Pie']) assert.ok(names.includes(n), n + ' is in the list');
  assert.equal((await p.evaluate(() => window.__server.get('siteItems/bf-brownie%20box'))).price, 250);
  await srv.close();

  // 8. on a phone: the day box and the list fit, and the planner window fits the screen
  ({ p, srv } = await open({ width: 360 }));
  await p.click('#newBtn');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'no horizontal scroll');
  const fb = await p.locator('#fDay').boundingBox(); assert.ok(fb.height >= 44 && fb.x >= 0 && fb.x + fb.width <= 360);
  await p.click('#lines .line .dd-btn');
  const lb = await p.locator('.dd-list:not([hidden])').boundingBox(); assert.ok(lb.x >= 0 && lb.x + lb.width <= 360, 'the list fits the phone');
  await p.keyboard.press('Escape'); await p.click('#cancelBtn');
  await p.click('#prodBtn');
  const lk = await p.locator('#plSite').boundingBox(), cl = await p.locator('#plClose').boundingBox();
  assert.ok(lk.x >= 0 && cl.x + cl.width <= 360 && lk.x + lk.width <= cl.x, 'link and Close fit on a phone');
  const pb = await p.locator('#pldlg').boundingBox(); assert.ok(pb.x >= 0 && pb.x + pb.width <= 360 && pb.y >= 0 && pb.y + pb.height <= 900, 'the planner fits the phone: ' + JSON.stringify(pb));
  await srv.close();

  assert.deepEqual(errs.filter(e => !/owner|iframe/i.test(e)), []);
  await b.close();
  console.log('shared-menu OK');
})().catch(e => { console.error(e); process.exit(1); });
