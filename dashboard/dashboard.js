/* NexaPOS owner dashboard (2026-12-24): a shop owner signs in with a dashboard account of its own, links each shop with
   an invite code from the shop's primary device (Settings > Sync & Invites > Invite a device) and sees every shop side
   by side and each shop's report: totals, a day-by-day chart, top products, cashiers, the sales list and stock.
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
    if (!/^#\/(sign-in|sign-up|forgot)/.test(location.hash)) location.hash = '#/sign-in';
    else route();
  }

  // ---- the period picker (kept between visits) ------------------------------------------------------------------------
  function savedRange() {
    try {
      var s = JSON.parse(sessionStorage.getItem(RANGE_KEY) || localStorage.getItem(RANGE_KEY) || 'null');
      if (s && C.range(s.key, Date.now(), s.from, s.to)) return s;
    } catch (e) { /* ignore */ }
    return { key: 'today' };
  }
  function keepRange(s) { try { localStorage.setItem(RANGE_KEY, JSON.stringify(s)); } catch (e) { /* ignore */ } }

  function rangeBar(current, onPick) {
    var bar = el('div', { class: 'range-bar', role: 'group', 'aria-label': 'Period' });
    C.RANGES.forEach(function (r) {
      bar.appendChild(el('button', { type: 'button', 'aria-pressed': current.key === r[0] ? 'true' : 'false', text: r[1],
        onclick: function () { var s = { key: r[0] }; keepRange(s); onPick(s); } }));
    });
    var today = C.dayText(new Date());
    var from = el('input', { type: 'date', id: 'r-from', max: today, value: current.key === 'custom' ? current.from : '' });
    var to = el('input', { type: 'date', id: 'r-to', max: today, value: current.key === 'custom' ? current.to : '' });
    var go = el('button', { type: 'button', 'aria-pressed': current.key === 'custom' ? 'true' : 'false', text: 'Show',
      onclick: function () {
        var s = { key: 'custom', from: from.value, to: to.value || from.value };
        if (!C.range('custom', Date.now(), s.from, s.to)) { alert('Pick a start and an end day (at most ' + C.MAX_DAYS + ' days).'); return; }
        keepRange(s); onPick(s);
      } });
    bar.appendChild(el('span', { class: 'custom' }, el('label', { for: 'r-from', text: 'From' }), from, el('label', { for: 'r-to', text: 'to' }), to, go));
    return bar;
  }

  // ---- header ----------------------------------------------------------------------------------------------------------
  function drawNav() {
    clear(nav);
    if (!me) {
      nav.appendChild(el('a', { href: '#/sign-in', class: /sign-in/.test(location.hash) ? 'on' : null, text: 'Sign in' }));
      nav.appendChild(el('a', { href: '#/sign-up', class: 'nav-shop', text: 'Create account' }));
      return;
    }
    nav.appendChild(el('a', { href: '#/', class: location.hash === '#/' || location.hash === '' ? 'on' : null, text: 'All shops' }));
    nav.appendChild(el('a', { href: '#/link', class: location.hash === '#/link' ? 'on' : null, text: 'Link a shop' }));
    nav.appendChild(el('a', { href: '#/account', class: location.hash === '#/account' ? 'on' : null, text: 'Account' }));
  }

  // ---- signing in / up / forgotten password ----------------------------------------------------------------------------
  function authCard(title, lead, body, foot) {
    return el('div', { class: 'dash-auth' }, el('div', { class: 'card' }, el('h1', { text: title }), lead ? el('p', { class: 'lead', text: lead }) : null, body, foot));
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
      el('div', { class: 'switch' },
        el('div', null, 'New here? ', el('a', { href: '#/sign-up', text: 'Create a dashboard account' })),
        el('div', { style: 'margin-top:6px' }, el('a', { href: '#/forgot', text: 'Forgot your password?' }))));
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
      el('div', { class: 'switch' }, 'Already have one? ', el('a', { href: '#/sign-in', text: 'Sign in' })));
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
      el('div', { class: 'switch' }, el('a', { href: '#/sign-in', text: 'Back to sign in' })));
  }

  // ---- linking a shop --------------------------------------------------------------------------------------------------
  function linkScreen() {
    var box = msgBox();
    var btn = el('button', { type: 'submit', class: 'btn primary', text: 'Link shop' });
    var input = el('input', { id: 'invite', type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', maxlength: '12', class: 'code-input', placeholder: 'ABCD2345' });
    var form = el('form', { novalidate: true }, el('label', { for: 'invite', text: 'Invite code' }), input,
      el('div', { class: 'row', style: 'margin-top:14px' }, btn, me && me.shops.length ? el('a', { href: '#/', class: 'btn', text: 'Back to my shops' }) : null), box);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var code = input.value.replace(/[\s-]/g, '').toUpperCase();
      if (code.length !== 8) { say(box, 'The invite code has 8 letters and numbers.'); return; }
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
    return el('div', { style: 'max-width:620px' },
      el('h1', { text: 'Link a shop' }),
      el('p', { class: 'soft', text: 'Link each of your shops once. You can link up to 50.' }),
      el('div', { class: 'card section' },
        el('h2', { text: 'On the shop\u2019s primary device (the owner\u2019s phone or PC)' }),
        el('ol', { class: 'steps' },
          el('li', null, 'Open NexaPOS and go to ', el('b', { text: 'Settings' }), ' \u2192 ', el('b', { text: 'Sync & Invites' }), '.'),
          el('li', null, 'Tap ', el('b', { text: 'Invite a device' }), '. A code with 8 letters and numbers appears.'),
          el('li', null, 'Type it below within 15 minutes.')),
        el('p', { class: 'muted-note', text: 'Only shops with a paid license can be linked. The dashboard shows up in the shop\u2019s Devices in This Shop as \u201cOwner dashboard\u201d: removing it there unlinks the shop. It only reads reports; it cannot sell or change anything.' })),
      el('div', { class: 'card' }, form));
  }

  // ---- all shops side by side -----------------------------------------------------------------------------------------
  function overviewScreen() {
    var my = drawn;
    var state = savedRange();
    var wrap = el('div');
    if (!me.shops.length) {
      wrap.appendChild(el('div', { class: 'empty card' },
        el('h2', { text: 'No shops yet' }),
        el('p', { text: 'Link your first shop with an invite code from its primary device.' }),
        el('a', { href: '#/link', class: 'btn primary', text: 'Link a shop' })));
      return wrap;
    }
    var head = el('div', { class: 'dash-head' }, el('div', null, el('h1', { text: 'All shops' }), el('div', { class: 'soft small', text: 'Hello ' + me.account.name + '.' })),
      el('a', { href: '#/link', class: 'btn small', text: '+ Link a shop' }));
    var body = el('div', null, el('div', { class: 'loading', text: 'Loading\u2026' }));
    wrap.appendChild(head);
    wrap.appendChild(rangeBar(state, function (s) { route(); }));
    wrap.appendChild(body);

    var r = C.range(state.key, Date.now(), state.from, state.to);
    var edges = C.overviewEdges(r);
    api('dash_overview', { query: 'bounds=' + encodeURIComponent(edges.bounds.join(',')) + '&dates=' + encodeURIComponent(edges.dates.join(',')) }).then(function (res) {
      if (my !== drawn) return;
      clear(body);
      if (!res.data.success) { body.appendChild(el('p', { class: 'note err', text: problem(res) })); return; }
      var shops = res.data.shops.map(function (s) {
        if (s.status !== 'ok') return s;
        var now = s.periods[s.periods.length - 1], before = edges.compare ? s.periods[0] : null;
        s.now = now; s.before = before;
        return s;
      });
      var ok = shops.filter(function (s) { return s.status === 'ok'; });
      var total = { salesTotalCents: 0, transactionCount: 0, grossProfitCents: 0, expensesTotalCents: 0, netProfitCents: 0, refundsCents: 0 };
      var totalBefore = { salesTotalCents: 0 };
      ok.forEach(function (s) {
        for (var k in total) total[k] += s.now[k] || 0;
        if (s.before) totalBefore.salesTotalCents += s.before.salesTotalCents || 0;
      });
      var compareText = edges.compare ? (r.key === 'today' ? 'vs yesterday' : r.key === 'yesterday' ? 'vs the day before' : r.key === 'lastmonth' ? 'vs the month before' : 'vs the ' + plural(r.days, 'day') + ' before') : '';

      // the combined total
      body.appendChild(el('h2', { text: r.label + (ok.length > 1 ? ' \u00b7 all ' + ok.length + ' shops' : '') }));
      body.appendChild(el('div', { class: 'tiles' },
        tile('Sales', money(total.salesTotalCents), edges.compare ? changeLine(total.salesTotalCents, totalBefore.salesTotalCents, compareText) : 'after refunds'),
        tile('Sales made', String(total.transactionCount), null),
        tile('Gross profit', money(total.grossProfitCents), null),
        tile('Expenses', money(total.expensesTotalCents), null),
        tile('Net profit', money(total.netProfitCents), 'gross profit \u2212 expenses')));

      // a card per shop
      var cards = el('div', { class: 'shop-cards' });
      shops.forEach(function (s) { cards.appendChild(shopCard(s, compareText)); });
      body.appendChild(cards);

      // compared: one bar per shop, biggest first, and the same as a table
      if (ok.length > 1) {
        var sorted = ok.slice().sort(function (a, b) { return b.now.salesTotalCents - a.now.salesTotalCents; });
        var card = el('div', { class: 'card' }, el('h2', null, 'Sales by shop', el('span', { class: 'soft', text: r.label })));
        card.appendChild(hbarChart(sorted.map(function (s) {
          return { label: s.name, value: s.now.salesTotalCents, href: '#/shop/' + s.link_id,
            tip: [['Sales', money(s.now.salesTotalCents)], ['Sales made', String(s.now.transactionCount)], ['Net profit', money(s.now.netProfitCents)]] };
        })));
        card.appendChild(shopsTable(sorted, total, edges.compare));
        body.appendChild(el('div', { class: 'section' }, card));
      }
      body.appendChild(el('p', { class: 'muted-note', text: 'Sales are paid sales after refunds, in each shop\u2019s records as synced by its devices. A device that is offline adds its sales when it next syncs.' }));
    });
    return wrap;
  }

  function tile(k, v, s) {
    return el('div', { class: 'card tile' }, el('div', { class: 'k', text: k }), el('div', { class: 'v', text: v }), s ? el('div', { class: 's' }, s) : null);
  }
  function changeLine(now, before, words) {
    var c = C.change(now, before);
    if (!c.text) return words ? 'no sales ' + words.replace(/^vs /, 'in ') : '';
    return [el('span', { class: 'chg ' + c.dir, text: (c.dir === 'up' ? '\u25b2 ' : c.dir === 'down' ? '\u25bc ' : '') + c.text }), ' ' + words];
  }

  function shopCard(s, compareText) {
    if (s.status !== 'ok') {
      var why = s.status === 'removed' ? 'Removed from the shop\u2019s devices' : s.status === 'license_required' ? 'No paid license' : 'Not available';
      return el('div', { class: 'card shop-card blocked' },
        el('div', { class: 'name' }, el('span', { text: s.name }), el('span', { class: 'pill ' + (s.status === 'removed' ? 'off' : 'low'), text: why })),
        el('p', { class: 'meta', text: s.message || '' }),
        el('a', { href: '#/account', class: 'small', text: 'Manage linked shops' }));
    }
    return el('a', { class: 'card shop-card', href: '#/shop/' + s.link_id, 'aria-label': s.name + ': open the report' },
      el('div', { class: 'name' }, el('span', { text: s.name }), el('span', { class: 'soft small', 'aria-hidden': 'true', text: 'Open \u2192' })),
      el('div', { class: 'big', text: money(s.now.salesTotalCents) }),
      el('div', { class: 'meta' }, s.before ? changeLine(s.now.salesTotalCents, s.before.salesTotalCents, compareText) : 'sales after refunds'),
      el('div', { class: 'meta', style: 'margin-top:6px' },
        el('b', { text: plural(s.now.transactionCount, 'sale') }), ' \u00b7 net profit ', el('b', { text: money(s.now.netProfitCents) })));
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
  function showTip(evt, title, rows, anchor) {
    clear(tip);
    tip.appendChild(el('b', { text: title }));
    rows.forEach(function (r) { tip.appendChild(el('div', { class: 'row2' }, el('span', { text: r[0] }), el('span', { text: r[1] }))); });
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

  /** Columns over time, one series. points: [{label, full, value, tip:[[k,v]]}] */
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
        var hit = svg('rect', { class: 'hit', x: padL + band * i, y: padT, width: band, height: H - padT - padB, tabindex: '0', role: 'img',
          'aria-label': p.full + ': ' + p.tip.map(function (t) { return t[0] + ' ' + t[1]; }).join(', ') });
        var hgt = Math.abs(base - end), r = Math.min(4, hgt / 2, bw / 2), d;
        if (hgt < 0.5) d = '';
        else if (p.value >= 0) d = 'M' + x0 + ',' + base + 'V' + (end + r) + 'Q' + x0 + ',' + end + ' ' + (x0 + r) + ',' + end + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ',' + end + ' ' + (x0 + bw) + ',' + (end + r) + 'V' + base + 'Z';
        else d = 'M' + x0 + ',' + base + 'V' + (end - r) + 'Q' + x0 + ',' + end + ' ' + (x0 + r) + ',' + end + 'H' + (x0 + bw - r) + 'Q' + (x0 + bw) + ',' + end + ' ' + (x0 + bw) + ',' + (end - r) + 'V' + base + 'Z';
        var bar = svg('path', { class: 'bar' + (p.value < 0 ? ' neg' : ''), d: d });
        var on = function (e) { showTip(e, p.full, p.tip, hit); };
        hit.addEventListener('mousemove', on); hit.addEventListener('focus', on);
        hit.addEventListener('mouseleave', hideTip); hit.addEventListener('blur', hideTip);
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
        var hit = svg('rect', { class: 'hit', x: 0, y: yy - 4, width: W, height: row, tabindex: '0', role: 'link', 'aria-label': it.label + ': ' + it.tip.map(function (t) { return t[0] + ' ' + t[1]; }).join(', ') });
        hit.style.cursor = 'pointer';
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

  // ---- one shop ------------------------------------------------------------------------------------------------------
  function shopScreen(linkId) {
    var my = drawn;
    var state = savedRange();
    var link = (me.shops || []).filter(function (s) { return s.link_id === linkId; })[0];
    var wrap = el('div');
    var title = el('h1', { text: link ? link.name : 'Shop' });
    wrap.appendChild(el('div', { class: 'dash-head' }, el('div', null, el('div', { class: 'crumb' }, el('a', { href: '#/', text: '\u2190 All shops' })), title)));
    wrap.appendChild(rangeBar(state, function () { route(); }));
    var body = el('div', null, el('div', { class: 'loading', text: 'Loading\u2026' }));
    wrap.appendChild(body);
    var stockBox = el('div', { class: 'section' });

    var r = C.range(state.key, Date.now(), state.from, state.to);
    var edges = C.reportEdges(r);
    api('dash_shop', { query: 'link_id=' + linkId + '&bounds=' + encodeURIComponent(edges.bounds.join(',')) + '&dates=' + encodeURIComponent(edges.dates.join(',')) }).then(function (res) {
      if (my !== drawn) return;
      clear(body);
      if (!res.data.success) {
        body.appendChild(el('p', { class: 'note err', text: problem(res) }));
        if (res.data.reason === 'removed' || res.data.reason === 'not_found') body.appendChild(el('p', null, el('a', { href: '#/account', text: 'Manage linked shops' })));
        return;
      }
      title.textContent = res.data.shop.name;
      var s = res.data.summary;
      var net = s.salesTotalCents - s.refundsTotalCents;
      body.appendChild(el('div', { class: 'tiles' },
        tile('Sales', money(net), s.refundCount ? 'after ' + plural(s.refundCount, 'refund') + ' (' + money(s.refundsTotalCents) + ')' : 'no refunds'),
        tile('Sales made', String(s.transactionCount), s.transactionCount ? 'average ' + money(Math.round(s.salesTotalCents / s.transactionCount)) : null),
        tile('Cash received', money(s.cashReceivedCents), 'M-Pesa ' + money(s.mpesaCents)),
        tile('Gross profit', money(s.grossProfitCents), net > 0 ? Math.round(s.grossProfitCents / net * 100) + '% of sales' : null),
        tile('Expenses', money(s.expensesTotalCents), plural(s.expenseCount, 'expense')),
        tile('Net profit', money(s.netProfitCents), 'gross profit \u2212 expenses')));

      // the chart
      if (res.data.series.length > 1) {
        var points = res.data.series.map(function (p) {
          var d = C.parseDay(p.fromDate);
          var full = edges.step === 'month' ? C.monthLabel(d) : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
          return { label: C.barLabel(p.fromDate, edges.step), full: full, value: p.salesTotalCents, row: p,
            tip: [['Sales', money(p.salesTotalCents)], ['Sales made', String(p.transactionCount)], ['Gross profit', money(p.grossProfitCents)], ['Expenses', money(p.expensesTotalCents)], ['Net profit', money(p.netProfitCents)]] };
        });
        var chartCard = el('div', { class: 'card' }, el('h2', null, edges.step === 'month' ? 'Sales by month' : 'Sales by day', el('span', { class: 'soft', text: 'after refunds' })),
          columnChart(points, 'Sales ' + (edges.step === 'month' ? 'by month' : 'by day') + ', ' + r.label));
        chartCard.appendChild(asTable(['When', 'Sales', 'Sales made', 'Gross profit', 'Expenses', 'Net profit'], points.map(function (p) {
          return [p.full, money(p.row.salesTotalCents), String(p.row.transactionCount), money(p.row.grossProfitCents), money(p.row.expensesTotalCents), money(p.row.netProfitCents)];
        })));
        body.appendChild(el('div', { class: 'section' }, chartCard));
      }

      body.appendChild(el('div', { class: 'section' }, productsCard(res.data.products, r.label)));
      body.appendChild(el('div', { class: 'section' }, cashiersCard(res.data.cashiers)));
      body.appendChild(el('div', { class: 'section' }, listsCard(s)));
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
    var card = el('div', { class: 'card' }, el('h2', null, 'Top products', el('span', { class: 'soft', text: label + (p.count ? ' \u00b7 ' + plural(p.count, 'product') : '') })));
    if (!p.list.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No sales in this period.' })); return card; }
    var shown = 10;
    var tbody = el('tbody');
    var more = el('button', { type: 'button', class: 'btn small', style: 'margin-top:10px' });
    function fill() {
      clear(tbody);
      p.list.slice(0, shown).forEach(function (row, i) {
        var margin = row.salesCents > 0 ? Math.round(row.profitCents / row.salesCents * 100) + '%' : '\u2013';
        tbody.appendChild(el('tr', null, el('td', { class: 'num', text: String(i + 1) }), el('td', { text: row.name }), el('td', { class: 'num', text: String(row.units) }),
          el('td', { class: 'num', text: money(row.salesCents) }), el('td', { class: 'num', text: money(row.profitCents) }), el('td', { class: 'num', text: margin })));
      });
      more.hidden = p.list.length <= shown;
      more.textContent = 'Show all ' + p.list.length;
    }
    more.addEventListener('click', function () { shown = p.list.length; fill(); });
    fill();
    card.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, el('th', { class: 'num', text: '#' }), el('th', { text: 'Product' }), el('th', { class: 'num', text: 'Sold' }),
        el('th', { class: 'num', text: 'Money taken' }), el('th', { class: 'num', text: 'Profit' }), el('th', { class: 'num', text: 'Margin' }))), tbody)));
    card.appendChild(more);
    if (p.truncated) card.appendChild(el('p', { class: 'muted-note', text: 'The ' + p.list.length + ' best sellers of ' + p.count + ' are listed.' }));
    card.appendChild(el('p', { class: 'muted-note', text: 'Sold counts single units (a pack of 10 counts 10). Money taken is before a discount on the whole sale; refunds are taken off.' }));
    return card;
  }

  function cashiersCard(list) {
    var card = el('div', { class: 'card' }, el('h2', { text: 'Cashiers' }));
    if (!list.length) { card.appendChild(el('p', { class: 'chart-empty', text: 'No sales in this period.' })); return card; }
    card.appendChild(el('div', { class: 'tbl-wrap' }, el('table', { class: 'tbl' },
      el('thead', null, el('tr', null, el('th', { text: 'Cashier' }), el('th', { class: 'num', text: 'Sales made' }), el('th', { class: 'num', text: 'Money taken' }),
        el('th', { class: 'num', text: 'Refunds' }))),
      el('tbody', null, list.map(function (c) {
        return el('tr', null, el('td', { text: c.name }), el('td', { class: 'num', text: String(c.transactionCount) }), el('td', { class: 'num', text: money(c.salesCents) }),
          el('td', { class: 'num', text: c.refundCount ? plural(c.refundCount, 'refund') + ' \u00b7 ' + money(c.refundsCents) : '\u2013' }));
      })))));
    return card;
  }

  // the apps' payment methods (LiteReport::MPESA_FAMILY is every M-Pesa way)
  var METHOD_NAMES = { cash: 'Cash', mpesa: 'M-Pesa', mpesa_manual: 'M-Pesa', paystack: 'M-Pesa', intasend: 'M-Pesa' };
  function methodName(m) { return METHOD_NAMES[m] || (m ? m.charAt(0).toUpperCase() + m.slice(1).replace(/_/g, ' ') : ''); }

  function listsCard(s) {
    var card = el('div', { class: 'card' });
    var tabs = [['sales', 'Sales (' + s.transactionCount + ')'], ['refunds', 'Refunds (' + s.refundCount + ')'], ['expenses', 'Expenses (' + s.expenseCount + ')']];
    var bar = el('div', { class: 'tabs', role: 'tablist' });
    var panel = el('div', { role: 'tabpanel' });
    var buttons = tabs.map(function (t) {
      return el('button', { type: 'button', role: 'tab', 'aria-selected': 'false', text: t[1], onclick: function () { pick(t[0]); } });
    });
    buttons.forEach(function (b) { bar.appendChild(b); });
    function pick(which) {
      buttons.forEach(function (b, i) { b.setAttribute('aria-selected', tabs[i][0] === which ? 'true' : 'false'); });
      clear(panel);
      var rows, heads, cut;
      if (which === 'sales') {
        heads = ['Time', 'Sale', 'Cashier', 'Items', 'Paid by', 'Total'];
        rows = s.sales.map(function (x) { return [C.when(x.createdAt), '#' + x.saleNumber, x.cashierName, x.itemNames || '', methodName(x.paymentMethod), money(x.totalCents) + (x.refundedCents ? ' (refunded ' + money(x.refundedCents) + ')' : '')]; });
        cut = s.salesTruncated;
      } else if (which === 'refunds') {
        heads = ['Time', 'Refund', 'By', 'Items', 'Reason', 'Amount'];
        rows = s.refunds.map(function (x) { return [C.when(x.createdAt), '#' + x.saleNumber + (x.originalSaleNumber ? ' (sale #' + x.originalSaleNumber + ')' : ''), x.processedByName, x.itemNames || '', x.reason || '', money(x.totalCents)]; });
        cut = s.refundsTruncated;
      } else {
        heads = ['Date', 'Expense', 'Entered by', 'Note', '', 'Amount'];
        rows = s.expenses.map(function (x) { var d = C.parseDay(x.expenseDate); return [d ? C.shortDay(d) + ' ' + d.getFullYear() : x.expenseDate, x.title, x.enteredByName, x.note || '', '', money(x.amountCents)]; });
        cut = s.expensesTruncated;
      }
      if (!rows.length) { panel.appendChild(el('p', { class: 'chart-empty', text: 'None in this period.' })); return; }
      panel.appendChild(el('div', { class: 'tbl-wrap', style: 'max-height:520px;overflow-y:auto' }, el('table', { class: 'tbl' },
        el('thead', null, el('tr', null, heads.map(function (h, i) { return el('th', { class: i === heads.length - 1 ? 'num' : null, text: h }); }))),
        el('tbody', null, rows.map(function (row) {
          return el('tr', null, row.map(function (c, i) { return el('td', { class: i === heads.length - 1 ? 'num' : i === 3 ? 'items' : null, text: c }); }));
        })))));
      if (cut) panel.appendChild(el('p', { class: 'muted-note', text: 'The newest ' + rows.length + ' are listed. Pick a shorter period to see the rest.' }));
    }
    card.appendChild(el('h2', { text: 'Sales list' }));
    card.appendChild(bar);
    card.appendChild(panel);
    pick('sales');
    return card;
  }

  function loadStock(linkId, box, my) {
    box.appendChild(el('div', { class: 'card' }, el('h2', { text: 'Stock' }), el('div', { class: 'loading', text: 'Loading stock\u2026' })));
    api('dash_stock', { query: 'link_id=' + linkId }).then(function (res) {
      if (my !== drawn) return;
      clear(box);
      var card = el('div', { class: 'card' }, el('h2', null, 'Stock', el('span', { class: 'soft', text: 'now' })));
      box.appendChild(card);
      if (!res.data.success) { card.appendChild(el('p', { class: 'note err', text: problem(res) })); return; }
      var st = res.data.stock;
      card.appendChild(el('div', { class: 'tiles' },
        tile('Products', String(st.productCount), null),
        tile('Low stock', String(st.lowCount), 'at or below the reorder level'),
        tile('Out of stock', String(st.outCount), null),
        tile('Stock value', money(st.stockValueCents), 'at cost price')));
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
          var status = s.removed ? el('span', { class: 'pill off', text: 'Removed in the app' }) : s.paid ? 'Paid license' : el('span', { class: 'pill low', text: 'No paid license' });
          return el('tr', null, el('td', null, s.removed ? s.name : el('a', { href: '#/shop/' + s.link_id, text: s.name })),
            el('td', { text: linkedDay(s.linked_at) }), el('td', null, status),
            el('td', { class: 'num' }, el('button', { type: 'button', class: 'btn small danger', text: 'Unlink', onclick: function (e) {
              if (!confirm('Unlink ' + s.name + '? The dashboard stops showing it and is removed from the shop\u2019s devices. You can link it again with a new invite code.')) return;
              e.target.disabled = true;
              api('dash_unlink', { method: 'POST', body: { link_id: s.link_id } }).then(function (r) {
                if (!r.data.success) { e.target.disabled = false; say(box, problem(r)); return; }
                me.shops = r.data.shops; say(box, s.name + ' is unlinked.', true); fill();
              });
            } })));
        })))));
    }
    fill();
    var out = el('button', { type: 'button', class: 'btn', text: 'Sign out', onclick: function () {
      out.disabled = true;
      api('dash_sign_out', { method: 'POST' }).then(function () { setToken(''); me = null; location.hash = '#/sign-in'; });
    } });
    return el('div', { style: 'max-width:760px' },
      el('h1', { text: 'Account' }),
      el('div', { class: 'card section' }, el('h2', { text: me.account.name }), el('p', { class: 'soft', text: me.account.email }),
        el('div', { class: 'row' }, out, el('a', { href: '#/forgot', class: 'btn', text: 'Change password' }))),
      el('div', { class: 'card section' }, el('h2', null, 'Linked shops', el('a', { href: '#/link', class: 'btn small', text: '+ Link a shop' })), list, box));
  }

  // ---- routing ---------------------------------------------------------------------------------------------------------
  function show(node) { hideTip(); clear(view); view.appendChild(node); drawNav(); }

  function route() {
    drawn++;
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
