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
    'I would like to order for Thursday, 3 Dec:',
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

// ---------- owner page: planning a day ----------
const ITEMS = [
  { id: 'sp1', name: 'Chicken Croquette', price: 20, everyday: false, active: true, sort: 110 },
  { id: 'ev2', name: 'Chicken Mayo Sandwich', price: 60, everyday: true, active: true, sort: 20 },
  { id: 'ev1', name: 'Chicken Junglee Sandwich', price: 60, everyday: true, active: true, sort: 10 },
  { id: 'old', name: 'Retired Roll', price: 40, everyday: true, active: false, sort: 5 },
  { id: 'sp2', name: 'Custard Caramel', price: 50, everyday: false, active: true, sort: 130 }
];

test('seed items are the poster menu: four every-day items and three specials', () => {
  assert.equal(Core.SEED_ITEMS.length, 7);
  assert.deepEqual(Core.SEED_ITEMS.filter(i => i.everyday).map(i => [i.name, i.price]), [
    ['Chicken Junglee Sandwich', 60], ['Chicken Mayo Sandwich', 60], ['Chicken Masala Salami Sandwich', 60], ['Chicken Ham n Cheese Sandwich', 100]]);
  assert.deepEqual(Core.SEED_ITEMS.filter(i => !i.everyday).map(i => [i.name, i.price]), [['Chicken Croquette', 20], ['Meat Loaf Sandwich', 75], ['Custard Caramel', 50]]);
  assert.ok(Core.SEED_ITEMS.every(i => i.active === true && /^seed-[a-z0-9-]+$/.test(i.id)));
  assert.equal(new Set(Core.SEED_ITEMS.map(i => i.id)).size, 7);
});

test('a new day starts with every active every-day item ticked and no specials', () => {
  const p = Core.defaultPicks(ITEMS);
  assert.deepEqual(Object.keys(p).sort(), ['ev1', 'ev2']);
  assert.deepEqual(p.ev1, { price: 60, soldOut: false });
});

test('the picks of a published day are exactly the items it lists, with that day\'s prices', () => {
  const day = { published: true, cutoff: '09:00', items: [
    { id: 'sp1', name: 'Chicken Croquette', price: 25, kind: 'special', soldOut: true },
    { id: 'ev1', name: 'Chicken Junglee Sandwich', price: 65, kind: 'everyday', soldOut: false }] };
  assert.deepEqual(Core.picksFromDay(day), { sp1: { price: 25, soldOut: true }, ev1: { price: 65, soldOut: false } });
});

test('the picker lists active items, plus hidden items the day already contains, in display order', () => {
  assert.deepEqual(Core.pickerItems(ITEMS, null).map(i => i.id), ['ev1', 'ev2', 'sp1', 'sp2']);
  const day = { items: [{ id: 'old', name: 'Retired Roll', price: 40, kind: 'everyday', soldOut: false }] };
  assert.deepEqual(Core.pickerItems(ITEMS, day).map(i => i.id), ['old', 'ev1', 'ev2', 'sp1', 'sp2']);
});

test('publishing builds a snapshot of the ticked items only, in display order', () => {
  const picks = { sp1: { price: 25, soldOut: true }, ev2: { price: 60, soldOut: false }, ev1: { price: 55, soldOut: false } };
  const out = Core.buildDay(ITEMS, picks, '09:00', 1764740000000);
  assert.deepEqual(out, { published: true, cutoff: '09:00', updatedAt: 1764740000000, items: [
    { id: 'ev1', name: 'Chicken Junglee Sandwich', price: 55, kind: 'everyday', soldOut: false },
    { id: 'ev2', name: 'Chicken Mayo Sandwich', price: 60, kind: 'everyday', soldOut: false },
    { id: 'sp1', name: 'Chicken Croquette', price: 25, kind: 'special', soldOut: true }] });
  assert.deepEqual(Core.buildDay(ITEMS, { ev1: { price: '55.5', soldOut: 1 } }, '14:30', 1).items, [
    { id: 'ev1', name: 'Chicken Junglee Sandwich', price: 55.5, kind: 'everyday', soldOut: true }]);
});

test('the status chip tells draft, live and changed apart', () => {
  const picks = { ev1: { price: 60, soldOut: false } };
  const built = Core.buildDay(ITEMS, picks, '09:00', 5);
  assert.equal(Core.dayStatus(null, built), 'draft');
  assert.equal(Core.dayStatus({ ...built, published: false }, built), 'draft');
  assert.equal(Core.dayStatus({ ...built, updatedAt: 1 }, built), 'live');                // the time stamp is not a change
  assert.equal(Core.dayStatus(built, Core.buildDay(ITEMS, { ev1: { price: 70, soldOut: false } }, '09:00', 5)), 'changed');
  assert.equal(Core.dayStatus(built, Core.buildDay(ITEMS, { ev1: { price: 60, soldOut: true } }, '09:00', 5)), 'changed');
  assert.equal(Core.dayStatus(built, Core.buildDay(ITEMS, picks, '10:00', 5)), 'changed');
  assert.equal(Core.dayStatus(built, Core.buildDay(ITEMS, {}, '09:00', 5)), 'changed');
});

