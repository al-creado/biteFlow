// Browser regression test for local-only mode. Run: NODE_PATH=$(npm root -g) node tests/e2e/local-flow.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { serve } = require('../helpers/serve.js');

(async () => {
  // no Firebase config => the app runs in local-only mode
  const srv = await serve({ 'firebase-config.js': 'window.FIREBASE_CONFIG = null;' });
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('console', m => m.type() === 'error' && errs.push(m.text()));
  await p.goto(srv.url);
  assert.equal(await p.textContent('#syncPill .pill-t'), 'Local only');

  const count = s => p.locator(`.col[data-status=${s}] .card`).count();
  const text = s => p.textContent(s);
  // seeded menu on a fresh device
  await p.click('#prodBtn');
  assert.equal(await p.locator('#plist li').count(), 4);
  await p.fill('#pName', 'Brownie'); await p.fill('#pPrice', '60'); await p.press('#pPrice', 'Enter');
  await p.fill('#plist li:nth-child(1) input', '110'); await p.press('#plist li:nth-child(1) input', 'Tab');
  // previous menu: a removed product stays on the list and comes back with its price
  assert.equal(await p.locator('#histWrap').isVisible(), false);                 // nothing removed yet
  await p.click('#plist li:has-text("Brownie") button[data-del]');
  assert.equal(await p.locator('#plist li').count(), 4);
  assert.equal(await p.locator('#histWrap').isVisible(), true);
  assert.match(await p.locator('#hlist').innerText(), /Brownie/); assert.match(await p.locator('#hlist').innerText(), /₹60/);
  await p.click('#hlist li:has-text("Brownie") button[data-add]');
  assert.equal(await p.locator('#plist li').count(), 5);
  assert.equal(await p.inputValue('#plist li:has-text("Brownie") input'), '60');
  assert.equal(await p.locator('#histWrap').isVisible(), false);                 // everything is on the menu again
  // wipe the whole menu, then bring it all back at once
  for (let i = 0; i < 5; i++) await p.click('#plist li button[data-del]');
  assert.equal(await p.locator('#plist li.empty').count(), 1);
  assert.equal(await p.locator('#hlist li').count(), 5);
  await p.click('#histAll');
  assert.equal(await p.locator('#plist li:not(.empty)').count(), 5);
  assert.equal(await p.inputValue('#plist li:has-text("Brownie") input'), '60');
  // a typo can be dropped from the previous menu for good
  await p.fill('#pName', 'Typo item'); await p.fill('#pPrice', '1'); await p.press('#pPrice', 'Enter');
  await p.click('#plist li:has-text("Typo item") button[data-del]');
  await p.click('#hlist li:has-text("Typo item") button[data-forget]');
  assert.equal(await p.locator('#hlist li').count(), 0);
  await p.click('#pClose');

  // create an order: 3 x first product (110) + 1 x Brownie (60) = 390
  await p.click('#newBtn'); await p.fill('#fName', 'priya'); await p.press('#fName', 'Tab');
  await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)');
  await p.click('.step[data-d="1"]'); await p.click('.step[data-d="1"]');
  await p.click('#addLine'); await p.click('#lines .line:nth-child(2) .dd-btn');
  await p.click('.dd-list:not([hidden]) li:has-text("Brownie")');
  assert.equal((await p.textContent('#dtotal')).replace(/\s/g, ''), '₹390');
  await p.click('#dlg button[type=submit]');
  assert.equal(await count('new'), 1);
  const txt = await p.locator('.col[data-status=new] .card').innerText();
  assert.match(txt, /Priya/); assert.match(txt, /₹390/);

  // move forward New -> Ready -> Delivered
  await p.click('.col[data-status=new] [data-act=next]');
  assert.equal(await count('ready'), 1);
  await p.click('.col[data-status=ready] [data-act=next]');
  assert.equal(await count('delivered'), 1);

  // edit quantity on the delivered order: 3 -> 4 gives 500
  await p.click('.col[data-status=delivered] [data-act=edit]');
  await p.click('#lines .line:nth-child(1) .step[data-d="1"]');
  assert.equal((await p.textContent('#dtotal')).replace(/\s/g, ''), '₹500');
  await p.click('#dlg button[type=submit]');
  assert.match(await p.locator('.col[data-status=delivered] .card').innerText(), /₹500/);

  // persistence
  await p.reload();
  assert.equal(await count('delivered'), 1);

  // export
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('#exportBtn')]);
  const csv = fs.readFileSync(await d.path(), 'utf8');
  assert.match(csv, /"Total"/); assert.match(csv, /,500,/);

  // the app's own pop-ups instead of the browser's: no native dialogs, same style, safe defaults
  let natives = 0; p.on('dialog', d => { natives++; d.dismiss(); });
  const cd = p.locator('#cdlg[open]');
  await p.click('#prodBtn');
  assert.equal(await p.locator('.pp input').first().getAttribute('type'), 'text');             // price boxes are plain boxes (no browser arrows) with a number keypad on phones
  assert.equal(await p.locator('.pp input').first().getAttribute('inputmode'), 'decimal');
  await p.click('#pClose');
  // delete an order: Cancel and Escape keep it, Delete removes it
  await p.click('.col[data-status=delivered] [data-act=edit]');
  await p.click('#delBtn');
  assert.equal(await cd.count(), 1);
  assert.equal(await text('#cMsg'), 'Delete this order?');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'cNo');                  // Cancel is focused, so Enter cannot delete by accident
  assert.equal(await p.locator('#cYes').textContent(), 'Delete');
  assert.equal(await p.locator('#cYes.danger').count(), 1);
  await p.click('#cNo');
  assert.equal(await cd.count(), 0); assert.equal(await p.locator('#dlg[open]').count(), 1);   // the edit window is still there
  assert.equal(await count('delivered'), 1);
  await p.click('#delBtn'); await p.keyboard.press('Escape');
  assert.equal(await cd.count(), 0); assert.equal(await count('delivered'), 1);
  await p.click('#delBtn'); await p.click('#cYes');
  assert.equal(await cd.count(), 0); assert.equal(await p.locator('#dlg[open]').count(), 0);
  assert.equal(await count('delivered'), 0);
  // "nothing ticked" warning: one OK button, the order window stays open
  await p.click('#newBtn');
  await p.click('#dlg button[type=submit]');
  assert.equal(await cd.count(), 1);
  assert.equal(await text('#cMsg'), 'Add at least one product with a quantity.');
  assert.equal(await p.locator('#cNo').isVisible(), false);
  assert.equal(await p.locator('#cYes').textContent(), 'OK'); assert.equal(await p.locator('#cYes.primary').count(), 1);
  await p.click('#cYes');
  assert.equal(await cd.count(), 0); assert.equal(await p.locator('#dlg[open]').count(), 1);
  await p.click('#cancelBtn');
  // clear delivered orders: asks first, names the weekend
  await p.click('#newBtn'); await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)'); await p.click('#dlg button[type=submit]');
  await p.click('.col[data-status=new] [data-act=next]'); await p.click('.col[data-status=ready] [data-act=next]');
  assert.equal(await count('delivered'), 1);
  await p.click('#clearBtn');
  assert.match(await text('#cMsg'), /^Remove all delivered orders from (Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d{1,2} [A-Z][a-z]{2}\?$/);
  assert.equal(await p.locator('#cYes').textContent(), 'Remove');
  await p.click('#cNo'); assert.equal(await count('delivered'), 1);
  await p.click('#clearBtn'); await p.click('#cYes'); assert.equal(await count('delivered'), 0);
  assert.equal(natives, 0, 'the browser\'s own dialogs were never used');
  assert.ok(await p.locator('#cdlg').evaluate(el => getComputedStyle(el).borderTopColor !== 'rgb(0, 0, 0)'), 'styled like the other windows');

  // text boxes are checked as you type
  await p.click('#newBtn');
  await p.fill('#fName', 'x'.repeat(100)); assert.equal((await p.inputValue('#fName')).length, 60);
  await p.fill('#fNotes', 'a\nb\tc'); assert.equal(await p.inputValue('#fNotes'), 'a b c');
  await p.fill('#fNotes', 'z'.repeat(300)); assert.equal((await p.inputValue('#fNotes')).length, 200);
  await p.fill('#fName', 'Table 4'); assert.equal(await p.inputValue('#fName'), 'Table 4');   // shop names like "Table 4" are fine here
  await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)');
  const q = p.locator('#lines .line .qty');
  await q.fill('150'); await q.blur(); assert.equal(await q.inputValue(), '15');                // at most two digits
  await q.fill('0'); await q.blur(); assert.equal(await q.inputValue(), '1');
  await q.fill(''); await q.blur(); assert.equal(await q.inputValue(), '1');
  await q.fill('7'); await p.click('#lines .step[data-d="1"]'); assert.equal(await q.inputValue(), '8');
  await q.fill('99'); await p.click('#lines .step[data-d="1"]'); assert.equal(await q.inputValue(), '99');   // the plus stops at 99
  await q.fill('1'); await p.click('#lines .step[data-d="-1"]'); assert.equal(await q.inputValue(), '1');      // and the minus at 1
  await p.click('#cancelBtn');
  // the menu: a missing name or price is explained, prices are cleaned and saved clean
  await p.click('#prodBtn');
  await p.fill('#pName', 'x'.repeat(120)); assert.equal((await p.inputValue('#pName')).length, 80);
  await p.fill('#pName', ''); await p.click('#pform button');
  assert.equal(await text('#pErr'), 'Please type a product name.');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'pName');
  await p.fill('#pName', 'Plain Roll'); await p.click('#pform button');
  assert.equal(await text('#pErr'), 'Please enter a price.');
  assert.equal(await p.evaluate(() => document.activeElement.id), 'pPrice');
  assert.equal(await p.getAttribute('#pPrice', 'aria-invalid'), 'true');
  await p.locator('#pPrice').pressSequentially('60.456abc');
  assert.equal(await p.inputValue('#pPrice'), '60.45');
  assert.equal(await text('#pErr'), '');
  await p.click('#pform button');
  assert.equal(await p.inputValue('#plist li:has-text("Plain Roll") input'), '60.45');
  const pp = p.locator('#plist li:has-text("Plain Roll") input');
  await pp.fill('-12abc'); assert.equal(await pp.inputValue(), '12');
  await pp.fill(''); await pp.blur(); assert.equal(await pp.inputValue(), '60.45');           // empty goes back to what it was
  await pp.fill('80'); await pp.press('Tab');
  await p.reload(); await p.click('#prodBtn');
  assert.equal(await p.inputValue('#plist li:has-text("Plain Roll") input'), '80');
  await p.click('#pClose');

  // local-only mode has no account: the Sign out button must really be hidden (not just have the hidden attribute)
  await p.click('#syncPill');
  assert.equal(await p.locator('#signOutBtn').isVisible(), false);
  await p.click('#aClose');

  assert.deepEqual(errs, []);
  await b.close(); srv.close();
  console.log('local-flow OK');
})().catch(e => { console.error(e); process.exit(1); });
