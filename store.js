/*
 * NexaPOS shop and account (2026-12-19): what /shop/ and /account/ share - the licence server's shop API, the signed-in
 * customer's token, the cart, money, and the sign-in box (email, then a 4-digit code). Everything the server sends is
 * put on the page as text (textContent), never as HTML.
 * Test pages can point it elsewhere: <script src="/store.js" data-api="http://127.0.0.1:8992/index.php">.
 */
(function () {
  'use strict';

  var script = document.currentScript;
  var API = (script && script.getAttribute('data-api')) || 'https://license.nexapos.cc/index.php';
  var TOKEN_KEY = 'nexapos_shop_token';
  var CART_KEY = 'nexapos_shop_cart_v1';
  var BROWSER_KEY = 'nexapos_browser_id';

  function read(key) { try { return window.localStorage.getItem(key); } catch (e) { return null; } }
  function write(key, value) { try { if (value === null) window.localStorage.removeItem(key); else window.localStorage.setItem(key, value); } catch (e) { /* private mode */ } }

  /** The browser's own random id (the website's email check uses the same one). */
  function browserId() {
    var id = read(BROWSER_KEY);
    if (!id || !/^[A-Za-z0-9_-]{16,58}$/.test(id)) {
      var bytes = new Uint8Array(18);
      window.crypto.getRandomValues(bytes);
      id = Array.prototype.map.call(bytes, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
      write(BROWSER_KEY, id);
    }
    return id;
  }

  function token() { var t = read(TOKEN_KEY); return t && /^[0-9a-f]{64}$/.test(t) ? t : null; }
  function setToken(t) { write(TOKEN_KEY, t); }

  /** One call to the shop: resolves {status, data}; status 0 = no connection. A refused token signs the browser out. */
  function api(action, options) {
    options = options || {};
    var headers = { 'Accept': 'application/json' };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    if (options.auth && token()) headers['Authorization'] = 'Bearer ' + token();
    var query = options.query ? Object.keys(options.query).map(function (k) { return '&' + k + '=' + encodeURIComponent(options.query[k]); }).join('') : '';
    return fetch(API + '?action=' + action + query, {
      method: options.body !== undefined ? 'POST' : 'GET',
      headers: headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: 'no-store'
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.status === 401 && data && data.signed_out) setToken(null);
        return { status: res.status, data: data || {} };
      });
    }).catch(function () {
      return { status: 0, data: { success: false, message: 'No connection. Check your internet and try again.' } };
    });
  }

  /** A shop photo; small = the small copy for cards and thumbnails (2026-12-21: about half the bytes, the server is far away). */
  function imageUrl(id, small) { return API + '?action=store_image&id=' + encodeURIComponent(id) + (small ? '&s=t' : ''); }

  /**
   * (owner 2026-12-21, shared 2026-12-24) Photos full screen: arrows (and the keyboard arrow keys, and swiping on phones) go to
   * the previous or next photo; X, Esc, a tap beside the photo or going to another page closes it.
   * o = { urls, start, label (for screen readers), alts (one per photo), captions (one per photo, shown under it), onClose(at) }.
   * Without onClose, the button that opened it gets the focus back.
   */
  function photoViewer(o) {
    var urls = o.urls || [], total = urls.length;
    if (!total) return;
    var at = 0, many = total > 1, touchX = null, opener = document.activeElement;
    var img = el('img', { alt: '', draggable: 'false' });
    var count = el('span', { class: 'lb-count', 'aria-live': 'polite' });
    var caption = o.captions ? el('p', { class: 'lb-caption' }) : null;
    function go(n) {
      at = (n + total) % total;
      img.src = urls[at];
      img.alt = (o.alts && o.alts[at]) || o.label || 'Photo';
      if (caption) caption.textContent = o.captions[at] || '';
      count.textContent = many ? (at + 1) + ' / ' + total : '';
      if (many) [at + 1, at - 1].forEach(function (k) { new Image().src = urls[(k + total) % total]; });
    }
    function close() {
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('hashchange', close);
      if (box.parentNode) box.parentNode.removeChild(box);
      document.body.classList.remove('lb-open');
      if (o.onClose) o.onClose(at);
      else if (opener && opener.focus && document.body.contains(opener)) opener.focus();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowLeft' && many) { e.preventDefault(); go(at - 1); }
      else if (e.key === 'ArrowRight' && many) { e.preventDefault(); go(at + 1); }
    }
    var stage = el('div', { class: 'lb-stage' + (caption ? ' with-caption' : '') }, [img]);
    var closeBtn = el('button', { type: 'button', class: 'lb-close', 'aria-label': 'Close', text: '\u2715', onclick: close });
    var box = el('div', { class: 'lightbox', role: 'dialog', 'aria-modal': 'true', 'aria-label': o.label || 'Photos',
      onclick: function (e) { if (e.target === box || e.target === stage) close(); },
      ontouchstart: function (e) { touchX = e.touches.length === 1 ? e.touches[0].clientX : null; },
      ontouchend: function (e) {
        if (touchX === null || !many) return;
        var dx = e.changedTouches[0].clientX - touchX; touchX = null;
        if (Math.abs(dx) > 40) go(dx < 0 ? at + 1 : at - 1);
      } }, [
      stage, count, caption, closeBtn,
      many ? el('button', { type: 'button', class: 'lb-prev', 'aria-label': 'Previous photo', text: '\u2039', onclick: function () { go(at - 1); } }) : null,
      many ? el('button', { type: 'button', class: 'lb-next', 'aria-label': 'Next photo', text: '\u203a', onclick: function () { go(at + 1); } }) : null
    ]);
    go(Math.max(0, Math.min(total - 1, o.start || 0)));
    document.body.appendChild(box);
    document.body.classList.add('lb-open');
    document.addEventListener('keydown', onKey);
    window.addEventListener('hashchange', close);
    closeBtn.focus();
  }

  /**
   * (2026-12-21) Photos of an item in the customer's own order (a sale recorded with photos), loaded with their sign-in.
   * (2026-12-24) A tap opens them full screen with previous / next, instead of one bare photo in a new tab.
   */
  function orderPhotos(ids, name) {
    var urls = [];
    var box = el('div', { class: 'review-photos', style: 'margin:0 0 6px' });
    var headers = { 'Accept': 'image/*' };
    if (token()) headers['Authorization'] = 'Bearer ' + token();
    ids.forEach(function (id, n) {
      var alt = 'Photo ' + (n + 1) + ' of ' + name;
      var img = el('img', { alt: alt });
      var btn = el('button', { type: 'button', class: 'photo-open', 'aria-label': 'See ' + alt.charAt(0).toLowerCase() + alt.slice(1) + ' full screen', disabled: true,
        onclick: function () {
          var shown = [], alts = [], start = 0;
          ids.forEach(function (_, k) { if (urls[k]) { if (k === n) start = shown.length; shown.push(urls[k]); alts.push('Photo ' + (k + 1) + ' of ' + name); } });
          photoViewer({ urls: shown, alts: alts, start: start, label: 'Photos of ' + name });
        } }, [img]);
      box.appendChild(btn);
      fetch(API + '?action=store_order_image&id=' + encodeURIComponent(id), { headers: headers, cache: 'no-store' })
        .then(function (res) { return res.ok ? res.blob() : null; })
        .then(function (blob) {
          if (!blob) { img.alt = 'Photo not found'; return; }
          urls[n] = URL.createObjectURL(blob);
          img.src = urls[n];
          btn.disabled = false;
        }, function () { img.alt = 'Photo could not be loaded'; });
    });
    return box;
  }

  /** "KSh 1,250" or "KSh 1,250.50". */
  function money(cents) {
    cents = Math.round(Number(cents) || 0);
    var whole = Math.floor(Math.abs(cents) / 100);
    var rest = Math.abs(cents) % 100;
    return (cents < 0 ? '-' : '') + 'KSh ' + whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',') + (rest ? '.' + ('0' + rest).slice(-2) : '');
  }

  /** "19 Dec 2026, 14:05" in the visitor's own time, from the server's UTC "2026-12-19 11:05:00". */
  function when(utc) {
    var d = new Date(String(utc || '').replace(' ', 'T') + 'Z');
    if (isNaN(d.getTime())) return '';
    var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return d.getDate() + ' ' + months[d.getMonth()] + ' ' + d.getFullYear() + ', ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
  }

  // ---- the cart (kept in this browser) ----------------------------------------------------------------------------------
  function cart() {
    try {
      var list = JSON.parse(read(CART_KEY) || '[]');
      return Array.isArray(list) ? list.filter(function (l) { return l && Number.isInteger(l.id) && Number.isInteger(l.qty) && l.qty > 0; }).map(function (l) {
        if (!l.opts || typeof l.opts !== 'object' || Array.isArray(l.opts)) l.opts = {};
        return l;
      }) : [];
    } catch (e) { return []; }
  }
  function saveCart(list) { write(CART_KEY, JSON.stringify(list)); updateCartBadges(); }

  // ---- product options: storage, RAM, version, colour, condition (the owner sets them per product; owner 2026-12-28: + version) ----------------------------------
  var GROUPS = [['storage', 'Storage'], ['ram', 'RAM'], ['version', 'Version'], ['colour', 'Colour'], ['condition', 'Condition']];
  function optionKey(opts) { return GROUPS.map(function (g) { return (opts && opts[g[0]]) || ''; }).join('|'); }
  /** "80% new", "Good condition", "Used" (owner 2026-12-21: "80% new"; the server words orders the same way). */
  function conditionWords(label) { return /^\d+%$/.test(label) ? label + ' new' : label === 'Used' ? label : label + ' condition'; }
  /** (owner 2026-12-21 storage + condition; 2026-12-28 any groups, e.g. storage + colour) the groups of the owner's price table, in GROUPS order. */
  function priceGroups(product) {
    var rows = (product.options || {}).prices || [];
    return rows.length ? GROUPS.map(function (g) { return g[0]; }).filter(function (g) { return g in rows[0]; }) : [];
  }
  /** The owner's price for the chosen mix: its extra cents, or null when that mix is not sold. */
  function pairExtra(product, opts) {
    var groups = priceGroups(product);
    var hit = ((product.options || {}).prices || []).filter(function (x) { return groups.every(function (g) { return opts && x[g] === opts[g]; }); })[0];
    return hit ? hit.extra_cents : null;
  }
  function hasPairs(product) { return !!((product.options || {}).prices || []).length; }
  /** The extra cents of the chosen options, or null when a choice is missing or no longer offered. */
  function optionExtra(product, opts) {
    var extra = 0, ok = true;
    GROUPS.forEach(function (g) {
      var choices = (product.options || {})[g[0]];
      if (!choices || !choices.length) return;
      var hit = choices.filter(function (c) { return opts && c.label === opts[g[0]]; })[0];
      if (!hit) ok = false; else extra += hit.extra_cents;
    });
    if (ok && hasPairs(product)) {
      var pair = pairExtra(product, opts);
      if (pair === null) ok = false; else extra += pair;
    }
    return ok ? extra : null;
  }
  /** "256GB, 8GB RAM, UK version, Mint, 95% condition" (what the order and receipt say too - the server words it the same way). */
  function optionWords(product, opts) {
    return GROUPS.filter(function (g) { var c = (product.options || {})[g[0]]; return c && c.length && opts && opts[g[0]]; })
      .map(function (g) {
        var label = opts[g[0]];
        if (g[0] === 'condition') return conditionWords(label);
        if (g[0] === 'ram' && !/ram/i.test(label)) return label + ' RAM';
        return label;
      }).join(', ');
  }
  /** The cheapest price of a product with options (for "From KSh ..."). */
  function lowestPrice(product) {
    var price = product.price_cents;
    GROUPS.forEach(function (g) {
      var choices = (product.options || {})[g[0]];
      if (choices && choices.length) price += Math.min.apply(null, choices.map(function (c) { return c.extra_cents; }));
    });
    if (hasPairs(product)) price += Math.min.apply(null, product.options.prices.map(function (x) { return x.extra_cents; }));
    return price;
  }
  function hasOptions(product) { return GROUPS.some(function (g) { var c = (product.options || {})[g[0]]; return c && c.length; }); }

  function addToCart(product, qty, opts) {
    opts = opts || {};
    var list = cart();
    var line = list.filter(function (l) { return l.id === product.id && optionKey(l.opts) === optionKey(opts); })[0];
    if (line) line.qty = Math.min(1000, line.qty + qty);
    else list.push({ id: product.id, qty: Math.min(1000, qty), opts: opts, name: product.name, price_cents: product.price_cents, image: product.images && product.images[0] || null });
    saveCart(list);
  }
  function cartCount() { return cart().reduce(function (n, l) { return n + l.qty; }, 0); }
  function updateCartBadges() {
    var n = cartCount();
    Array.prototype.forEach.call(document.querySelectorAll('[data-cart-count]'), function (badge) {
      badge.textContent = String(n);
      badge.hidden = n === 0;
    });
  }

  // ---- building the page --------------------------------------------------------------------------------------------------
  /** el('div', {class: 'x', text: 'y', onclick: f}, [children]) - text only, never HTML. */
  function el(tag, attrs, children) {
    var node = document.createElement(tag);
    Object.keys(attrs || {}).forEach(function (key) {
      var value = attrs[key];
      if (value === undefined || value === null || value === false) return;
      if (key === 'text') node.textContent = value;
      else if (key === 'class') node.className = value;
      else if (key.indexOf('on') === 0) node.addEventListener(key.slice(2), value);
      else if (value === true) node.setAttribute(key, '');
      else node.setAttribute(key, value);
    });
    (children || []).forEach(function (child) {
      if (child === null || child === undefined || child === false) return;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    });
    return node;
  }

  /**
   * The sign-in box. Two ways in: email + password, or email -> a 4-digit code we email (every time: a code works once).
   * "Forgot password?" = the emailed code + a new password. When the account has the authenticator app on, the server
   * answers totp_required and the box asks for its 6-digit code (or a backup code), then sends the same request again.
   * onDone(customer) once signed in.
   */
  function signInBox(onDone, intro, startMode) {
    var box = el('div', { class: 'card signin' });
    var message = el('p', { class: 'msg', role: 'status' });
    // (owner 2026-12-21) by default people sign in OR sign up with just their email and an emailed 4-digit code (the first code
    // makes the account); a password and the authenticator are optional, under Account > Security & sign in
    var mode = 'code';                // code | password | reset
    var pending = null;               // the request waiting for the authenticator code
    function say(kind, text) { message.className = 'msg' + (kind ? ' ' + kind : ''); message.textContent = text; }
    function finish(data) { setToken(data.token); onDone(data.customer); }

    var emailInput = el('input', { type: 'email', id: 'signin-email', autocomplete: 'email', required: true, maxlength: '190', placeholder: 'you@example.com' });
    var passwordInput = el('input', { type: 'password', id: 'signin-password', autocomplete: 'current-password', maxlength: '200' });
    var codeInput = el('input', { type: 'text', id: 'signin-code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '4', pattern: '[0-9]{4}', placeholder: '1234' });
    var newPassword = el('input', { type: 'password', id: 'signin-new-password', autocomplete: 'new-password', minlength: '8', maxlength: '200' });
    var totpInput = el('input', { type: 'text', id: 'signin-totp', autocomplete: 'one-time-code', maxlength: '12', placeholder: '123456' });

    function link(text, go) { return el('a', { href: '#', text: text, onclick: function (e) { e.preventDefault(); go(); } }); }
    var passwordStep = el('form', { class: 'step' }, [
      el('label', { for: 'signin-password', text: 'Password' }), passwordInput,
      el('button', { class: 'btn primary', type: 'submit', text: 'Sign in' }),
      el('p', { class: 'small' }, [link('Forgot password?', function () { show('reset'); }), ' · ', link('Email me a code instead', function () { show('code'); })])
    ]);
    var sendButton = el('button', { class: 'btn primary', type: 'submit', text: 'Email me a code' });
    var backLink = link('Sign in with a password instead', function () { show(mode === 'reset' ? 'code' : 'password'); });
    var sendStep = el('form', { class: 'step', hidden: true }, [sendButton, el('p', { class: 'small' }, [backLink])]);
    var newPasswordLabel = el('label', { for: 'signin-new-password', text: 'Your new password (at least 8 characters)' });
    var newPasswordRow = el('div', {}, [newPasswordLabel, newPassword]);
    var codeButton = el('button', { class: 'btn primary', type: 'submit', text: 'Sign in' });
    var codeStep = el('form', { class: 'step', hidden: true }, [
      el('label', { for: 'signin-code', text: 'The 4-digit code we emailed you' }), codeInput, newPasswordRow,
      codeButton,
      el('p', { class: 'small' }, [link('Send another code', function () { codeStep.hidden = true; sendStep.hidden = false; say('', ''); })])
    ]);
    var totpStep = el('form', { class: 'step', hidden: true }, [
      el('label', { for: 'signin-totp', text: 'The 6-digit code from your authenticator app (or a backup code)' }), totpInput,
      el('button', { class: 'btn primary', type: 'submit', text: 'Continue' }),
      el('p', { class: 'small' }, [link('Start again', function () { show(mode); })])
    ]);
    var title = el('h2', { text: 'Sign in' });
    var introDefault = intro || 'Enter your email and we send you a 4-digit code. New here? The same code creates your account - no password needed.';
    var introText = el('p', { class: 'soft', text: introDefault });

    function show(next) {
      mode = next; pending = null;
      passwordStep.hidden = next !== 'password';
      sendStep.hidden = next === 'password';
      codeStep.hidden = true; totpStep.hidden = true;
      newPasswordRow.hidden = next !== 'reset';
      title.textContent = next === 'reset' ? 'Set a new password' : next === 'password' ? 'Sign in with your password' : 'Sign in or create an account';
      introText.textContent = next === 'code' ? introDefault : next === 'password' ? 'For accounts that have set a password under Account > Security & sign in.' : '';
      backLink.textContent = next === 'reset' ? 'Back to signing in' : 'Sign in with a password instead';
      codeButton.textContent = next === 'reset' ? 'Save the password and sign in' : 'Continue';
      say('', next === 'reset' ? 'We email you a code; with it you choose a new password.' : '');
    }

    /** One sign-in request; asks for the authenticator code when the account needs it. */
    function send(action, body, button) {
      if (button) button.disabled = true;
      say('', 'Checking...');
      return api(action, { body: body }).then(function (r) {
        if (button) button.disabled = false;
        if (r.data.success) { finish(r.data); return; }
        if (r.data.totp_required) {
          pending = { action: action, body: body };
          passwordStep.hidden = true; sendStep.hidden = true; codeStep.hidden = true; totpStep.hidden = false;
          say(body.totp ? 'err' : '', r.data.message || 'Enter the code from your authenticator app.');
          totpInput.value = ''; totpInput.focus();
          return;
        }
        say('err', r.data.message || 'That did not work. Try again.');
      });
    }

    passwordStep.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!emailInput.value.trim() || !passwordInput.value) { say('err', 'Enter your email and password.'); return; }
      send('store_sign_in_password', { email: emailInput.value.trim(), password: passwordInput.value }, passwordStep.querySelector('button'));
    });
    sendStep.addEventListener('submit', function (e) {
      e.preventDefault();
      var button = sendStep.querySelector('button');
      if (!emailInput.value.trim()) { say('err', 'Enter your email first.'); return; }
      button.disabled = true; say('', 'Sending...');
      api('store_sign_in_code', { body: { email: emailInput.value.trim(), browser_id: browserId() } }).then(function (r) {
        button.disabled = false;
        if (!r.data.success) { say('err', r.data.message || 'That did not work. Try again.'); return; }
        sendStep.hidden = true; codeStep.hidden = false; codeInput.value = ''; newPassword.value = ''; codeInput.focus();
        say('ok', r.data.message || 'Check your email for the code.');
      });
    });
    codeStep.addEventListener('submit', function (e) {
      e.preventDefault();
      var body = { email: emailInput.value.trim(), browser_id: browserId(), code: codeInput.value.trim() };
      var choosing = mode === 'reset';
      if (choosing) {
        if (newPassword.value.length < 8) { say('err', 'Use a password of at least 8 characters.'); return; }
        body.password = newPassword.value;
      }
      send(choosing ? 'store_reset_password' : 'store_sign_in', body, codeButton);
    });
    totpStep.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!pending) { show(mode); return; }
      if (!totpInput.value.trim()) { say('err', 'Enter the code from your authenticator app.'); return; }
      var body = {};
      Object.keys(pending.body).forEach(function (k) { body[k] = pending.body[k]; });
      body.totp = totpInput.value.trim();
      send(pending.action, body, totpStep.querySelector('button'));
    });

    box.appendChild(title);
    box.appendChild(introText);
    box.appendChild(el('label', { for: 'signin-email', text: 'Your email' }));
    box.appendChild(emailInput);
    box.appendChild(passwordStep);
    box.appendChild(sendStep);
    box.appendChild(codeStep);
    box.appendChild(totpStep);
    box.appendChild(message);
    // Enter in the email box goes on with the step that is showing
    emailInput.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter') return;
      e.preventDefault();
      var step = !passwordStep.hidden ? passwordStep : !sendStep.hidden ? sendStep : null;
      if (step) step.querySelector('button').click();
    });
    show(startMode === 'password' ? 'password' : 'code');
    return box;
  }

  function stars(rating) {
    var full = Math.round(Number(rating) || 0);
    return '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full);
  }

  /** A photo shrunk in the browser (longest side 1600 px, JPEG) as a data URL - phone photos are large. */
  // ---- last-mile delivery (owner 2026-12-21): one fee per order, the highest of its items for the region ---------------
  var REGION_KEY = 'nexapos_delivery_region';
  /** The fee of a cart going to a region: { chosen: false } until a region is chosen; fee null = the owner tells it. */
  function deliveryFee(delivery, region, kinds) {
    if (!delivery || !region) return { chosen: false, fee: null };
    if (region === delivery.other) return { chosen: true, fee: null };
    function place(name) { return (delivery.regions || []).filter(function (r) { return r.region.toLowerCase() === name.toLowerCase(); })[0]; }
    var row = place(region);
    if (!row) {
      // (owner 2026-12-21) a Kenyan town: its county's fee where that covers all its towns, else the owner confirms it
      var county = townCounty(delivery, region);
      if (county === null) return { chosen: false, fee: null };
      row = (delivery.county_wide || []).indexOf(county) !== -1 ? place(county) : null;
      if (!row) return { chosen: true, fee: null };
    }
    var fee = 0;
    for (var i = 0; i < kinds.length; i++) {
      var f = row[kinds[i]];
      if (typeof f !== 'number') return { chosen: true, fee: null };
      fee = Math.max(fee, f);
    }
    return { chosen: true, fee: fee };
  }
  /**
   * (owner 2026-12-21: "delivery town is automatically selected from what is written at the address") The place on the
   * list that the customer wrote: the Town box first, then the address; whole words, any letter case, apostrophes ignored
   * ("Moi's Bridge" = "mois bridge"). In one text the place written LAST wins (Kenyan addresses end with the town), the
   * longer name on a tie ("Kahawa West" over "Kahawa"). Returns the name as on the list, or '' when none is written.
   */
  function placeInText(names, texts) {
    function words(t) { return ' ' + String(t || '').toLowerCase().replace(/['\u2019`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim() + ' '; }
    for (var i = 0; i < texts.length; i++) {
      var text = words(texts[i]);
      if (text === '  ') continue;
      var best = '', bestEnd = -1;
      for (var j = 0; j < names.length; j++) {
        var name = words(names[j]);
        if (name === '  ') continue;
        var at = text.lastIndexOf(name);
        if (at === -1) continue;
        var end = at + name.length;
        if (end > bestEnd || (end === bestEnd && names[j].length > best.length)) { best = names[j]; bestEnd = end; }
      }
      if (best) return best;
    }
    return '';
  }
  /** The county of a town on the shop's list, or null. */
  function townCounty(delivery, town) {
    var groups = (delivery && delivery.towns) || [];
    for (var i = 0; i < groups.length; i++) if (groups[i].towns.indexOf(town) !== -1) return groups[i].county;
    return null;
  }
  /** The cheapest last-mile fee for one kind of item, or null when no region has a fee for it. */
  function lowestDelivery(delivery, kind) {
    var fees = ((delivery && delivery.regions) || []).map(function (r) { return r[kind]; }).filter(function (f) { return typeof f === 'number'; });
    return fees.length ? Math.min.apply(null, fees) : null;
  }
  /** An order's last-mile delivery line: [words, amount], or null for orders from before (shipping included). */
  function deliveryLine(o) {
    if (!o.delivery_region && (o.delivery_fee_cents === null || o.delivery_fee_cents === undefined)) return null;
    var where = o.delivery_region && o.delivery_region !== 'Somewhere else' ? ' (' + o.delivery_region + ')' : '';
    return ['Last-mile delivery' + where, o.delivery_fee_pending ? (o.receipt ? 'invoice to follow' : 'told when we confirm') : money(o.delivery_fee_cents)];
  }
  function savedRegion() { try { return localStorage.getItem(REGION_KEY) || ''; } catch (e) { return ''; } }
  function saveRegion(region) { try { localStorage.setItem(REGION_KEY, region); } catch (e) { /* private mode */ } }

  function shrinkPhoto(file) {
    return new Promise(function (resolve, reject) {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) { reject(new Error('Use a JPEG, PNG or WebP photo.')); return; }
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        URL.revokeObjectURL(url);
        var scale = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
        var canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
        var ctx = canvas.getContext('2d');
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.onerror = function () { URL.revokeObjectURL(url); reject(new Error('That photo could not be read.')); };
      img.src = url;
    });
  }

  // ---- search (owner 2026-12-21: "I searched iPhone 12 and the most correct product was not shown") ----------------
  // Capitals and spaces do not matter and letters and numbers count as separate words ("flip 5", "flip5", "samsung flip" all
  // find "SAMSUNG GALAXY Z FLIP5"). Every word typed must be found in the name, description or choices: at the start of a
  // word of the item, or (4 letters or more) inside one ("phone" finds "smartphone"). The items found are then ranked: a
  // word that is a whole word of the NAME counts most, the words typed together in the name ("iphone 12") most of all, and
  // a number only partly matched ("12" in "128GB") counts least - so "iPhone 12" puts the iPhone 12 first, not an iPhone 13
  // that comes in 128GB.
  function searchNorm(text) {
    return String(text || '').toLowerCase().replace(/([a-z])([0-9])/g, '$1 $2').replace(/([0-9])([a-z])/g, '$1 $2').replace(/[^a-z0-9%]+/g, ' ').trim();
  }
  function searchWords(text) { return searchNorm(text).split(' ').filter(Boolean); }
  /** The words of an item that search looks at (worked out once per item). */
  function searchIndex(product) {
    var labels = GROUPS.map(function (g) { return ((product.options || {})[g[0]] || []).map(function (o) { return o.label; }).join(' '); }).join(' ');
    var name = searchNorm(product.name);
    var rest = searchNorm(product.description + ' ' + labels);
    return { name: name.split(' ').filter(Boolean), rest: rest.split(' ').filter(Boolean), nameText: ' ' + name + ' ', restText: ' ' + rest + ' ' };
  }
  function wordScore(w, tokens, text, inName) {
    var digits = /^[0-9]+$/.test(w), best = 0;
    for (var i = 0; i < tokens.length; i++) {
      var t = tokens[i];
      if (t === w) return inName ? 10 : 3;
      if (t.indexOf(w) === 0) best = Math.max(best, digits ? (inName ? 2 : 0.5) : (inName ? 6 : 2));
    }
    if (!best && w.length >= 4 && text.indexOf(w) !== -1) best = inName ? 3 : 1;
    return best;
  }
  /** How well an item fits the words typed: 0 = it does not (one word is missing), higher = a better fit. */
  function searchScore(product, words) {
    if (!words.length) return 1;
    var ix = product._search || (product._search = searchIndex(product));
    var total = 0, allInName = true;
    for (var i = 0; i < words.length; i++) {
      var inName = wordScore(words[i], ix.name, ix.nameText, true);
      var other = inName ? 0 : wordScore(words[i], ix.rest, ix.restText, false);
      if (!inName && !other) return 0;
      if (inName < 10) allInName = false;
      total += inName || other;
    }
    if (allInName) total += 10;
    if (words.length > 1 && ix.nameText.indexOf(' ' + words.join(' ') + ' ') !== -1) total += 20;
    return total;
  }

  document.addEventListener('DOMContentLoaded', updateCartBadges);
  window.addEventListener('storage', function (e) { if (e.key === CART_KEY) updateCartBadges(); });

  window.NexaShop = {
    api: api, imageUrl: imageUrl, orderPhotos: orderPhotos, photoViewer: photoViewer, money: money, when: when, el: el, stars: stars,
    token: token, setToken: setToken, browserId: browserId, signInBox: signInBox,
    cart: cart, saveCart: saveCart, addToCart: addToCart, GROUPS: GROUPS, optionKey: optionKey, optionExtra: optionExtra,
    conditionWords: conditionWords, pairExtra: pairExtra, hasPairs: hasPairs, priceGroups: priceGroups,
    optionWords: optionWords, lowestPrice: lowestPrice, hasOptions: hasOptions, shrinkPhoto: shrinkPhoto, cartCount: cartCount, updateCartBadges: updateCartBadges,
    searchWords: searchWords, searchScore: searchScore,
    deliveryFee: deliveryFee, lowestDelivery: lowestDelivery, deliveryLine: deliveryLine, savedRegion: savedRegion, saveRegion: saveRegion,
    placeInText: placeInText
  };
})();
