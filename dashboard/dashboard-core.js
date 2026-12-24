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
    var before = r.key === 'lastmonth' ? addMonths(r.start, -1) : addDays(r.start, -r.days);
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

  root.NexaDashCore = {
    RANGES: RANGES, MAX_DAYS: MAX_DAYS, MAX_DAILY: MAX_DAILY,
    dayText: dayText, parseDay: parseDay, range: range, reportEdges: reportEdges, overviewEdges: overviewEdges,
    daysBetween: daysBetween, money: money, shortMoney: shortMoney, change: change, barLabel: barLabel, when: when,
    shortDay: shortDay, monthLabel: monthLabel, ticks: ticks
  };
})(typeof window !== 'undefined' ? window : this);
