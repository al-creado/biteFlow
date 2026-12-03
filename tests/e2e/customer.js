// Customer website in a real browser, with Firestore faked. Run: NODE_PATH=$(npm root -g) node tests/e2e/customer.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');

const fake = fs.readFileSync(path.resolve(__dirname, '../helpers/fake-fb.js'), 'utf8');
// A stand-in for the Firebase bundle: real fake Firestore underneath, plus switches for how saving an order behaves.
const STUB = `(function(){ const module={exports:{}}; ${fake}
  const server = module.exports.createFakeServer(); const client = server.createClient();
  window.__server = server; window.__client = client; window.__setDocCalls = []; window.__mode = window.__mode || 'ok';
  (window.__seed || []).forEach(([k, v]) => server.data.set(k, v));
  client.deny = path => !!window.__denyPath && path === window.__denyPath;
  window.FB = Object.assign({}, client.fb, {
    initializeApp: () => ({}), getFirestore: () => client.db,
    setDoc: (ref, data) => {
      window.__record && window.__record(ref.path, JSON.parse(JSON.stringify(data)));
      window.__setDocCalls.push(ref.path);
      if (window.__mode === 'hang') return new Promise(() => {});
      if (window.__mode === 'reject') return Promise.reject(Object.assign(new Error('denied'), { code: 'permission-denied' }));
      return client.fb.setDoc(ref, data);
    }
  });
})();`;
const CONFIG = "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};";

