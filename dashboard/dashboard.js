/* NexaPOS owner dashboard (2026-12-24; glass redesign, receipts, a chosen day, online/offline and who else can see a shop
   2026-12-25): a shop owner signs in with a dashboard account of its own, links each shop with the owner dashboard code
   from the shop's primary device (Settings > Sync & Invites > Owner dashboard code: never expires, works once; an
   older app's invite code works for 15 minutes) and sees every shop side by side and each shop's
   report: totals, a day-by-day chart, top products, cashiers, the sales list with each sale's receipt, and stock.
   Paid licenses only (the server decides). The numbers come from the shop's sync server by the apps' own rules.
   Every value from the server goes into the page as text (el()), never as HTML. */
(function () {
  'use strict';
  var C = window.NexaDashCore;
  var API = document.documentElement.getAttribute('data-api') || 'https://sync.nexapos.cc/index.php';
  var TOKEN_KEY = 'nexapos_dash_token';
  var RANGE_KEY = 'nexapos_dash_range';
  var view = document.getElementById('view');
  var nav = document.getElementById('dash-nav');
  var tip = document.getElementById('dash-tip');
  var printArea = document.getElementById('print-area');

  var me = null;          // {account, shops}
  var drawn = 0;          // bumps on every new screen, so a late answer for an old screen is dropped

  // ---- small helpers -------------------------------------------------------------------------------------------------
  function el(tag, attrs) {
    var node = document.createElement(tag);
    if (attrs) {
      for (var k in attrs) {
        if (!Object.prototype.hasOwnProperty.call(attrs, k) || attrs[k] == null || attrs[k] === false) continue;
        if (k === 'text') node.textContent = attrs[k];
        else if (k === 'class') node.className = attrs[k];
        else if (k.slice(0, 2) === 'on') node.addEventListener(k.slice(2), attrs[k]);
        else node.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
      }
    }
    for (var i = 2; i < arguments.length; i++) add(node, arguments[i]);
    return node;
  }
  function add(node, child) {
    if (child == null || child === false) return;
    if (Array.isArray(child)) { child.forEach(function (c) { add(node, c); }); return; }
    node.appendChild(typeof child === 'string' || typeof child === 'number' ? document.createTextNode(String(child)) : child);
  }
  var SVG = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs) {
    var node = document.createElementNS(SVG, tag);
    for (var k in attrs) if (Object.prototype.hasOwnProperty.call(attrs, k)) {
      if (k === 'text') node.textContent = attrs[k]; else node.setAttribute(k, attrs[k]);
    }
    for (var i = 2; i < arguments.length; i++) if (arguments[i]) node.appendChild(arguments[i]);
    return node;
  }
  function clear(node) { while (node.firstChild) node.removeChild(node.firstChild); }
  function money(c) { return C.money(c); }
  function token() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; } }
  function setToken(t) { try { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); } catch (e) { /* private mode */ } }
  function msgBox() { return el('p', { class: 'msg', role: 'status' }); }
  function say(box, text, ok) { box.textContent = text || ''; box.className = 'msg' + (text ? (ok ? ' ok' : ' err') : ''); }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function initial(name) { var t = String(name || '').trim(); return t ? t.charAt(0).toUpperCase() : '?'; }

  // line icons (24x24, drawn in the text colour or white on a coloured badge)
  var ICONS = {
    trend: ['M3 17l6-6 4 4 8-8', 'M14 7h7v7'],
    receipt: ['M6 2h12v20l-3-2-3 2-3-2-3 2z', 'M9 7h6', 'M9 11h6', 'M9 15h4'],
    cash: ['M2 6h20v12H2z', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6', 'M6 12h.01', 'M18 12h.01'],
    coins: ['M12 2v20', 'M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6'],
    wallet: ['M3 7h18v13H3z', 'M16 13.5h2', 'M3 7l13-4v4'],
    chart: ['M4 20V10', 'M10 20V4', 'M16 20v-7', 'M22 20H2'],
    shop: ['M3 9l2-5h14l2 5', 'M4 9v11h16V9', 'M9 20v-6h6v6', 'M3 9h18'],
    box: ['M21 8l-9-5-9 5 9 5 9-5z', 'M3 8v8l9 5 9-5V8', 'M12 13v8'],
    alert: ['M12 3l10 18H2z', 'M12 10v4', 'M12 17h.01'],
    x: ['M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20', 'M15 9l-6 6', 'M9 9l6 6'],
    users: ['M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2', 'M9 3a4 4 0 1 0 0 8a4 4 0 1 0 0-8', 'M22 21v-2a4 4 0 0 0-3-3.87', 'M16 3.13a4 4 0 0 1 0 7.75'],
    device: ['M2 4h20v12H2z', 'M8 20h8', 'M12 16v4'],
    print: ['M6 9V2h12v7', 'M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2', 'M6 14h12v8H6z'],
    download: ['M12 3v12', 'M7 10l5 5 5-5', 'M4 21h16'],
    share: ['M4 12v8h16v-8', 'M12 3v13', 'M7 8l5-5 5 5'],
    close: ['M6 6l12 12', 'M18 6L6 18'],
    calendar: ['M3 5h18v16H3z', 'M3 10h18', 'M8 3v4', 'M16 3v4'],
    link: ['M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1', 'M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1'],
    eye: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6'],
    check: ['M5 12l5 5L20 7'],
    copy: ['M9 9h11v11H9z', 'M5 15H4V4h11v1'],
    chat: ['M21 12a9 9 0 0 1-13.5 7.8L3 21l1.2-4.5A9 9 0 1 1 21 12z'],
    refresh: ['M21 12a9 9 0 1 1-3-6.7L21 8', 'M21 3v5h-5'],
    left: ['M15 18l-6-6 6-6'],
    right: ['M9 18l6-6-6-6'],
    down: ['M6 9l6 6 6-6'],
    lock: ['M5 11h14v10H5z', 'M8 11V7a4 4 0 0 1 8 0v4']
  };
  function icon(name, size) {
    var s = size || 18;
    var root = svg('svg', { width: s, height: s, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true', focusable: 'false' });
    (ICONS[name] || []).forEach(function (d) { root.appendChild(svg('path', { d: d })); });
    return root;
  }
  function badge(name, color, size) { return el('span', { class: 'ic ' + (color || 'indigo') }, icon(name, size || 18)); }
  function cardTitle(iconName, color, text, soft) {
    return el('h2', null, el('span', { class: 'h-ic' }, badge(iconName, color, 16), el('span', { text: text })), soft ? el('span', { class: 'soft', text: soft }) : null);
  }

  /** One call to the sync server: resolves {status, data}; status 0 = no connection. A 401 on a signed-in call signs out. */
  function api(action, opts) {
    opts = opts || {};
    var headers = { 'Accept': 'application/json' };
    var init = { method: opts.method || 'GET', headers: headers, cache: 'no-store' };
    if (opts.auth !== false && token()) headers.Authorization = 'Bearer ' + token();
    if (opts.body) { headers['Content-Type'] = 'application/json'; init.body = JSON.stringify(opts.body); }
    return fetch(API + '?action=' + action + (opts.query ? '&' + opts.query : ''), init).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401 && opts.auth !== false && data && data.reason === 'signed_out') { signedOut(); }
        return { status: res.status, data: data || {} };
      });
    }, function () {
      return { status: 0, data: { success: false, message: 'No connection to NexaPOS. Check the internet and try again.' } };
    });
  }
  function problem(r) { return (r.data && r.data.message) || (r.status === 0 ? 'No connection. Try again.' : 'Something went wrong (' + r.status + '). Try again.'); }

  function signedOut() {
    setToken('');
    me = null;
    closeReceipt();
    if (!/^#\/(sign-in|sign-up|forgot)/.test(location.hash)) location.hash = '#/sign-in';
    else route();
  }

  // ---- online / offline and who can see a shop ------------------------------------------------------------------------
  function statusPill(p) {
    if (!p) return null;
    return el('span', { class: 'status ' + (p.online ? 'on' : 'off') }, el('span', { class: 'dot', 'aria-hidden': 'true' }), p.online ? 'Online' : 'Offline');
  }
  function seenText(p) {
    if (!p) return '';
    if (!p.deviceCount) return 'no devices yet';
    if (p.online) return p.deviceCount > 1 ? p.onlineCount + ' of ' + p.deviceCount + ' devices online' : 'syncing now';
    return p.lastSeenSecondsAgo == null ? 'not seen yet' : 'last seen ' + C.agoText(p.lastSeenSecondsAgo);
  }
  function viewersText(v) {
    var others = (v || []).filter(function (x) { return !x.you; }).length;
    return others ? 'You and ' + plural(others, 'other person', 'other people') + ' can see this shop' : 'Only you can see this shop';
  }
  var ONLINE_NOTE = 'Online means the NexaPOS app is open on that device and connected in the last 5 minutes. A device whose app is closed shows Offline even if it has internet; its sales arrive when the app is opened again.';

  // ---- the period picker (kept between visits) ------------------------------------------------------------------------
  function savedRange() {
    try {
      var s = JSON.parse(sessionStorage.getItem(RANGE_KEY) || localStorage.getItem(RANGE_KEY) || 'null');
      if (s && C.range(s.key, Date.now(), s.from, s.to)) return s;
    } catch (e) { /* ignore */ }
    return { key: 'today' };
  }
  function keepRange(s) { try { localStorage.setItem(RANGE_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }
  function pickDay(dayText) { var s = { key: 'day', from: dayText }; keepRange(s); route(); }

  var pickerOpen = null;   // which picker row is open: 'day' | 'month' | 'custom' (opened by its button, not applied until a date is picked)
  function rangeBar(current) {
    var bar = el('div', { class: 'range-bar' });
    var open = pickerOpen || ({ day: 'day', monthof: 'month', custom: 'custom' })[current.key] || null;
    var seg = el('div', { class: 'seg glass', role: 'group', 'aria-label': 'Period' });
    C.RANGES.forEach(function (r) {
      seg.appendChild(el('button', { type: 'button', 'aria-pressed': current.key === r[0] && !pickerOpen ? 'true' : 'false', text: r[1],
        onclick: function () { pickerOpen = null; keepRange({ key: r[0] }); route(); } }));
    });
    var modes = [['day', 'Pick a day', 'day'], ['month', 'Pick a month', 'monthof'], ['custom', 'Selected period', 'custom']];
    var rowBox = el('div');
    // the pickers get their own row, always in view (on a phone the period buttons above scroll sideways)
    var modeBox = el('div', { class: 'seg glass modes', role: 'group', 'aria-label': 'Pick dates' });
    modes.forEach(function (mo) {
      modeBox.appendChild(el('button', { type: 'button', class: 'mode', 'aria-expanded': open === mo[0] ? 'true' : 'false',
        'aria-pressed': current.key === mo[2] && (!pickerOpen || pickerOpen === mo[0]) ? 'true' : 'false',
        onclick: function () { pickerOpen = open === mo[0] && current.key !== mo[2] ? null : mo[0]; open = pickerOpen; clear(rowBox); add(rowBox, pickerRow(open, current)); markModes(); } },
        icon(mo[0] === 'custom' ? 'calendar' : mo[0] === 'month' ? 'chart' : 'calendar', 14), ' ' + mo[1]));
    });
    function markModes() {
      Array.prototype.forEach.call(modeBox.querySelectorAll('button.mode'), function (btn, i) { btn.setAttribute('aria-expanded', open === modes[i][0] ? 'true' : 'false'); });
    }
    bar.appendChild(seg);
    bar.appendChild(modeBox);
    add(rowBox, pickerRow(open, current));
    bar.appendChild(rowBox);
    return bar;
  }

  /** The row under the period buttons for the picker that is open; a pick applies at once (no Show button). */
  function pickerRow(which, current) {
    if (!which) return null;
    var today = C.dayText(new Date());
    var apply = function (s) { if (!C.range(s.key, Date.now(), s.from, s.to)) return false; pickerOpen = null; keepRange(s); route(); return true; };
    if (which === 'day') {
      // a typed date counts once it is a whole real date from 2020 on (a year still being typed, like 0002, is skipped)
      var day = el('input', { type: 'date', id: 'r-day', max: today, min: '2020-01-01', value: current.key === 'day' ? current.from : '' });
      day.addEventListener('change', function () { if (/^20[2-9]\d-/.test(day.value)) apply({ key: 'day', from: day.value }); });
      var row = el('div', { class: 'pick glass on' }, icon('calendar', 16), el('label', { for: 'r-day', text: 'Day' }), day);
      if (current.key === 'day') {
        var d = C.parseDay(current.from);
        var step = function (n) { return C.dayText(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
        row.insertBefore(el('button', { type: 'button', 'aria-label': 'The day before', title: 'The day before', onclick: function () { apply({ key: 'day', from: step(-1) }); } }, icon('left', 14)), row.firstChild);
        row.appendChild(el('button', { type: 'button', 'aria-label': 'The day after', title: 'The day after', disabled: step(1) > today ? true : null, onclick: function () { apply({ key: 'day', from: step(1) }); } }, icon('right', 14)));
      }
      return row;
    }
    if (which === 'month') {
      // a list of months (newest first, from Jan 2024) - a month field is not there in every browser
      var select = el('select', { id: 'r-month', 'aria-label': 'Month' }, el('option', { value: '', text: 'Choose a month\u2026' }));
      var now = new Date();
      for (var y = now.getFullYear(), mo = now.getMonth(); y > 2023; mo--) {
        if (mo < 0) { mo = 11; y--; if (y <= 2023) break; }
        var v = y + '-' + (mo < 9 ? '0' : '') + (mo + 1);
        select.appendChild(el('option', { value: v, selected: current.key === 'monthof' && current.from === v ? true : null, text: C.range('monthof', Date.now(), v).label }));
      }
      select.addEventListener('change', function () { if (select.value) apply({ key: 'monthof', from: select.value }); });
      return el('div', { class: 'pick glass on' }, icon('chart', 16), el('label', { for: 'r-month', text: 'Month' }), select);
    }
    var from = el('input', { type: 'date', id: 'r-from', max: today, min: '2020-01-01', value: current.key === 'custom' ? current.from : '' });
    var to = el('input', { type: 'date', id: 'r-to', max: today, min: '2020-01-01', value: current.key === 'custom' ? current.to : '' });
    var note = el('span', { class: 'soft small', role: 'status' });
    var both = function () {
      if (!/^20[2-9]\d-/.test(from.value) || !/^20[2-9]\d-/.test(to.value)) { note.textContent = from.value && !to.value ? 'Now pick the last day.' : ''; return; }
      var a = from.value <= to.value ? from.value : to.value, b = from.value <= to.value ? to.value : from.value;
      if (!apply({ key: 'custom', from: a, to: b })) note.textContent = 'At most ' + C.MAX_DAYS + ' days.';
    };
    from.addEventListener('change', both);
    to.addEventListener('change', both);
    return el('div', { class: 'pick glass on' }, icon('calendar', 16), el('label', { for: 'r-from', text: 'From' }), from, el('label', { for: 'r-to', text: 'to' }), to, note);
  }
  function compareWords(r, edges) {
    if (!edges.compare) return '';
    if (r.key === 'today') return 'vs yesterday';
    if (r.key === 'yesterday' || r.days === 1) return 'vs the day before';
    if (r.key === 'lastmonth') return 'vs the month before';
    return 'vs the ' + plural(r.days, 'day') + ' before';
  }

  // ---- header ----------------------------------------------------------------------------------------------------------
  function drawNav() {
    clear(nav);
    if (!me) {
      nav.appendChild(el('a', { href: '#/sign-in', class: 'navlink' + (/sign-in/.test(location.hash) ? ' on' : ''), text: 'Sign in' }));
      nav.appendChild(el('a', { href: '#/sign-up', class: 'nav-shop', text: 'Create account' }));
      return;
    }
    var h = location.hash;
    nav.appendChild(el('a', { href: '#/', class: 'navlink' + (h === '#/' || h === '' || /^#\/shop\//.test(h) ? ' on' : ''), text: 'Shops' }));
    nav.appendChild(el('a', { href: '#/link', class: 'navlink' + (h === '#/link' ? ' on' : ''), text: 'Link a shop' }));
    nav.appendChild(el('a', { href: '#/account', class: 'navlink' + (h === '#/account' ? ' on' : ''), text: 'Account' }));
  }

  // ---- signing in / up / forgotten password ----------------------------------------------------------------------------
  function authCard(title, lead, body, foot, iconName) {
    return el('div', { class: 'dash-auth' }, el('div', { class: 'card' },
      el('div', { class: 'auth-mark' }, icon(iconName || 'chart', 26)),
      el('h1', { text: title }), lead ? el('p', { class: 'lead', text: lead }) : null, body, foot));
  }
  function field(id, label, attrs) {
    attrs = attrs || {}; attrs.id = id; attrs.name = id;
    return [el('label', { for: id, text: label }), el('input', attrs)];
  }
  function busy(btn, on, text) { btn.disabled = on; if (text) btn.textContent = text; }

  function signInScreen() {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary block', text: 'Sign in' });
    var form = el('form', { novalidate: true },
      field('email', 'Email', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' }),
      field('password', 'Password', { type: 'password', autocomplete: 'current-password', required: true }),
      el('div', { style: 'margin-top:18px' }, btn), box);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = form.email.value.trim(), password = form.password.value;
      if (!email || !password) { say(box, 'Enter your email and password.'); return; }
      busy(btn, true, 'Signing in\u2026');
      api('dash_sign_in', { method: 'POST', auth: false, body: { email: email, password: password } }).then(function (r) {
        busy(btn, false, 'Sign in');
        if (!r.data.success) { say(box, problem(r)); return; }
        setToken(r.data.token);
        location.hash = '#/';
      });
    });
    return authCard('Owner dashboard', 'Sign in to see the sales of every shop you have linked.', form,
      el('div', null,
        el('ul', { class: 'perks' },
          el('li', null, icon('shop', 16), 'All your shops side by side'),
          el('li', null, icon('receipt', 16), 'Every sale, with its receipt to print or share'),
          el('li', null, icon('device', 16), 'See which shops are online right now')),
        el('div', { class: 'switch' },
          el('div', null, 'New here? ', el('a', { href: '#/sign-up', text: 'Create a dashboard account' })),
          el('div', { style: 'margin-top:6px' }, el('a', { href: '#/forgot', text: 'Forgot your password?' })))));
  }

  function signUpScreen() {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary block', text: 'Send me a code' });
    var holder = el('div');
    var form = el('form', { novalidate: true },
      field('name', 'Your name', { type: 'text', autocomplete: 'name', required: true, maxlength: '100' }),
      field('email', 'Email', { type: 'email', autocomplete: 'email', required: true, inputmode: 'email' }),
      field('password', 'Password (at least 8 characters)', { type: 'password', autocomplete: 'new-password', required: true, minlength: '8' }),
      el('div', { style: 'margin-top:18px' }, btn), box);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var name = form.name.value.trim(), email = form.email.value.trim(), password = form.password.value;
      if (!name || !email) { say(box, 'Enter your name and email.'); return; }
      if (password.length < 8) { say(box, 'The password needs at least 8 characters.'); return; }
      busy(btn, true, 'Sending\u2026');
      api('dash_sign_up', { method: 'POST', auth: false, body: { email: email, name: name, password: password } }).then(function (r) {
        busy(btn, false, 'Send me a code');
        if (!r.data.success) { say(box, problem(r)); return; }
        clear(holder);
        holder.appendChild(codeStep(email, r.data.message, function (code, box2, btn2) {
          busy(btn2, true, 'Checking\u2026');
          api('dash_sign_up_finish', { method: 'POST', auth: false, body: { email: email, code: code } }).then(function (r2) {
            busy(btn2, false, 'Create account');
            if (!r2.data.success) { say(box2, problem(r2)); return; }
            setToken(r2.data.token);
            location.hash = '#/link';
          });
        }, 'Create account', function () {
          return api('dash_sign_up', { method: 'POST', auth: false, body: { email: email, name: name, password: password } });
        }));
      });
    });
    holder.appendChild(form);
    return authCard('Create a dashboard account', 'One account for all your shops. It is separate from the shop and the apps.', holder,
      el('div', { class: 'switch' }, 'Already have one? ', el('a', { href: '#/sign-in', text: 'Sign in' })), 'users');
  }

  /** "Enter the 6-digit code we emailed": onCode(code, box, button); resend() sends a new one. */
  function codeStep(email, note, onCode, buttonText, resend) {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary block', text: buttonText });
    var input = el('input', { id: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', class: 'code-input', required: true });
    var form = el('form', { novalidate: true },
      el('p', { class: 'note info', text: (note || 'We sent a 6-digit code.') + ' (' + email + ')' }),
      el('label', { for: 'code', text: '6-digit code' }), input,
      el('div', { style: 'margin-top:18px' }, btn), box,
      el('p', { class: 'muted-note' }, 'No email? Look in spam, or ',
        el('button', { type: 'button', class: 'text-btn', text: 'send a new code', onclick: function () {
          resend().then(function (r) { say(box, r.data.success ? 'A new code is on its way.' : problem(r), r.data.success); });
        } }), '. A code works for 15 minutes.'));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = input.value.replace(/\D/g, '');
      if (code.length !== 6) { say(box, 'Enter the 6 digits from the email.'); return; }
      onCode(code, box, btn);
    });
    setTimeout(function () { input.focus(); }, 0);
    return form;
  }

  function forgotScreen() {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary block', text: 'Send me a code' });
    var holder = el('div');
    var form = el('form', { novalidate: true },
      field('email', 'Email', { type: 'email', autocomplete: 'username', required: true, inputmode: 'email' }),
      el('div', { style: 'margin-top:18px' }, btn), box);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = form.email.value.trim();
      if (!email) { say(box, 'Enter your email.'); return; }
      busy(btn, true, 'Sending\u2026');
      api('dash_reset', { method: 'POST', auth: false, body: { email: email } }).then(function (r) {
        busy(btn, false, 'Send me a code');
        if (!r.data.success) { say(box, problem(r)); return; }
        clear(holder);
        var pw = field('new-password', 'New password (at least 8 characters)', { type: 'password', autocomplete: 'new-password', minlength: '8' });
        var step = codeStep(email, r.data.message, function (code, box2, btn2) {
          var password = pw[1].value;
          if (password.length < 8) { say(box2, 'The new password needs at least 8 characters.'); return; }
          busy(btn2, true, 'Saving\u2026');
          api('dash_reset_finish', { method: 'POST', auth: false, body: { email: email, code: code, password: password } }).then(function (r2) {
            busy(btn2, false, 'Set new password');
            if (!r2.data.success) { say(box2, problem(r2)); return; }
            setToken(r2.data.token);
            location.hash = '#/';
          });
        }, 'Set new password', function () { return api('dash_reset', { method: 'POST', auth: false, body: { email: email } }); });
        step.insertBefore(el('div', null, pw), step.querySelector('div'));
        holder.appendChild(step);
      });
    });
    holder.appendChild(form);
    return authCard('Forgot your password?', 'We will email you a code to set a new one. Other browsers signed in to this account are signed out.', holder,
      el('div', { class: 'switch' }, el('a', { href: '#/sign-in', text: 'Back to sign in' })), 'lock');
  }

  // ---- linking a shop --------------------------------------------------------------------------------------------------
  function linkScreen() {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary', text: 'Link shop' });
    var input = el('input', { id: 'invite', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '12', class: 'code-input', placeholder: 'ABCD2345' });
    var form = el('form', { novalidate: true }, el('label', { for: 'invite', text: 'Dashboard code' }), input,
      el('div', { class: 'row', style: 'margin-top:14px' }, btn, me && me.shops.length ? el('a', { href: '#/', class: 'btn glassy', text: 'Back to my shops' }) : null), box);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = input.value.replace(/[\s-]/g, '').toUpperCase();
      if (code.length !== 8) { say(box, 'The code has 8 letters and numbers.'); return; }
      busy(btn, true, 'Linking\u2026');
      api('dash_link', { method: 'POST', body: { code: code } }).then(function (r) {
        busy(btn, false, 'Link shop');
        if (!r.data.success) { say(box, problem(r)); return; }
        me.shops = r.data.shops || me.shops;
        say(box, r.data.shop.name + ' is linked.', true);
        input.value = '';
        setTimeout(function () { location.hash = '#/shop/' + r.data.shop.link_id; }, 700);
      });
    });
    return el('div', { style: 'max-width:640px' },
      hero('Shops', ['Link a ', el('span', { class: 'grad', text: 'shop' })], 'Link each of your shops once. You can link up to 50.'),
      el('div', { class: 'card section' },
        cardTitle('device', 'violet', 'On the shop\u2019s primary device'),
        el('ol', { class: 'steps' },
          el('li', null, el('span', null, 'Open NexaPOS and go to ', el('b', { text: 'Settings' }), ' \u2192 ', el('b', { text: 'Sync & Invites' }), '.')),
          el('li', null, el('span', null, 'Under ', el('b', { text: 'Owner dashboard code' }), ', tap ', el('b', { text: 'Make dashboard code' }), '. A code with 8 letters and numbers appears.')),
          el('li', null, el('span', { text: 'Type it below. It never expires and works once: after it links the shop it cannot be used again.' }))),
        el('p', { class: 'muted-note', text: 'No Owner dashboard code in Settings? Update NexaPOS, or tap Generate code under Add another device and type that code within 15 minutes.' }),
        el('p', { class: 'muted-note', text: 'Only shops with a paid license can be linked. The dashboard shows up in the shop\u2019s Devices in This Shop as \u201cOwner dashboard\u201d: removing it there unlinks it. It only reads reports; it cannot sell or change anything. A partner can link the same shop with their own account and code; each of you sees who else can see it.' })),
      el('div', { class: 'card' }, form));
  }

  /** The glass panel at the top of a page: a small label, the title and a line under it; actions on the right. */
  function hero(kicker, title, sub, actions) {
    return el('div', { class: 'glass hero' },
      el('div', null, kicker ? el('div', { class: 'kicker' }, kicker) : null, el('h1', null, title), sub ? el('div', { class: 'sub' }, sub) : null),
      actions ? el('div', { class: 'actions' }, actions) : null);
  }

  // ---- all shops side by side -----------------------------------------------------------------------------------------
  function greeting() { var h = new Date().getHours(); return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening'; }

  function overviewScreen() {
    var my = drawn;
    var state = savedRange();
    var wrap = el('div');
    var first = String(me.account.name || '').split(' ')[0];
    var sub = el('span', { text: new Date().toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }) });
    var subLine = el('span', null, sub);
    wrap.appendChild(hero('Owner dashboard', [greeting() + (first ? ', ' : ''), first ? el('span', { class: 'grad', text: first }) : null], subLine,
      el('a', { href: '#/link', class: 'btn primary' }, icon('link', 16), ' Link a shop')));
    if (!me.shops.length) {
      wrap.appendChild(el('div', { class: 'card empty-state' },
        el('div', { class: 'auth-mark' }, icon('shop', 26)),
        el('h2', { style: 'justify-content:center', text: 'No shops yet' }),
        el('p', { class: 'soft', text: 'Link your first shop with the owner dashboard code from its primary device.' }),
        el('a', { href: '#/link', class: 'btn primary', text: 'Link a shop' })));
      return wrap;
    }
    var body = el('div', null, el('div', { class: 'loading', text: 'Loading\u2026' }));
    wrap.appendChild(rangeBar(state));
    wrap.appendChild(body);

    var r = C.range(state.key, Date.now(), state.from, state.to);
    var edges = C.overviewEdges(r);
    api('dash_overview', { query: 'bounds=' + encodeURIComponent(edges.bounds.join(',')) + '&dates=' + encodeURIComponent(edges.dates.join(',')) }).then(function (res) {
      if (my !== drawn) return;
      clear(body);
      if (!res.data.success) { body.appendChild(el('p', { class: 'note err', text: problem(res) })); return; }
      var shops = res.data.shops.map(function (s) {
        if (s.status !== 'ok') return s;
        s.now = s.periods[s.periods.length - 1]; s.before = edges.compare ? s.periods[0] : null;
        return s;
      });
      var ok = shops.filter(function (s) { return s.status === 'ok'; });
      var online = ok.filter(function (s) { return s.presence && s.presence.online; }).length;
      add(subLine, [' \u00b7 ' + plural(shops.length, 'shop') + ' \u00b7 ', el('span', { class: 'status ' + (online ? 'on' : 'off') }, el('span', { class: 'dot', 'aria-hidden': 'true' }), online + ' online')]);
      var total = { salesTotalCents: 0, transactionCount: 0, grossProfitCents: 0, expensesTotalCents: 0, netProfitCents: 0, refundsCents: 0 };
      var totalBefore = { salesTotalCents: 0 };
      ok.forEach(function (s) {
        for (var k in total) total[k] += s.now[k] || 0;
        if (s.before) totalBefore.salesTotalCents += s.before.salesTotalCents || 0;
      });
      var words = compareWords(r, edges);

      // the combined total
      body.appendChild(el('div', { class: 'tiles' },
        tile('Sales \u00b7 ' + r.label, money(total.salesTotalCents), edges.compare ? changeLine(total.salesTotalCents, totalBefore.salesTotalCents, words) : 'after refunds', 'trend', 'indigo', true),
        tile('Sales made', String(total.transactionCount), ok.length > 1 ? 'in ' + ok.length + ' shops' : null, 'receipt', 'violet'),
        tile('Gross profit', money(total.grossProfitCents), null, 'coins', 'teal'),
        tile('Expenses', money(total.expensesTotalCents), null, 'wallet', 'rose'),
        tile('Net profit', money(total.netProfitCents), 'gross profit \u2212 expenses', 'chart', 'amber')));

      // a card per shop
      var cards = el('div', { class: 'shop-cards' });
      shops.forEach(function (s) { cards.appendChild(shopCard(s, words, total.salesTotalCents, ok.length)); });
      body.appendChild(cards);

      // compared: one bar per shop, biggest first, and the same as a table
      if (ok.length > 1) {
        var sorted = ok.slice().sort(function (a, b) { return b.now.salesTotalCents - a.now.salesTotalCents; });
        var card = el('div', { class: 'card' }, cardTitle('chart', 'indigo', 'Sales by shop', r.label));
        card.appendChild(hbarChart(sorted.map(function (s) {
          return { label: s.name, value: s.now.salesTotalCents, href: '#/shop/' + s.link_id,
            tip: [['Sales', money(s.now.salesTotalCents)], ['Sales made', String(s.now.transactionCount)], ['Net profit', money(s.now.netProfitCents)]] };
        })));
        card.appendChild(shopsTable(sorted, total, edges.compare));
        body.appendChild(el('div', { class: 'section' }, card));
      }
      body.appendChild(el('p', { class: 'muted-note', text: 'Sales are paid sales after refunds, in each shop\u2019s records as synced by its devices. ' + ONLINE_NOTE }));
    });
    return wrap;
  }

  function tile(k, v, s, iconName, color, featured) {
    return el('div', { class: 'card tile' + (featured ? ' feature-tile' : '') }, iconName ? badge(iconName, color) : null,
      el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }), s ? el('div', { class: 's' }, s) : null);
  }
  function changeLine(now, before, words) {
    var c = C.change(now, before);
    if (!c.text) return words ? 'no sales ' + words.replace(/^vs /, 'in ') : '';
    return [el('span', { class: 'chg ' + c.dir, text: (c.dir === 'up' ? '\u25b2 ' : c.dir === 'down' ? '\u25bc ' : '') + c.text }), ' ' + words];
  }

  function shopCard(s, words, allSales, okCount) {
    if (s.status !== 'ok') {
      var why = s.status === 'removed' ? 'Removed from the shop\u2019s devices' : s.status === 'license_required' ? 'No paid license' : 'Not available';
      return el('div', { class: 'card shop-card' },
        el('div', { class: 'top' }, el('div', { class: 'who' }, el('span', { class: 'avatar', style: 'filter:grayscale(1)', text: initial(s.name) }), el('div', null, el('div', { class: 'name', text: s.name }))),
          el('span', { class: 'pill ' + (s.status === 'removed' ? 'off' : 'low'), text: why })),
        el('p', { class: 'meta', style: 'margin-top:12px', text: s.message || '' }),
        el('a', { href: '#/account', class: 'small', text: 'Manage linked shops' }));
    }
    var share = allSales > 0 ? Math.max(0, Math.round(s.now.salesTotalCents / allSales * 100)) : 0;
    return el('a', { class: 'card shop-card', href: '#/shop/' + s.link_id, 'aria-label': s.name + ': open the report' },
      el('div', { class: 'top' },
        el('div', { class: 'who' }, el('span', { class: 'avatar', 'aria-hidden': 'true', text: initial(s.name) }),
          el('div', null, el('div', { class: 'name', text: s.name }), el('div', { class: 'seen', text: seenText(s.presence) }))),
        statusPill(s.presence)),
      el('div', { class: 'big', text: money(s.now.salesTotalCents) }),
      el('div', { class: 'meta' }, s.before ? changeLine(s.now.salesTotalCents, s.before.salesTotalCents, words) : 'sales after refunds'),
      el('div', { class: 'meta', style: 'margin-top:6px' },
        el('b', { text: plural(s.now.transactionCount, 'sale') }), ' \u00b7 net profit ', el('b', { text: money(s.now.netProfitCents) })),
      okCount > 1 ? el('div', { class: 'share' }, share + '% of all your shops\u2019 sales', el('div', { class: 'bar-in' }, el('span', { style: 'width:' + share + '%' }))) : null,
      el('div', { class: 'meta', style: 'margin-top:10px' }, icon('eye', 14), viewersText(s.viewers)),
      el('div', { class: 'open', 'aria-hidden': 'true', text: 'Open report \u2192' }));
  }

  function shopsTable(sorted, total, compare) {
    var head = el('tr', null, el('th', { text: 'Shop' }), el('th', { class: 'num', text: 'Sales' }), compare ? el('th', { class: 'num', text: 'Change' }) : null,
      el('th', { class: 'num', text: 'Sales made' }), el('th', { class: 'num', text: 'Gross profit' }), el('th', { class: 'num', text: 'Expenses' }), el('th', { class: 'num', text: 'Net profit' }));
    var rows = sorted.map(function (s) {
      var c = s.before ? C.change(s.now.salesTotalCents, s.before.salesTotalCents) : null;
      return el('tr', null, el('td', null, el('a', { href: '#/shop/' + s.link_id, text: s.name })),
        el('td', { class: 'num', text: money(s.now.salesTotalCents) }),
        compare ? el('td', { class: 'num' }, c && c.text ? el('span', { class: 'chg ' + c.dir, text: c.text }) : '\u2013') : null,
        el('td', { class: 'num', text: String(s.now.transactionCount) }), el('td', { class: 'num', text: money(s.now.grossProfitCents) }),
        el('td', { class: 'num', text: money(s.now.expensesTotalCents) }), el('td', { class: 'num', text: money(s.now.netProfitCents) }));
    });
    rows.push(el('tr', { class: 'sum-row' }, el('td', { text: 'All shops' }), el('td', { class: 'num', text: money(total.salesTotalCents) }), compare ? el('td') : null,
      el('td', { class: 'num', text: String(total.transactionCount) }), el('td', { class: 'num', text: money(total.grossProfitCents) }),
      el('td', { class: 'num', text: money(total.expensesTotalCents) }), el('td', { class: 'num', text: money(total.netProfitCents) })));
    return el('div', { class: 'tbl-wrap', style: 'margin-top:12px' }, el('table', { class: 'tbl' }, el('thead', null, head), el('tbody', null, rows)));
  }

  // ---- charts ------------------------------------------------------------------------------------------------------------
  function showTip(evt, title, rows, anchor, hint) {
    clear(tip);
    tip.appendChild(el('b', { text: title }));
    rows.forEach(function (r) { tip.appendChild(el('div', { class: 'row2' }, el('span', { text: r[0] }), el('span', { text: r[1] }))); });
    if (hint) tip.appendChild(el('div', { class: 'row2', style: 'margin-top:4px' }, el('span', { text: hint })));
    tip.hidden = false;
    var x, y;
    if (evt && evt.clientX != null && evt.type !== 'focus') { x = evt.clientX; y = evt.clientY; }
    else { var b = anchor.getBoundingClientRect(); x = b.left + b.width / 2; y = b.top; }
    var w = tip.offsetWidth, h = tip.offsetHeight;
    var left = Math.min(Math.max(8, x - w / 2), window.innerWidth - w - 8);
    var top = y - h - 12; if (top < 8) top = y + 16;
    tip.style.left = left + 'px'; tip.style.top = top + 'px';
  }
  function hideTip() { tip.hidden = true; }

  /** Columns over time, one series. points: [{label, full, value, tip:[[k,v]], open?}] - open() makes a column clickable. */
  function columnChart(points, caption) {
    var box = el('div', { class: 'chart' });
    function draw() {
      clear(box);
      var W = Math.max(300, box.clientWidth || 600), H = 240, padL = 52, padR = 8, padT = 12, padB = 28;
      var values = points.map(function (p) { return p.value; });
      var max = Math.max.apply(null, values.concat([0])), min = Math.min.apply(null, values.concat([0]));
      var ticks = C.ticks(max), top = ticks[ticks.length - 1] || 1;
      var bottom = min < 0 ? -C.ticks(-min)[C.ticks(-min).length - 1] : 0;
      var y = function (v) { return padT + (top - v) / (top - bottom) * (H - padT - padB); };
      var band = (W - padL - padR) / points.length;
      var bw = Math.max(2, Math.min(24, band - 2));
      var root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': caption });
      var grid = svg('g', { class: 'grid' }), axis = svg('g', { class: 'axis' });
      var allTicks = ticks.slice(); if (bottom < 0) C.ticks(-min).slice(1).forEach(function (t) { allTicks.push(-t); });
      allTicks.forEach(function (t) {
        grid.appendChild(svg('line', { x1: padL, x2: W - padR, y1: y(t), y2: y(t) }));
        axis.appendChild(svg('text', { x: padL - 8, y: y(t) + 4, 'text-anchor': 'end', text: C.shortMoney(t) }));
      });
      root.appendChild(grid);
      var every = Math.ceil(points.length / Math.max(1, Math.floor((W - padL) / 64)));
      points.forEach(function (p, i) {
        if (i % every === 0 || i === points.length - 1 && points.length <= 12) {
          axis.appendChild(svg('text', { x: padL + band * i + band / 2, y: H - 8, 'text-anchor': 'middle', text: p.label }));
        }
      });
      root.appendChild(axis);
      var bars = svg('g');
      points.forEach(function (p, i) {
        var cx = padL + band * i + band / 2, x0 = cx - bw / 2, base = y(0), end = y(p.value);
        var hit = svg('rect', { class: 'hit' + (p.open ? ' click' : ''), x: padL + band * i, y: padT, width: band, height: H - padT - padB, tabindex: '0', role: p.open ? 'button' : 'img',
          'aria-label': p.full + ': ' + p.tip.map(function (t) { return t[0] + ' ' + t[1]; }).join(', ') + (p.open ? '. Open this day' : '') });
        var hgt = Math.abs(base - end), r = Math.min(4, hgt / 2, bw / 2), d;
        if (hgt < 0.5) d = '';
        else if (p.value >= 0) d = 'M' + x0 + ',' + base + 'V' + (end + r) + 'Q' + x0 + ',' + end + ' ' + (x0 + r) + ',' + end + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ',' + end + ' ' + (x0 + bw) + ',' + (end + r) + 'V' + base + 'Z';
        else d = 'M' + x0 + ',' + base + 'V' + (end - r) + 'Q' + x0 + ',' + end + ' ' + (x0 + r) + ',' + end + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ',' + end + ' ' + (x0 + bw) + ',' + (end - r) + 'V' + base + 'Z';
        var bar = svg('path', { class: 'bar' + (p.value < 0 ? ' neg' : ''), d: d });
        var on = function (e) { showTip(e, p.full, p.tip, hit, p.open ? 'Click to see this day\u2019s sales' : ''); };
        hit.addEventListener('mousemove', on); hit.addEventListener('focus', on);
        hit.addEventListener('mouseleave', hideTip); hit.addEventListener('blur', hideTip);
        if (p.open) {
          hit.addEventListener('click', function () { hideTip(); p.open(); });
          hit.addEventListener('keydown', function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); hideTip(); p.open(); } });
        }
        bars.appendChild(hit); bars.appendChild(bar);
      });
      grid.appendChild(svg('line', { x1: padL, x2: W - padR, y1: y(0), y2: y(0), style: 'stroke:var(--ink-soft);stroke-opacity:0.5' }));
      root.appendChild(bars);
      box.appendChild(root);
    }
    watchWidth(box, draw);
    return box;
  }

  /** One bar per item, biggest first (shops). items: [{label, value, href, tip}] */
  function hbarChart(items) {
    var box = el('div', { class: 'chart' });
    function draw() {
      clear(box);
      // wide: the name left of its bar; narrow (phones): the name on its own line above the bar
      var W = Math.max(280, box.clientWidth || 600), narrow = W < 520, valueW = 100;
      var labelW = narrow ? 0 : Math.min(200, W * 0.32), row = narrow ? 46 : 34, bh = 20, barTop = narrow ? 20 : 0;
      var H = items.length * row + 4;
      var max = Math.max.apply(null, items.map(function (i) { return i.value; }).concat([1]));
      var fit = Math.max(8, Math.floor((narrow ? W - 8 : labelW - 10) / 7.2));
      var root = svg('svg', { viewBox: '0 0 ' + W + ' ' + H, role: 'img', 'aria-label': 'Sales by shop' });
      items.forEach(function (it, i) {
        var yy = i * row + 4, w = Math.max(0, it.value) / max * (W - labelW - valueW - 8);
        var name = it.label.length > fit ? it.label.slice(0, fit - 1) + '\u2026' : it.label;
        root.appendChild(svg('text', { class: 'label', x: 0, y: yy + 15, text: name }));
        var x0 = labelW, top = yy + barTop, r = Math.min(4, w / 2);
        var d = w < 0.5 ? '' : 'M' + x0 + ',' + top + 'H' + (x0 + w - r) + 'Q' + (x0 + w) + ',' + top + ' ' + (x0 + w) + ',' + (top + r) + 'V' + (top + bh - r) + 'Q' + (x0 + w) + ',' + (top + bh) + ' ' + (x0 + w - r) + ',' + (top + bh) + 'H' + x0 + 'Z';
        var hit = svg('rect', { class: 'hit click', x: 0, y: yy - 4, width: W, height: row, tabindex: '0', role: 'link', 'aria-label': it.label + ': ' + it.tip.map(function (t) { return t[0] + ' ' + t[1]; }).join(', ') });
        var on = function (e) { showTip(e, it.label, it.tip, hit); };
        hit.addEventListener('mousemove', on); hit.addEventListener('focus', on);
        hit.addEventListener('mouseleave', hideTip); hit.addEventListener('blur', hideTip);
        hit.addEventListener('click', function () { hideTip(); location.hash = it.href; });
        hit.addEventListener('keydown', function (e) { if (e.key === 'Enter') { hideTip(); location.hash = it.href; } });
        root.appendChild(hit);
        root.appendChild(svg('path', { class: 'bar', d: d }));
        root.appendChild(svg('text', { class: 'value', x: x0 + w + 6, y: top + 15, text: money(it.value) }));
      });
      box.appendChild(root);
    }
    watchWidth(box, draw);
    return box;
  }

  function watchWidth(box, draw) {
    var last = -1;
    var redraw = function () { var w = box.clientWidth; if (w && w !== last) { last = w; draw(); } };
    if (window.ResizeObserver) new ResizeObserver(redraw).observe(box);
    else window.addEventListener('resize', redraw);
    setTimeout(redraw, 0);
  }

  /**
   * A ring (donut) of shares: each slice's size is its part of the whole, in the validated series colours (slot order,
   * never cycled; "Other" in grey), a 2px gap between slices, a big number in the middle, and a legend that names every
   * slice with its amount and share - so a colour never has to be read alone. items: [{label, value, color}].
   */
  function ringChart(items, centerBig, centerSmall, caption) {
    var total = items.reduce(function (t, i) { return t + Math.max(0, i.value); }, 0);
    var size = 168, R = 66, sw = 20, Cc = 2 * Math.PI * R;
    var root = svg('svg', { viewBox: '0 0 ' + size + ' ' + size, width: size, height: size, role: 'img', 'aria-label': caption + ': ' +
      items.map(function (i) { return i.label + ' ' + pct(i.value, total); }).join(', ') });
    root.appendChild(svg('circle', { cx: size / 2, cy: size / 2, r: R, fill: 'none', class: 'ring-track', 'stroke-width': sw }));
    var at = 0;
    var gap = items.filter(function (i) { return i.value > 0; }).length > 1 ? 2 : 0;
    items.forEach(function (it) {
      var v = Math.max(0, it.value);
      if (!total || !v) return;
      var len = v / total * Cc;
      var seg = svg('circle', { cx: size / 2, cy: size / 2, r: R, fill: 'none', stroke: it.color, 'stroke-width': sw, class: 'ring-seg', tabindex: '0',
        'stroke-dasharray': Math.max(0.5, len - gap) + ' ' + (Cc - Math.max(0.5, len - gap)), 'stroke-dashoffset': String(-at),
        transform: 'rotate(-90 ' + size / 2 + ' ' + size / 2 + ')', 'aria-label': it.label + ': ' + money(v) + ', ' + pct(v, total) });
      var on = function (e) { showTip(e, it.label, [['Amount', money(v)], ['Share', pct(v, total)]].concat(it.tip || []), seg); };
      seg.addEventListener('mousemove', on); seg.addEventListener('focus', on);
      seg.addEventListener('mouseleave', hideTip); seg.addEventListener('blur', hideTip);
      root.appendChild(seg);
      at += len;
    });
    root.appendChild(svg('text', { x: size / 2, y: size / 2 + 2, 'text-anchor': 'middle', class: 'ring-big', text: centerBig }));
    root.appendChild(svg('text', { x: size / 2, y: size / 2 + 22, 'text-anchor': 'middle', class: 'ring-small', text: centerSmall }));
    var legend = el('ul', { class: 'ring-legend' }, items.map(function (it) {
      return el('li', null, el('span', { class: 'sw', style: 'background:' + it.color, 'aria-hidden': 'true' }),
        el('span', { class: 'nm', text: it.label }), el('span', { class: 'am', text: money(it.value) }), el('span', { class: 'pc', text: pct(it.value, total) }));
    }));
    return el('div', { class: 'ring-wrap' }, el('div', { class: 'ring' }, root), legend);
  }
  function pct(v, total) { return total > 0 ? Math.round(Math.max(0, v) / total * 100) + '%' : '0%'; }
  var SERIES = ['var(--s1)', 'var(--s2)', 'var(--s3)', 'var(--s4)', 'var(--s5)'];
  /** The biggest five by value, the rest as one grey "Other" slice. */
  function topFive(list, label, value) {
    var sorted = list.slice().sort(function (a, b) { return value(b) - value(a); });
    var out = sorted.slice(0, 5).map(function (x, i) { return { label: label(x), value: Math.max(0, value(x)), color: SERIES[i] }; });
    var rest = sorted.slice(5).reduce(function (t, x) { return t + Math.max(0, value(x)); }, 0);
    if (rest > 0) out.push({ label: 'Other (' + (sorted.length - 5) + ')', value: rest, color: 'var(--s-other)' });
    return out;
  }

  // ---- one shop ------------------------------------------------------------------------------------------------------
  function shopScreen(linkId) {
    var my = drawn;
    var state = savedRange();
    var link = (me.shops || []).filter(function (s) { return s.link_id === linkId; })[0];
    var wrap = el('div');
    var title = el('span', { class: 'grad', text: link ? link.name : 'Shop' });
    var sub = el('div', { class: 'sub' }, el('span', { text: 'Checking if the shop is online\u2026' }));
    var heroBox = el('div', { class: 'glass hero' },
      el('div', null, el('div', { class: 'crumb' }, el('a', { href: '#/', text: '\u2190 All shops' })), el('h1', null, title), sub),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn glassy', onclick: function () { route(); } }, icon('refresh', 16), ' Refresh')));
    wrap.appendChild(heroBox);
    wrap.appendChild(rangeBar(state));
    var body = el('div', null, el('div', { class: 'loading', text: 'Loading\u2026' }));
    wrap.appendChild(body);
    var stockBox = el('div', { class: 'section' });

    var r = C.range(state.key, Date.now(), state.from, state.to);
    var edges = C.reportEdges(r);
    api('dash_shop', { query: 'link_id=' + linkId + '&bounds=' + encodeURIComponent(edges.bounds.join(',')) + '&dates=' + encodeURIComponent(edges.dates.join(',')) }).then(function (res) {
      if (my !== drawn) return;
      clear(body);
      if (!res.data.success) {
        clear(sub);
        body.appendChild(el('p', { class: 'note err', text: problem(res) }));
        if (res.data.reason === 'removed' || res.data.reason === 'not_found') body.appendChild(el('p', null, el('a', { href: '#/account', text: 'Manage linked shops' })));
        return;
      }
      title.textContent = res.data.shop.name;
      clear(sub);
      add(sub, [statusPill(res.data.presence), el('span', { text: seenText(res.data.presence) }), el('span', null, icon('eye', 14), ' ' + viewersText(res.data.viewers))]);
      var s = res.data.summary;
      var net = s.salesTotalCents - s.refundsTotalCents;
      body.appendChild(el('div', { class: 'tiles' },
        tile('Sales \u00b7 ' + r.label, money(net), s.refundCount ? 'after ' + plural(s.refundCount, 'refund') + ' (' + money(s.refundsTotalCents) + ')' : 'no refunds', 'trend', 'indigo', true),
        tile('Sales made', String(s.transactionCount), s.transactionCount ? 'average ' + money(Math.round(s.salesTotalCents / s.transactionCount)) : null, 'receipt', 'violet'),
        tile('Cash received', money(s.cashReceivedCents), 'M-Pesa ' + money(s.mpesaCents), 'cash', 'green'),
        tile('Gross profit', money(s.grossProfitCents), net > 0 ? Math.round(s.grossProfitCents / net * 100) + '% of sales' : null, 'coins', 'teal'),
        tile('Expenses', money(s.expensesTotalCents), plural(s.expenseCount, 'expense'), 'wallet', 'rose'),
        tile('Net profit', money(s.netProfitCents), 'gross profit \u2212 expenses', 'chart', 'amber')));

      // the chart (a day's column opens that day)
      if (res.data.series.length > 1) {
        var points = res.data.series.map(function (p) {
          var d = C.parseDay(p.fromDate);
          var full = edges.step === 'month' ? C.monthLabel(d) : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
          return { label: C.barLabel(p.fromDate, edges.step), full: full, value: p.salesTotalCents, row: p,
            open: edges.step === 'day' ? function () { pickDay(p.fromDate); } : null,
            tip: [['Sales', money(p.salesTotalCents)], ['Sales made', String(p.transactionCount)], ['Gross profit', money(p.grossProfitCents)], ['Expenses', money(p.expensesTotalCents)], ['Net profit', money(p.netProfitCents)]] };
        });
        var chartCard = el('div', { class: 'card' }, cardTitle('chart', 'indigo', edges.step === 'month' ? 'Sales by month' : 'Sales by day', 'after refunds'),
          columnChart(points, 'Sales ' + (edges.step === 'month' ? 'by month' : 'by day') + ', ' + r.label));
        if (edges.step === 'day') chartCard.appendChild(el('p', { class: 'chart-hint', text: 'Click or tap a day to see that day\u2019s sales and receipts.' }));
        chartCard.appendChild(asTable(['When', 'Sales', 'Sales made', 'Gross profit', 'Expenses', 'Net profit'], points.map(function (p) {
          return [p.full, money(p.row.salesTotalCents), String(p.row.transactionCount), money(p.row.grossProfitCents), money(p.row.expensesTotalCents), money(p.row.netProfitCents)];
        })));
        body.appendChild(el('div', { class: 'section' }, chartCard));
      }

      body.appendChild(el('div', { class: 'insights' },
        productsCard(res.data.products, r.label),
        paymentsCard(s),
        cashiersCard(res.data.cashiers)));
      body.appendChild(el('div', { class: 'section' }, listsCard(s, linkId, r.label)));
      body.appendChild(el('div', { class: 'two-col' },
        el('div', { class: 'section' }, reportCard(s, res.data.business, r)),
        el('div', null, el('div', { class: 'section' }, devicesCard(res.data.presence)), el('div', { class: 'section' }, viewersCard(res.data.viewers)))));
      body.appendChild(stockBox);
      loadStock(linkId, stockBox, my);
    });
    return wrap;
  }

  function asTable(heads, rows) {
    return el('details', { class: 'as-table' }, el('summary', { text: 'Show as a table' }),
      el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, heads.map(function (h, i) { return el('th', { class: i ? 'num' : null, text: h }); }))),
        el('tbody', null, rows.map(function (row) { return el('tr', null, row.map(function (c, i) { return el('td', { class: i ? 'num' : null, text: c }); })); })))));
  }

  function productsCard(p, label) {
    var card = el('div', { class: 'card' }, cardTitle('trend', 'violet', 'Best sellers', p.count ? plural(p.count, 'product') : label));
    if (!p.list.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No sales in this period.' })); return card; }
    var slices = topFive(p.list, function (x) { return x.name; }, function (x) { return x.salesCents; });
    var all = slices.reduce(function (t, x) { return t + x.value; }, 0);
    card.appendChild(ringChart(slices, pct(slices[0].value, all), 'best seller', 'Share of money taken by product'));
    card.appendChild(el('p', { class: 'ring-note' }, el('b', { text: p.list[0].name }), ' sold most: ' + plural(p.list[0].units, 'unit') + ' for ' + money(p.list[0].salesCents) + '.'));
    var details = el('details', { class: 'as-table' }, el('summary', { text: 'All products' }));
    var shown = 8;
    var tbody = el('tbody');
    var more = el('button', { type: 'button', class: 'btn small glassy', style: 'margin-top:10px' });
    var top = p.list[0].salesCents || 1;
    function fill() {
      clear(tbody);
      p.list.slice(0, shown).forEach(function (row, i) {
        var margin = row.salesCents > 0 ? Math.round(row.profitCents / row.salesCents * 100) + '%' : '\u2013';
        tbody.appendChild(el('tr', null, el('td', { class: 'rank' }, el('b', { class: i === 0 ? 'first' : null, text: String(i + 1) })),
          el('td', null, row.name, el('div', { class: 'bar-in' }, el('span', { style: 'width:' + Math.max(2, Math.round(Math.max(0, row.salesCents) / top * 100)) + '%' }))),
          el('td', { class: 'num', text: String(row.units) }), el('td', { class: 'num', text: money(row.salesCents) }), el('td', { class: 'num', text: margin })));
      });
      more.hidden = p.list.length <= shown;
      more.textContent = 'Show all ' + p.list.length;
    }
    more.addEventListener('click', function () { shown = p.list.length; fill(); });
    fill();
    details.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, el('th', { text: '#' }), el('th', { text: 'Product' }), el('th', { class: 'num', text: 'Sold' }),
        el('th', { class: 'num', text: 'Money taken' }), el('th', { class: 'num', text: 'Margin' }))), tbody)));
    details.appendChild(more);
    if (p.truncated) details.appendChild(el('p', { class: 'muted-note', text: 'The ' + p.list.length + ' best sellers of ' + p.count + ' are listed.' }));
    details.appendChild(el('p', { class: 'muted-note', text: 'Sold counts single units (a pack of 10 counts 10). Money taken is before a discount on the whole sale; refunds are taken off.' }));
    card.appendChild(details);
    return card;
  }

  function cashiersCard(list) {
    var card = el('div', { class: 'card' }, cardTitle('users', 'teal', 'Cashiers', list.length ? plural(list.length, 'cashier') : ''));
    if (!list.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No sales in this period.' })); return card; }
    var slices = topFive(list, function (c) { return c.name; }, function (c) { return c.salesCents; });
    var all = slices.reduce(function (t, x) { return t + x.value; }, 0);
    card.appendChild(ringChart(slices, pct(slices[0].value, all), 'top cashier', 'Share of money taken by cashier'));
    card.appendChild(el('p', { class: 'ring-note' }, el('b', { text: list[0].name }), ' made ' + plural(list[0].transactionCount, 'sale') + '.'));
    var details = el('details', { class: 'as-table' }, el('summary', { text: 'Show as a table' }));
    card.appendChild(details);
    details.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, el('th', { text: 'Cashier' }), el('th', { class: 'num', text: 'Sales made' }), el('th', { class: 'num', text: 'Money taken' }),
        el('th', { class: 'num', text: 'Refunds' }))),
      el('tbody', null, list.map(function (c) {
        return el('tr', null, el('td', { text: c.name }), el('td', { class: 'num', text: String(c.transactionCount) }), el('td', { class: 'num', text: money(c.salesCents) }),
          el('td', { class: 'num', text: c.refundCount ? plural(c.refundCount, 'refund') + ' \u00b7 ' + money(c.refundsCents) : '\u2013' }));
      })))));
    return card;
  }

  function paymentsCard(s) {
    var card = el('div', { class: 'card' }, cardTitle('cash', 'green', 'How customers paid'));
    var cash = Math.max(0, s.cashReceivedCents || 0), mpesa = Math.max(0, s.mpesaCents || 0);
    if (!cash && !mpesa) { card.appendChild(el('p', { class: 'chart-empty', text: 'No payments in this period.' })); return card; }
    card.appendChild(ringChart([{ label: 'Cash', value: cash, color: 'var(--s-cash)' }, { label: 'M-Pesa', value: mpesa, color: 'var(--s-mpesa)' }],
      pct(mpesa, cash + mpesa), 'by M-Pesa', 'Cash and M-Pesa'));
    card.appendChild(el('p', { class: 'ring-note', text: mpesa >= cash ? 'Most money came by M-Pesa.' : 'Most money came in cash.' }));
    return card;
  }

  var devicesOpen = false;   // the other devices' dropdown stays as the owner left it while they move around
  function deviceRow(d, extra) {
    return el('div', { class: 'device' + (extra ? ' ' + extra : '') },
      el('div', null, el('div', { class: 'dname' }, d.label, d.primary ? [' ', el('span', { class: 'pill main', text: 'Main' })] : null),
        el('div', { class: 'dmeta', text: d.online ? 'Online now' : d.lastSeenSecondsAgo == null ? 'Not seen yet' : 'Last seen ' + C.agoText(d.lastSeenSecondsAgo) })),
      statusPill({ online: d.online }));
  }
  /** The main device on top; the shop's other devices drop down from it. */
  function devicesCard(p) {
    var card = el('div', { class: 'card' }, cardTitle('device', 'green', 'Devices', p ? seenText(p) : ''));
    if (!p || !p.devices.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No devices yet.' })); return card; }
    var main = p.devices.filter(function (d) { return d.primary; })[0] || p.devices[0];
    var others = p.devices.filter(function (d) { return d !== main; });
    var box = el('div', { class: 'devices' }, deviceRow(main, 'head'));
    if (others.length) {
      var online = others.filter(function (d) { return d.online; }).length;
      var list = el('div', { class: 'sub-devices', id: 'sub-devices' }, others.map(function (d) { return deviceRow(d); }));
      var toggle = el('button', { type: 'button', class: 'devices-toggle', 'aria-expanded': devicesOpen ? 'true' : 'false', 'aria-controls': 'sub-devices',
        onclick: function () {
          devicesOpen = !devicesOpen;
          toggle.setAttribute('aria-expanded', devicesOpen ? 'true' : 'false');
          list.hidden = !devicesOpen;
        } },
        el('span', null, plural(others.length, 'other device', 'other devices') + ' in this shop',
          el('span', { class: 'soft', text: ' \u00b7 ' + (online ? online + ' online' : 'all offline') })),
        icon('down', 16));
      list.hidden = !devicesOpen;
      box.appendChild(toggle);
      box.appendChild(list);
    }
    card.appendChild(box);
    card.appendChild(el('p', { class: 'muted-note', text: ONLINE_NOTE }));
    return card;
  }

  function viewersCard(v) {
    v = v || [];
    var card = el('div', { class: 'card' }, cardTitle('eye', 'sky', 'Who can see this shop', plural(v.length, 'person', 'people')));
    card.appendChild(el('div', { class: 'devices' }, v.map(function (x) {
      return el('div', { class: 'device' },
        el('div', { style: 'display:flex;gap:10px;align-items:center;min-width:0' }, el('span', { class: 'avatar', style: 'width:34px;height:34px;border-radius:11px;font-size:14px', 'aria-hidden': 'true', text: initial(x.name) }),
          el('div', null, el('div', { class: 'dname' }, x.name || 'Owner', x.you ? [' ', el('span', { class: 'pill main', text: 'You' })] : null), el('div', { class: 'dmeta', text: x.email }))),
        el('div', { class: 'dmeta', text: 'since ' + linkedDay(x.linkedAt) }));
    })));
    card.appendChild(el('p', { class: 'muted-note', text: 'Each person here linked the shop with their own dashboard account and a code from the shop. To take someone off, remove their \u201cOwner dashboard\u201d in the app\u2019s Devices in This Shop.' }));
    return card;
  }

  // the apps' payment methods (LiteReport::MPESA_FAMILY is every M-Pesa way)
  var METHOD_NAMES = { cash: 'Cash', mpesa: 'M-Pesa', mpesa_manual: 'M-Pesa', paystack: 'M-Pesa', intasend: 'M-Pesa' };
  function methodName(m) { return METHOD_NAMES[m] || (m ? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, ' ') : ''); }

  function listsCard(s, linkId, label) {
    var card = el('div', { class: 'card' });
    var tabs = [['sales', 'Sales (' + s.transactionCount + ')'], ['refunds', 'Refunds (' + s.refundCount + ')'], ['expenses', 'Expenses (' + s.expenseCount + ')']];
    var bar = el('div', { class: 'tabs', role: 'tablist' });
    var panel = el('div', { role: 'tabpanel' });
    var buttons = tabs.map(function (t) {
      return el('button', { type: 'button', role: 'tab', 'aria-selected': 'false', text: t[1], onclick: function () { pick(t[0]); } });
    });
    buttons.forEach(function (b) { bar.appendChild(b); });
    function receiptButton(id, number) {
      return el('button', { type: 'button', class: 'receipt-btn', 'aria-label': 'Receipt for #' + number, onclick: function (e) { openReceipt(linkId, id, e.currentTarget); } }, icon('receipt', 13), 'Receipt');
    }
    function pick(which) {
      buttons.forEach(function (b, i) { b.setAttribute('aria-selected', tabs[i][0] === which ? 'true' : 'false'); });
      clear(panel);
      var rows, heads, cut;
      // each row: [cells...] with the money last; sales and refunds end with a Receipt button
      if (which === 'sales') {
        heads = ['Time', 'Sale', 'Cashier', 'Items', 'Paid by', 'Total', ''];
        rows = s.sales.map(function (x) { return [C.when(x.createdAt), '#' + x.saleNumber, x.cashierName, x.itemNames || '', methodName(x.paymentMethod), money(x.totalCents) + (x.refundedCents ? ' (refunded ' + money(x.refundedCents) + ')' : ''), x.id ? receiptButton(x.id, x.saleNumber) : '']; });
        cut = s.salesTruncated;
      } else if (which === 'refunds') {
        heads = ['Time', 'Refund', 'By', 'Items', 'Reason', 'Amount', ''];
        rows = s.refunds.map(function (x) { return [C.when(x.createdAt), '#' + x.saleNumber + (x.originalSaleNumber ? ' (sale #' + x.originalSaleNumber + ')' : ''), x.processedByName, x.itemNames || '', x.reason || '', money(x.totalCents), x.id ? receiptButton(x.id, x.saleNumber) : '']; });
        cut = s.refundsTruncated;
      } else {
        heads = ['Date', 'Expense', 'Entered by', 'Note', '', 'Amount'];
        rows = s.expenses.map(function (x) { var d = C.parseDay(x.expenseDate); return [d ? C.shortDay(d) + ' ' + d.getFullYear() : x.expenseDate, x.title, x.enteredByName, x.note || '', '', money(x.amountCents)]; });
        cut = s.expensesTruncated;
      }
      if (!rows.length) { panel.appendChild(el('p', { class: 'chart-empty', text: 'None in this period.' })); return; }
      var moneyCol = 5;
      panel.appendChild(el('div', { class: 'tbl-wrap', style: 'max-height:560px;overflow-y:auto' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, heads.map(function (h, i) { return el('th', { class: i >= moneyCol ? 'num' : null, text: h }); }))),
        el('tbody', null, rows.map(function (row) {
          return el('tr', null, row.map(function (c, i) {
            return typeof c === 'string' ? el('td', { class: i >= moneyCol ? 'num' : i === 3 ? 'items' : null, text: c }) : el('td', { class: 'num' }, c);
          }));
        })))));
      if (cut) panel.appendChild(el('p', { class: 'muted-note', text: 'The newest ' + rows.length + ' are listed. Pick a shorter period, or one day, to see the rest.' }));
    }
    card.appendChild(cardTitle('receipt', 'violet', 'Sales list', label));
    card.appendChild(bar);
    card.appendChild(panel);
    pick('sales');
    return card;
  }

  function loadStock(linkId, box, my) {
    box.appendChild(el('div', { class: 'card' }, cardTitle('box', 'sky', 'Stock'), el('div', { class: 'loading', text: 'Loading stock\u2026' })));
    api('dash_stock', { query: 'link_id=' + linkId }).then(function (res) {
      if (my !== drawn) return;
      clear(box);
      var card = el('div', { class: 'card' }, cardTitle('box', 'sky', 'Stock', 'now'));
      box.appendChild(card);
      if (!res.data.success) { card.appendChild(el('p', { class: 'note err', text: problem(res) })); return; }
      var st = res.data.stock;
      card.appendChild(el('div', { class: 'tiles' },
        tile('Products', String(st.productCount), null, 'box', 'sky'),
        tile('Low stock', String(st.lowCount), 'at or below the reorder level', 'alert', 'amber'),
        tile('Out of stock', String(st.outCount), null, 'x', 'rose'),
        tile('Stock value', money(st.stockValueCents), 'at cost price', 'coins', 'teal')));
      if (!st.products.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No products yet.' })); return; }
      var search = el('input', { type: 'search', placeholder: 'Search products', 'aria-label': 'Search products' });
      var lowOnly = el('input', { type: 'checkbox', id: 'low-only' });
      if (st.lowCount) lowOnly.checked = true;
      var tbody = el('tbody');
      var count = el('span', { class: 'soft small' });
      function fill() {
        var q = search.value.trim().toLowerCase();
        var list = st.products.filter(function (p) {
          return (!lowOnly.checked || p.low) && (!q || (p.name + ' ' + p.sku + ' ' + p.category).toLowerCase().indexOf(q) >= 0);
        });
        clear(tbody);
        list.slice(0, 500).forEach(function (p) {
          var status = p.stockQty <= 0 ? el('span', { class: 'pill out', text: 'Out' }) : p.low ? el('span', { class: 'pill low', text: 'Low' }) : null;
          tbody.appendChild(el('tr', null, el('td', null, p.name, p.status !== 'active' ? el('span', { class: 'soft small', text: ' (' + p.status + ')' }) : null),
            el('td', { class: 'items', text: p.category }), el('td', { class: 'num' }, String(p.stockQty), status ? ' ' : null, status),
            el('td', { class: 'num', text: String(p.reorderLevel) }), el('td', { class: 'num', text: money(p.costPriceCents * p.stockQty) })));
        });
        count.textContent = list.length > 500 ? 'First 500 of ' + list.length : plural(list.length, 'product');
      }
      search.addEventListener('input', fill);
      lowOnly.addEventListener('change', fill);
      card.appendChild(el('div', { class: 'toolbar' }, search, el('label', { class: 'check', for: 'low-only' }, lowOnly, 'Low and out of stock only'), count));
      card.appendChild(el('div', { class: 'tbl-wrap', style: 'max-height:520px;overflow-y:auto' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, el('th', { text: 'Product' }), el('th', { text: 'Category' }), el('th', { class: 'num', text: 'In stock' }),
          el('th', { class: 'num', text: 'Reorder at' }), el('th', { class: 'num', text: 'Value at cost' }))), tbody)));
      fill();
      if (st.truncated) card.appendChild(el('p', { class: 'muted-note', text: 'The first ' + st.products.length + ' of ' + st.productCount + ' products are listed (low stock first).' }));
    });
  }

  // ---- receipts and report receipts: view, print, save as a picture, share -------------------------------------------
  // C.receiptSheet / C.reportSheet give the lines (as the native apps print them); here they are drawn as paper on
  // screen, as a PNG picture and as text.
  var openSheet = null;   // {cover, opener, onKey}

  function closeReceipt() {
    if (!openSheet) return;
    var o = openSheet; openSheet = null;
    document.removeEventListener('keydown', o.onKey);
    if (o.cover.parentNode) o.cover.parentNode.removeChild(o.cover);
    document.body.style.overflow = '';
    document.body.classList.remove('printing');
    clear(printArea);
    if (o.opener && document.contains(o.opener)) o.opener.focus();
  }

  /** The SHA-256 of text as hex, or null where the browser cannot (an old phone, or a page not on https). */
  function sha256Hex(text) {
    try {
      if (!window.crypto || !crypto.subtle || !window.TextEncoder) return Promise.resolve(null);
      return crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)).then(function (buf) {
        return Array.prototype.map.call(new Uint8Array(buf), function (x) { return (x < 16 ? '0' : '') + x.toString(16); }).join('');
      }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  /** The sheet's barcode digits (the apps' receiptBarcodeValue), or null for a report or when it cannot be made. */
  function barcodeOf(sheet) {
    var op = sheet.ops.filter(function (o) { return o.k === 'bar'; })[0];
    if (!op || !op.source) return Promise.resolve(null);
    return sha256Hex(op.source).then(function (hex) { return hex ? C.barcodeValue(hex) : null; });
  }
  function barcodeSvg(digits) {
    var bits = C.code128C(digits), quiet = 10, h = 48;
    var root = svg('svg', { viewBox: '0 0 ' + (bits.length + quiet * 2) + ' ' + h, preserveAspectRatio: 'none', class: 'barcode', role: 'img', 'aria-label': 'Receipt barcode ' + digits, 'shape-rendering': 'crispEdges' });
    for (var i = 0; i < bits.length;) {
      if (bits.charAt(i) !== '1') { i++; continue; }
      var j = i; while (j < bits.length && bits.charAt(j) === '1') j++;
      root.appendChild(svg('rect', { x: quiet + i, y: 0, width: j - i, height: h, fill: '#000' }));
      i = j;
    }
    return root;
  }

  /** The sheet as paper (HTML text only): the native receipt's look - monospace, solid lines, the items table. */
  function sheetPaper(sheet, barcode) {
    var paper = el('div', { class: 'receipt-paper' + (sheet.kind === 'report' ? ' report' : ''), style: 'max-width:' + Math.min(380, Math.round(sheet.widthMm * 5.6)) + 'px' });
    sheet.ops.forEach(function (o) {
      if (o.k === 'c') paper.appendChild(el('div', { class: 'c' + (o.st ? ' ' + o.st : ''), text: o.t }));
      else if (o.k === 'l') paper.appendChild(el('div', { class: o.b ? 'b' : null, text: o.t }));
      else if (o.k === 'r') paper.appendChild(el('div', { class: 'r' + (o.b ? ' b' : '') + (o.big ? ' grand' : '') }, el('span', { text: o.l }), el('span', { text: o.v })));
      else if (o.k === '-') paper.appendChild(el('div', { class: 'rule' }));
      else if (o.k === 'gap') paper.appendChild(el('div', { class: 'gap' }));
      else if (o.k === 'tbl') {
        paper.appendChild(el('table', { class: 'items' },
          el('thead', null, el('tr', null, el('th', { text: 'Name' }), el('th', { class: 'n', text: 'Qty' }), el('th', { class: 'n', text: 'Price' }), el('th', { class: 'n', text: 'Amount' }))),
          el('tbody', null, o.rows.map(function (r) {
            return el('tr', null, el('td', { text: r.name }), el('td', { class: 'n', text: r.qty }), el('td', { class: 'n', text: r.price }), el('td', { class: 'n', text: r.amount }));
          }))));
      } else if (o.k === 'bar' && barcode) {
        paper.appendChild(el('div', { class: 'bar' }, barcodeSvg(barcode), el('div', { class: 'c small', text: barcode })));
      }
    });
    return paper;
  }

  /** The same sheet drawn as a picture (PNG): white paper, the shop's paper width, the native receipt's look. */
  function sheetPicture(sheet, barcode) {
    var scale = 2, W = Math.round(sheet.widthMm * 6), pad = 14, inner = W - pad * 2;
    var family = 'ui-monospace, Menlo, Consolas, "Courier New", monospace';
    var canvas = document.createElement('canvas');
    var ctx = canvas.getContext('2d');
    var font = function (size, bold, italic) { return (italic ? 'italic ' : '') + (bold ? 'bold ' : '') + size + 'px ' + family; };
    var width = function (t, f) { ctx.font = f; return ctx.measureText(t).width; };
    function wrap(text, f, max) {
      ctx.font = f;
      if (ctx.measureText(text).width <= max) return [text];
      var words = String(text).split(/\s+/), lines = [], cur = '';
      words.forEach(function (w) {
        var next = cur ? cur + ' ' + w : w;
        if (ctx.measureText(next).width <= max || !cur) cur = next; else { lines.push(cur); cur = w; }
      });
      if (cur) lines.push(cur);
      return lines;
    }
    var draws = [], y = pad;
    function line(text, f, size, align, x) { var yy = y; draws.push(function () { ctx.font = f; ctx.textAlign = align; ctx.fillText(text, x, yy + size); }); y += Math.round(size * 1.4); }
    var base = 13;
    sheet.ops.forEach(function (o) {
      if (o.k === 'c') {
        var size = o.st === 'name' ? 19 : o.st === 'title' ? 15 : o.st === 'small' ? 11 : base;
        var f = font(size, o.st === 'name' || o.st === 'title' || o.st === 'bold', o.st === 'italic');
        wrap(o.t, f, inner).forEach(function (t) { line(t, f, size, 'center', W / 2); });
      } else if (o.k === 'l') {
        var fl = font(base, o.b);
        wrap(o.t, fl, inner).forEach(function (t) { line(t, fl, base, 'left', pad); });
      } else if (o.k === 'r') {
        var rs = o.big ? 16 : base, fr = font(rs, o.b || o.big);
        if (width(o.l + '  ' + o.v, fr) <= inner) {
          var yy = y;
          draws.push(function () { ctx.font = fr; ctx.textAlign = 'left'; ctx.fillText(o.l, pad, yy + rs); ctx.textAlign = 'right'; ctx.fillText(o.v, W - pad, yy + rs); });
          y += Math.round(rs * 1.4);
        } else { wrap(o.l, fr, inner).forEach(function (t) { line(t, fr, rs, 'left', pad); }); line(o.v, fr, rs, 'right', W - pad); }
      } else if (o.k === '-') {
        var ly = y + 5;
        draws.push(function () { ctx.fillRect(pad, ly, inner, 1.4); });
        y += 11;
      } else if (o.k === 'gap') {
        y += 6;
      } else if (o.k === 'tbl') {
        var fb = font(base, true), fn = font(base, false), gap = 8;
        var col = function (label, key) { return o.rows.reduce(function (w, r) { return Math.max(w, width(r[key], fn)); }, width(label, fb)); };
        var qw = col('Qty', 'qty'), pw = col('Price', 'price'), aw = col('Amount', 'amount');
        var nameW = inner - qw - pw - aw - gap * 3;
        var xA = W - pad, xP = xA - aw - gap, xQ = xP - pw - gap;
        if (nameW < 50) {   // too narrow for a name beside the numbers: the name, then "qty x price" and the amount
          line('Name', fb, base, 'left', pad);
          var hy = y; draws.push(function () { ctx.font = fb; ctx.textAlign = 'left'; ctx.fillText('Qty x Price', pad, hy + base); ctx.textAlign = 'right'; ctx.fillText('Amount', xA, hy + base); }); y += Math.round(base * 1.4);
          var uy = y + 3; draws.push(function () { ctx.fillRect(pad, uy, inner, 1.4); }); y += 8;
          o.rows.forEach(function (r) {
            wrap(r.name, fn, inner).forEach(function (t) { line(t, fn, base, 'left', pad); });
            var ry = y; draws.push(function () { ctx.font = fn; ctx.textAlign = 'left'; ctx.fillText(r.qty + ' x ' + r.price, pad, ry + base); ctx.textAlign = 'right'; ctx.fillText(r.amount, xA, ry + base); }); y += Math.round(base * 1.4);
          });
        } else {
          var hy2 = y;
          draws.push(function () { ctx.font = fb; ctx.textAlign = 'left'; ctx.fillText('Name', pad, hy2 + base); ctx.textAlign = 'right'; ctx.fillText('Qty', xQ, hy2 + base); ctx.fillText('Price', xP, hy2 + base); ctx.fillText('Amount', xA, hy2 + base); });
          y += Math.round(base * 1.4);
          var uy2 = y + 2; draws.push(function () { ctx.fillRect(pad, uy2, inner, 1.4); }); y += 7;
          o.rows.forEach(function (r) {
            var names = wrap(r.name, fn, nameW), ry = y;
            draws.push(function () { ctx.font = fn; ctx.textAlign = 'right'; ctx.fillText(r.qty, xQ, ry + base); ctx.fillText(r.price, xP, ry + base); ctx.fillText(r.amount, xA, ry + base); });
            names.forEach(function (t) { line(t, fn, base, 'left', pad); });
          });
        }
      } else if (o.k === 'bar' && barcode) {
        var bits = C.code128C(barcode), bw = Math.round(inner * 0.87), bx = Math.round((W - bw) / 2), by = y + 2, unit = bw / bits.length;
        draws.push(function () {
          for (var i = 0; i < bits.length; i++) if (bits.charAt(i) === '1') ctx.fillRect(bx + i * unit, by, unit + 0.02, 40);
        });
        y += 44;
        line(barcode, font(11), 11, 'center', W / 2);
      }
    });
    var H = y + pad;
    canvas.width = W * scale; canvas.height = H * scale;
    ctx.scale(scale, scale);
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#111111';
    draws.forEach(function (d) { d(); });
    return new Promise(function (resolve) {
      if (canvas.toBlob) canvas.toBlob(function (b) { resolve(b); }, 'image/png'); else resolve(null);
    });
  }

  /** Print / Save / Share (and WhatsApp, copy as text) for a sheet. The picture is made at once, so Share can hand it
   *  over straight away (phones refuse a share that waits). */
  function sheetActions(sheet, barcode, title) {
    var box = msgBox();
    var text = C.receiptText(sheet, 32, barcode);
    var picture = null;
    sheetPicture(sheet, barcode).then(function (b) { picture = b; });
    var printBtn = el('button', { type: 'button', class: 'btn primary', onclick: function () {
      clear(printArea);
      var paper = sheetPaper(sheet, barcode);
      paper.style.maxWidth = 'none';
      paper.style.width = sheet.widthMm + 'mm';
      printArea.appendChild(paper);
      document.body.classList.add('printing');
      // cleared after printing (iPhone Safari does not wait in print(), so no timer); the print-only rules never touch the screen
      var done = function () { document.body.classList.remove('printing'); clear(printArea); window.removeEventListener('afterprint', done); };
      window.addEventListener('afterprint', done);
      window.print();
    } }, icon('print', 16), ' Print');
    var saveBtn = el('button', { type: 'button', class: 'btn glassy', onclick: function () {
      var go = function (b) {
        if (!b) { say(box, 'This browser cannot make a picture. Use Print and choose \u201cSave as PDF\u201d.'); return; }
        var url = URL.createObjectURL(b);
        var a = el('a', { href: url, download: sheet.fileName, style: 'display:none' });
        document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        say(box, 'Saved as ' + sheet.fileName + '.', true);
      };
      if (picture) go(picture); else sheetPicture(sheet, barcode).then(go);
    } }, icon('download', 16), ' Save');
    var copyText = function () {
      var done = function () { say(box, 'Copied. Paste it into WhatsApp, SMS or an email.', true); };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done, function () { say(box, 'Could not copy. Use Save instead.'); });
      else say(box, 'Could not copy. Use Save instead.');
    };
    var shareBtn = el('button', { type: 'button', class: 'btn glassy', onclick: function () {
      var file = picture && window.File ? new File([picture], sheet.fileName, { type: 'image/png' }) : null;
      var failed = function (err) { if (!err || err.name !== 'AbortError') copyText(); };
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) navigator.share({ files: [file], title: title }).catch(failed);
      else if (navigator.share) navigator.share({ title: title, text: text }).catch(failed);
      else copyText();
    } }, icon('share', 16), ' Share');
    return el('div', null,
      el('div', { class: 'sheet-actions' }, printBtn, saveBtn, shareBtn),
      el('div', { class: 'sheet-more' },
        el('a', { href: 'https://wa.me/?text=' + encodeURIComponent(text), target: '_blank', rel: 'noopener', class: 'text-btn' }, 'Send on WhatsApp'),
        el('button', { type: 'button', class: 'text-btn', text: 'Copy as text', onclick: copyText })),
      box);
  }

  function openReceipt(linkId, saleId, opener) {
    closeReceipt();
    hideTip();
    var body = el('div', null, el('div', { class: 'loading', text: 'Loading the receipt\u2026' }));
    var heading = el('h2', { id: 'receipt-title', text: 'Receipt' });
    var closeBtn = el('button', { type: 'button', class: 'sheet-close', 'aria-label': 'Close', onclick: closeReceipt }, icon('close', 18));
    var sheetBox = el('div', { class: 'sheet glass', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'receipt-title' },
      el('div', { class: 'sheet-head' }, heading, closeBtn), body);
    var cover = el('div', { class: 'sheet-cover' }, sheetBox);
    cover.addEventListener('click', function (e) { if (e.target === cover) closeReceipt(); });
    var onKey = function (e) {
      if (e.key === 'Escape') { closeReceipt(); return; }
      if (e.key === 'Tab') {   // keep the keyboard inside the receipt
        var f = sheetBox.querySelectorAll('button:not([disabled]), a[href]');
        if (!f.length) return;
        if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    openSheet = { cover: cover, opener: opener, onKey: onKey };
    document.body.appendChild(cover);
    document.body.style.overflow = 'hidden';
    closeBtn.focus();

    var mine = openSheet;
    api('dash_receipt', { query: 'link_id=' + linkId + '&sale_id=' + encodeURIComponent(saleId) }).then(function (res) {
      if (openSheet !== mine) return;
      if (!res.data.success) { clear(body); body.appendChild(el('p', { class: 'note err', text: problem(res) })); return; }
      var sheet = C.receiptSheet(res.data.receipt, res.data.business);
      heading.textContent = sheet.heading;
      barcodeOf(sheet).then(function (barcode) {
        if (openSheet !== mine) return;
        clear(body);
        body.appendChild(sheetPaper(sheet, barcode));
        body.appendChild(sheetActions(sheet, barcode, sheet.heading + ' \u00b7 ' + (res.data.business.businessName || '')));
      });
    });
  }

  /** The chosen period's report receipt, shown on the shop page as soon as the period is picked. */
  function reportCard(summary, business, r) {
    var sheet = C.reportSheet(summary, business || {}, r, me && me.account ? me.account.name : '', Date.now());
    return el('div', { class: 'card' }, cardTitle('receipt', 'amber', 'Report receipt', sheet.period ? sheet.period.charAt(0) + sheet.period.slice(1).toLowerCase() : r.label),
      el('div', { class: 'report-scroll' }, sheetPaper(sheet, null)),
      sheetActions(sheet, null, sheet.heading + ' \u00b7 ' + ((business && business.businessName) || '')));
  }

  // ---- account ---------------------------------------------------------------------------------------------------------
  /** The day a shop was linked (the server's own clock; the day is enough). */
  function linkedDay(text) { var d = C.parseDay(String(text || '').slice(0, 10)); return d ? C.shortDay(d) + ' ' + d.getFullYear() : ''; }
  function accountScreen() {
    var box = msgBox();
    var list = el('div');
    function fill() {
      clear(list);
      if (!me.shops.length) { list.appendChild(el('p', { class: 'soft', text: 'No shops linked.' })); return; }
      list.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, el('th', { text: 'Shop' }), el('th', { text: 'Linked' }), el('th', { text: 'Status' }), el('th'))),
        el('tbody', null, me.shops.map(function (s) {
          var status = s.removed ? el('span', { class: 'pill off', text: 'Removed in the app' }) : s.paid ? el('span', { class: 'pill main', text: 'Paid license' }) : el('span', { class: 'pill low', text: 'No paid license' });
          return el('tr', null, el('td', null, s.removed ? s.name : el('a', { href: '#/shop/' + s.link_id, text: s.name })),
            el('td', { text: linkedDay(s.linked_at) }), el('td', null, status),
            el('td', { class: 'num' }, el('button', { type: 'button', class: 'btn small danger', text: 'Unlink', onclick: function (e) {
              if (!confirm('Unlink ' + s.name + '? The dashboard stops showing it and is removed from the shop\u2019s devices. You can link it again with a new dashboard code.')) return;
              e.target.disabled = true;
              api('dash_unlink', { method: 'POST', body: { link_id: s.link_id } }).then(function (r) {
                if (!r.data.success) { e.target.disabled = false; say(box, problem(r)); return; }
                me.shops = r.data.shops; say(box, s.name + ' is unlinked.', true); fill();
              });
            } })));
        })))));
    }
    fill();
    var out = el('button', { type: 'button', class: 'btn glassy', text: 'Sign out', onclick: function () {
      out.disabled = true;
      api('dash_sign_out', { method: 'POST' }).then(function () { setToken(''); me = null; location.hash = '#/sign-in'; });
    } });
    return el('div', { style: 'max-width:780px' },
      hero('Account', [el('span', { class: 'grad', text: me.account.name })], me.account.email, [out, el('a', { href: '#/forgot', class: 'btn glassy', text: 'Change password' })]),
      el('div', { class: 'card section' }, el('h2', null, el('span', { class: 'h-ic' }, badge('shop', 'indigo', 16), el('span', { text: 'Linked shops' })),
        el('a', { href: '#/link', class: 'btn small primary', text: '+ Link a shop' })), list, box));
  }

  // ---- routing ---------------------------------------------------------------------------------------------------------
  function show(node) { hideTip(); clear(view); view.appendChild(node); drawNav(); }

  function route() {
    drawn++;
    closeReceipt();
    var my = drawn;
    var h = location.hash || '#/';
    if (/^#\/(sign-in|sign-up|forgot)$/.test(h)) {
      if (token() && h !== '#/forgot') { location.hash = '#/'; return; }
      me = null;
      show(h === '#/sign-up' ? signUpScreen() : h === '#/forgot' ? forgotScreen() : signInScreen());
      return;
    }
    if (!token()) { location.hash = '#/sign-in'; return; }
    var go = function () {
      if (my !== drawn) return;
      var m = /^#\/shop\/(\d+)$/.exec(h);
      if (m) show(shopScreen(Number(m[1])));
      else if (h === '#/link') show(linkScreen());
      else if (h === '#/account') show(accountScreen());
      else show(overviewScreen());
      window.scrollTo(0, 0);
    };
    if (me) { go(); return; }
    show(el('div', { class: 'loading', text: 'Loading\u2026' }));
    api('dash_me').then(function (r) {
      if (my !== drawn) return;
      if (!r.data.success) {
        if (r.status === 401) return;   // signedOut() already moved to the sign-in page
        show(el('div', { class: 'note err' }, problem(r), ' ', el('button', { type: 'button', class: 'text-btn', text: 'Try again', onclick: route })));
        return;
      }
      me = { account: r.data.account, shops: r.data.shops || [] };
      go();
    });
  }

  window.addEventListener('hashchange', route);
  route();
})();
