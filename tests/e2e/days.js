// Day bar, per-day numbering and the weekend menu in a real browser (local-only mode).
// Run: NODE_PATH=$(npm root -g) node tests/e2e/days.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { serve } = require('../helpers/serve.js');
const { pickDate } = require('../helpers/pick.js');

(async () => {
  const srv = await serve({ 'firebase-config.js': 'window.FIREBASE_CONFIG = null;' });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.clock.setFixedTime(new Date(2026, 10, 21, 12, 0));       // Saturday 21 Nov 2026
  await p.goto(srv.url);

  const text = s => p.textContent(s);
  const cards = () => p.locator('.col .card').count();
  const makeOrder = async name => {
    await p.click('#newBtn'); await p.fill('#fName', name);
    await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)');
    await p.click('#dlg button[type=submit]');
  };

  // the buttons use the same pink as the website: main buttons deep pink, the rest light pink
  const bgOf = sel => p.locator(sel).evaluate(e => getComputedStyle(e).backgroundColor);
  assert.equal(await bgOf('#newBtn'), 'rgb(199, 59, 133)'); assert.equal(await bgOf('#exportBtn'), 'rgb(255, 227, 239)');
  assert.equal(await bgOf('#wkPrev'), 'rgb(255, 227, 239)');

  // 1. starts on today; the arrows and the calendar button go to any other day
  assert.equal(await text('#wkSmall'), 'Today');
  assert.equal(await text('#wkDate'), 'Sat 21 Nov');
  assert.equal(await text('#wkChip'), 'Open for orders');
  assert.equal(await p.locator('#wkPrev').isDisabled(), false);
  assert.equal(await p.locator('#wkNext').isDisabled(), false);
  assert.equal(await p.locator('#menuChips .mchip').count(), 4);       // the seeded menu belongs to this weekend

  // 2. an order updates the day's totals
  await makeOrder('anna');
  assert.equal(await text('#sumAllN'), '1 order');
  assert.equal(await p.locator('.card .num').first().textContent(), '#1');
  assert.equal(await text('#sumAll'), '₹100'); assert.equal(await text('#sumSold'), '₹0'); assert.equal(await text('#sumPend'), '₹100');   // not delivered yet
  assert.equal(await p.locator('#sumDetails').evaluate(d => d.open), false);
  await p.click('#sumDetails summary');
  assert.match(await text('#sumItems'), /Chicken Cheese Croquette.*1×.*₹100/s);
  await p.click('#sumDetails summary');
  await p.locator('.card [data-act=next]').first().click(); await p.locator('.col[data-status=ready] [data-act=next]').first().click();   // ready, then delivered
  assert.equal(await text('#sumSold'), '₹100'); assert.equal(await text('#sumPend'), '₹0'); assert.equal(await text('#sumSoldN'), '1 delivered');

  // 3. next day: empty board, numbers restart, the order dialog says which day it is for (the menu is still this weekend's)
  await p.click('#wkNext');
  assert.equal(await text('#wkSmall'), 'Tomorrow'); assert.equal(await text('#wkDate'), 'Sun 22 Nov');
  assert.equal(await cards(), 0);
  assert.equal(await p.locator('#menuChips .mchip').count(), 4);
  await p.click('#newBtn');
  assert.equal(await text('#fDay'), 'Sun, 22 Nov 2026');
  assert.equal(await p.locator('#fDay').isDisabled(), true);            // on this device the menu belongs to the weekend on screen
  await p.click('#cancelBtn');
  await makeOrder('bella');
  assert.equal(await p.locator('.card .num').first().textContent(), '#1');
  assert.equal(await text('#sumAllN'), '1 order'); assert.equal(await text('#sumSold'), '₹0');          // each day has its own totals

  // 4. the day after is in the next weekend: no menu yet, copy last weekend's menu
  await p.click('#wkNext');
  assert.equal(await text('#wkDate'), 'Mon 23 Nov'); assert.equal(await text('#wkSmall'), 'Upcoming');
  assert.match(await text('#menuChips'), /No menu yet/);
  await p.click('#prodBtn');
  assert.match(await text('#pTitle'), /^Menu for Sun 29 Nov/);
  assert.match(await text('#copyMenu'), /Copy last weekend's menu\s*\(4 items\)/);
  await p.click('#copyMenu');
  assert.equal(await p.locator('#plist li:not(.empty)').count(), 4);
  await p.click('#pClose');

  // 5. the list of days: days with orders, tomorrow and the day on screen; tap one to go there
  await p.click('#wkTitle');
  assert.equal(await p.locator('#wkPop').isVisible(), true);
  assert.deepEqual(await p.locator('#wkPop [data-day]').evaluateAll(els => els.map(e => e.dataset.day)), ['2026-11-23', '2026-11-22', '2026-11-21']);
  await p.click('#wkPop [data-day="2026-11-21"]');
  assert.equal(await text('#wkSmall'), 'Today'); assert.equal(await p.locator('#wkPop').isVisible(), false);
  assert.match(await p.locator('.card').first().innerText(), /Anna/);
  await p.click('#wkPrev'); assert.equal(await text('#wkSmall'), 'Yesterday');
  await p.click('#wkNext'); assert.equal(await text('#wkSmall'), 'Today');
  await pickDate(p, '#wkJump', '2026-12-01');
  assert.equal(await text('#wkDate'), 'Tue 1 Dec'); assert.equal(await text('#wkSmall'), 'Upcoming');
  await pickDate(p, '#wkJump', '2026-11-21'); assert.equal(await text('#wkSmall'), 'Today');

  // 6. export covers the day being viewed
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  assert.equal(d.suggestedFilename(), 'amylicious-orders-2026-11-21.csv');
  const csv = fs.readFileSync(await d.path(), 'utf8');
  assert.match(csv, /"Day"/); assert.equal((csv.match(/\r\n/g) || []).length, 1);   // header + Anna only

  // 6b. total items: each item's name and how many were ordered on every day; no money, no customers
  const [dt] = await Promise.all([p.waitForEvent('download'), p.click('#exportTotals')]);
  assert.equal(dt.suggestedFilename(), 'amylicious-items-2026-11-21.csv');
  assert.match(await text('#exportTotals'), /Export total items/);
  const tcsv = fs.readFileSync(await dt.path(), 'utf8').replace(/^\uFEFF/, '').split('\r\n');
  assert.deepEqual(tcsv, ['"Item","Quantity"', '"Chicken Cheese Croquette (3 nos)",2', '"Total",2']);
  assert.ok(!tcsv.join('').includes('Anna') && !tcsv.join('').includes('Bella') && !tcsv.join('').includes('₹') && !/\b100\b/.test(tcsv.join('')));   // no customers, no money

  // 7. survives a reload (and opens on today)
  await p.reload();
  assert.equal(await text('#wkSmall'), 'Today');
  assert.equal(await text('#sumAllN'), '1 order');

  // 8. phone: the bar fits without sideways scrolling, the calendar button is easy to hit
  const m = await ctx.newPage(); await m.setViewportSize({ width: 390, height: 800 });
  await m.clock.setFixedTime(new Date(2026, 10, 21, 12, 0));
  await m.goto(srv.url);
  assert.ok(await m.evaluate(() => document.documentElement.scrollWidth <= 390), 'no horizontal scroll');
  const jb = await m.locator('#wkJump').boundingBox(); assert.ok(jb.width >= 44 && jb.height >= 44 && jb.x + jb.width <= 390);

  // 9. products that only exist inside old orders are on the previous menu and can be added back
  const ctx2 = await b.newContext({ viewport: { width: 1100, height: 800 } });
  const r = await ctx2.newPage(); r.on('pageerror', e => errs.push(e.message));
  const longAgo = Date.now() - 40 * 24 * 3600 * 1000;
  await r.addInitScript(old => { if (!localStorage.getItem('biteflow.v1')) localStorage.setItem('biteflow.v1', old); }, JSON.stringify({
    products: [{ id: 'p1', name: 'Croquette', price: 100, c: 0 }],
    orders: [{ id: 'x1', num: 1, status: 'delivered', created: longAgo, name: 'Old', notes: '', items: [{ name: 'Mutton Samosa (3 nos)', qty: 2, price: 90, c: 4 }, { name: 'Croquette', qty: 1, price: 100, c: 0 }] }]
  }));
  await r.goto(srv.url);
  await r.click('#prodBtn');
  assert.equal(await r.locator('#plist li:not(.empty)').count(), 1);               // the menu itself is untouched
  assert.equal(await r.locator('#histWrap').isVisible(), true);
  assert.match(await r.locator('#hlist').innerText(), /Mutton Samosa \(3 nos\)/);
  assert.match(await r.locator('#hlist').innerText(), /₹90/);
  await r.click('#hlist li:has-text("Mutton Samosa") button[data-add]');
  assert.equal(await r.locator('#plist li:not(.empty)').count(), 2);
  assert.equal(await r.inputValue('#plist li:has-text("Mutton Samosa") input'), '90');

  assert.deepEqual(errs, []);
  await b.close(); srv.close();
  console.log('days OK');
})().catch(e => { console.error(e); process.exit(1); });