const THU = '2026-12-03', FRI = '2026-12-04';
const SEED = [
  ['siteDays/' + THU, { published: true, cutoff: '09:00', updatedAt: 1, items: [
    { id: 's1', name: 'Chicken Croquette', price: 20, kind: 'special', soldOut: false },
    { id: 's2', name: 'Custard Caramel', price: 50, kind: 'special', soldOut: true },
    { id: 'e1', name: 'Chicken Mayo Sandwich', price: 60, kind: 'everyday', soldOut: false }] }],
  ['siteItems/e1', { name: 'Chicken Mayo Sandwich', price: 60, everyday: true, active: true, sort: 20 }],
  ['siteItems/e2', { name: 'Chicken Junglee Sandwich', price: 60, everyday: true, active: true, sort: 10 }],
  ['siteItems/e3', { name: 'Hidden Old Item', price: 99, everyday: true, active: false, sort: 5 }],
  ['siteItems/s1', { name: 'Chicken Croquette', price: 20, everyday: false, active: true, sort: 30 }]
];

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const open = async ({ time = new Date(2026, 11, 3, 8, 0), seed = SEED, mode = 'ok', width = 390, config = CONFIG, denyPath = '' } = {}) => {
    const srv = await serve({ 'firebase-config.js': config, 'vendor/firebase.js': STUB });
    const ctx = await b.newContext({ viewport: { width, height: 800 } });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    const wa = [], saved = [];
    // a 204 answer means "stay on this page", so the test can look at the page after the tap
    await p.route('https://wa.me/**', r => { wa.push(r.request().url()); r.fulfill({ status: 204 }); });
    await p.exposeFunction('__record', (path, data) => { saved.push({ path, data }); });
    await p.addInitScript(([s, m, d]) => { window.__seed = s; window.__mode = m; window.__denyPath = d; }, [seed, mode, denyPath]);
    await p.clock.setFixedTime(time);
    await p.goto(srv.url + 'order/');
    await p.waitForSelector('#everydayWrap:not([hidden]), #problem:not([hidden])');
    return { p, srv, ctx, wa, saved };
  };
  const text = (p, s) => p.textContent(s);
  const until = async (fn, ms = 10000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise(r => setTimeout(r, 25)); } };
  const fillOrder = async (p, name = 'Priya', phone = '98765 43210', note = '') => {
    await p.fill('#fName', name); await p.fill('#fPhone', phone); await p.fill('#fNote', note);
  };

  // 1. a posted day: tabs, banner, specials, every day, sold out, cart
  let { p, srv, wa, saved } = await open();
  assert.equal(await p.locator('#days .day').count(), 7);
  assert.equal(await p.locator('#days .day').first().getAttribute('aria-pressed'), 'true');
  assert.equal(await text(p, '#days .day small'), 'Today');
  assert.equal(await text(p, '#days .day b'), '3 Dec');
  assert.equal(await text(p, '#cutoff'), 'Order by 9:00 am, Thursday 3 Dec');
  assert.equal(await text(p, '#specialsTitle'), "Today's Specials");
  assert.equal(await p.locator('#specialList .item').count(), 2);
  assert.equal(await p.locator('#everydayList .item').count(), 1);
  assert.match(await text(p, '#specialList .item:nth-child(2)'), /Sold out/);
  assert.equal(await p.locator('#specialList .item:nth-child(2) [data-add]').count(), 0);
  await p.click('#everydayList [data-add]'); await p.click('#everydayList [data-inc]');
  assert.equal(await text(p, '#everydayList .qty'), '2');
  assert.match(await text(p, '#lines'), /2 ×\s*Chicken Mayo Sandwich\s*₹120/);
  assert.equal(await text(p, '#total'), '₹120');
  await p.click('#everydayList [data-dec]'); await p.click('#everydayList [data-dec]');
  assert.equal(await p.locator('#lines li').count(), 0);                 // back to an empty order
  await p.click('#everydayList [data-add]'); await p.click('#everydayList [data-inc]');

  // 2. a day with nothing posted: specials say so, the owner's every-day items can still be ordered, carts are per day
  await p.click('#days .day:nth-child(2)');
  assert.equal(await text(p, '#specialsTitle'), 'Specials for Fri 4 Dec');
  assert.equal(await p.locator('#notPosted').isVisible(), true);
  assert.equal(await p.locator('#specialList .item').count(), 0);
  assert.deepEqual(await p.locator('#everydayList .nm').allTextContents(), ['Chicken Junglee Sandwich', 'Chicken Mayo Sandwich']);   // sorted, hidden item left out
  assert.equal(await p.locator('#lines li').count(), 0);                // Thursday's cart is not Friday's
  assert.equal(await text(p, '#cutoff'), 'Order by 9:00 am, Friday 4 Dec');
  await p.click('#days .day:nth-child(1)');
  assert.equal(await text(p, '#total'), '₹120');

  // 3. checks before sending: nothing is saved and WhatsApp does not open
  await p.click('#sendBtn');
  assert.equal(await text(p, '#formErr'), 'Please tell us your name.');
  await p.fill('#fName', 'Priya'); await p.click('#sendBtn');
  assert.equal(await text(p, '#formErr'), 'Please enter a 10 digit phone number.');
  await p.fill('#fPhone', '12345'); await p.click('#sendBtn');
  assert.equal(await text(p, '#formErr'), 'Please enter a 10 digit phone number.');
  assert.equal(saved.length, 0);
  assert.equal(wa.length, 0);

  // 4. a good order: a copy is saved in the right shape, and WhatsApp opens with the message typed out
  await fillOrder(p, '  Priya ', '+91 98765-43210', 'No mayo please');
  await p.click('#sendBtn');
  await until(() => wa.length > 0);
  assert.equal(wa.length, 1);
  const url = new URL(wa[0]);
  assert.equal(url.pathname, '/919819902286');
  assert.equal(url.searchParams.get('text'), [
    'I would like to order for Thursday, 3 Dec:', '2 x Chicken Mayo Sandwich - ₹120', 'Total: ₹120',
    'Name: Priya · Phone: 98765 43210', 'Note: No mayo please'].join('\n'));
  assert.equal(saved.length, 1);
  assert.match(saved[0].path, /^orders\/web-\d+-[a-z0-9]+$/);
  const d = saved[0].data;
  assert.deepEqual(Object.keys(d).sort(), ['created', 'forDate', 'items', 'name', 'notes', 'num', 'phone', 'provisional', 'source', 'status', 'week']);
  assert.deepEqual([d.status, d.provisional, d.num, d.source, d.forDate, d.week, d.name, d.phone], ['new', true, 0, 'website', THU, '2026-12-06', 'Priya', '9876543210']);
  assert.equal(d.created, new Date(2026, 11, 3, 8, 0).getTime());
  assert.equal(d.notes, 'Website order for Thu 3 Dec · 98765 43210 · No mayo please');
  assert.deepEqual(d.items, [{ name: 'Chicken Mayo Sandwich', qty: 2, price: 60 }]);
  assert.equal(await p.evaluate(path => window.__server.data.has(path), saved[0].path), true);
  assert.equal(await p.locator('#done').isVisible(), true);
  assert.match(await text(p, '#done'), /ready to send in WhatsApp/);
  await p.click('#newOrder');
  assert.equal(await p.locator('#orderForm').isVisible(), true);
  assert.equal(await p.locator('#lines li').count(), 0);
  await srv.close();

  // 5. WhatsApp still opens when saving never finishes (after the 2.5 second wait) and when saving is refused
  ({ p, srv, wa, saved } = await open({ mode: 'hang' }));
  await p.click('#everydayList [data-add]'); await fillOrder(p);
  const t0 = Date.now(); await p.click('#sendBtn');
  await until(() => wa.length > 0);
  const waited = Date.now() - t0;
  assert.ok(waited >= 2300 && waited < 8000, 'waited ' + waited + ' ms');
  assert.equal(saved.length, 1);                                          // it was attempted, it just never finished
  assert.equal(await p.locator('#done').isVisible(), true);
  await srv.close();
  ({ p, srv, wa, saved } = await open({ mode: 'reject' }));
  await p.click('#everydayList [data-add]'); await fillOrder(p);
  const t1 = Date.now(); await p.click('#sendBtn');
  await until(() => wa.length > 0);
  assert.ok(Date.now() - t1 < 2300, 'a refused save must not delay WhatsApp');
  await srv.close();

  // 6. after the cut-off: opens on tomorrow, today is closed and cannot be ordered
  ({ p, srv, wa, saved } = await open({ time: new Date(2026, 11, 3, 10, 0) }));
  assert.equal(await p.locator('#days .day:nth-child(2)').getAttribute('aria-pressed'), 'true');
  assert.equal(await text(p, '#cutoff'), 'Order by 9:00 am, Friday 4 Dec');
  await p.click('#days .day:nth-child(1)');
  assert.match(await text(p, '#cutoff'), /closed/);
  assert.equal(await p.locator('#cutoff.closed').count(), 1);
  assert.equal(await p.locator('#everydayList .add').first().isDisabled(), true);
  assert.equal(await p.locator('#everydayList [data-add]').count(), 0);
  await fillOrder(p); await p.click('#sendBtn');
  assert.match(await text(p, '#formErr'), /closed/);
  assert.equal(saved.length, 0); assert.equal(wa.length, 0);
  await srv.close();

  // 7. text from the database is shown as text, never as HTML
  ({ p, srv } = await open({ seed: [['siteDays/' + THU, { published: true, items: [{ id: 'x', name: '<img src=x onerror="window.__pwned=1"> Spicy', price: 10, kind: 'everyday' }] }]] }));
  assert.equal(await p.locator('#everydayList img').count(), 0);
  assert.match(await text(p, '#everydayList .nm'), /<img src=x/);
  assert.equal(await p.evaluate(() => window.__pwned), undefined);
  await srv.close();

  // 8. phone: no sideways scrolling, big tap targets, the order bar leads to the order box
  ({ p, srv } = await open({ width: 360 }));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'no horizontal scroll');
  const addBox = await p.locator('#everydayList [data-add]').boundingBox();
  assert.ok(addBox.height >= 44 && addBox.width >= 44, 'add button is at least 44px: ' + JSON.stringify(addBox));
  assert.equal(await p.locator('#cartBar').isVisible(), false);
  await p.click('#everydayList [data-add]');
  assert.equal(await p.locator('#cartBar').isVisible(), true);
  assert.match(await text(p, '#cartBar'), /1 item\s*·\s*₹60/);
  const stepBox = await p.locator('#everydayList [data-inc]').boundingBox();
  assert.ok(stepBox.height >= 44 && stepBox.width >= 44, 'stepper buttons are at least 44px');
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/customer-phone.png' });
  await srv.close();

  // 9. desktop: the order box sits beside the menu
  ({ p, srv } = await open({ width: 1200 }));
  const menuBox = await p.locator('.menu-col').boundingBox(), orderBox = await p.locator('#orderBox').boundingBox();
  assert.ok(orderBox.x > menuBox.x + menuBox.width - 5, 'order box is in a sidebar');
  assert.equal(await p.locator('#cartBar').isVisible(), false);
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/customer-desktop.png' });
  await srv.close();

  // 10. no Firebase settings or no connection to the menu: a clear message, the phone numbers, nothing broken
  ({ p, srv } = await open({ config: 'window.FIREBASE_CONFIG = null;' }));
  assert.equal(await p.locator('#problem').isVisible(), true);
  assert.equal(await text(p, '#phone1'), '98199 02286'); assert.equal(await text(p, '#phone2'), '99201 02286');
  assert.equal(await p.getAttribute('#phone1', 'href'), 'tel:+919819902286');
  await srv.close();

  // 11. best sellers: a ribbon on the corner of the item's tile, on posted days and on the every-day fallback
  const BEST = ['siteDays/best-sellers', { published: true, kind: 'bestSellers', names: ['Chicken Mayo Sandwich', 'chicken croquette'], windowDays: 60, updatedAt: 1 }];
  ({ p, srv } = await open({ seed: SEED.concat([BEST]) }));
  assert.equal(await p.locator('.item .tile .ribbon').count(), 2);          // the ribbon is on the tile's corner
  assert.equal(await p.locator('.best').count(), 0);                         // no separate tag beside the name
  const rib = p.locator('#specialList .item', { hasText: 'Chicken Croquette' }).locator('.tile .ribbon');
  assert.equal(await rib.getAttribute('aria-label'), 'Best seller');
  assert.equal(await rib.getAttribute('role'), 'img');
  const tileB = await p.locator('#specialList .item', { hasText: 'Chicken Croquette' }).locator('.tile').boundingBox(), ribB = await rib.boundingBox();
  const cx = ribB.x + ribB.width / 2, cy = ribB.y + ribB.height / 2;                                  // the ribbon is rotated, so look at its middle
  assert.ok(cx > tileB.x && cy > tileB.y && cx < tileB.x + tileB.width / 2 && cy < tileB.y + tileB.height / 2, 'ribbon sits on the top-left corner');
  assert.equal(await p.locator('#specialList .item', { hasText: 'Chicken Croquette' }).locator('.tile').evaluate(el => getComputedStyle(el).overflow), 'hidden');   // the tile clips it to its corner
  assert.equal(await p.locator('#everydayList .item', { hasText: 'Chicken Mayo Sandwich' }).locator('.ribbon').count(), 1);
  assert.equal(await p.locator('#specialList .item', { hasText: 'Custard Caramel' }).locator('.ribbon').count(), 0);
  await p.click('#everydayList [data-add]');                                                           // ordering still works
  assert.equal(await text(p, '#total'), '₹60');
  await p.click('#days .day:nth-child(2)');                                                            // Friday is not posted: the fallback items carry the tag too
  assert.equal(await p.locator('#everydayList .item', { hasText: 'Chicken Mayo Sandwich' }).locator('.ribbon').count(), 1);
  assert.equal(await p.locator('#everydayList .item', { hasText: 'Chicken Junglee Sandwich' }).locator('.ribbon').count(), 0);
  await srv.close();
  ({ p, srv } = await open({ width: 360, seed: SEED.concat([BEST]) }));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'the ribbon does not widen the page');
  const addB = await p.locator('#everydayList [data-add]').boundingBox();
  assert.ok(addB.height >= 44 && addB.width >= 44);
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/customer-best.png' });
  await srv.close();
  // no list, an unreadable list, or an unpublished one: no tags and no problems
  for (const seed of [SEED, SEED.concat([['siteDays/best-sellers', { published: false, names: ['Chicken Mayo Sandwich'] }]])]) {
    ({ p, srv } = await open({ seed }));
    assert.equal(await p.locator('.ribbon').count(), 0);
    assert.equal(await p.locator('#everydayList .item').count(), 1);
    await srv.close();
  }
  ({ p, srv } = await open({ seed: SEED.concat([BEST]), denyPath: 'siteDays/best-sellers' }));
  assert.equal(await p.locator('.ribbon').count(), 0);
  assert.equal(await p.locator('#everydayList .item').count(), 1);
  await srv.close();

  assert.deepEqual(errs, []);
  await b.close();
  console.log('customer OK');
})().catch(e => { console.error(e); process.exit(1); });
