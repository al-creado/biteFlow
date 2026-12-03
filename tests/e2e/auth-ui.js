// Sign-in flow in a real browser with a stubbed Firebase SDK backed by the in-memory Firestore.
// Run: NODE_PATH=$(npm root -g) node tests/e2e/auth-ui.js
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { serve } = require('../helpers/serve.js');

const fake = fs.readFileSync(path.resolve(__dirname, '../helpers/fake-fb.js'), 'utf8');
const STUB = `(function(){ const module={exports:{}}; ${fake}
  const server = module.exports.createFakeServer(); const client = server.createClient();
  window.__server = server; window.__client = client; let cb = null, user = null;
  (window.__seed || []).forEach(([k, v]) => server.data.set(k, v));
  if (window.__hangTx) client.hangTransactions(true);
  window.FB = Object.assign({}, client.fb, {
    initializeApp: () => ({}), getAuth: () => ({}),
    onAuthStateChanged: (a, f) => { cb = f; setTimeout(() => f(user), 0); return () => {}; },
    signInWithEmailAndPassword: async (a, e, p) => { if (p !== 'good') { const x = new Error('bad'); x.code = 'auth/invalid-credential'; throw x; } user = { email: e }; cb(user); },
    GoogleAuthProvider: function () {}, signInWithPopup: async () => { user = { email: 'g@example.com' }; cb(user); },
    signOut: async () => { user = null; cb(null); },
    initializeFirestore: () => client.db, getFirestore: () => client.db,
    persistentLocalCache: () => ({}), persistentMultipleTabManager: () => ({}),
    sendPasswordResetEmail: async (a, e) => { window.__reset = e; },
    onSnapshot: (ref, ...a) => { let un = () => {}; setTimeout(() => { un = client.fb.onSnapshot(ref, ...a); }, window.__delay || 0); return () => un(); }
  });
})();`;

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const open = async (overrides, ctxOpts) => {
    const srv = await serve(overrides);
    const ctx = await b.newContext({ viewport: { width: 1100, height: 800 }, ...ctxOpts });
    const p = await ctx.newPage();
    p.on('pageerror', e => errs.push(e.message));
    await p.goto(srv.url);
    return { p, srv };
  };

  // 1. no config: local-only mode, no login screen
  let t = await open({ 'firebase-config.js': 'window.FIREBASE_CONFIG = null;' });
  assert.equal(await t.p.locator('#login').isVisible(), false);
  assert.equal(await t.p.textContent('#syncPill .pill-t'), 'Local only');
  t.srv.close();

  // 2. configured: login screen, wrong password, then success
  t = await open({ 'firebase-config.js': "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};", 'vendor/firebase.js': STUB });
  const p = t.p;
  await p.waitForSelector('#loginForm', { state: 'visible' });
  assert.equal(await p.locator('#googleBtn').isVisible(), true);   // http page: Google offered
  await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'nope'); await p.click('#loginSubmit');
  await p.waitForFunction(() => document.querySelector('#loginErr').textContent.length > 0);
  assert.equal(await p.textContent('#loginErr'), 'Wrong email or password.');
  await p.fill('#loginPass', 'good'); await p.click('#loginSubmit');
  await p.waitForSelector('#login', { state: 'hidden' });
  await p.waitForFunction(() => document.querySelector('#syncPill .pill-t').textContent === 'Synced');

  // 3. an order made while signed in lands in the (fake) cloud and survives sign-out / sign-in
  await p.evaluate(() => window.__client.fb.setDoc(window.__client.fb.doc(null, 'products', 'p1'), { name: 'Croquette', price: 100, c: 0 }));
  await p.click('#newBtn'); await p.click('#lines .line .dd-btn'); await p.click('.dd-list:not([hidden]) li:nth-child(1)');
  await p.click('#dlg button[type=submit]');
  await p.waitForSelector('.col[data-status=new] .card');
  assert.equal(await p.evaluate(() => window.__server.count('orders')), 1);
  await p.click('#syncPill'); assert.match(await p.textContent('#aEmail'), /shop@example.com/);
  await p.click('#signOutBtn');
  await p.waitForSelector('#loginForm', { state: 'visible' });
  assert.equal(await p.locator('.card').count(), 0);                // board cleared when signed out
  await p.fill('#loginEmail', 'shop@example.com'); await p.fill('#loginPass', 'good'); await p.click('#loginSubmit');
  await p.waitForSelector('.col[data-status=new] .card');

  // 4. a rejected (not allowlisted) account is signed out with a clear message
  await p.evaluate(() => window.__client.failSnapshots({ code: 'permission-denied' }));
  await p.waitForSelector('#loginForm', { state: 'visible' });
  assert.equal(await p.textContent('#loginErr'), 'This account is not allowed to use Amylicious.');

  // 5. offline sign-in message
  await p.evaluate(() => { window.FB.signInWithEmailAndPassword = async () => { const x = new Error('n'); x.code = 'auth/network-request-failed'; throw x; }; });
  await p.fill('#loginPass', 'good'); await p.click('#loginSubmit');
  await p.waitForFunction(() => /No internet/.test(document.querySelector('#loginErr').textContent));
  t.srv.close();

  // 6. a device with old local data is offered an upload once, numbers kept, nothing duplicated
  const NOW = Date.now();
  const LEGACY = JSON.stringify({ next: 6, products: [{ name: 'Croquette', price: 100 }],
    orders: [{ id: 1, num: 4, status: 'ready', created: NOW - 1000, name: 'B', notes: '', items: [{ name: 'Croquette', qty: 2, price: 100 }] },
             { id: 2, num: 3, status: 'new', created: NOW - 2000, name: 'A', notes: '', items: [{ name: 'Croquette', qty: 1, price: 100 }] }] });
  t = await open({ 'firebase-config.js': "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};", 'vendor/firebase.js': STUB },
    {});
  const q = t.p;
  await q.evaluate(l => localStorage.setItem('biteflow.v1', l), LEGACY);
  await q.reload();
  await q.waitForSelector('#loginForm', { state: 'visible' });
  await q.fill('#loginEmail', 'shop@example.com'); await q.fill('#loginPass', 'good'); await q.click('#loginSubmit');
  await q.waitForSelector('#idlg[open]');
  assert.match(await q.textContent('#iText'), /2 orders and 1 product /);
  await q.click('#iUpload');
  await q.waitForSelector('#idlg', { state: 'hidden' });
  assert.equal(await q.evaluate(() => window.__server.count('orders')), 2);
  assert.deepEqual(await q.evaluate(() => [...window.__server.data].filter(([k]) => k.startsWith('orders/')).map(([, v]) => v.num).sort()), [3, 4]);
  assert.equal(await q.evaluate(() => localStorage.getItem('biteflow.import.shop@example.com')), 'done');
  assert.equal(await q.evaluate(() => !!localStorage.getItem('biteflow.v1')), true);   // local copy kept as a backup
  await q.click('#syncPill'); await q.click('#signOutBtn');
  await q.waitForSelector('#loginForm', { state: 'visible' });
  await q.fill('#loginPass', 'good'); await q.click('#loginSubmit');
  await q.waitForSelector('.col[data-status=new] .card');
  await q.waitForTimeout(400);
  assert.equal(await q.locator('#idlg[open]').count(), 0);   // not offered again
  t.srv.close();

  // 7. loading state until first data, forgot-password, and a sync error shows 'Sync problem'
  t = await open({ 'firebase-config.js': "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};", 'vendor/firebase.js': STUB });
  const r = t.p;
  await r.waitForSelector('#loginForm', { state: 'visible' });
  await r.click('#forgotBtn');
  assert.equal(await r.textContent('#loginErr'), 'Type your email above first.');
  await r.fill('#loginEmail', 'shop@example.com'); await r.click('#forgotBtn');
  await r.waitForFunction(() => /reset link/.test(document.querySelector('#loginInfo').textContent));
  assert.equal(await r.evaluate(() => window.__reset), 'shop@example.com');
  await r.evaluate(() => { window.__delay = 700; });
  await r.fill('#loginPass', 'good'); await r.click('#loginSubmit');
  await r.waitForSelector('#login[data-state=loading]', { state: 'visible' });
  assert.equal(await r.textContent('#syncPill .pill-t'), 'Syncing');            // not "Synced" while nothing has loaded
  assert.equal(await r.locator('.col').first().isVisible(), true);              // board is behind the overlay, never exposed
  await r.waitForSelector('#login', { state: 'hidden' });
  await r.waitForFunction(() => document.querySelector('#syncPill .pill-t').textContent === 'Synced');
  await r.evaluate(() => window.__client.failSnapshots({ code: 'resource-exhausted' }));
  await r.waitForFunction(() => document.querySelector('#syncPill .pill-t').textContent === 'Sync problem');
  assert.equal(await r.locator('#login').isVisible(), false);                   // stays signed in, board still usable
  t.srv.close();

  // 8. orders from the website: shown as "New" with a Website chip until numbered, then #n; the owner can still edit them
  const WEEKKEY = (() => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + (7 - d.getDay()) % 7); const p2 = n => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); })();
  const webOrder = { status: 'new', provisional: true, num: 0, source: 'website', created: Date.now(), forDate: WEEKKEY, week: WEEKKEY, name: 'Priya', phone: '9876543210', notes: 'Website order for Thu 3 Dec · 98765 43210', items: [{ name: 'Chicken Mayo Sandwich', qty: 2, price: 60 }] };
  const web = async hang => {
    const srv2 = await serve({ 'firebase-config.js': "window.FIREBASE_CONFIG = {apiKey:'k', projectId:'p'};", 'vendor/firebase.js': STUB });
    const ctx2 = await b.newContext({ viewport: { width: 1100, height: 800 } });
    const w = await ctx2.newPage(); w.on('pageerror', e => errs.push(e.message));
    await w.addInitScript(([seed, h]) => { window.__seed = seed; window.__hangTx = h; }, [[['orders/web-1', webOrder]], hang]);
    await w.goto(srv2.url); await w.waitForSelector('#loginForm', { state: 'visible' });
    await w.fill('#loginEmail', 'shop@example.com'); await w.fill('#loginPass', 'good'); await w.click('#loginSubmit');
    await w.waitForSelector('.col[data-status=new] .card');
    return { w, srv2 };
  };
  let h = await web(true);
  assert.equal(await h.w.textContent('.card .num'), 'New');
  assert.equal(await h.w.textContent('.card .webchip'), 'Website');
  assert.match(await h.w.locator('.card').innerText(), /Priya/);
  assert.match(await h.w.locator('.card').innerText(), /98765 43210/);                  // the notes on the card carry the phone number
  h.srv2.close();
  h = await web(false);
  await h.w.waitForFunction(() => document.querySelector('.card .num').textContent === '#1');
  assert.equal(await h.w.textContent('.card .webchip'), 'Website');                    // the chip stays after numbering
  await h.w.click('.card [data-act=edit]');
  assert.match(await h.w.inputValue('#fNotes'), /98765 43210/);                          // phone and day are in the notes field
  await h.w.click('#cancelBtn');
  await h.w.click('.card [data-act=next]');
  await h.w.waitForSelector('.col[data-status=ready] .card');                            // it moves through the board like any order
  h.srv2.close();

  assert.deepEqual(errs, []);
  await b.close();
  console.log('auth-ui OK');
})().catch(e => { console.error(e); process.exit(1); });