test('same weekday last week is seven days back', () => {
  assert.equal(Core.addDays('2026-12-04', -7), '2026-11-27');
});

test('a new item gets the next sort number and a safe id', () => {
  assert.equal(Core.nextSort(ITEMS), 140);
  assert.equal(Core.nextSort([]), 10);
  assert.match(Core.makeItemId(1764740000000, () => 'ab12cd'), /^item-1764740000000-ab12cd$/);
});

// ---------- best sellers ----------
const NOW = at(2026, 12, 3, 10);
const dayAgo = n => NOW - n * 24 * 3600 * 1000;
const ord = (daysBack, ...items) => ({ created: dayAgo(daysBack), items: items.map(([name, qty]) => ({ name, qty, price: 10 })) });

test('best sellers are the most ordered items of the last 60 days, at most three, each with at least five sold', () => {
  const orders = [
    ord(1, ['Chicken Mayo Sandwich', 4], ['Custard Caramel', 2]),
    ord(2, ['Chicken Mayo Sandwich', 3], ['Chicken Croquette', 6]),
    ord(3, ['Chicken Junglee Sandwich', 5], ['Meat Loaf Sandwich', 1]),
    ord(4, ['Chicken Ham n Cheese Sandwich', 5]),
    ord(5, ['Custard Caramel', 3])
  ];
  // Mayo 7, Croquette 6, Junglee 5, Ham 5, Custard 5: only the top three
  assert.deepEqual(Core.bestSellers(orders, NOW), ['Chicken Mayo Sandwich', 'Chicken Croquette', 'Chicken Ham n Cheese Sandwich']);
  assert.equal(Core.BEST_SELLER_COUNT, 3); assert.equal(Core.BEST_SELLER_MIN_QTY, 5); assert.equal(Core.BEST_SELLER_DAYS, 60);
});

test('ties are broken by name, so the answer never changes between runs', () => {
  const orders = [ord(1, ['Zebra Cake', 5], ['Apple Pie', 5], ['Mango Roll', 5], ['Banana Bread', 5])];
  assert.deepEqual(Core.bestSellers(orders, NOW), ['Apple Pie', 'Banana Bread', 'Mango Roll']);
});

test('old orders do not count, and an item needs five sold in the window', () => {
  const orders = [ord(61, ['Old Favourite', 50]), ord(59, ['Fresh Item', 5]), ord(2, ['Slow Item', 4])];
  assert.deepEqual(Core.bestSellers(orders, NOW), ['Fresh Item']);
  assert.deepEqual(Core.bestSellers([], NOW), []);
  assert.deepEqual(Core.bestSellers([ord(1, ['Tiny', 1])], NOW), []);                    // a quiet shop has no best sellers yet
});

test('names are matched without caring about capitals or spaces, and the newest spelling is kept', () => {
  const orders = [ord(5, ['chicken croquette ', 3]), ord(3, ['Chicken Croquette', 2]), ord(1, [' CHICKEN CROQUETTE', 1])];
  assert.deepEqual(Core.bestSellers(orders, NOW), [' CHICKEN CROQUETTE'.trim()]);
});

test('broken orders are ignored', () => {
  const orders = [{ created: dayAgo(1) }, { created: dayAgo(1), items: null }, ord(1, ['Good Item', 5]),
    { created: dayAgo(1), items: [{ name: '', qty: 9 }, { name: 'No Qty' }, { name: 'Bad Qty', qty: 'lots' }, { qty: 4 }] }, { items: [{ name: 'No Date', qty: 9 }] }];
  assert.deepEqual(Core.bestSellers(orders, NOW), ['Good Item']);
});

test('an item is tagged when its name is on the list, whatever the capitals', () => {
  const set = Core.bestSellerSet(['Chicken Croquette ', 'Custard Caramel']);
  assert.equal(set.has(Core.nameKey('chicken croquette')), true);
  assert.equal(set.has(Core.nameKey('CUSTARD CARAMEL')), true);
  assert.equal(set.has(Core.nameKey('Meat Loaf Sandwich')), false);
  assert.equal(Core.bestSellerSet(undefined).size, 0);
});

test('the list is only rewritten when it really changed', () => {
  assert.equal(Core.sameNames(['A b', 'C'], ['a B', 'c']), true);
  assert.equal(Core.sameNames(['A'], ['A', 'B']), false);
  assert.equal(Core.sameNames([], undefined), true);
});
