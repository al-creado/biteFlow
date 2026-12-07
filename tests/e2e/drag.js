// Dragging an order card between New / Ready / Delivered (mouse and touch). Run: NODE_PATH=$(npm root -g) node tests/e2e/drag.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const { serve } = require('../helpers/serve.js');
(async () => {
  const srv = await serve({ 'firebase-config.js': 'window.FIREBASE_CONFIG = null;' });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 } });
  const p = await ctx.newPage(); const errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(srv.url);
  const count = s => p.locator(`.col[data-status=${s}] .card`).count();
  for (const n of ['Asha', 'Ben']) {
    await p.click('#newBtn'); await p.fill('#fName', n);
    await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)');
    await p.click('#dlg button[type=submit]');
  }
  assert.equal(await count('new'), 2);
  const drag = async (card, col, steps = 8) => {
    const a = await card.boundingBox(), t = await p.locator(`.col[data-status=${col}]`).boundingBox();
    await p.mouse.move(a.x + 40, a.y + a.height / 2 - 14); await p.mouse.down();
    await p.mouse.move(t.x + 30, t.y + 70, { steps }); 
    return t;
  };
  assert.equal(await p.evaluate(() => getComputedStyle(document.querySelector('main .card')).userSelect), 'none');
  // a press then a small wiggle on the text must not select anything
  const w = await p.locator('.col[data-status=new] .card').first().boundingBox();
  await p.mouse.move(w.x + 40, w.y + 40); await p.mouse.down(); await p.mouse.move(w.x + 120, w.y + 44, { steps: 4 }); await p.mouse.up();
  assert.equal(await p.evaluate(() => String(getSelection())), '');
  // 1. drag New -> Ready, the column lights up while hovering, and the ghost follows
  await drag(p.locator('.col[data-status=new] .card', { hasText: 'Asha' }), 'ready');
  assert.equal(await p.locator('.col[data-status=ready].drop').count(), 1);
  assert.equal(await p.locator('.drag-ghost').count(), 1);
  assert.equal(await p.evaluate(() => String(getSelection())), '', 'dragging must not select the card text');
  await p.mouse.up();
  assert.equal(await count('ready'), 1); assert.equal(await count('new'), 1);
  assert.equal(await p.locator('.drag-ghost').count(), 0);
  assert.equal(await p.locator('.col.drop').count(), 0);
  // 2. Ready -> Delivered, and straight back to New
  await drag(p.locator('.col[data-status=ready] .card'), 'delivered'); await p.mouse.up();
  assert.equal(await count('delivered'), 1);
  await drag(p.locator('.col[data-status=delivered] .card'), 'new'); await p.mouse.up();
  assert.equal(await count('new'), 2);
  // 3. dropping outside any column, or in the same one, changes nothing; a plain click does not drag
  const c = p.locator('.col[data-status=new] .card').first(); const a = await c.boundingBox();
  await p.mouse.move(a.x + 40, a.y + 20); await p.mouse.down(); await p.mouse.move(5, 5, { steps: 6 }); await p.mouse.up();
  assert.equal(await count('new'), 2);
  await p.mouse.click(a.x + 40, a.y + 20); assert.equal(await count('new'), 2);
  // 4. the buttons on a card still work (and do not start a drag)
  await p.locator('.col[data-status=new] .card [data-act=next]').first().click();
  assert.equal(await count('ready'), 1);
  // 4b. drag to delete: a bin appears while dragging, the card crumples when it is close, and dropping on it deletes the order
  assert.equal(await p.locator('#bin').isVisible(), false);
  const before = await count('ready') + await count('new') + await count('delivered');
  const bc = a2 => ({ x: a2.x + a2.width / 2, y: a2.y + a2.height / 2 });
  let card = p.locator('.card').first(); let cb = await card.boundingBox();
  await p.mouse.move(cb.x + 40, cb.y + cb.height / 2 - 14); await p.mouse.down(); await p.mouse.move(cb.x + 60, cb.y + 80, { steps: 5 });
  assert.equal(await p.locator('#bin').isVisible(), true);
  const bb = await p.locator('#bin').boundingBox(); assert.ok(bb.y + bb.height <= 800 && bb.x >= 0, 'the bin is on screen');
  assert.equal(await p.locator('.drag-ghost.crumple').count(), 0);                      // far from the bin: the card is normal
  await p.mouse.move(bc(bb).x, bc(bb).y - 200, { steps: 6 }); await p.mouse.move(bc(bb).x, bc(bb).y - 60, { steps: 6 });
  assert.equal(await p.locator('.drag-ghost.crumple').count(), 1, 'the card crumples when it is close');
  assert.equal(await p.locator('.paper-ball.on').count(), 1, 'and a paper ball takes its place');
  await p.waitForTimeout(450);
  const ball = await p.locator('.paper-ball').boundingBox();
  assert.ok(ball.width > 50 && ball.width < 110 && Math.abs(ball.width - ball.height) < 12, 'a small ball: ' + JSON.stringify(ball));
  assert.equal(await p.locator('.drag-ghost').evaluate(e => getComputedStyle(e).opacity), '0');   // the card has gone
  assert.equal(await p.locator('#bin.open').count(), 1, 'the bin lid opens');
  await p.mouse.move(bc(bb).x + 400, bc(bb).y - 300, { steps: 6 });                      // moving away un-crumples it
  assert.equal(await p.locator('.drag-ghost.crumple').count(), 0); assert.equal(await p.locator('#bin.open').count(), 0); assert.equal(await p.locator('.paper-ball.on').count(), 0);
  await p.waitForTimeout(450);
  assert.ok((await p.locator('.drag-ghost').boundingBox()).width > 200, 'and opens back out into the card');
  await p.keyboard.press('Escape'); await p.mouse.up();
  assert.equal(await p.locator('#bin').isVisible(), false);
  assert.equal(await count('ready') + await count('new') + await count('delivered'), before);   // Esc: nothing deleted
  card = p.locator('.card').first(); cb = await card.boundingBox();
  await p.mouse.move(cb.x + 40, cb.y + cb.height / 2 - 14); await p.mouse.down(); await p.mouse.move(cb.x + 60, cb.y + 80, { steps: 5 });
  const b2 = await p.locator('#bin').boundingBox();
  await p.mouse.move(bc(b2).x, bc(b2).y - 120, { steps: 8 }); await p.mouse.move(bc(b2).x, bc(b2).y, { steps: 6 });
  await p.mouse.up();
  await p.waitForFunction(() => document.querySelectorAll('.drag-ghost, .paper-ball').length === 0, null, { timeout: 3000 });   // the ball dropped into the bin
  assert.equal(await count('ready') + await count('new') + await count('delivered'), before - 1);
  await p.waitForFunction(() => document.getElementById('bin').hidden, null, { timeout: 3000 });   // then the bin goes away

  // 5. it survives a reload (saved like any status change)
  await p.reload(); assert.equal(await count('ready'), 1);
  // 6. touch: a quick swipe still scrolls (no drag); a press-and-hold then move drags
  const tctx = await b.newContext({ viewport: { width: 390, height: 800 }, hasTouch: true });
  const t = await tctx.newPage(); t.on('pageerror', e => errs.push(e.message));
  await t.addInitScript(() => localStorage.setItem('x', '1'));
  await t.goto(srv.url);
  await t.click('#newBtn'); await t.fill('#fName', 'Cy'); await t.click('#lines .line .dd-btn'); await t.click('.dd-list:not([hidden]) li:nth-child(1)'); await t.click('#dlg button[type=submit]');
  const cd = await t.locator('.col[data-status=new] .card').boundingBox();
  const cdp = await tctx.newCDPSession(t);
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  await touch('touchStart', cd.x + 30, cd.y + 20); await touch('touchMove', cd.x + 30, cd.y + 60); await touch('touchEnd');   // swipe: no hold
  assert.equal(await t.locator('.col[data-status=new] .card').count(), 1);
  await t.evaluate(() => document.querySelector('.col[data-status=new] .card').scrollIntoView({ block: 'center' })); await t.waitForTimeout(100);   // the summary panel pushes the board down the phone screen
  const cd2 = await t.locator('.col[data-status=new] .card').boundingBox();
  await touch('touchStart', cd2.x + 30, cd2.y + 20); await t.waitForTimeout(450);
  await touch('touchMove', 200, 700); await touch('touchMove', 200, 760);                    // hold near the bottom: the page scrolls
  await t.waitForFunction(() => document.querySelector('.col[data-status=ready]').getBoundingClientRect().top < 450);
  const tgt = await t.locator('.col[data-status=ready]').boundingBox();
  const y = Math.max(120, tgt.y + 60); await touch('touchMove', 200, y); await touch('touchMove', 200, y + 5); await touch('touchEnd');
  await t.waitForFunction(() => document.querySelectorAll('.col[data-status=ready] .card').length === 1);
  assert.deepEqual(errs, []);
  await b.close(); await srv.close(); console.log('drag OK');
})().catch(e => { console.error(e); process.exit(1); });
