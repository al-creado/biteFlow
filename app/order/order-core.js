/* Pure helpers for the Amylicious customer website (dates, cut-off, WhatsApp text, the order document).
   UMD: module.exports in node (tests), window.OrderCore in the browser. Needs Store.weekKeyOf from ../store.js. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../store.js'));
  else root.OrderCore = factory(root.Store);
})(typeof self !== 'undefined' ? self : this, function (Store) {
  const WHATSAPP_NUMBER = '919819902286';              // wa.me number: country code + number, no plus
  const SHOP_PHONES = ['9819902286', '9920102286'];     // shown on the page
  const DEFAULT_CUTOFF = '09:00';
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const pad = n => String(n).padStart(2, '0');
  const dateKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());    // local date, 'YYYY-MM-DD'
  const parseKey = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d, 12, 0, 0, 0); };
  function addDays(key, n) { const d = parseKey(key); d.setDate(d.getDate() + n); return dateKey(d); }
  function dayTabs(nowMs, count) {
    const first = dateKey(new Date(nowMs));
    return Array.from({ length: count || 7 }, (_, i) => addDays(first, i));
  }
  const dayLabel = key => { const d = parseKey(key); return WEEKDAYS[d.getDay()] + ', ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
  const shortDayLabel = key => { const d = parseKey(key); return WEEKDAYS[d.getDay()].slice(0, 3) + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()]; };
  function formatTime(hhmm) {
    const [h, m] = String(hhmm || DEFAULT_CUTOFF).split(':').map(Number);
    return ((h % 12) || 12) + ':' + pad(m || 0) + ' ' + (h >= 12 ? 'pm' : 'am');
  }
  function cutoffLabel(key, cutoff) {
    const d = parseKey(key);
    return 'Order by ' + formatTime(cutoff) + ', ' + WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()];
  }
  function cutoffMs(key, cutoff) {
    const m = /^(\d{1,2}):(\d{2})$/.exec(cutoff || '') || /^(\d{1,2}):(\d{2})$/.exec(DEFAULT_CUTOFF);
    const d = parseKey(key); d.setHours(Number(m[1]), Number(m[2]), 0, 0);
    return d.getTime();
  }
  // Orders for a day stay open up to and including the cut-off moment, and are closed after it.
  const isOpen = (key, cutoff, nowMs) => nowMs <= cutoffMs(key, cutoff);
  function startDay(keys, cutoffFor, nowMs) {
    return keys.find(k => isOpen(k, cutoffFor(k), nowMs)) || keys[0];
  }
  // An order for a day belongs to the weekend (the Sunday ending its Monday-Sunday week), the way biteFlow files orders.
  const weekFor = key => Store.weekKeyOf(parseKey(key).getTime());

  function normalizePhone(input) {
    let digits = String(input || '').replace(/\D/g, '');
    if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits.length === 10 ? digits : '';
  }
  const formatPhone = ten => ten.slice(0, 5) + ' ' + ten.slice(5);

  const money = n => '₹' + Number(n || 0).toLocaleString('en-IN');
  const cartTotal = lines => lines.reduce((t, l) => t + l.qty * l.price, 0);
  function cartLines(menu, qtyById) {
    return menu.reduce((out, it) => {
      const qty = Math.floor(Number(qtyById[it.id]) || 0);
      if (qty > 0 && !it.soldOut) out.push({ id: it.id, name: it.name, price: it.price, qty });
      return out;
    }, []);
  }

  function whatsappMessage({ forDate, name, note, lines }) {
    const out = ['I would like to order for ' + dayLabel(forDate) + ':'];
    lines.forEach(l => out.push(l.qty + ' x ' + l.name + ' - ' + money(l.qty * l.price)));
    out.push('Total: ' + money(cartTotal(lines)));
    out.push('Name: ' + String(name).trim());
    if (note && String(note).trim()) out.push('Note: ' + String(note).trim());
    return out.join('\n');
  }
  const whatsappLink = (number, message) => 'https://wa.me/' + number + '?text=' + encodeURIComponent(message);

  function makeOrderId(nowMs, rnd) {
    const r = (rnd || Math.random)();
    return 'web-' + nowMs + '-' + (typeof r === 'number' ? r.toString(36).slice(2, 8) : String(r));
  }

  // The document the website writes into the `orders` collection (biteFlow numbers it the next time it is open).
  // (only the name is asked for: the phone number is the WhatsApp sender's own)
  function buildOrder({ forDate, name, note, lines, now }) {
    let notes = 'Website order for ' + shortDayLabel(forDate);
    if (note && String(note).trim()) notes += ' · ' + String(note).trim();
    return {
      status: 'new', provisional: true, num: 0, source: 'website',
      created: now, forDate, week: weekFor(forDate),
      name: String(name).trim().slice(0, 60),
      notes: notes.slice(0, 300),
      items: lines.map(l => ({ name: l.name, qty: Math.max(1, Math.floor(l.qty)), price: Number(l.price) }))
    };
  }

  function validateOrderForm({ name, lines, open }) {
    const errors = {};
    if (!String(name || '').trim()) errors.name = 'Please tell us your name.';
    if (!lines.length) errors.lines = 'Add at least one item.';
    if (!open) errors.closed = 'Orders for this day are closed.';
    return { ok: Object.keys(errors).length === 0, errors };
  }

  // ---------- planning a day's menu (biteFlow's Menu tab): a product is on it, or it is not ----------
  const bySort = (a, b) => (Number(a.sort) || 0) - (Number(b.sort) || 0) || String(a.name).localeCompare(String(b.name));
  // A day nobody has planned yet starts with the products of the last posted menu before it, at their usual prices.
  function defaultPicks(items, days, key) {
    const last = Object.keys(days || {}).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && k < key && days[k].published === true && (days[k].items || []).length).sort().pop();
    const on = new Set(last ? days[last].items.map(i => i.id) : []);
    const picks = {};
    items.forEach(i => { if (i.active !== false && on.has(i.id)) picks[i.id] = { price: Number(i.price) || 0, soldOut: false }; });
    return picks;
  }
  function picksFromDay(day) {
    const picks = {};
    ((day && day.items) || []).forEach(i => { picks[i.id] = { price: Number(i.price) || 0, soldOut: !!i.soldOut }; });
    return picks;
  }
  function pickerItems(items, day) {
    const inDay = new Set(((day && day.items) || []).map(i => i.id));
    return items.filter(i => i.active !== false || inDay.has(i.id)).sort(bySort);
  }
  // What gets published: a snapshot of the ticked items, so later price edits never change a published day.
  function buildDay(items, picks, cutoff, now) {
    return {
      published: true, cutoff: cutoff || DEFAULT_CUTOFF, updatedAt: now,
      items: items.filter(i => picks[i.id]).sort(bySort).map(i => ({
        id: i.id, name: i.name, price: Math.max(0, Number(picks[i.id].price) || 0), soldOut: !!picks[i.id].soldOut
      }))
    };
  }
  function dayStatus(saved, built) {
    if (!saved || saved.published !== true) return 'draft';
    // compared field by field: days published by earlier versions carry an extra mark on each product
    const plain = d => JSON.stringify([d.cutoff || DEFAULT_CUTOFF, (d.items || []).map(i => [i.id, i.name, Number(i.price) || 0, !!i.soldOut])]);
    const same = plain(saved) === plain(built);
    return same ? 'live' : 'changed';
  }
  const nextSort = items => items.reduce((m, i) => Math.max(m, Number(i.sort) || 0), 0) + 10;
  const makeItemId = (nowMs, rnd) => { const r = (rnd || Math.random)(); return 'item-' + nowMs + '-' + (typeof r === 'number' ? r.toString(36).slice(2, 8) : String(r)); };

  // ---------- best sellers ----------
  // Customers cannot read orders, so biteFlow works the list out and publishes just the names.
  const BEST_SELLER_COUNT = 3, BEST_SELLER_MIN_QTY = 5, BEST_SELLER_DAYS = 60;
  const nameKey = n => String(n || '').trim().toLowerCase();
  function bestSellers(orders, nowMs, opts) {
    const o = Object.assign({ count: BEST_SELLER_COUNT, minQty: BEST_SELLER_MIN_QTY, days: BEST_SELLER_DAYS }, opts || {});
    const since = nowMs - o.days * 24 * 3600 * 1000;
    const tally = new Map();
    (orders || []).forEach(order => {
      const created = Number(order && order.created);
      if (!(created >= since) || !Array.isArray(order.items)) return;          // too old, undated, or no items
      order.items.forEach(i => {
        const key = nameKey(i && i.name), qty = Number(i && i.qty);
        if (!key || !(qty > 0)) return;
        const t = tally.get(key) || { key, qty: 0, name: '', at: -1 };
        t.qty += qty;
        if (created >= t.at) { t.at = created; t.name = String(i.name).trim(); }   // keep the newest spelling
        tally.set(key, t);
      });
    });
    return [...tally.values()].filter(t => t.qty >= o.minQty)
      .sort((a, b) => b.qty - a.qty || a.key.localeCompare(b.key)).slice(0, o.count).map(t => t.name);
  }
  const bestSellerSet = names => new Set((names || []).map(nameKey));
  function sameNames(a, b) {
    const x = bestSellerSet(a), y = bestSellerSet(b);
    return x.size === y.size && [...x].every(k => y.has(k));
  }

  return {
    BEST_SELLER_COUNT, BEST_SELLER_MIN_QTY, BEST_SELLER_DAYS, nameKey, bestSellers, bestSellerSet, sameNames,
    defaultPicks, picksFromDay, pickerItems, buildDay, dayStatus, nextSort, makeItemId,
    WHATSAPP_NUMBER, SHOP_PHONES, DEFAULT_CUTOFF,
    dateKey, addDays, dayTabs, dayLabel, shortDayLabel, formatTime, cutoffLabel, cutoffMs, isOpen, startDay, weekFor,
    normalizePhone, formatPhone, money, cartTotal, cartLines,
    whatsappMessage, whatsappLink, makeOrderId, buildOrder, validateOrderForm
  };
});
