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
    getAuth: () => ({}), onAuthStateChanged: (a, f) => { setTimeout(() => f(window.__authUser || null), 0); return () => {}; },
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
const MAYO = '#itemList .item:nth-child(3)';
const SEED = [
  ['siteDays/' + THU, { published: true, cutoff: '09:00', updatedAt: 1, items: [
    { id: 's1', name: 'Chicken Croquette', price: 20, soldOut: false },
    { id: 's2', name: 'Custard Caramel', price: 50, soldOut: true },
    { id: 'e1', name: 'Chicken Mayo Sandwich', price: 60, soldOut: false }] }],
  ['siteItems/e1', { name: 'Chicken Mayo Sandwich', price: 60, active: true, sort: 20 }],
  ['siteItems/e2', { name: 'Chicken Junglee Sandwich', price: 60, active: true, sort: 10 }],
  ['siteItems/e3', { name: 'Hidden Old Item', price: 99, active: false, sort: 5 }],
  ['siteItems/s1', { name: 'Chicken Croquette', price: 20, active: true, sort: 30 }]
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
    await p.waitForSelector('#menuWrap:not([hidden]), #problem:not([hidden])');
    return { p, srv, ctx, wa, saved };
  };
  const text = (p, s) => p.textContent(s);
  const until = async (fn, ms = 10000) => { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) throw new Error('timed out waiting'); await new Promise(r => setTimeout(r, 25)); } };
  const fillOrder = async (p, note = '', name = 'Priya') => { await p.fill('#fName', name); await p.fill('#fNote', note); };

  // 1. a posted day: tabs, cut-off, one list of products, sold out, cart
  let { p, srv, wa, saved } = await open();
  assert.equal(await p.title(), 'Amylicious Menu');
  assert.ok(!/daily|special|every ?day/i.test(await p.locator('body').innerText()), 'no daily / special / every day anywhere');
  assert.equal(await p.locator('#days .day').count(), 7);
  assert.equal(await p.locator('#days .day').first().getAttribute('aria-pressed'), 'true');
  assert.equal(await text(p, '#days .day small'), 'Today');
  assert.equal(await text(p, '#days .day b'), '3 Dec');
  assert.equal(await text(p, '#cutoff'), 'Order by 9:00 am, Thursday 3 Dec');
  assert.equal(await text(p, '#menuTitle'), "Today's Menu");
  assert.equal(await p.locator('.items').count(), 1);
  assert.deepEqual(await p.locator('#itemList .nm').allTextContents(), ['Chicken Croquette', 'Custard Caramel', 'Chicken Mayo Sandwich']);   // exactly the posted products
  assert.match(await text(p, '#itemList .item:nth-child(2)'), /Sold out/);
  assert.equal(await p.locator('#itemList .item:nth-child(2) [data-add]').count(), 0);
  await p.click(MAYO + ' [data-add]'); await p.click(MAYO + ' [data-inc]');
  assert.equal(await text(p, MAYO + ' .qty'), '2');
  assert.match(await text(p, '#lines'), /2 ×\s*Chicken Mayo Sandwich\s*₹120/);
  assert.equal(await text(p, '#total'), '₹120');
  await p.click(MAYO + ' [data-dec]'); await p.click(MAYO + ' [data-dec]');
  assert.equal(await p.locator('#lines li').count(), 0);                 // back to an empty order
  await p.click(MAYO + ' [data-add]'); await p.click(MAYO + ' [data-inc]');

  // 2. a day with nothing posted has no products: it says so, and there is nothing to order; carts are per day
  await p.click('#days .day:nth-child(2)');
  assert.equal(await text(p, '#problem'), 'The menu for Friday, 4 Dec is not posted yet. Check back soon, or message us on WhatsApp.');
  assert.equal(await p.locator('#menuWrap').isVisible(), false); assert.equal(await p.locator('.item').count(), 0);
  assert.equal(await p.locator('#cutoff').isVisible(), false);
  assert.equal(await p.locator('#lines li').count(), 0);                // Thursday's cart is not Friday's
  await p.click('#days .day:nth-child(1)');
  assert.equal(await text(p, '#total'), '₹120');

  assert.equal(await p.locator('#sendBtn').evaluate(e => getComputedStyle(e).backgroundColor), 'rgb(199, 59, 133)');   // the same deep pink as biteFlow's main buttons
  // 3. only the name is asked for (no phone: WhatsApp shows the number); a missing name or an empty cart is refused and nothing is saved
  assert.equal(await p.locator('#fPhone, #phoneCount, #phoneErr, #savedBox').count(), 0);
  assert.equal(await p.locator('#form input:not([type=hidden]), #form textarea').count(), 2);                // the name and the note
  await p.click('#sendBtn');
  assert.equal(await text(p, '#nameErr'), 'Please tell us your name.');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'fName');
  assert.equal(await p.getAttribute('#fName', 'aria-invalid'), 'true');
  assert.equal(saved.length, 0); assert.equal(wa.length, 0);
  await p.fill('#fName', ''); await p.locator('#fName').pressSequentially('Priya123 <b>Sharma</b>');
  assert.equal(await p.inputValue('#fName'), 'Priya bSharmab');                                               // letters, spaces and . ' - only
  await p.fill('#fName', 'x'.repeat(80)); assert.equal((await p.inputValue('#fName')).length, 60);
  await p.fill('#fName', 'प्रिया शर्मा'); assert.equal(await p.inputValue('#fName'), 'प्रिया शर्मा');
  await p.fill('#fName', "D'Souza-Rao Jr."); assert.equal(await p.inputValue('#fName'), "D'Souza-Rao Jr.");
  await p.fill('#fName', 'A'); await p.locator('#fName').blur();
  assert.equal(await text(p, '#nameErr'), 'Your name needs at least 2 letters.');
  await p.locator('#fName').focus(); await p.keyboard.press('End'); await p.keyboard.type('b');
  assert.equal(await text(p, '#nameErr'), '');                                                                 // and the message goes the moment it is right
  await p.fill('#fName', 'Priya');
  await p.click('#days .day:nth-child(2)');
  await p.click('#sendBtn');
  assert.equal(await text(p, '#formErr'), 'Add at least one item.');
  assert.equal(saved.length, 0); assert.equal(wa.length, 0);
  await p.click('#days .day:nth-child(1)');
  assert.equal(await text(p, '#formErr'), '');
  // notes: one line, at most 200 characters, with a counter
  await p.fill('#fNote', 'line one\nline two'); assert.equal(await p.inputValue('#fNote'), 'line one line two');
  await p.fill('#fNote', 'y'.repeat(300)); assert.equal((await p.inputValue('#fNote')).length, 200);
  assert.equal(await text(p, '#noteCount'), '200/200');
  await p.fill('#fNote', 'No mayo'); assert.equal(await text(p, '#noteCount'), '7/200');
  await p.fill('#fNote', '');
  assert.equal(await p.evaluate(() => window.__setDocCalls.length), 0);                          // nothing was sent while testing the boxes

  // 4. a good order: a copy is saved in the right shape, and WhatsApp opens with the message typed out
  await fillOrder(p, 'No mayo please');
  await p.click('#sendBtn');
  await until(() => wa.length > 0);
  assert.equal(wa.length, 1);
  const url = new URL(wa[0]);
  assert.equal(url.pathname, '/919819902286');
  assert.equal(url.searchParams.get('text'), [
    'I would like to order for Thursday, 3 Dec:', '2 x Chicken Mayo Sandwich - ₹120', 'Total: ₹120',
    'Name: Priya', 'Note: No mayo please'].join('\n'));
  assert.equal(saved.length, 1);
  assert.match(saved[0].path, /^orders\/web-\d+-[a-z0-9]+$/);
  const d = saved[0].data;
  assert.deepEqual(Object.keys(d).sort(), ['created', 'forDate', 'items', 'name', 'notes', 'num', 'provisional', 'source', 'status', 'week']);   // the name, no phone
  assert.deepEqual([d.status, d.provisional, d.num, d.source, d.forDate, d.week, d.name], ['new', true, 0, 'website', THU, '2026-12-06', 'Priya']);
  assert.equal(d.created, new Date(2026, 11, 3, 8, 0).getTime());
  assert.equal(d.notes, 'Website order for Thu 3 Dec · No mayo please');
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
  await p.click(MAYO + ' [data-add]'); await fillOrder(p);
  const t0 = Date.now(); await p.click('#sendBtn');
  await until(() => wa.length > 0);
  const waited = Date.now() - t0;
  assert.ok(waited >= 2300 && waited < 8000, 'waited ' + waited + ' ms');
  assert.equal(saved.length, 1);                                          // it was attempted, it just never finished
  assert.equal(await p.locator('#done').isVisible(), true);
  await srv.close();
  ({ p, srv, wa, saved } = await open({ mode: 'reject' }));
  await p.click(MAYO + ' [data-add]'); await fillOrder(p);
  const t1 = Date.now(); await p.click('#sendBtn');
  await until(() => wa.length > 0);
  assert.ok(Date.now() - t1 < 2300, 'a refused save must not delay WhatsApp');
  await srv.close();

  // 6. after the cut-off: opens on the next day that has a menu, today is closed and cannot be ordered
  const SATMENU = ['siteDays/2026-12-05', { published: true, cutoff: '10:30', updatedAt: 1, items: [{ id: 'e1', name: 'Chicken Mayo Sandwich', price: 65, soldOut: false }] }];
  ({ p, srv, wa, saved } = await open({ time: new Date(2026, 11, 3, 10, 0), seed: SEED.concat([SATMENU]) }));
  assert.equal(await p.locator('#days .day:nth-child(3)').getAttribute('aria-pressed'), 'true');     // Friday has nothing, Saturday does
  assert.equal(await text(p, '#menuTitle'), 'Menu for Sat 5 Dec');
  assert.equal(await text(p, '#cutoff'), 'Order by 10:30 am, Saturday 5 Dec');
  await srv.close();
  ({ p, srv, wa, saved } = await open({ time: new Date(2026, 11, 3, 10, 0) }));
  assert.equal(await p.locator('#days .day:nth-child(2)').getAttribute('aria-pressed'), 'true');     // nothing else posted: tomorrow
  await p.click('#days .day:nth-child(1)');
  assert.match(await text(p, '#cutoff'), /closed/);
  assert.equal(await p.locator('#cutoff.closed').count(), 1);
  assert.equal(await p.locator(MAYO + ' .add').isDisabled(), true);
  assert.equal(await p.locator('#itemList [data-add]').count(), 0);
  await fillOrder(p); await p.click('#sendBtn');
  assert.match(await text(p, '#formErr'), /closed/);
  assert.equal(saved.length, 0); assert.equal(wa.length, 0);
  await srv.close();

  // 7. text from the database is shown as text, never as HTML
  ({ p, srv } = await open({ seed: [['siteDays/' + THU, { published: true, items: [{ id: 'x', name: '<img src=x onerror="window.__pwned=1"> Spicy', price: 10 }] }]] }));
  assert.equal(await p.locator('#itemList img').count(), 0);
  assert.match(await text(p, '#itemList .nm'), /<img src=x/);
  assert.equal(await p.evaluate(() => window.__pwned), undefined);
  await srv.close();

  // 7b. stripes behind the whole page, with the content on one cream panel (like the menu poster)
  ({ p, srv } = await open({ width: 1200, seed: SEED.concat([['siteDays/best-sellers', { published: true, names: ['Chicken Mayo Sandwich'] }]]) }));
  const sty = (sel, prop) => p.locator(sel).first().evaluate((el, pr) => getComputedStyle(el).getPropertyValue(pr), prop);
  assert.match(await sty('body', 'background-image'), /repeating-linear-gradient/);               // stripes run behind the whole page
  assert.equal(await p.locator('.stripes').count(), 0);                                           // the old top and bottom bands are gone
  assert.equal(await sty('.shell', 'background-color'), 'rgb(255, 252, 245)');                    // one cream panel holds the menu and the order box
  assert.notEqual(await sty('.shell', 'border-top-left-radius'), '0px');
  assert.equal(await sty('.item', 'background-color'), 'rgb(255, 241, 247)');                     // cards are a light pink so they stand out on it
  assert.equal(await sty('.order-col', 'background-color'), 'rgb(255, 241, 247)');
  assert.equal(await sty('footer', 'background-color'), 'rgb(255, 252, 245)');                    // the phone numbers are on cream, never on the stripes
  assert.equal(await sty('.hero', 'background-color'), 'rgb(255, 252, 245)');
  const parts = rgb => rgb.match(/\d+/g).slice(0, 3).map(Number);
  const lum2 = rgb => { const [r, g, bl] = parts(rgb).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const ratio2 = (x, y) => (Math.max(lum2(x), lum2(y)) + 0.05) / (Math.min(lum2(x), lum2(y)) + 0.05);
  for (const [sel, bgSel] of [['.item .nm', '.item'], ['.item .pr', '.item'], ['.cutoff', '.cutoff'], ['#menuTitle', '.shell'], ['.order-col h2', '.order-col'], ['.order-col .fine', '.order-col'], ['footer', 'footer'], ['.empty-lines', '.order-col'], ['.hint', '.order-col']]) {
    const fg = await sty(sel, 'color'), bg = await sty(bgSel, 'background-color');
    assert.ok(ratio2(fg, bg) >= 4.5, sel + ' is readable: ' + fg + ' on ' + bg + ' = ' + ratio2(fg, bg).toFixed(1));
  }
  const sh = await p.locator('.shell').boundingBox(), vw = 1200;
  assert.ok(sh.x > 20 && sh.x + sh.width < vw - 20, 'stripes show on both sides of the panel');
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 1200));
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/customer-B-desktop.png' });
  await srv.close();

  // 8. phone: no sideways scrolling, big tap targets, the order bar leads to the order box
  ({ p, srv } = await open({ width: 360 }));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'no horizontal scroll');
  { const shp = await p.locator('.shell').boundingBox(); assert.ok(shp.x >= 8 && shp.x + shp.width <= 352, 'a stripe margin on each side of the panel on a phone: ' + JSON.stringify(shp)); }
  const addBox = await p.locator(MAYO + ' [data-add]').boundingBox();
  assert.ok(addBox.height >= 44 && addBox.width >= 44, 'add button is at least 44px: ' + JSON.stringify(addBox));
  assert.equal(await p.locator('#cartBar').isVisible(), false);
  await p.click(MAYO + ' [data-add]');
  assert.equal(await p.locator('#cartBar').isVisible(), true);
  assert.match(await text(p, '#cartBar'), /1 item\s*·\s*₹60/);
  const stepBox = await p.locator(MAYO + ' [data-inc]').boundingBox();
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
  assert.match(await text(p, '#problem'), /couldn't load the menu/);          // not "not posted yet"
  assert.equal(await text(p, '#phone1'), '98199 02286'); assert.equal(await text(p, '#phone2'), '99201 02286');
  assert.equal(await p.getAttribute('#phone1', 'href'), 'tel:+919819902286');
  await srv.close();

  // 11. best sellers: a gold tag beside the item's name, on posted days
  const BEST = ['siteDays/best-sellers', { published: true, kind: 'bestSellers', names: ['Chicken Mayo Sandwich', 'chicken croquette'], windowDays: 60, updatedAt: 1 }];
  ({ p, srv } = await open({ seed: SEED.concat([BEST]) }));
  assert.equal(await p.locator('.best').count(), 2);
  assert.equal(await p.locator('.ribbon').count(), 0);                                                  // no corner ribbon on the tile
  assert.equal(await p.locator('#itemList .item', { hasText: 'Chicken Croquette' }).locator('.best').textContent(), 'Best seller');
  assert.equal(await p.locator('#itemList .item', { hasText: 'Chicken Mayo Sandwich' }).locator('.best').count(), 1);
  assert.equal(await p.locator('#itemList .item', { hasText: 'Custard Caramel' }).locator('.best').count(), 0);
  assert.match(await text(p, MAYO), /Chicken Mayo Sandwich\s*Best seller/);            // beside the name
  // gold, with dark text that is easy to read on it
  const colours = await p.locator('.best').first().evaluate(el => { const c = getComputedStyle(el); return [c.backgroundColor, c.color]; });
  assert.equal(colours[0], 'rgb(242, 193, 78)');
  const lum = rgb => { const [r, g, bl] = rgb.match(/\d+/g).map(Number).map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const ratio = (a, c) => (Math.max(lum(a), lum(c)) + 0.05) / (Math.min(lum(a), lum(c)) + 0.05);
  assert.ok(ratio(colours[0], colours[1]) >= 7, 'gold tag text contrast ' + ratio(colours[0], colours[1]).toFixed(1));
  await p.click(MAYO + ' [data-add]');                                                           // ordering still works
  assert.equal(await text(p, '#total'), '₹60');
  await srv.close();
  ({ p, srv } = await open({ width: 360, seed: SEED.concat([BEST]) }));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 360), 'the tag does not widen the page');
  const addB = await p.locator(MAYO + ' [data-add]').boundingBox();
  assert.ok(addB.height >= 44 && addB.width >= 44);
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/customer-best.png' });
  await srv.close();
  // no list, an unpublished one, or an unreadable one: no tags and no problems
  for (const seed of [SEED, SEED.concat([['siteDays/best-sellers', { published: false, names: ['Chicken Mayo Sandwich'] }]])]) {
    ({ p, srv } = await open({ seed }));
    assert.equal(await p.locator('.best').count(), 0);
    assert.equal(await p.locator('#itemList .item').count(), 3);
    await srv.close();
  }
  ({ p, srv } = await open({ seed: SEED.concat([BEST]), denyPath: 'siteDays/best-sellers' }));
  assert.equal(await p.locator('.best').count(), 0);
  assert.equal(await p.locator('#itemList .item').count(), 3);
  await srv.close();

  // 15. nothing about the customer is kept on the phone any more; details saved by an earlier version are cleared
  ({ p, srv, wa } = await open());
  await p.evaluate(() => localStorage.setItem('amy-customer', JSON.stringify({ name: 'Old', phone: '9876543210' })));
  await p.reload(); await p.waitForSelector('#menuWrap:not([hidden])');
  assert.equal(await p.evaluate(() => localStorage.getItem('amy-customer')), null);
  await p.click('#itemList .item:nth-child(1) [data-add]');
  await fillOrder(p, 'less spicy'); await p.click('#sendBtn'); await until(() => wa.length === 1);
  assert.equal(await p.evaluate(() => localStorage.getItem('amy-customer')), null);
  assert.equal(await p.evaluate(() => Object.keys(localStorage).length), 0);                       // nothing at all is stored
  await srv.close();

  // 16. the way to biteFlow shows only on a phone where the owner is signed in; there is no sign-in on this page
  ({ p, srv } = await open());
  assert.equal(await p.locator('#ownerLink').isVisible(), false);
  assert.equal(await p.locator('input[type=password], #loginForm').count(), 0);
  await srv.close();
  ({ p, srv } = await open({ seed: SEED }));
  await p.evaluate(() => { window.__authUser = { email: 'owner@example.com' }; });
  await p.addInitScript(() => { window.__authUser = { email: 'owner@example.com' }; });
  await p.reload(); await p.waitForSelector('#menuWrap:not([hidden])');
  await p.waitForSelector('#ownerLink', { state: 'visible' });
  assert.equal(await p.getAttribute('#ownerLink', 'href'), '../index.html');
  assert.equal(await text(p, '#ownerLink'), 'biteFlow');
  assert.equal(await p.locator('input[type=password], #loginForm').count(), 0);
  const ob = await p.locator('#ownerLink').boundingBox(); assert.ok(ob.height >= 40 && ob.x >= 0 && ob.x + ob.width <= 390);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= 390));
  await srv.close();

  assert.deepEqual(errs, []);
  await b.close();
  console.log('customer OK');
})().catch(e => { console.error(e); process.exit(1); });
