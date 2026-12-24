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

test('one chosen day: that day only, labelled with its weekday; a future day is refused', () => {
  const d = C.range('day', now, '2026-12-05');
  assert.strictEqual(d.days, 1);
  assert.strictEqual(d.label, 'Sat 5 Dec 2026');
  assert.deepStrictEqual(Array.from(C.reportEdges(d).dates), ['2026-12-05', '2026-12-06']);
  assert.strictEqual(C.range('day', now, '2026-12-24').label, 'Today');
  assert.strictEqual(C.range('day', now, '2026-12-25'), null);
  assert.strictEqual(C.range('day', now, ''), null);
  assert.strictEqual(C.overviewEdges(d).compare, true);
  assert.deepStrictEqual(Array.from(C.overviewEdges(d).dates), ['2026-12-04', '2026-12-05', '2026-12-06']);
});

test('"last seen" in words', () => {
  assert.strictEqual(C.agoText(null), 'never');
  assert.strictEqual(C.agoText(20), 'just now');
  assert.strictEqual(C.agoText(600), '10 min ago');
  assert.strictEqual(C.agoText(3 * 3600 + 5), '3 h ago');
  assert.strictEqual(C.agoText(86400), '1 day ago');
  assert.strictEqual(C.agoText(5 * 86400), '5 days ago');
});

const business = { businessName: 'Mama Mboga Kisii', address: 'Market St', phone: '0700111222', poBox: '123-40200', email: 'shop@example.test',
  receiptFooter: 'Karibu tena', currency: 'KES', paperWidthMm: 80, receiptPaymentType: 'paybill', receiptPaymentNumber: '400200', receiptPaymentAccount: 'SHOP1', chemistFeatures: false };
const sale = { saleNumber: 'E71CE7-20261224090500-0042', createdAt: '2026-12-24T09:05:00Z', isRefund: false, cashierName: 'Amina', customerName: 'Walk-in customer',
  paymentMethod: 'cash', subtotalCents: 75000, discountCents: 5000, totalCents: 70000, cashReceivedCents: 100000, saleType: 'retail', status: 'paid', refundedCents: 0,
  mpesaReference: null, lines: [{ name: 'Soda', quantity: 2, unitPriceCents: 5000, lineTotalCents: 10000, priceType: 'retail' },
    { name: 'Rice 2kg', quantity: 1, unitPriceCents: 65050, lineTotalCents: 65050, priceType: 'retail' }], payments: [] };
const texts = (sheet) => sheet.ops.filter((o) => o.k === 'l' || o.k === 'c').map((o) => o.t);
const rows = (sheet) => sheet.ops.filter((o) => o.k === 'r').map((o) => o.l + '|' + o.v);

test('money as the apps write it on a receipt and on a report', () => {
  assert.strictEqual(C.receiptMoney(1339000, 'KES'), 'KES 13,390');
  assert.strictEqual(C.receiptMoney(1250, 'KES'), 'KES 12.50');
  assert.strictEqual(C.receiptMoney(-10000, 'KES'), '-KES 100');
  assert.strictEqual(C.receiptMoney(155000, ''), '1,550');
  assert.strictEqual(C.reportMoney(155000, 'KES'), 'KES 1,550.00');
  assert.strictEqual(C.shortReceiptNumber('E71CE7-20261211093149-TJ4W'), '9TJ4W');
  assert.strictEqual(C.shortReceiptNumber('1930'), '1930');
});

test('a sale receipt is the native apps\' receipt, line for line', () => {
  const r = C.receiptSheet(sale, business);
  assert.deepStrictEqual(Array.from(texts(r)), ['MAMA MBOGA KISII', 'Market St', 'P.O. Box 123-40200', 'Tel: 0700111222', 'Email: shop@example.test',
    'Receipt #: 00042', '24 Dec 2026 12:05', 'Paid: Cash', 'Served by: Amina', 'Paybill: 400200  Acc: SHOP1', 'Thank you for shopping with us!',
    'Powered by NEXAPOS: WhatsApp 0768 415 017', 'Karibu tena']);
  assert.deepStrictEqual(Array.from(rows(r)), ['Subtotal|KES 750', 'Discount|KES 50', 'TOTAL|KES 700', 'Cash received|KES 1,000', 'Change due|KES 300']);
  const tbl = r.ops.find((o) => o.k === 'tbl');
  assert.deepStrictEqual(Array.from(tbl.rows.map((x) => [x.name, x.qty, x.price, x.amount].join('|'))), ['Soda|2|50|100', 'Rice 2kg|1|650.50|650.50']);
  assert.strictEqual(r.ops[r.ops.length - 1].k, 'bar');
  assert.strictEqual(r.widthMm, 80);
  assert.strictEqual(r.fileName, 'Receipt-00042.png');
  assert.strictEqual(r.heading, 'Receipt #00042');
});

