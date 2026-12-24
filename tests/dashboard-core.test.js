// The owner dashboard's periods and money (dashboard/dashboard-core.js), run in Nairobi time like the shops.
process.env.TZ = 'Africa/Nairobi';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const sandbox = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'dashboard', 'dashboard-core.js'), 'utf8'), sandbox);
const C = sandbox.window.NexaDashCore;
// 24 Dec 2026, 00:30 in Nairobi = 23 Dec 21:30 UTC: "today" must still be the 24th
const now = new Date(2026, 11, 24, 0, 30).getTime();

test('today and yesterday are local days, sent as UTC instants and plain dates', () => {
  const t = C.range('today', now);
  assert.strictEqual(t.days, 1);
  const e = C.reportEdges(t);
  assert.deepStrictEqual(Array.from(e.bounds), ['2026-12-23T21:00:00.000Z', '2026-12-24T21:00:00.000Z']);
  assert.deepStrictEqual(Array.from(e.dates), ['2026-12-24', '2026-12-25']);
  const o = C.overviewEdges(t);
  assert.strictEqual(o.compare, true);
  assert.deepStrictEqual(Array.from(o.dates), ['2026-12-23', '2026-12-24', '2026-12-25']);
  const y = C.overviewEdges(C.range('yesterday', now));
  assert.deepStrictEqual(Array.from(y.dates), ['2026-12-22', '2026-12-23', '2026-12-24']);
});

test('last 7 and 30 days end today; the chart has a bar per day', () => {
  const r = C.range('7d', now);
  assert.strictEqual(r.days, 7);
  const e = C.reportEdges(r);
  assert.strictEqual(e.step, 'day');
  assert.strictEqual(e.dates.length, 8);
  assert.strictEqual(e.dates[0], '2026-12-18');
  assert.strictEqual(e.dates[7], '2026-12-25');
  assert.strictEqual(C.reportEdges(C.range('30d', now)).dates.length, 31);
  assert.deepStrictEqual(Array.from(C.overviewEdges(r).dates), ['2026-12-11', '2026-12-18', '2026-12-25']);
});

test('this month, last month (compared with the whole month before) and this year', () => {
  const m = C.range('month', now);
  assert.strictEqual(m.days, 24);
  assert.deepStrictEqual(Array.from(C.overviewEdges(m).dates), ['2026-11-07', '2026-12-01', '2026-12-25']);
  const lm = C.range('lastmonth', now);
  assert.strictEqual(lm.days, 30);
  assert.deepStrictEqual(Array.from(C.overviewEdges(lm).dates), ['2026-10-01', '2026-11-01', '2026-12-01']);
  const y = C.range('year', now);
  assert.strictEqual(y.days, 358);
  const ye = C.reportEdges(y);
  assert.strictEqual(ye.step, 'month');
  assert.strictEqual(ye.dates.length, 13);   // 12 months: Jan 1 ... Dec 1, then Dec 25
  assert.strictEqual(ye.dates[11], '2026-12-01');
  assert.strictEqual(ye.dates[12], '2026-12-25');
  const yo = C.overviewEdges(y);
  assert.strictEqual(yo.compare, false);       // twice 358 days is more than the server's 400
  assert.strictEqual(yo.dates.length, 2);
});

test('every report stays inside the server limits (dash_shop 120 edges, dash_overview 17, 400 days)', () => {
  for (const [key] of C.RANGES) {
    const r = C.range(key, now);
    const e = C.reportEdges(r);
    const o = C.overviewEdges(r);
    assert.ok(e.bounds.length <= 120 && e.bounds.length === e.dates.length, key);
    assert.ok(o.bounds.length <= 17, key);
    const span = (Date.parse(o.dates[o.dates.length - 1]) - Date.parse(o.dates[0])) / 86400000;
    assert.ok(span <= 400, key + ' spans ' + span);
    for (let i = 1; i < e.bounds.length; i++) assert.ok(e.bounds[i] > e.bounds[i - 1] && e.dates[i] > e.dates[i - 1], key);
  }
  // the longest custom range
  const longest = C.range('custom', now, '2025-11-20', '2026-12-24');
  assert.strictEqual(longest.days, 400);
  assert.ok(C.reportEdges(longest).bounds.length <= 120);
  assert.strictEqual(C.range('custom', now, '2025-11-19', '2026-12-24'), null);
});

test('custom ranges: both days included, bad ones refused', () => {
  const r = C.range('custom', now, '2026-12-01', '2026-12-03');
  assert.strictEqual(r.days, 3);
  assert.strictEqual(r.label, '1 Dec \u2013 3 Dec');
  assert.strictEqual(C.range('custom', now, '2026-12-05', '2026-12-05').label, '5 Dec');
  assert.strictEqual(C.range('custom', now, '2026-12-05', '2026-12-04'), null);
  assert.strictEqual(C.range('custom', now, '2026-02-30', '2026-03-01'), null);
  assert.strictEqual(C.range('custom', now, '', ''), null);
  assert.strictEqual(C.range('nonsense', now), null);
});

test('money, short money and changes', () => {
  assert.strictEqual(C.money(125000), 'KSh 1,250');
  assert.strictEqual(C.money(5050), 'KSh 50.50');
  assert.strictEqual(C.money(-5050), '-KSh 50.50');
  assert.strictEqual(C.money(0), 'KSh 0');
  assert.strictEqual(C.money(123456789), 'KSh 1,234,567.89');
  assert.strictEqual(C.shortMoney(0), '0');
  assert.strictEqual(C.shortMoney(150000), '1.5k');
  assert.strictEqual(C.shortMoney(2500000), '25k');
  assert.strictEqual(C.shortMoney(340000000), '3.4M');
  assert.deepStrictEqual(Object.assign({}, C.change(110, 100)), { text: '+10%', dir: 'up' });
  assert.deepStrictEqual(Object.assign({}, C.change(50, 100)), { text: '-50%', dir: 'down' });
  assert.deepStrictEqual(Object.assign({}, C.change(100, 0)), { text: 'new', dir: 'up' });
  assert.deepStrictEqual(Object.assign({}, C.change(0, 0)), { text: '', dir: 'flat' });
  assert.deepStrictEqual(Object.assign({}, C.change(1001, 1000)), { text: '0%', dir: 'flat' });
});

test('chart gridlines are round and reach the top', () => {
  assert.deepStrictEqual(Array.from(C.ticks(0)), [0]);
  assert.deepStrictEqual(Array.from(C.ticks(1000000)), [0, 250000, 500000, 750000, 1000000]);
  const t = C.ticks(1234567);
  assert.ok(t[t.length - 1] >= 1234567 && t.length <= 6);
  assert.strictEqual(C.barLabel('2026-12-05', 'day'), '5 Dec');
  assert.strictEqual(C.barLabel('2026-01-01', 'month'), 'Jan 2026');
  assert.strictEqual(C.barLabel('2026-03-01', 'month'), 'Mar');
});
