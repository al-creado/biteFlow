const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../app/order/pickers.js');

test('a month grid always has six Monday-first weeks, padded with days of the neighbouring months', () => {
  const g = P.monthGrid(2026, 11);                                  // December 2026 starts on a Tuesday
  assert.equal(g.length, 42);
  assert.deepEqual(g.slice(0, 3).map(c => [c.key, c.inMonth]), [['2026-11-30', false], ['2026-12-01', true], ['2026-12-02', true]]);
  assert.equal(g.filter(c => c.inMonth).length, 31);
  assert.equal(g[41].key, '2027-01-10');
  assert.equal(g[0].day, 30);
  assert.ok(g.every((c, i) => i === 0 || c.key > g[i - 1].key), 'days are in order');
});

test('month grids handle leap years, year ends and months that start on a Monday', () => {
  assert.equal(P.monthGrid(2028, 1).filter(c => c.inMonth).length, 29);        // Feb 2028
  assert.equal(P.monthGrid(2027, 1).filter(c => c.inMonth).length, 28);        // Feb 2027
  const jan = P.monthGrid(2027, 0);                                            // Jan 1 2027 is a Friday
  assert.equal(jan[0].key, '2026-12-28'); assert.equal(jan[4].key, '2027-01-01');
  const feb = P.monthGrid(2027, 1);                                            // Feb 1 2027 is a Monday: no padding before it
  assert.equal(feb[0].key, '2027-02-01'); assert.equal(feb[0].inMonth, true);
});

test('months can be stepped across year ends and labelled', () => {
  assert.deepEqual(P.shiftMonth(2026, 11, 1), { year: 2027, month: 0 });
  assert.deepEqual(P.shiftMonth(2026, 0, -1), { year: 2025, month: 11 });
  assert.deepEqual(P.shiftMonth(2026, 5, 14), { year: 2027, month: 7 });
  assert.equal(P.monthLabel(2026, 11), 'December 2026');
  assert.deepEqual(P.weekdayHeads(), ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su']);
});

test('moving by days works across month and year ends', () => {
  assert.equal(P.moveDay('2026-12-31', 1), '2027-01-01');
  assert.equal(P.moveDay('2026-03-01', -1), '2026-02-28');
  assert.equal(P.moveDay('2026-12-04', 7), '2026-12-11');
  assert.equal(P.moveMonth('2026-01-31', 1), '2026-02-28');                    // short months clamp the day
  assert.equal(P.moveMonth('2026-03-31', -1), '2026-02-28');
  assert.equal(P.moveMonth('2028-03-31', -1), '2028-02-29');
  assert.equal(P.moveMonth('2026-12-15', 1), '2027-01-15');
});

test('dates are described in full for screen readers and shortly for the button', () => {
  assert.equal(P.longDate('2026-12-04'), 'Friday, 4 December 2026');
  assert.equal(P.buttonDate('2026-12-04'), 'Fri, 4 Dec 2026');
  assert.equal(P.buttonDate(''), 'Choose a date');
  assert.equal(P.isKey('2026-12-04'), true); assert.equal(P.isKey('2026-13-04'), false); assert.equal(P.isKey('2026-02-30'), false); assert.equal(P.isKey('x'), false);
});

test('times convert between 24 hour and the 12 hour picker', () => {
  assert.deepEqual(P.to12h('14:30'), { h: 2, m: 30, pm: true });
  assert.deepEqual(P.to12h('09:00'), { h: 9, m: 0, pm: false });
  assert.deepEqual(P.to12h('00:15'), { h: 12, m: 15, pm: false });
  assert.deepEqual(P.to12h('12:00'), { h: 12, m: 0, pm: true });
  assert.deepEqual(P.to12h('nonsense'), { h: 9, m: 0, pm: false });            // falls back to the default time
  assert.equal(P.from12h(12, 0, false), '00:00');
  assert.equal(P.from12h(12, 0, true), '12:00');
  assert.equal(P.from12h(1, 5, true), '13:05');
  assert.equal(P.from12h(9, 0, false), '09:00');
  for (const t of ['00:00', '01:05', '11:55', '12:00', '12:30', '13:00', '23:55']) assert.equal(P.from12h(...Object.values(P.to12h(t))), t);
  assert.equal(P.timeText('09:00'), '9:00 am'); assert.equal(P.timeText('13:05'), '1:05 pm'); assert.equal(P.timeText('00:00'), '12:00 am'); assert.equal(P.timeText(''), 'Choose a time');
  assert.deepEqual(P.MINUTES, [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55]);
});
