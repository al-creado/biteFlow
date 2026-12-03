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

  function whatsappMessage({ forDate, name, phone, note, lines }) {
    const out = ['Hi Amylicious! I would like to order for ' + dayLabel(forDate) + ':'];
    lines.forEach(l => out.push(l.qty + ' x ' + l.name + ' - ' + money(l.qty * l.price)));
    out.push('Total: ' + money(cartTotal(lines)));
    out.push('Name: ' + String(name).trim() + ' · Phone: ' + formatPhone(phone));
    if (note && String(note).trim()) out.push('Note: ' + String(note).trim());
    return out.join('\n');
  }
  const whatsappLink = (number, message) => 'https://wa.me/' + number + '?text=' + encodeURIComponent(message);

  function makeOrderId(nowMs, rnd) {
    const r = (rnd || Math.random)();
    return 'web-' + nowMs + '-' + (typeof r === 'number' ? r.toString(36).slice(2, 8) : String(r));
  }

  // The document the website writes into the `orders` collection (biteFlow numbers it the next time it is open).
  function buildOrder({ forDate, name, phone, note, lines, now }) {
    let notes = 'Website order for ' + shortDayLabel(forDate) + ' · ' + formatPhone(phone);
    if (note && String(note).trim()) notes += ' · ' + String(note).trim();
    return {
      status: 'new', provisional: true, num: 0, source: 'website',
      created: now, forDate, week: weekFor(forDate),
      name: String(name).trim().slice(0, 60), phone,
      notes: notes.slice(0, 300),
      items: lines.map(l => ({ name: l.name, qty: Math.max(1, Math.floor(l.qty)), price: Number(l.price) }))
    };
  }

  function validateOrderForm({ name, phone, lines, open }) {
    const errors = {};
    if (!String(name || '').trim()) errors.name = 'Please tell us your name.';
    const ten = normalizePhone(phone);
    if (!ten) errors.phone = 'Please enter a 10 digit phone number.';
    if (!lines.length) errors.lines = 'Add at least one item.';
    if (!open) errors.closed = 'Orders for this day are closed.';
    return { ok: Object.keys(errors).length === 0, errors, phone: ten };
  }

  return {
    WHATSAPP_NUMBER, SHOP_PHONES, DEFAULT_CUTOFF,
    dateKey, addDays, dayTabs, dayLabel, shortDayLabel, formatTime, cutoffLabel, cutoffMs, isOpen, startDay, weekFor,
    normalizePhone, formatPhone, money, cartTotal, cartLines,
    whatsappMessage, whatsappLink, makeOrderId, buildOrder, validateOrderForm
  };
});