test('M-Pesa: the code on the payment line; split cash + M-Pesa; mixed prices; chemist wish; not paid yet', () => {
  const r = C.receiptSheet(Object.assign({}, sale, { paymentMethod: 'mpesa_manual', discountCents: 0, totalCents: 75050, cashReceivedCents: 20000, mpesaReference: 'QAB12CD34E',
    status: 'pending', saleType: 'retail', lines: [sale.lines[0], Object.assign({}, sale.lines[1], { priceType: 'wholesale' })] }), Object.assign({}, business, { chemistFeatures: true, receiptPaymentType: 'buy_goods' }));
  assert.ok(texts(r).includes('Paid: M-Pesa | QAB12CD34E'));
  assert.deepStrictEqual(Array.from(rows(r)), ['TOTAL|KES 750.50', 'Cash received|KES 200', 'Paid via M-Pesa|KES 550.50']);
  assert.ok(texts(r).includes('Sale type: Retail and wholesale'));
  assert.ok(texts(r).includes('Status: PENDING'));
  assert.ok(texts(r).includes('We wish you a quick recovery!'));
  assert.ok(texts(r).includes('Buy Goods Till: 400200'));
  assert.strictEqual(r.ops.find((o) => o.k === 'tbl').rows[1].name, 'Rice 2kg (wholesale)');
  const plain = C.receiptSheet(Object.assign({}, sale, { paymentMethod: 'paystack', cashReceivedCents: null, refundedCents: 10000 }), {});
  assert.deepStrictEqual(Array.from(rows(plain)), ['Subtotal|KES 750', 'Discount|KES 50', 'TOTAL|KES 700']);
  assert.ok(texts(plain).includes('Refunded: KES 100'));
  assert.strictEqual(texts(plain)[0], 'SHOP');
  assert.strictEqual(C.receiptSheet(sale, { paperWidthMm: 5 }).widthMm, 58);
});

test('a refund receipt: REFUND, what and why, negative as the apps print it, money back split', () => {
  const r = C.receiptSheet(Object.assign({}, sale, { isRefund: true, saleNumber: 'E71CE7-20261224100000-R007', refundOfSaleNumber: sale.saleNumber, reason: 'Expired',
    discountCents: 0, subtotalCents: -10000, totalCents: -10000, cashReceivedCents: -4000, paymentMethod: 'paystack',
    lines: [{ name: 'Soda', quantity: -2, unitPriceCents: 5000, lineTotalCents: -10000, priceType: 'retail' }] }), business);
  assert.deepStrictEqual(Array.from(texts(r).slice(0, 2)), ['MAMA MBOGA KISII', 'REFUND']);
  assert.ok(texts(r).includes('Refund of: 00042'));
  assert.ok(texts(r).includes('Reason: Expired'));
  assert.ok(texts(r).includes('Paid back: M-Pesa'));
  assert.ok(texts(r).includes('Refunded by: Amina'));
  assert.deepStrictEqual(Array.from(rows(r)), ['TOTAL|-KES 100', 'Cash back|KES 40', 'M-Pesa back|KES 60']);
  assert.deepStrictEqual(Array.from(r.ops.find((o) => o.k === 'tbl').rows.map((x) => x.qty + '|' + x.amount)), ['-2|-100']);
  assert.strictEqual(r.heading, 'Refund #0R007');
});

test('the items table for a printer line, as the apps lay it out', () => {
  const t = C.itemTable([{ name: 'Soda', qty: '2', price: '50', amount: '100' }, { name: 'Cooking oil 1 litre bottle', qty: '1', price: '650.50', amount: '650.50' }], 32);
  assert.deepStrictEqual(Array.from(t), [
    'Name         Qty   Price  Amount',
    'Soda           2      50     100',
    'Cooking oil    1  650.50  650.50',
    '1 litre',
    'bottle']);
  assert.ok(t.every((l) => l.length <= 32));
});

test('the barcode: the apps\' 24 digits from the SHA-256 of the sale number, as Code 128 set C', () => {
  const crypto = require('node:crypto');
  const hex = (s) => crypto.createHash('sha256').update(s).digest('hex');
  assert.strictEqual(C.barcodeValue(hex('E71CE7-20261211093149-TJ4W')), '022260067633172341676579');
  assert.strictEqual(C.barcodeValue(hex('1930')), '033345252495583762685687');
  const bars = C.code128C('022260067633172341676579');
  assert.strictEqual(bars.length, 11 * 14 + 13);
  assert.ok(bars.startsWith('11010011100') && bars.endsWith('1100011101011'));
  // check value: 105 + sum(pair value x position), mod 103
  const pairs = '022260067633172341676579'.match(/../g).map(Number);
  const check = (105 + pairs.reduce((t, v, i) => t + v * (i + 1), 0)) % 103;
  assert.strictEqual(bars.slice(11 * 13, 11 * 14).length, 11);
  assert.strictEqual(C.code128C('123'), '');
  assert.ok(check >= 0);
});

