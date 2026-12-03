const test = require('node:test');
const assert = require('node:assert/strict');
const Core = require('../app/order/order-core.js');

const at = (y, m, d, h = 12, min = 0, sec = 0, ms = 0) => new Date(y, m - 1, d, h, min, sec, ms).getTime();
const THU = '2026-12-03';
const lines = [{ id: 'a', name: 'Chicken Mayo Sandwich', price: 60, qty: 2 }];

test('dateKey, addDays and dayTabs use local dates', () => {
  assert.equal(Core.dateKey(new Date(2026, 11, 3, 23, 59)), '2026-12-03');
  assert.equal(Core.dateKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
  assert.equal(Core.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(Core.addDays('2026-03-01', -1), '2026-02-28');
  assert.deepEqual(Core.dayTabs(at(2026, 12, 3, 10), 7), ['2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']);
});

test('labels read like the poster', () => {
  assert.equal(Core.dayLabel(THU), 'Thursday, 3 Dec');
  assert.equal(Core.shortDayLabel(THU), 'Thu 3 Dec');
  assert.equal(Core.formatTime('09:00'), '9:00 am');
  assert.equal(Core.formatTime('14:30'), '2:30 pm');
  assert.equal(Core.formatTime('12:00'), '12:00 pm');
  assert.equal(Core.formatTime('00:15'), '12:15 am');
  assert.equal(Core.cutoffLabel(THU, '09:00'), 'Order by 9:00 am, Thursday 3 Dec');
});

test('orders for a day are open up to the cut-off and closed after it', () => {
  assert.equal(Core.isOpen(THU, '09:00', at(2026, 12, 3, 8, 59)), true);          // before
  assert.equal(Core.isOpen(THU, '09:00', at(2026, 12, 3, 9, 0, 0, 0)), true);     // exactly at 9:00
  assert.equal(Core.isOpen(THU, '09:00', at(2026, 12, 3, 9, 0, 0, 1)), false);    // just after
  assert.equal(Core.isOpen(THU, '09:00', at(2026, 12, 3, 9, 1)), false);
  assert.equal(Core.isOpen(THU, '09:00', at(2026, 12, 3, 23, 0)), false);         // later that day
  assert.equal(Core.isOpen(THU, '14:30', at(2026, 12, 3, 14, 29)), true);         // another cut-off
  assert.equal(Core.isOpen(THU, '14:30', at(2026, 12, 3, 14, 31)), false);
  assert.equal(Core.isOpen('2026-12-04', '09:00', at(2026, 12, 3, 22, 0)), true); // tomorrow stays open
  assert.equal(Core.isOpen('2026-12-02', '09:00', at(2026, 12, 3, 8, 0)), false); // yesterday is over
  assert.equal(Core.isOpen(THU, undefined, at(2026, 12, 3, 8, 59)), true);        // no cut-off stored: 9:00 am
  assert.equal(Core.isOpen(THU, undefined, at(2026, 12, 3, 9, 30)), false);
});

test('the page opens on today, or on tomorrow once today is closed', () => {
  const keys = Core.dayTabs(at(2026, 12, 3, 8), 7);
  assert.equal(Core.startDay(keys, () => '09:00', at(2026, 12, 3, 8, 0)), THU);
  assert.equal(Core.startDay(keys, () => '09:00', at(2026, 12, 3, 10, 0)), '2026-12-04');
  assert.equal(Core.startDay(keys, () => '09:00', at(2026, 12, 3, 8, 0, 0)), THU);
  assert.equal(Core.startDay(['2026-12-01'], () => '09:00', at(2026, 12, 3)), '2026-12-01');   // nothing open: first tab
});

test('the weekend of a day is the Sunday that ends its Monday-Sunday week', () => {
  assert.equal(Core.weekFor('2026-11-30'), '2026-12-06');   // Monday
  assert.equal(Core.weekFor(THU), '2026-12-06');
  assert.equal(Core.weekFor('2026-12-06'), '2026-12-06');   // Sunday itself
  assert.equal(Core.weekFor('2026-12-07'), '2026-12-13');   // next Monday
});

test('phone numbers must be ten digits and are tidied up', () => {
  assert.equal(Core.normalizePhone('98765 43210'), '9876543210');
  assert.equal(Core.normalizePhone('+91 98765-43210'), '9876543210');
  assert.equal(Core.normalizePhone('09876543210'), '9876543210');
  assert.equal(Core.normalizePhone('(98765) 43210'), '9876543210');
  assert.equal(Core.normalizePhone('12345'), '');
  assert.equal(Core.normalizePhone('98765432101'), '');
  assert.equal(Core.normalizePhone('98765abcde'), '');
  assert.equal(Core.normalizePhone(''), '');
  assert.equal(Core.formatPhone('9876543210'), '98765 43210');
});

test('the cart adds up', () => {
  assert.equal(Core.cartTotal(lines), 120);
  assert.equal(Core.cartTotal([]), 0);
  assert.equal(Core.cartTotal([{ price: 60, qty: 2 }, { price: 20, qty: 3 }]), 180);
  assert.equal(Core.money(1200), '₹1,200');
});

test('the WhatsApp message is typed out in full', () => {
  const msg = Core.whatsappMessage({ forDate: THU, name: 'Priya', phone: '9876543210', note: '', lines });
  assert.equal(msg, [
    'Hi Amylicious! I would like to order for Thursday, 3 Dec:',
    '2 x Chicken Mayo Sandwich - ₹120',
    'Total: ₹120',
    'Name: Priya · Phone: 98765 43210'
  ].join('\n'));
  const withNote = Core.whatsappMessage({ forDate: THU, name: 'Priya', phone: '9876543210', note: 'No mayo please', lines });
  assert.equal(withNote.split('\n').pop(), 'Note: No mayo please');
});

test('the WhatsApp link carries the message for the right number', () => {
  const msg = Core.whatsappMessage({ forDate: THU, name: 'Priya', phone: '9876543210', note: '', lines });
  const link = Core.whatsappLink(Core.WHATSAPP_NUMBER, msg);
  assert.ok(link.startsWith('https://wa.me/919819902286?text='));
  assert.equal(decodeURIComponent(link.split('?text=')[1]), msg);
  assert.equal(Core.WHATSAPP_NUMBER, '919819902286');
  assert.deepEqual(Core.SHOP_PHONES, ['9819902286', '9920102286']);
});

test('the order document has exactly the shape the rules accept', () => {
  const now = at(2026, 12, 3, 8, 30);
  const o = Core.buildOrder({ forDate: THU, name: '  Priya ', phone: '9876543210', note: '', lines, now });
  assert.deepEqual(o, {
    status: 'new', provisional: true, num: 0, source: 'website', created: now, forDate: THU, week: '2026-12-06',
    name: 'Priya', phone: '9876543210', notes: 'Website order for Thu 3 Dec · 98765 43210',
    items: [{ name: 'Chicken Mayo Sandwich', qty: 2, price: 60 }]
  });
  // the same key checks the rules make
  const allowed = ['status', 'provisional', 'num', 'source', 'created', 'forDate', 'week', 'name', 'phone', 'notes', 'items'];
  const required = ['status', 'provisional', 'num', 'source', 'created', 'forDate', 'week', 'name', 'phone', 'items'];
  assert.ok(Object.keys(o).every(k => allowed.includes(k)));
  assert.ok(required.every(k => k in o));
  assert.match(o.phone, /^[0-9+ ]{10,16}$/);
});

test('a customer note is added to the notes, and the notes never exceed the limit', () => {
  const now = at(2026, 12, 3, 8, 30);
  const o = Core.buildOrder({ forDate: THU, name: 'Priya', phone: '9876543210', note: ' No mayo ', lines, now });
  assert.equal(o.notes, 'Website order for Thu 3 Dec · 98765 43210 · No mayo');
  const long = Core.buildOrder({ forDate: THU, name: 'Priya', phone: '9876543210', note: 'x'.repeat(900), lines, now });
  assert.ok(long.notes.length <= 300);
  assert.equal(Core.buildOrder({ forDate: THU, name: 'x'.repeat(100), phone: '9876543210', note: '', lines, now }).name.length, 60);
});

test('order ids are unique-looking and safe', () => {
  assert.match(Core.makeOrderId(1764740000000, () => 'k3j9x2'), /^web-1764740000000-k3j9x2$/);
  assert.notEqual(Core.makeOrderId(1, Math.random), Core.makeOrderId(1, Math.random));
});

test('the form is checked before anything is sent', () => {
  const ok = Core.validateOrderForm({ name: 'Priya', phone: '98765 43210', lines, open: true });
  assert.deepEqual(ok, { ok: true, errors: {}, phone: '9876543210' });
  const bad = Core.validateOrderForm({ name: ' ', phone: '123', lines: [], open: false });
  assert.equal(bad.ok, false);
  assert.deepEqual(Object.keys(bad.errors).sort(), ['closed', 'lines', 'name', 'phone']);
  assert.deepEqual(Object.keys(Core.validateOrderForm({ name: 'A', phone: '9876543210', lines, open: false }).errors), ['closed']);
});

test('cart lines come from the menu and the chosen quantities, skipping sold-out and unknown items', () => {
  const menu = [
    { id: 'a', name: 'Chicken Mayo Sandwich', price: 60, soldOut: false },
    { id: 'b', name: 'Custard Caramel', price: 50, soldOut: true },
    { id: 'c', name: 'Chicken Croquette', price: 20 }
  ];
  assert.deepEqual(Core.cartLines(menu, { a: 2, b: 1, c: 0, zzz: 4 }), [{ id: 'a', name: 'Chicken Mayo Sandwich', price: 60, qty: 2 }]);
  assert.deepEqual(Core.cartLines(menu, { c: 3 }), [{ id: 'c', name: 'Chicken Croquette', price: 20, qty: 3 }]);
});
