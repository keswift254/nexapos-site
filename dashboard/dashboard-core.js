/* NexaPOS owner dashboard (2026-12-24): the parts with no page in them - the periods a report covers, in the owner's own
   local time, and how money and changes are written. Tested by tests/dashboard-core.test.js. */
(function (root) {
  'use strict';

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function pad(n) { return (n < 10 ? '0' : '') + n; }

  /** A local calendar day as the server's plain date, "2026-12-24". */
  function dayText(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }

  /** "2026-12-24" -> that local day's midnight (null for anything else). */
  function parseDay(text) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ''));
    if (!m) return null;
    var d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    return d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getDate() === Number(m[3]) ? d : null;
  }

  function addDays(d, n) { return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n); }
  function addMonths(d, n) { return new Date(d.getFullYear(), d.getMonth() + n, 1); }
  function dayStart(d) { return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }

  /** Edges (local midnights) as the server wants them: UTC instants for sales and plain dates for expenses. */
  function edgeLists(edges) {
    return { bounds: edges.map(function (e) { return e.toISOString(); }), dates: edges.map(dayText) };
  }

  var RANGES = [
    ['today', 'Today'], ['yesterday', 'Yesterday'], ['7d', 'Last 7 days'], ['30d', 'Last 30 days'],
    ['month', 'This month'], ['lastmonth', 'Last month'], ['year', 'This year']
  ];
  var MAX_DAYS = 400;
  var MAX_DAILY = 92;

  /**
   * The period [start, end) of a range, by its key (RANGES) or a custom from/to (both days included), in local time.
   * null when a custom range is not valid. label: what the page calls it.
   */
  function range(key, nowMs, from, to) {
    var today = dayStart(new Date(nowMs));
    var start, end, label;
    switch (key) {
      case 'today': start = today; end = addDays(today, 1); label = 'Today'; break;
      case 'yesterday': start = addDays(today, -1); end = today; label = 'Yesterday'; break;
      case '7d': start = addDays(today, -6); end = addDays(today, 1); label = 'Last 7 days'; break;
      case '30d': start = addDays(today, -29); end = addDays(today, 1); label = 'Last 30 days'; break;
      case 'month': start = new Date(today.getFullYear(), today.getMonth(), 1); end = addDays(today, 1); label = 'This month'; break;
      case 'lastmonth': start = addMonths(today, -1); end = new Date(today.getFullYear(), today.getMonth(), 1); label = 'Last month'; break;
      case 'year': start = new Date(today.getFullYear(), 0, 1); end = addDays(today, 1); label = 'This year'; break;
      case 'day':
        start = parseDay(from);
        if (!start || start > today) return null;
        end = addDays(start, 1);
        label = start.getTime() === today.getTime() ? 'Today' : weekday(start) + ' ' + shortDay(start) + ' ' + start.getFullYear();
        break;
      case 'monthof':   // one chosen month ("2026-11"): the whole month, or up to today for this month
        var mm = /^(\d{4})-(\d{2})$/.exec(String(from || ''));
        if (!mm) return null;
        start = new Date(Number(mm[1]), Number(mm[2]) - 1, 1);
        if (start > today || start.getFullYear() < 2020) return null;
        end = addMonths(start, 1);
        if (end > addDays(today, 1)) end = addDays(today, 1);
        label = LONG_MONTH_NAMES[start.getMonth()] + ' ' + start.getFullYear();
        break;
      case 'custom':
        start = parseDay(from);
        var last = parseDay(to);
        if (!start || !last || last < start) return null;
        end = addDays(last, 1);
        if (daysBetween(start, end) > MAX_DAYS) return null;
        label = shortDay(start) + (daysBetween(start, end) > 1 ? ' \u2013 ' + shortDay(last) : '');
        break;
      default: return null;
    }
    return { key: key, start: start, end: end, label: label, days: daysBetween(start, end) };
  }

  /** Whole local days in [start, end) (a clock change in between does not make it a fraction). */
  function daysBetween(start, end) {
    return Math.round((Date.UTC(end.getFullYear(), end.getMonth(), end.getDate()) - Date.UTC(start.getFullYear(), start.getMonth(), start.getDate())) / 86400000);
  }

  /**
   * One shop's report edges: the chart's bars are days (up to MAX_DAILY days), else months (the first and last month cut
   * to the range). step: 'day' | 'month'; a one-day range has no chart (two edges).
   */
  function reportEdges(r) {
    var edges = [r.start];
    var step = r.days <= MAX_DAILY ? 'day' : 'month';
    var next = step === 'day' ? addDays(r.start, 1) : addMonths(r.start, 1);
    while (next < r.end) {
      edges.push(next);
      next = step === 'day' ? addDays(next, 1) : addMonths(next, 1);
    }
    edges.push(r.end);
    var out = edgeLists(edges);
    out.step = step;
    return out;
  }

  /**
   * The overview's edges: the same number of days just before the range, then the range - so each shop shows its change
   * (last month is compared with the whole month before it). A range too long to fit twice in the server's 400 days
   * (this year, a long custom range) has no comparison: compare false, two edges.
   */
  function overviewEdges(r) {
    if (r.days * 2 > MAX_DAYS) {
      var only = edgeLists([r.start, r.end]);
      only.compare = false;
      return only;
    }
    var before = r.key === 'lastmonth' || r.key === 'monthof' ? addMonths(r.start, -1) : addDays(r.start, -r.days);
    var out = edgeLists([before, r.start, r.end]);
    out.compare = true;
    return out;
  }

  /** Cents as the shop's money: "KSh 1,250" (no cents when there are none), "-KSh 50.50". */
  function money(cents, currency) {
    var n = Number(cents) || 0;
    var whole = Math.abs(n) % 100 === 0;
    var text = (Math.abs(n) / 100).toFixed(whole ? 0 : 2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (n < 0 ? '-' : '') + (currency || 'KSh') + ' ' + text;
  }

  /** Short money for chart axes: "KSh 1.2k", "KSh 3.4M". */
  function shortMoney(cents) {
    var v = Math.abs(Number(cents) || 0) / 100;
    var sign = Number(cents) < 0 ? '-' : '';
    if (v >= 1e6) return sign + (v / 1e6).toFixed(v >= 1e7 ? 0 : 1).replace(/\.0$/, '') + 'M';
    if (v >= 1e3) return sign + (v / 1e3).toFixed(v >= 1e4 ? 0 : 1).replace(/\.0$/, '') + 'k';
    return sign + String(Math.round(v));
  }

  /** The change from before to now: {text: "+12%" | "-5%" | "new" | "0%" | "", dir: 'up'|'down'|'flat'}. */
  function change(now, before) {
    now = Number(now) || 0; before = Number(before) || 0;
    if (before === 0) return now === 0 ? { text: '', dir: 'flat' } : { text: 'new', dir: now > 0 ? 'up' : 'down' };
    var pct = Math.round(((now - before) / Math.abs(before)) * 100);
    if (pct === 0) return { text: '0%', dir: 'flat' };
    return { text: (pct > 0 ? '+' : '') + pct + '%', dir: pct > 0 ? 'up' : 'down' };
  }

  function shortDay(d) { return d.getDate() + ' ' + MONTHS[d.getMonth()]; }
  var LONG_MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  function weekday(d) { return ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]; }
  function monthLabel(d) { return MONTHS[d.getMonth()] + ' ' + d.getFullYear(); }

  /** A chart bar's label for the period starting at this plain date. */
  function barLabel(dateText, step) {
    var d = parseDay(dateText);
    if (!d) return dateText;
    return step === 'month' ? MONTHS[d.getMonth()] + (d.getMonth() === 0 ? ' ' + d.getFullYear() : '') : shortDay(d);
  }

  /** "24 Dec 2026, 13:05" in local time from a stored ISO instant. */
  function when(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return shortDay(d) + ' ' + d.getFullYear() + ', ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }

  /** Nice round gridline steps for a chart whose largest value is [max] (cents): 0 and 3-5 lines above it. */
  function ticks(max) {
    if (!(max > 0)) return [0];
    var raw = max / 4;
    var mag = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10));
    var step = [1, 2, 2.5, 5, 10].map(function (m) { return m * mag; }).filter(function (s) { return s >= raw; })[0];
    var out = [];
    for (var v = 0; v <= max + step * 0.0001; v += step) out.push(Math.round(v));
    if (out[out.length - 1] < max) out.push(Math.round(out[out.length - 1] + step));
    return out;
  }

  // ---- receipts, as the native apps print them (receipt_screen.dart 2.1.11+, thermal_report_builder.dart) --------------
  // A receipt is a list of lines ("ops") that the page draws three ways - as paper on screen, as a picture (PNG) to save
  // or share, and as plain text for a message:
  //   {k:'c', t, st}  centred ('name' big bold, 'title' bold, 'bold', 'small', 'italic', '')
  //   {k:'l', t, b}   left            {k:'r', l, v, b, big}  label left, amount right
  //   {k:'-'}         a solid line    {k:'gap'}              a little space
  //   {k:'tbl', rows:[{name, qty, price, amount}]}  the items under Name / Qty / Price / Amount
  //   {k:'bar', source}  the barcode of the sale's number (its digits are worked out with SHA-256: barcodeValue)
  var SUPPORT_LINE = 'Powered by NEXAPOS: WhatsApp 0768 415 017';
  var THANKS = 'Thank you for shopping with us!';
  var QUICK_RECOVERY = 'We wish you a quick recovery!';
  var MPESA_WAYS = { mpesa: true, mpesa_manual: true, paystack: true, intasend: true };
  var ITEM_LABELS = { name: 'Name', qty: 'Qty', price: 'Price', amount: 'Amount' };

  function detail(v) { return typeof v === 'string' && v.trim() !== '' ? v.trim() : ''; }
  function grouped(units) { return String(units).replace(/\B(?=(\d{3})+(?!\d))/g, ','); }
  /** The apps' Money.formatForReceipt: "KES 13,390", "KES 12.50", "-KES 100"; currency '' gives "13,390". */
  function receiptMoney(cents, currency) {
    var c = Math.round(Number(cents) || 0), a = Math.abs(c);
    var n = grouped(Math.floor(a / 100)) + (a % 100 ? '.' + pad(a % 100) : '');
    return (c < 0 ? '-' : '') + (currency ? currency + ' ' : '') + n;
  }
  /** The apps' Money.format (always two decimals) for the report: "KES 1,550.00". */
  function reportMoney(cents, currency) {
    var c = Math.round(Number(cents) || 0), a = Math.abs(c);
    return (c < 0 ? '-' : '') + currency + ' ' + grouped(Math.floor(a / 100)) + '.' + pad(a % 100);
  }
  function receiptDate(iso) {
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso || '');
    return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear() + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  /** The apps' shortReceiptNumber: the last five letters and numbers ("E71CE7-20261211093149-TJ4W" -> "9TJ4W"). */
  function shortReceiptNumber(saleNumber) {
    var n = String(saleNumber || '').trim();
    if (n.length <= 5) return n;
    var plain = n.replace(/[^A-Za-z0-9]/g, '');
    if (!plain) return n.slice(-5);
    return plain.length <= 5 ? plain : plain.slice(-5);
  }
  function capital(s) { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
  function headerLines(b) {
    var out = [], address = detail(b.address), poBox = detail(b.poBox), phone = detail(b.phone), email = detail(b.email);
    if (address) out.push(address);
    if (poBox) out.push(/^(p\.?\s*o\.?\s*)?box\b/i.test(poBox) ? poBox : 'P.O. Box ' + poBox);
    if (phone) out.push(/^tel\b/i.test(phone) ? phone : 'Tel: ' + phone);
    if (email) out.push('Email: ' + email);
    return out;
  }
  function payToLine(b) {
    var number = detail(b.receiptPaymentNumber), account = detail(b.receiptPaymentAccount);
    if (!number) return '';
    if (b.receiptPaymentType === 'paybill') return 'Paybill: ' + number + (account ? '  Acc: ' + account : '');
    if (b.receiptPaymentType === 'buy_goods') return 'Buy Goods Till: ' + number;
    if (b.receiptPaymentType === 'pochi') return 'Pochi la Biashara: ' + number;
    return '';
  }
  function paperWidth(b) { var w = Number(b.paperWidthMm) || 58; return w >= 40 && w <= 120 ? w : 58; }

  /** One sale's receipt (or a refund's), line for line as the apps show and print it. r: dash_receipt's receipt. */
  function receiptSheet(r, business) {
    var b = business || {};
    var cur = detail(b.currency) || 'KES';
    var m = function (c) { return receiptMoney(c, cur); };
    var lines = r.lines || [];
    var mixed = lines.some(function (l) { return l.priceType === 'wholesale'; }) && lines.some(function (l) { return l.priceType === 'retail'; });
    var ops = [];
    ops.push({ k: 'c', t: (detail(b.businessName) || 'Shop').toUpperCase(), st: 'name' });
    if (r.isRefund) ops.push({ k: 'c', t: 'REFUND', st: 'title' });
    headerLines(b).forEach(function (h) { ops.push({ k: 'c', t: h, st: '' }); });
    ops.push({ k: '-' });
    ops.push({ k: 'l', t: 'Receipt #: ' + shortReceiptNumber(r.saleNumber) });
    ops.push({ k: 'l', t: receiptDate(r.createdAt) });
    if (r.isRefund) {
      if (r.refundOfSaleNumber) ops.push({ k: 'l', t: 'Refund of: ' + shortReceiptNumber(r.refundOfSaleNumber) });
      if (r.reason) ops.push({ k: 'l', t: 'Reason: ' + r.reason });
    }
    if (r.prescriptionNumber) {
      ops.push({ k: 'l', t: 'Patient: ' + (r.patientName || '') });
      ops.push({ k: 'l', t: 'Prescription: ' + r.prescriptionNumber + ' (' + (r.prescriberName || '') + ')' });
    }
    ops.push({ k: 'tbl', rows: lines.map(function (l) {
      return { name: l.name + (mixed && l.priceType === 'wholesale' ? ' (wholesale)' : ''), qty: String(l.quantity), price: receiptMoney(l.unitPriceCents, ''), amount: receiptMoney(l.lineTotalCents, '') };
    }) });
    ops.push({ k: 'gap' });
    if (Number(r.discountCents)) {
      ops.push({ k: 'r', l: 'Subtotal', v: m(r.subtotalCents) });
      ops.push({ k: 'r', l: 'Discount', v: m(r.discountCents) });
    }
    ops.push({ k: 'r', l: 'TOTAL', v: m(r.totalCents), b: true, big: true });
    ops.push({ k: '-' });
    var method = MPESA_WAYS[r.paymentMethod] ? 'M-Pesa' : r.paymentMethod === 'cash' ? 'Cash' : capital(String(r.paymentMethod || '').replace(/_/g, ' '));
    ops.push({ k: 'l', t: (r.isRefund ? 'Paid back' : 'Paid') + ': ' + method + (r.mpesaReference ? ' | ' + r.mpesaReference : '') });
    var cash = r.cashReceivedCents, total = Number(r.totalCents) || 0;
    if (r.isRefund) {
      if (r.paymentMethod === 'paystack' && cash != null) {
        ops.push({ k: 'r', l: 'Cash back', v: m(-cash) });
        ops.push({ k: 'r', l: 'M-Pesa back', v: m(-(total - cash)) });
      }
    } else if ((r.paymentMethod === 'paystack' || r.paymentMethod === 'mpesa_manual') && cash != null) {
      ops.push({ k: 'r', l: 'Cash received', v: m(cash) });
      ops.push({ k: 'r', l: 'Paid via M-Pesa', v: m(total - cash) });
    } else if (cash != null) {
      ops.push({ k: 'r', l: 'Cash received', v: m(cash) });
      ops.push({ k: 'r', l: cash - total < 0 ? 'Still owed' : 'Change due', v: m(Math.abs(cash - total)) });
    }
    ops.push({ k: 'l', t: (r.isRefund ? 'Refunded by' : 'Served by') + ': ' + (r.cashierName || 'Unknown') });
    if (!r.isRefund) {
      var type = mixed ? 'Retail and wholesale' : capital(String(r.saleType || ''));
      if (type && type.toLowerCase() !== 'retail') ops.push({ k: 'l', t: 'Sale type: ' + type });
      if (r.status && r.status !== 'paid') ops.push({ k: 'l', t: 'Status: ' + String(r.status).toUpperCase() });
      if (Number(r.refundedCents) > 0) ops.push({ k: 'l', t: 'Refunded: ' + m(r.refundedCents) });
    }
    var payTo = payToLine(b);
    if (payTo) { ops.push({ k: '-' }); ops.push({ k: 'c', t: payTo, st: 'bold' }); }
    ops.push({ k: '-' });
    ops.push({ k: 'c', t: b.chemistFeatures ? QUICK_RECOVERY : THANKS, st: '' });
    ops.push({ k: 'c', t: SUPPORT_LINE, st: 'small' });
    if (detail(b.receiptFooter)) { ops.push({ k: 'gap' }); ops.push({ k: 'c', t: detail(b.receiptFooter), st: 'italic' }); }
    ops.push({ k: 'gap' });
    ops.push({ k: 'bar', source: String(r.saleNumber || '') });
    var number = shortReceiptNumber(r.saleNumber) || 'sale';
    return { kind: 'receipt', widthMm: paperWidth(b), ops: ops, heading: (r.isRefund ? 'Refund #' : 'Receipt #') + number,
      fileName: (r.isRefund ? 'Refund-' : 'Receipt-') + number.replace(/[^A-Za-z0-9_-]+/g, '-') + '.png' };
  }

  function ordinal(n) {
    var t = n % 100;
    if (t >= 11 && t <= 13) return n + 'TH';
    return n + ({ 1: 'ST', 2: 'ND', 3: 'RD' }[n % 10] || 'TH');
  }
  var LONG_MONTHS = ['JANUARY', 'FEBRUARY', 'MARCH', 'APRIL', 'MAY', 'JUNE', 'JULY', 'AUGUST', 'SEPTEMBER', 'OCTOBER', 'NOVEMBER', 'DECEMBER'];
  /** The report's title and period, as the apps' Reports name them: Daily / Monthly / Selected Period Sales Report. */
  function reportPeriod(r) {
    var last = addDays(r.end, -1);
    if (r.days === 1) return { title: 'Daily Sales Report', period: ordinal(r.start.getDate()) + ' ' + LONG_MONTHS[r.start.getMonth()], monthly: false };
    if (r.key === 'month' || r.key === 'lastmonth' || r.key === 'monthof') return { title: 'Monthly Sales Report', period: LONG_MONTHS[r.start.getMonth()] + ' ' + r.start.getFullYear(), monthly: true };
    var one = function (d) { return ordinal(d.getDate()) + ' ' + MONTHS[d.getMonth()].toUpperCase() + ' ' + d.getFullYear(); };
    return { title: 'Selected Period Sales Report', period: one(r.start) + ' - ' + one(last), monthly: false };
  }

  /**
   * The period's report receipt, line for line as the apps print it on the thermal printer (thermal_report_builder.dart):
   * the sales (time, amount, items), paid sales / cash / M-Pesa, refunds, expenses, then GRAND TOTAL (sales - refunds -
   * expenses) - or, for a month, gross profit and NET PROFIT. s: dash_shop's summary; r: the range; who: the dashboard
   * account's name; nowMs: when it is made.
   */
  function reportSheet(s, business, r, who, nowMs) {
    var b = business || {};
    var cur = detail(b.currency) || 'KES';
    var m = function (c) { return reportMoney(c, cur); };
    var p = reportPeriod(r);
    var time = function (iso) {
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso || '');
      return (r.days > 1 ? d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' : '') + pad(d.getHours()) + ':' + pad(d.getMinutes());
    };
    var ops = [];
    ops.push({ k: 'c', t: (detail(b.businessName) || 'Shop').toUpperCase(), st: 'title' });
    ops.push({ k: 'c', t: p.title.toUpperCase(), st: 'title' });
    ops.push({ k: 'c', t: p.period.toUpperCase(), st: '' });
    ops.push({ k: '-' });
    ops.push({ k: 'l', t: 'SALES', b: true });
    if (!s.sales.length) ops.push({ k: 'l', t: 'No paid sales' });
    s.sales.forEach(function (x) { ops.push({ k: 'r', l: time(x.createdAt), v: m(x.totalCents) }); ops.push({ k: 'l', t: x.itemNames || x.saleNumber }); });
    if (s.salesTruncated) ops.push({ k: 'l', t: '(the newest ' + s.sales.length + ' of ' + s.transactionCount + ' sales are listed)' });
    ops.push({ k: '-' });
    ops.push({ k: 'r', l: 'Total Paid Sales', v: m(s.salesTotalCents), b: true });
    ops.push({ k: 'r', l: 'Cash Received', v: m(s.cashReceivedCents) });
    ops.push({ k: 'r', l: 'Paid by M-Pesa', v: m(s.mpesaCents) });
    ops.push({ k: '-' });
    if (s.refunds.length) {
      ops.push({ k: 'l', t: 'REFUNDS', b: true });
      s.refunds.forEach(function (x) {
        ops.push({ k: 'r', l: time(x.createdAt), v: '-' + m(x.totalCents) });
        ops.push({ k: 'l', t: x.itemNames || x.saleNumber });
        if (x.reason) ops.push({ k: 'l', t: 'Reason: ' + x.reason });
      });
      ops.push({ k: '-' });
      ops.push({ k: 'r', l: 'Total Refunds', v: '-' + m(s.refundsTotalCents), b: true });
      ops.push({ k: '-' });
    }
    ops.push({ k: 'l', t: 'EXPENSES', b: true });
    if (!s.expenses.length) ops.push({ k: 'l', t: 'No expenses' });
    s.expenses.forEach(function (x) { ops.push({ k: 'r', l: time(x.createdAt), v: m(x.amountCents) }); ops.push({ k: 'l', t: x.title }); });
    ops.push({ k: '-' });
    ops.push({ k: 'r', l: 'Total Expenses', v: m(s.expensesTotalCents), b: true });
    if (p.monthly) ops.push({ k: 'r', l: 'Gross Profit', v: m(s.grossProfitCents) });
    ops.push({ k: '-' });
    ops.push(p.monthly
      ? { k: 'r', l: 'NET PROFIT', v: m(s.netProfitCents), b: true }
      : { k: 'r', l: 'GRAND TOTAL', v: m(s.salesTotalCents - s.refundsTotalCents - s.expensesTotalCents), b: true });
    ops.push({ k: '-' });
    ops.push({ k: 'l', t: 'Cashier/Admin: ' + (who || 'Owner') });
    ops.push({ k: 'l', t: 'Report Date: ' + p.period.toUpperCase() });
    ops.push({ k: 'l', t: 'Generated: ' + receiptDate(new Date(nowMs).toISOString()) });
    ops.push({ k: 'c', t: 'Generated by NexaPOS', st: 'bold' });
    ops.push({ k: 'c', t: 'Thank you for using NexaPOS', st: '' });
    ops.push({ k: 'c', t: SUPPORT_LINE, st: '' });
    var label = (r.days === 1 ? ordinal(r.start.getDate()) + '-' + MONTHS[r.start.getMonth()] : p.period).replace(/[^A-Za-z0-9]+/g, '-');
    return { kind: 'report', widthMm: paperWidth(b), ops: ops, heading: p.title, period: p.period, fileName: 'Report-' + label + '.png' };
  }

  /** The apps' wrapReceiptText: lines of at most width characters, broken between words (a longer word is cut). */
  function wrapText(text, width) {
    if (String(text).length <= width && String(text).indexOf('\n') < 0) return [String(text)];   // fits: kept as written
    var lines = [], cur = '';
    String(text).trim().split(/\s+/).forEach(function (w) {
      while (w.length > width) { if (cur) { lines.push(cur); cur = ''; } lines.push(w.slice(0, width)); w = w.slice(width); }
      if (!w) return;
      if (!cur) cur = w; else if (cur.length + 1 + w.length <= width) cur += ' ' + w; else { lines.push(cur); cur = w; }
    });
    if (cur || !lines.length) lines.push(cur);
    return lines;
  }
  function padL(s, n) { s = String(s); while (s.length < n) s = ' ' + s; return s; }
  function padR(s, n) { s = String(s); while (s.length < n) s += ' '; return s; }

  /** The apps' ReceiptData.itemTable(charsPerLine): the items under Name/Qty/Price/Amount for a printer line. */
  function itemTable(rows, cols) {
    var L = ITEM_LABELS;
    var widest = function (label, key) { return rows.reduce(function (w, r) { return Math.max(w, r[key].length); }, label.length); };
    var qw = widest(L.qty, 'qty'), pw = widest(L.price, 'price'), aw = widest(L.amount, 'amount');
    var spaced = function (gap, q, p, a) { return gap + padL(q, qw) + gap + padL(p, pw) + gap + padL(a, aw); };
    var gap = cols - spaced('  ', '', '', '').length >= 10 ? '  ' : ' ';
    var numbers = function (q, p, a) { return spaced(gap, q, p, a); };
    var nameWidth = cols - numbers('', '', '').length;
    var out = [];
    if (nameWidth < 0) {
      var lr = function (left, right) { return left.length + 1 + right.length <= cols ? [left + padL(right, cols - left.length)] : [left, padL(right, cols)]; };
      out.push(L.name); out = out.concat(lr(L.qty + ' x ' + L.price, L.amount));
      rows.forEach(function (r) { out = out.concat(wrapText(r.name, cols), lr(r.qty + ' x ' + r.price, r.amount)); });
      return out;
    }
    var fits = function (name) { return nameWidth >= 6 && name.trim().split(/\s+/).every(function (w) { return w.length <= nameWidth; }); };
    if (nameWidth >= L.name.length) out.push(padR(L.name, nameWidth) + numbers(L.qty, L.price, L.amount));
    else { out.push(L.name); out.push(padL(numbers(L.qty, L.price, L.amount), cols)); }
    rows.forEach(function (r) {
      if (fits(r.name)) { var n = wrapText(r.name, nameWidth); out.push(padR(n[0], nameWidth) + numbers(r.qty, r.price, r.amount)); out = out.concat(n.slice(1)); }
      else { out = out.concat(wrapText(r.name, cols)); out.push(padL(numbers(r.qty, r.price, r.amount), cols)); }
    });
    return out;
  }

  /** A receipt (or report) as plain text, cols characters wide (32 = 58 mm paper), for WhatsApp, SMS or email. */
  function receiptText(sheet, cols, barcode) {
    cols = cols || 32;
    var out = [];
    var center = function (t) { return wrapText(t, cols).map(function (l) { return padL('', Math.floor((cols - l.length) / 2)) + l; }); };
    sheet.ops.forEach(function (o) {
      if (o.k === 'c') out = out.concat(center(o.t));
      else if (o.k === 'l') out = out.concat(wrapText(o.t, cols));
      else if (o.k === 'r') {
        var gap = cols - o.l.length - o.v.length;
        if (gap >= 1) out.push(o.l + padL('', gap) + o.v); else { out = out.concat(wrapText(o.l, cols)); out.push(padL(o.v, cols)); }
      } else if (o.k === '-') out.push(new Array(cols + 1).join('-'));
      else if (o.k === 'tbl') out = out.concat(itemTable(o.rows, cols));
      else if (o.k === 'bar' && barcode) out = out.concat(center(barcode));
    });
    return out.join('\n');
  }

  /** The apps' receiptBarcodeValue from the SHA-256 (hex) of the sale's number: the first 19 hex digits, as 24 digits. */
  function barcodeValue(sha256Hex) {
    // decimal digits, least significant first, so it works on phones without BigInt
    var h = String(sha256Hex).slice(0, 19), digits = [0];
    for (var i = 0; i < h.length; i++) {
      var carry = parseInt(h.charAt(i), 16);
      for (var j = 0; j < digits.length; j++) { var x = digits[j] * 16 + carry; digits[j] = x % 10; carry = Math.floor(x / 10); }
      while (carry) { digits.push(carry % 10); carry = Math.floor(carry / 10); }
    }
    var out = digits.reverse().join('').replace(/^0+(?=\d)/, '');
    while (out.length < 24) out = '0' + out;
    return out;
  }

  // Code 128 (bars as 1, spaces as 0), checked 2026-12-25 against the barcode package the apps use (barcode 2.2.9)
  var CODE128 = ('11011001100,11001101100,11001100110,10010011000,10010001100,10001001100,10011001000,10011000100,10001100100,' +
    '11001001000,11001000100,11000100100,10110011100,10011011100,10011001110,10111001100,10011101100,10011100110,11001110010,' +
    '11001011100,11001001110,11011100100,11001110100,11101101110,11101001100,11100101100,11100100110,11101100100,11100110100,' +
    '11100110010,11011011000,11011000110,11000110110,10100011000,10001011000,10001000110,10110001000,10001101000,10001100010,' +
    '11010001000,11000101000,11000100010,10110111000,10110001110,10001101110,10111011000,10111000110,10001110110,11101110110,' +
    '11010001110,11000101110,11011101000,11011100010,11011101110,11101011000,11101000110,11100010110,11101101000,11101100010,' +
    '11100011010,11101111010,11001000010,11110001010,10100110000,10100001100,10010110000,10010000110,10000101100,10000100110,' +
    '10110010000,10110000100,10011010000,10011000010,10000110100,10000110010,11000010010,11001010000,11110111010,11000010100,' +
    '10001111010,10100111100,10010111100,10010011110,10111100100,10011110100,10011110010,11110100100,11110010100,11110010010,' +
    '11011011110,11011110110,11110110110,10101111000,10100011110,10001011110,10111101000,10111100010,11110101000,11110100010,' +
    '10111011110,10111101110,11101011110,11110101110').split(',');
  /** An even run of digits as Code 128 set C: start C, the pairs, the check value, the stop - as 1s (bars) and 0s. */
  function code128C(digits) {
    if (!/^(\d\d)+$/.test(digits)) return '';
    var values = [];
    for (var i = 0; i < digits.length; i += 2) values.push(Number(digits.substr(i, 2)));
    var check = 105;
    values.forEach(function (v, i) { check += v * (i + 1); });
    return '11010011100' + values.map(function (v) { return CODE128[v]; }).join('') + CODE128[check % 103] + '1100011101011';
  }

  /** "just now", "4 min ago", "3 h ago", "2 days ago"; null -> "never". */
  function agoText(seconds) {
    if (seconds == null) return 'never';
    if (seconds < 60) return 'just now';
    if (seconds < 3600) return Math.floor(seconds / 60) + ' min ago';
    if (seconds < 86400) return Math.floor(seconds / 3600) + ' h ago';
    var d = Math.floor(seconds / 86400);
    return d + (d === 1 ? ' day ago' : ' days ago');
  }

  root.NexaDashCore = {
    receiptSheet: receiptSheet, reportSheet: reportSheet, receiptText: receiptText, itemTable: itemTable, agoText: agoText, receiptDate: receiptDate,
    receiptMoney: receiptMoney, reportMoney: reportMoney, shortReceiptNumber: shortReceiptNumber, barcodeValue: barcodeValue, code128C: code128C,
    RANGES: RANGES, MAX_DAYS: MAX_DAYS, MAX_DAILY: MAX_DAILY,
    dayText: dayText, parseDay: parseDay, range: range, reportEdges: reportEdges, overviewEdges: overviewEdges,
    daysBetween: daysBetween, money: money, shortMoney: shortMoney, change: change, barLabel: barLabel, when: when,
    shortDay: shortDay, monthLabel: monthLabel, ticks: ticks, weekday: weekday
  };
})(typeof window !== 'undefined' ? window : this);
