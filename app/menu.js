/* The Menu tab of biteFlow (signed in only): tick the products a day offers, set prices, and publish the day to the website.
   It has no data of its own: products (`siteItems`) and posted days (`siteDays`) come live from the cloud store, and the day
   is the one on biteFlow's day bar. Only unpublished changes are kept here, one draft per day. */
window.MenuView = (function () {
  'use strict';
  const V = window.Validate, Core = window.OrderCore;
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STAR = '<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 3l2.700 5.600 6.100.9-4.400 4.300 1 6.100L12 17l-5.400 2.900 1-6.100L3.200 9.500l6.100-.9z"/></svg>';
  const WRITE_WAIT_MS = 10000;
  const SITE = 'https://al-creado.github.io/biteFlow/order/';

  let store = null, snap = null, onDraft = () => {};
  let drafts = new Map();                 // day -> { picks, cutoff }, only for days with changes that are not published
  let editing = '';                       // the product whose name and usual price are open for editing
  let shownDay = '', stale = false, working = false, bestDone = false;

  const cutoffPicker = Pickers.createTimePicker({ button: $('#cutoff'), label: 'Orders close at', value: Core.DEFAULT_CUTOFF, onChange: v => { draft().cutoff = v; renderStatus(); } });
  const copyPicker = Pickers.createDatePicker({ button: $('#copyDate'), label: 'Copy from' });

  const items = () => (snap && snap.siteItems) || [];
  const days = () => (snap && snap.siteDays) || {};
  const itemById = id => items().find(i => i.id === id);

  // ---------- a day's menu: its draft if it has one, else what is posted, else a fresh start ----------
  function planOf(key) {
    if (drafts.has(key)) return drafts.get(key);
    const day = days()[key];
    return { picks: day ? Core.picksFromDay(day) : Core.defaultPicks(items(), days(), key), cutoff: (day && day.cutoff) || Core.DEFAULT_CUTOFF };
  }
  function draft() {                      // call before changing anything
    if (!drafts.has(snap.day)) drafts.set(snap.day, planOf(snap.day));
    return drafts.get(snap.day);
  }
  const builtOf = (key, now) => { const p = planOf(key); return Core.buildDay(items(), p.picks, p.cutoff, now || 0); };
  const statusOf = key => Core.dayStatus(days()[key], builtOf(key));      // 'draft' | 'live' | 'changed'

  function say(text, bad) { const m = $('#menuMsg'); m.textContent = text; m.hidden = !text; m.classList.toggle('bad', !!bad); }
  // offline, a write is kept on the device and sent later, but it never confirms: say so instead of waiting for ever
  const confirmed = p => new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(Object.assign(new Error('timeout'), { code: 'timeout' })), WRITE_WAIT_MS);
    Promise.resolve(p).then(v => { clearTimeout(t); resolve(v); }, e => { clearTimeout(t); reject(e); });
  });
  const OFFLINE = 'No connection. This is saved on this device and goes to the website when you are back online.';
  const problem = e => (e && e.code === 'permission-denied' ? 'This account is not allowed to change the menu.' : 'Something went wrong. Please try again.');

  // ---------- drawing ----------
  function row(it, plan, best) {
    const p = plan.picks[it.id], on = !!p, open = editing === it.id;
    return `<li class="mp${on ? ' on' : ''}" data-id="${esc(it.id)}">
      <div class="mp-top"><label class="mp-chk"><input type="checkbox" data-on${on ? ' checked' : ''}><span class="mp-nm">${esc(it.name)}${it.active === false ? ' <small>(removed)</small>' : ''}${best.has(Core.nameKey(it.name)) ? ' <span class="best">' + STAR + 'Best seller</span>' : ''}</span></label>
        ${on ? '' : `<span class="mp-base">${Core.money(it.price)}</span>`}<button type="button" data-edit aria-expanded="${open}" aria-label="Edit ${esc(it.name)}">${open ? 'Done' : 'Edit'}</button></div>
      ${on ? `<div class="mp-opts"><label>₹ <input type="text" inputmode="decimal" autocomplete="off" data-price value="${esc(p.price)}" aria-label="Price of ${esc(it.name)} on this day"></label><label class="mp-tick"><input type="checkbox" data-sold${p.soldOut ? ' checked' : ''}> Sold out</label></div>` : ''}
      ${open ? `<div class="mp-edit"><label>Name <input type="text" data-name maxlength="80" autocomplete="off" value="${esc(it.name)}"></label><label>Usual price (₹) <input type="text" inputmode="decimal" autocomplete="off" data-base value="${Number(it.price) || 0}"></label>
        ${it.active === false ? '<button type="button" data-back>Bring back</button>' : '<button type="button" data-remove>Remove product</button>'}</div>` : ''}</li>`;
  }
  const typing = () => { const a = document.activeElement; return !!a && $('#menuList').contains(a) && a.matches('input[type=text]'); };
  // while a finger or mouse button is down the list is not redrawn either, or the button under it would vanish before the tap counts
  // the same while the cursor moves from one box to the next: leaving a box can save it, and that redraw must wait until it has landed
  let pressing = false, moving = false;
  document.addEventListener('pointerdown', e => { if (e.target.closest('#menuList')) pressing = true; }, true);
  ['pointerup', 'pointercancel'].forEach(n => document.addEventListener(n, () => { if (pressing) setTimeout(() => { pressing = false; if (stale && snap) renderList(); }, 0); }, true));
  function renderList(own) {                                // `own`: the redraw is the answer to a tap in the list itself
    if (typing() || ((pressing || moving) && !own)) { stale = true; return; }    // never redraw a box while someone is typing in it
    stale = false;
    const plan = planOf(snap.day), best = Core.bestSellerSet(((days()['best-sellers'] || {}).names) || []);
    const list = Core.pickerItems(items(), { items: Object.keys(plan.picks).map(id => ({ id })) });
    const back = document.activeElement && $('#menuList').contains(document.activeElement) ? [document.activeElement.closest('.mp').dataset.id, ['data-on', 'data-sold', 'data-edit'].find(a => document.activeElement.hasAttribute(a))] : null;
    $('#menuList').innerHTML = list.map(i => row(i, plan, best)).join('');
    $('#menuNone').hidden = list.length > 0;
    if (back && back[1]) { const el = [...$('#menuList').children].find(li => li.dataset.id === back[0]); const f = el && $('[' + back[1] + ']', el); if (f) f.focus(); }
    const gone = items().filter(i => i.active === false).sort((a, b) => a.name.localeCompare(b.name));
    $('#goneBox').hidden = !gone.length;
    $('#goneList').innerHTML = gone.map(i => `<li data-id="${esc(i.id)}"><span>${esc(i.name)} · ${Core.money(i.price)}</span><button type="button" data-back>Bring back</button></li>`).join('');
  }
  function renderStatus() {
    const key = snap.day, saved = days()[key], st = statusOf(key), built = builtOf(key), pub = $('#publish');
    pub.textContent = st === 'changed' ? 'Publish changes' : st === 'live' ? 'Published' : 'Publish';
    pub.disabled = working || st === 'live';
    $('#unpublish').hidden = !(saved && saved.published === true);
    const n = built.items.length, sold = built.items.filter(i => i.soldOut).length;
    $('#menuCount').textContent = n + (n === 1 ? ' product' : ' products') + ' on the menu' + (sold ? ' (' + sold + ' sold out)' : '') + '.';
    onDraft();
  }
  function render() {
    if (!snap || !snap.day) return;
    if (shownDay !== snap.day) { shownDay = snap.day; editing = ''; say(''); copyPicker.setValue(Core.addDays(snap.day, -7)); if (typing()) document.activeElement.blur(); }
    $('#menuDay').textContent = Core.dayLabel(snap.day);
    cutoffPicker.setValue(planOf(snap.day).cutoff);
    renderList(); renderStatus();
  }

  // ---------- ticking products and their price for the day ----------
  const list = $('#menuList');
  list.addEventListener('change', e => {
    const li = e.target.closest('.mp'), id = li.dataset.id, it = itemById(id); if (!it) return;
    if (e.target.matches('input[type=text]')) { moving = true; setTimeout(() => { moving = false; if (stale && snap) renderList(); }, 0); }
    if (e.target.matches('[data-on]')) {
      const picks = draft().picks;
      if (e.target.checked) picks[id] = { price: Number(it.price) || 0, soldOut: false }; else delete picks[id];
      say(''); renderList(true); renderStatus();
    } else if (e.target.matches('[data-sold]')) { draft().picks[id].soldOut = e.target.checked; say(''); renderStatus(); }
    else if (e.target.matches('[data-name]')) {
      const name = e.target.value.trim();
      if (!name || name === it.name) { e.target.value = it.name; return; }
      if (taken(name, id)) { e.target.value = it.name; say('There is already a product called ' + name + '.', true); return; }
      save(id, { name });
    } else if (e.target.matches('[data-base]')) {
      if (V.priceError(e.target.value)) { e.target.value = Number(it.price) || 0; return; }
      const price = V.priceNumber(e.target.value), was = Number(it.price) || 0;
      if (price === was) return;
      drafts.forEach((d, key) => { if (d.picks[id] && Number(d.picks[id].price) === was && !(days()[key] && days()[key].published)) d.picks[id].price = price; });   // a menu that is not posted yet follows the usual price
      save(id, { price });
    }
  });
  list.addEventListener('input', e => {
    if (e.target.matches('[data-price]')) {
      const c = V.cleanPrice(e.target.value); if (c !== e.target.value) e.target.value = c;
      draft().picks[e.target.closest('.mp').dataset.id].price = c; say(''); renderStatus();
    } else if (e.target.matches('[data-base]')) { const c = V.cleanPrice(e.target.value); if (c !== e.target.value) e.target.value = c; }
    else if (e.target.matches('[data-name]')) { const c = V.cleanText(e.target.value, V.MAX_ITEM_NAME); if (c !== e.target.value) e.target.value = c; }
  });
  list.addEventListener('focusout', e => {
    if (e.target.matches('[data-price]') && V.priceError(e.target.value)) {     // an empty price goes back to the usual one
      const id = e.target.closest('.mp').dataset.id, it = itemById(id);
      if (it) { e.target.value = Number(it.price) || 0; draft().picks[id].price = Number(it.price) || 0; renderStatus(); }
    }
    setTimeout(() => { if (stale && snap) renderList(); }, 0);                  // catch up on what arrived while typing
  });
  list.addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.matches('input[type=text]')) e.target.blur(); });
  list.addEventListener('click', e => {
    const li = e.target.closest('.mp'); if (!li) return;
    const id = li.dataset.id;
    if (e.target.closest('[data-edit]')) { editing = editing === id ? '' : id; renderList(true); const f = $('[data-name]', list); if (editing && f) f.focus(); }
    else if (e.target.closest('[data-remove]')) { editing = ''; if (planOf(snap.day).picks[id]) delete draft().picks[id]; save(id, { active: false }); }
    else if (e.target.closest('[data-back]')) { editing = ''; save(id, { active: true }); }
  });
  $('#goneList').addEventListener('click', e => { if (e.target.closest('[data-back]')) save(e.target.closest('li').dataset.id, { active: true }); });

  // ---------- products ----------
  const taken = (name, but) => items().some(i => i.active !== false && i.id !== but && i.name.trim().toLowerCase() === name.toLowerCase());
  async function save(id, patch) {
    say('');
    try { await confirmed(store.patchItem(id, patch)); }
    catch (e) { if (e && e.code === 'timeout') say(OFFLINE); else say(problem(e), true); }
    render();
  }
  const aName = $('#aName'), aPrice = $('#aPrice');
  V.bind(aName, { clean: raw => V.cleanText(raw, V.MAX_ITEM_NAME) });
  V.bind(aPrice, { clean: V.cleanPrice });
  let addErrFor = null;
  function addError(msg, box) {
    $('#addErr').textContent = msg; addErrFor = msg ? box : null;
    [aName, aPrice].forEach(i => { const bad = !!msg && i === box; i.classList.toggle('invalid', bad); i.setAttribute('aria-invalid', bad ? 'true' : 'false'); });
    if (msg && box) box.focus();
  }
  aName.addEventListener('input', () => { if (addErrFor === aName && aName.value.trim()) addError('', null); });
  aPrice.addEventListener('input', () => { if (addErrFor === aPrice && !V.priceError(aPrice.value)) addError('', null); });
  $('#addForm').addEventListener('submit', async e => {
    e.preventDefault();
    const name = aName.value.trim(), priceMsg = V.priceError(aPrice.value);
    if (!name) { addError('Please type a name.', aName); return; }
    if (priceMsg) { addError(priceMsg, aPrice); return; }
    if (taken(name)) { addError('That product is already in the list.', aName); return; }
    addError('', null);
    const price = V.priceNumber(aPrice.value), id = Core.makeItemId(Date.now()), day = snap.day;
    draft().picks[id] = { price, soldOut: false };                              // a new product is ticked for the day on screen
    const write = store.saveItem(id, { name, price, active: true, sort: Core.nextSort(items()) });
    $('#addForm').reset(); aName.focus();
    try { await confirmed(write); say(''); }
    catch (x) {
      if (x && x.code === 'timeout') say(OFFLINE);
      else { if (drafts.has(day)) delete drafts.get(day).picks[id]; addError(problem(x), null); }
    }
    render();
  });

  // ---------- publish / unpublish / copy ----------
  async function run(start, write, done) {
    if (working) return;
    const key = snap.day, label = Core.dayLabel(key);
    working = true; say(start); renderStatus();
    let text, bad = false, keep = false;
    try { await confirmed(write(key)); text = done(label); }
    catch (e) { if (e && e.code === 'timeout') text = OFFLINE; else { text = problem(e); bad = keep = true; } }
    if (!keep) drafts.delete(key);
    working = false; render();
    if (snap && snap.day === key) say(text, bad);
  }
  $('#publish').addEventListener('click', () => {
    if (!builtOf(snap.day).items.length) { say('Tick at least one product first.', true); return; }
    run('Publishing…', key => store.saveMenuDay(key, builtOf(key, Date.now())), l => 'Published. Customers can order for ' + l + ' now.');
  });
  $('#unpublish').addEventListener('click', () => run('Taking it off the website…', key => store.patchMenuDay(key, { published: false, updatedAt: Date.now() }), l => 'Unpublished. Customers no longer see a menu for ' + l + '.'));
  function copyFrom(key) {
    const day = days()[key];
    if (!day || !(day.items || []).length) { say('There is no menu saved for ' + Core.dayLabel(key) + '.', true); return; }
    drafts.set(snap.day, { picks: Core.picksFromDay(day), cutoff: day.cutoff || Core.DEFAULT_CUTOFF });
    render(); say('Copied from ' + Core.dayLabel(key) + '. Press Publish to put it on the website.');
  }
  $('#copyBtn').addEventListener('click', () => copyFrom(copyPicker.getValue()));

  // the desktop app opens files, not a website, so there the customer page is opened at its web address
  $('#siteLink').href = location.protocol === 'file:' ? SITE : 'order/';

  // ---------- best sellers ----------
  // Customers cannot read orders, so the names (no figures) are worked out here and posted for the website, only when they change.
  function refreshBest() {
    const names = Core.bestSellers(store.allOrders(), Date.now()), saved = days()['best-sellers'];
    if (saved && saved.published === true && Core.sameNames(saved.names, names)) return;
    Promise.resolve(store.saveMenuDay('best-sellers', { published: true, kind: 'bestSellers', names, windowDays: Core.BEST_SELLER_DAYS, updatedAt: Date.now() })).catch(() => {});
  }

  return {
    setStore(next) { store = next && next.kind === 'cloud' ? next : null; snap = null; drafts = new Map(); editing = ''; shownDay = ''; bestDone = false; working = false; },
    update(s) {
      if (!store) return;
      snap = s; render();
      if (!bestDone && s.status === 'synced') { bestDone = true; refreshBest(); }
    },
    opened() { if (store && snap && snap.status === 'synced') refreshBest(); },
    statusOf: key => (store && snap ? statusOf(key) : 'draft'),
    onDraft(f) { onDraft = f; }
  };
})();