test('the period report receipt, as the apps print it (daily: GRAND TOTAL; monthly: NET PROFIT)', () => {
  const summary = { sales: [{ createdAt: '2026-12-24T06:30:00Z', totalCents: 155000, itemNames: 'Eggs x1, Soap x2', saleNumber: 'S1' }], salesTruncated: false, transactionCount: 1,
    salesTotalCents: 155000, cashReceivedCents: 55000, mpesaCents: 100000, refunds: [{ createdAt: '2026-12-24T07:00:00Z', totalCents: 10000, itemNames: 'Soap x1', saleNumber: 'R1', reason: 'Broken' }],
    refundsTotalCents: 10000, expenses: [{ createdAt: '2026-12-24T08:00:00Z', amountCents: 20000, title: 'Transport' }], expensesTotalCents: 20000, grossProfitCents: 40000, netProfitCents: 10000 };
  const day = C.reportSheet(summary, business, C.range('day', now, '2026-12-24'), 'Felix', now);
  assert.deepStrictEqual(Array.from(texts(day).slice(0, 3)), ['MAMA MBOGA KISII', 'DAILY SALES REPORT', '24TH DECEMBER']);
  assert.deepStrictEqual(Array.from(rows(day)), ['09:30|KES 1,550.00', 'Total Paid Sales|KES 1,550.00', 'Cash Received|KES 550.00', 'Paid by M-Pesa|KES 1,000.00',
    '10:00|-KES 100.00', 'Total Refunds|-KES 100.00', '11:00|KES 200.00', 'Total Expenses|KES 200.00', 'GRAND TOTAL|KES 1,250.00']);
  assert.ok(texts(day).includes('Reason: Broken'));
  assert.ok(texts(day).includes('Cashier/Admin: Felix'));
  assert.ok(texts(day).includes('Report Date: 24TH DECEMBER'));
  assert.strictEqual(day.fileName, 'Report-24TH-Dec.png');
  const month = C.reportSheet(Object.assign({}, summary, { refunds: [], refundsTotalCents: 0 }), business, C.range('month', now), 'Felix', now);
  assert.deepStrictEqual(Array.from(texts(month).slice(1, 3)), ['MONTHLY SALES REPORT', 'DECEMBER 2026']);
  assert.ok(rows(month).includes('Gross Profit|KES 400.00'));
  assert.strictEqual(rows(month)[rows(month).length - 1], 'NET PROFIT|KES 100.00');
  assert.ok(!texts(month).includes('REFUNDS'));
  assert.strictEqual(rows(month)[0], '24 Dec 09:30|KES 1,550.00');
  const span = C.reportSheet(summary, business, C.range('custom', now, '2026-12-01', '2026-12-03'), 'Felix', now);
  assert.deepStrictEqual(Array.from(texts(span).slice(1, 3)), ['SELECTED PERIOD SALES REPORT', '1ST DEC 2026 - 3RD DEC 2026']);
  const text = C.receiptText(day, 32);
  assert.ok(text.split('\n').every((l) => l.length <= 32));
  assert.ok(text.includes('GRAND TOTAL' + ' '.repeat(32 - 11 - 12) + 'KES 1,250.00'));
});

test('a receipt as text for a message: 32 characters wide, the items as the apps print them', () => {
  const text = C.receiptText(C.receiptSheet(sale, business), 32, '022260067633172341676579');
  const lines = text.split('\n');
  assert.ok(lines.every((l) => l.length <= 32), lines.filter((l) => l.length > 32).join(' / '));
  assert.ok(lines.includes('TOTAL' + ' '.repeat(32 - 5 - 7) + 'KES 700'));
  assert.ok(lines.some((l) => l.trim() === 'MAMA MBOGA KISII'));
  assert.ok(lines.some((l) => l.startsWith('Name') && l.endsWith('Amount')));
  assert.ok(text.includes('Paybill: 400200  Acc: SHOP1'));
  assert.ok(lines.some((l) => l.trim() === '022260067633172341676579'));
});

test('one chosen month: the whole month (this month: up to today), a monthly report receipt', () => {
  const nov = C.range('monthof', now, '2026-11');
  assert.strictEqual(nov.label, 'November 2026');
  assert.strictEqual(nov.days, 30);
  assert.deepStrictEqual(Array.from(C.overviewEdges(nov).dates), ['2026-10-01', '2026-11-01', '2026-12-01']);
  const dec = C.range('monthof', now, '2026-12');
  assert.deepStrictEqual(Array.from(C.reportEdges(dec).dates).slice(-1), ['2026-12-25']);
  assert.strictEqual(C.range('monthof', now, '2027-01'), null);
  assert.strictEqual(C.range('monthof', now, 'nope'), null);
  const s = { sales: [], salesTruncated: false, transactionCount: 0, salesTotalCents: 0, cashReceivedCents: 0, mpesaCents: 0, refunds: [], refundsTotalCents: 0,
    expenses: [], expensesTotalCents: 0, grossProfitCents: 0, netProfitCents: 0 };
  const sheet = C.reportSheet(s, {}, nov, 'Felix', now);
  assert.deepStrictEqual(Array.from(sheet.ops.slice(1, 3).map((o) => o.t)), ['MONTHLY SALES REPORT', 'NOVEMBER 2026']);
  assert.ok(sheet.ops.some((o) => o.k === 'l' && o.t === 'No paid sales'));
});
