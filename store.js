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

  function imageUrl(id) { return API + '?action=store_image&id=' + encodeURIComponent(id); }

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
      return Array.isArray(list) ? list.filter(function (l) { return l && Number.isInteger(l.id) && Number.isInteger(l.qty) && l.qty > 0; }) : [];
    } catch (e) { return []; }
  }
  function saveCart(list) { write(CART_KEY, JSON.stringify(list)); updateCartBadges(); }
  function addToCart(product, qty) {
    var list = cart();
    var line = list.filter(function (l) { return l.id === product.id; })[0];
    if (line) line.qty = Math.min(1000, line.qty + qty);
    else list.push({ id: product.id, qty: Math.min(1000, qty), name: product.name, price_cents: product.price_cents, image: product.images && product.images[0] || null });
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
   * The sign-in box: email -> "Send code" -> 4-digit code -> signed in. onDone(customer) once signed in.
   */
  function signInBox(onDone, intro) {
    var box = el('div', { class: 'card signin' });
    var message = el('p', { class: 'msg', role: 'status' });
    var emailInput = el('input', { type: 'email', id: 'signin-email', autocomplete: 'email', required: true, placeholder: 'you@example.com' });
    var codeInput = el('input', { type: 'text', id: 'signin-code', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '4', pattern: '[0-9]{4}', placeholder: '1234' });
    var sendBtn = el('button', { class: 'btn primary', type: 'submit', text: 'Send me a code' });
    var codeBtn = el('button', { class: 'btn primary', type: 'submit', text: 'Sign in' });
    var emailStep = el('form', { class: 'step' }, [
      el('label', { for: 'signin-email', text: 'Your email' }), emailInput, sendBtn
    ]);
    var codeStep = el('form', { class: 'step', hidden: true }, [
      el('label', { for: 'signin-code', text: 'The 4-digit code we emailed you' }), codeInput, codeBtn,
      el('p', { class: 'small' }, [el('a', { href: '#', text: 'Use another email', onclick: function (e) { e.preventDefault(); codeStep.hidden = true; emailStep.hidden = false; say('', ''); emailInput.focus(); } })])
    ]);
    function say(kind, text) { message.className = 'msg' + (kind ? ' ' + kind : ''); message.textContent = text; }
    function finish(data) { setToken(data.token); onDone(data.customer); }
    emailStep.addEventListener('submit', function (e) {
      e.preventDefault();
      var email = emailInput.value.trim();
      sendBtn.disabled = true; say('', 'Sending...');
      api('store_sign_in_code', { body: { email: email, browser_id: browserId() } }).then(function (r) {
        sendBtn.disabled = false;
        if (!r.data.success) { say('err', r.data.message || 'That did not work. Try again.'); return; }
        if (r.data.confirmed) {
          // this browser already confirmed this email today: no code needed
          return api('store_sign_in', { body: { email: email, browser_id: browserId() } }).then(function (s) {
            if (s.data.success) finish(s.data); else { say('err', s.data.message || 'Try again.'); }
          });
        }
        emailStep.hidden = true; codeStep.hidden = false; say('ok', r.data.message || 'Check your email for the code.'); codeInput.value = ''; codeInput.focus();
      });
    });
    codeStep.addEventListener('submit', function (e) {
      e.preventDefault();
      codeBtn.disabled = true; say('', 'Checking...');
      api('store_sign_in', { body: { email: emailInput.value.trim(), browser_id: browserId(), code: codeInput.value.trim() } }).then(function (r) {
        codeBtn.disabled = false;
        if (r.data.success) finish(r.data); else say('err', r.data.message || 'That code did not work.');
      });
    });
    box.appendChild(el('h2', { text: 'Sign in' }));
    box.appendChild(el('p', { class: 'soft', text: intro || 'No password needed: we email you a 4-digit code.' }));
    box.appendChild(emailStep);
    box.appendChild(codeStep);
    box.appendChild(message);
    return box;
  }

  function stars(rating) {
    var full = Math.round(Number(rating) || 0);
    return '★★★★★'.slice(0, full) + '☆☆☆☆☆'.slice(0, 5 - full);
  }

  document.addEventListener('DOMContentLoaded', updateCartBadges);
  window.addEventListener('storage', function (e) { if (e.key === CART_KEY) updateCartBadges(); });

  window.NexaShop = {
    api: api, imageUrl: imageUrl, money: money, when: when, el: el, stars: stars,
    token: token, setToken: setToken, browserId: browserId, signInBox: signInBox,
    cart: cart, saveCart: saveCart, addToCart: addToCart, cartCount: cartCount, updateCartBadges: updateCartBadges
  };
})();
