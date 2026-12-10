/*
 * NexaPOS Lite till - core logic.
 *
 * Written for old browsers (an iPad on iOS 10): plain ES5 only - no arrow functions, no let/const, no
 * template strings, no Promise, no fetch, no modules. tests/lite/es5.test.js refuses anything newer.
 *
 * Nothing here touches the page. The network, the storage, the password check and the clock are all handed
 * in, so the same code runs in the browser and in the tests.
 *
 * What this stage does: join a shop with an invite code, keep a copy of the shop's catalog (products,
 * categories, cashiers) up to date from the platform's lite_catalog endpoint, and let a cashier log in by
 * checking their password against the bcrypt hash the app stored - exactly what the app does.
 * Selling: a sale is built by lite-sale.js (a port of the app's checkout), saved on the iPad FIRST (the outbox), and
 * sent to the shop when the network allows. It is never lost: no internet means it waits and retries; if the server
 * refuses it, it stays on the iPad marked "not recorded" for the owner, never silently dropped.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.NexaLiteCore = factory();
  }
}(this, function () {
  'use strict';

  var STORE_KEY = 'nexapos-lite-v1';
  var MAX_FAILED_LOGINS = 5;
  var LOCKOUT_MS = 30 * 1000;
  var ROLE_NAMES = {
    '00000000-0000-4000-8000-000000000001': 'Admin',
    '00000000-0000-4000-8000-000000000002': 'Manager',
    '00000000-0000-4000-8000-000000000003': 'Cashier'
  };

  // ---- bytes, for quick sign in (WebAuthn hands everything over as bytes) ---------------------------------------------------
  function bytesToB64url(bytes) {
    var text = '';
    for (var i = 0; i < bytes.length; i++) {
      text += String.fromCharCode(bytes[i]);
    }
    return btoaSafe(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function b64urlToBytes(text) {
    var b64 = String(text).replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) {
      b64 += '=';
    }
    var raw = atobSafe(b64);
    var out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) {
      out[i] = raw.charCodeAt(i);
    }
    return out;
  }

  // base64 by hand: the same everywhere (old Safari, the tests), with nothing to look up
  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function btoaSafe(binary) {
    var out = '';
    for (var i = 0; i < binary.length; i += 3) {
      var a = binary.charCodeAt(i);
      var b = i + 1 < binary.length ? binary.charCodeAt(i + 1) : -1;
      var c = i + 2 < binary.length ? binary.charCodeAt(i + 2) : -1;
      out += B64.charAt(a >> 2) + B64.charAt(((a & 3) << 4) | (b < 0 ? 0 : b >> 4));
      out += b < 0 ? '=' : B64.charAt(((b & 15) << 2) | (c < 0 ? 0 : c >> 6));
      out += c < 0 ? '=' : B64.charAt(c & 63);
    }
    return out;
  }
  function atobSafe(b64) {
    var clean = String(b64).replace(/=+$/, '');
    var out = '';
    var bits = 0;
    var value = 0;
    for (var i = 0; i < clean.length; i++) {
      var index = B64.indexOf(clean.charAt(i));
      if (index < 0) { continue; }
      value = (value << 6) | index;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        out += String.fromCharCode((value >> bits) & 255);
      }
    }
    return out;
  }

  /** A site name (always plain ASCII) as bytes. */
  function asciiBytes(text) {
    var out = new Uint8Array(text.length);
    for (var i = 0; i < text.length; i++) {
      out[i] = text.charCodeAt(i) & 0x7f;
    }
    return out;
  }

  /** UTF-8 bytes to text (the browser's client data is UTF-8 JSON). Null when they are not valid UTF-8. */
  function utf8Text(bytes) {
    var out = '';
    for (var i = 0; i < bytes.length; i++) {
      var b = bytes[i];
      var code;
      var extra;
      if (b < 0x80) { code = b; extra = 0; }
      else if ((b & 0xe0) === 0xc0) { code = b & 0x1f; extra = 1; }
      else if ((b & 0xf0) === 0xe0) { code = b & 0x0f; extra = 2; }
      else if ((b & 0xf8) === 0xf0) { code = b & 0x07; extra = 3; }
      else { return null; }
      for (var k = 0; k < extra; k++) {
        i += 1;
        if (i >= bytes.length || (bytes[i] & 0xc0) !== 0x80) { return null; }
        code = (code << 6) | (bytes[i] & 0x3f);
      }
      if (code > 0xffff) {
        code -= 0x10000;
        out += String.fromCharCode(0xd800 + (code >> 10), 0xdc00 + (code & 0x3ff));
      } else {
        out += String.fromCharCode(code);
      }
    }
    return out;
  }

  function concatBytes(a, b) {
    var out = new Uint8Array(a.length + b.length);
    out.set(a, 0);
    out.set(b, a.length);
    return out;
  }

  function sameBytes(a, b) {
    if (!a || !b || a.length !== b.length) {
      return false;
    }
    var diff = 0;
    for (var i = 0; i < a.length; i++) {
      diff |= a[i] ^ b[i];
    }
    return diff === 0;
  }

  /**
   * An ECDSA P-256 signature as a device sends it (ASN.1 DER: a sequence of two integers) as the browser's check wants it:
   * r and s, 32 bytes each, side by side. Null when it is not a well-formed signature.
   */
  function derToRawSignature(der) {
    var at = 0;
    function length() {
      if (at >= der.length) { return -1; }
      var first = der[at++];
      if (first < 0x80) { return first; }
      if (first === 0x81 && at < der.length) { return der[at++]; }
      return -1;
    }
    function integer() {
      if (der[at++] !== 0x02) { return null; }
      var size = length();
      if (size < 1 || at + size > der.length) { return null; }
      var value = der.subarray(at, at + size);
      at += size;
      while (value.length > 32 && value[0] === 0) { value = value.subarray(1); }
      if (value.length > 32) { return null; }
      var out = new Uint8Array(32);
      out.set(value, 32 - value.length);
      return out;
    }
    if (!der || der.length < 8 || der[at++] !== 0x30) { return null; }
    var total = length();
    if (total < 0 || at + total !== der.length) { return null; }
    var r = integer();
    var s = r ? integer() : null;
    if (!r || !s || at !== der.length) { return null; }
    return concatBytes(r, s);
  }

  /** Everything a result callback needs to tell the person what went wrong, in plain words. */
  function problem(code, message) {
    var error = new Error(message);
    error.code = code;
    return error;
  }

  function randomHex(bytes) {
    var out = '';
    var cryptoObject = typeof window !== 'undefined' ? (window.crypto || window.msCrypto) : null;
    if (cryptoObject && cryptoObject.getRandomValues && typeof Uint8Array !== 'undefined') {
      var array = new Uint8Array(bytes);
      cryptoObject.getRandomValues(array);
      for (var i = 0; i < array.length; i++) {
        out += (array[i] < 16 ? '0' : '') + array[i].toString(16);
      }
      return out;
    }
    for (var j = 0; j < bytes; j++) {
      var value = Math.floor(Math.random() * 256);
      out += (value < 16 ? '0' : '') + value.toString(16);
    }
    return out;
  }

  /** 125050 -> "1,250.50" (no Intl: old browsers vary). */
  function formatCents(cents) {
    var negative = cents < 0;
    var absolute = Math.abs(Math.round(cents));
    var whole = Math.floor(absolute / 100);
    var fraction = absolute % 100;
    var text = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (negative ? '-' : '') + text + '.' + (fraction < 10 ? '0' : '') + fraction;
  }

  /**
   * What a cashier typed as an amount, in cents: "1250", "1,250.50", "12.5" -> 125000, 125050, 1250.
   * Anything else (letters, negatives, more than two decimals, above 1,000,000) gives null - never a guess.
   */
  function parseCents(text) {
    var cleaned = String(text === undefined || text === null ? '' : text).replace(/[,\s]/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(cleaned)) {
      return null;
    }
    var parts = cleaned.split('.');
    var cents = parseInt(parts[0], 10) * 100 + (parts[1] ? parseInt((parts[1] + '0').substring(0, 2), 10) : 0);
    return cents > 100000000 ? null : cents;
  }
  function parseServerTime(text) {
    var match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})/.exec(text || '');
    if (!match) {
      return null;
    }
    return Date.UTC(+match[1], +match[2] - 1, +match[3], +match[4], +match[5], +match[6]);
  }

  /**
   * options: baseUrl, http(request, cb), storage {getItem,setItem,removeItem}, bcrypt {compare}, now(), randomHex(bytes)
   * http: request = {method, url, headers, body}; cb(error, {status, text})
   */
  function create(options) {
    var baseUrl = String(options.baseUrl).replace(/\/+$/, '');
    var now = options.now || function () { return new Date().getTime(); };
    var random = options.randomHex || randomHex;
    var storage = options.storage;
    var storageOk = true;
    var memoryOnly = null;
    var session = null;
    var state = load();

    // ---- storage ----------------------------------------------------------------------------------------
    function blank() {
      return { version: 1, device: null, joined: false, catalog: null, fetchedAt: 0, serverOffset: 0, failedLogins: 0, lockedUntil: 0, revoked: false, nextRev: 1, outbox: [], history: [], online: [], notices: [], held: [] };
    }

    function load() {
      try {
        var text = storage ? storage.getItem(STORE_KEY) : null;
        if (text) {
          var parsed = JSON.parse(text);
          if (parsed && parsed.version === 1) {
            parsed.nextRev = parsed.nextRev || 1;
            parsed.outbox = parsed.outbox || [];
            parsed.history = parsed.history || [];
            parsed.online = parsed.online || [];
            parsed.notices = parsed.notices || [];
            parsed.held = parsed.held || [];
            return parsed;
          }
        }
      } catch (e) {
        storageOk = false;
      }
      return blank();
    }

    function save() {
      var text = JSON.stringify(state);
      try {
        if (!storage) {
          throw new Error('no storage');
        }
        storage.setItem(STORE_KEY, text);
        storageOk = true;
      } catch (e) {
        // Private browsing or a full store: carry on in memory, and say so.
        storageOk = false;
        memoryOnly = text;
      }
    }

    // ---- network ----------------------------------------------------------------------------------------
    function call(method, action, body, cb) {
      var headers = { 'Accept': 'application/json' };
      if (body !== null) {
        headers['Content-Type'] = 'application/json';
      }
      if (state.device && state.device.apiKey) {
        headers['Authorization'] = 'Bearer ' + state.device.apiKey;
      }
      options.http({
        method: method,
        url: baseUrl + '?action=' + action,
        headers: headers,
        body: body === null ? null : JSON.stringify(body)
      }, function (error, response) {
        if (error) {
          cb(problem('offline', 'Could not reach the server. Check the internet connection and try again.'));
          return;
        }
        var parsed = null;
        try {
          parsed = JSON.parse(response.text);
        } catch (e) {
          parsed = null;
        }
        if (response.status >= 200 && response.status < 300 && parsed) {
          cb(null, parsed, response.status);
          return;
        }
        var message = parsed && parsed.message ? String(parsed.message) : 'The server could not do that (error ' + response.status + ').';
        var code = response.status === 401 ? 'unauthorized' : (response.status === 403 ? 'forbidden' : 'server');
        cb(problem(code, message), parsed, response.status);
      });
    }

    // ---- joining ----------------------------------------------------------------------------------------
    function join(inviteCode, deviceLabel, cb) {
      var code = String(inviteCode || '').replace(/\s+/g, '');
      if (!code) {
        cb(problem('input', 'Enter the invite code from the main device.'));
        return;
      }
      var label = String(deviceLabel || '').replace(/^\s+|\s+$/g, '') || 'Lite till (old iPad)';

      if (!state.device) {
        state.device = { id: 'lite-' + random(12), label: label, secret: random(16), apiKey: null };
        save();
      }
      if (state.device.apiKey) {
        joinShop();
        return;
      }
      call('POST', 'register_device', {
        device_id: state.device.id,
        device_label: state.device.label,
        registration_secret: state.device.secret,
        channel: 'lite'
      }, function (error, body) {
        if (error) {
          cb(error);
          return;
        }
        if (!body.api_key) {
          cb(problem('server', 'The server did not give this device a key.'));
          return;
        }
        state.device.apiKey = String(body.api_key);
        save();
        joinShop();
      });

      function joinShop() {
        call('POST', 'join_shop', { invite_code: code }, function (error) {
          if (error) {
            if (error.code === 'unauthorized') {
              // The key we hold is not valid any more: start over from a clean device.
              state = blank();
              save();
            }
            cb(error);
            return;
          }
          state.joined = true;
          state.revoked = false;
          save();
          refresh(function (refreshError) {
            cb(refreshError, getStatus());
          });
        });
      }
    }

    // ---- the catalog -------------------------------------------------------------------------------------
    function refresh(cb) {
      if (!state.device || !state.device.apiKey || !state.joined) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      var startedAt = now();
      call('GET', 'lite_catalog', null, function (error, body) {
        if (error) {
          if (error.code === 'unauthorized' || error.code === 'forbidden') {
            state.revoked = true;
            save();
            cb(problem(error.code, 'This device is no longer allowed to use the shop. Ask the owner to check Connected devices, or forget it here and join again.'));
            return;
          }
          cb(error);
          return;
        }
        var serverMs = parseServerTime(body.server_time);
        state.serverOffset = serverMs === null ? 0 : serverMs - startedAt;
        state.catalog = {
          shopId: body.shop_id,
          business: body.business || null,
          categories: body.categories || [],
          products: body.products || [],
          users: body.users || [],
          roles: body.roles || [],
          license: body.license || null,
          cursor: body.cursor || 0
        };
        applyPendingToCatalog();
        state.fetchedAt = now();
        state.revoked = false;
        save();
        cb(null, getStatus());
      });
    }

    // ---- logging in --------------------------------------------------------------------------------------
    function login(username, password, cb) {
      var name = String(username || '').replace(/^\s+|\s+$/g, '');
      if (!name) {
        cb(problem('input', 'Enter your username.'));
        return;
      }
      if (!password) {
        cb(problem('input', 'Enter your password.'));
        return;
      }
      if (!state.catalog) {
        cb(problem('input', 'The shop\'s cashiers have not been loaded yet. Connect to the internet and refresh.'));
        return;
      }
      if (state.lockedUntil > now()) {
        var seconds = Math.ceil((state.lockedUntil - now()) / 1000);
        cb(problem('locked', 'Too many wrong passwords. Try again in ' + seconds + ' seconds.'));
        return;
      }
      var users = state.catalog.users;
      var found = null;
      for (var i = 0; i < users.length; i++) {
        if (users[i].username === name) {
          found = users[i];
          break;
        }
      }
      if (!found) {
        failedAttempt(cb);
        return;
      }
      if (found.status !== 'active') {
        cb(problem('disabled', 'This account is not active. Ask the owner.'));
        return;
      }
      options.bcrypt.compare(String(password), found.passwordHash, function (error, matches) {
        if (error || !matches) {
          failedAttempt(cb);
          return;
        }
        state.failedLogins = 0;
        state.lockedUntil = 0;
        save();
        session = {
          id: found.id,
          name: found.name,
          username: found.username,
          roleId: found.roleId,
          roleName: ROLE_NAMES[found.roleId] || 'Staff'
        };
        cb(null, session);
      });
    }

    function failedAttempt(cb, wrongText) {
      state.failedLogins += 1;
      if (state.failedLogins >= MAX_FAILED_LOGINS) {
        state.failedLogins = 0;
        state.lockedUntil = now() + LOCKOUT_MS;
        save();
        cb(problem('locked', 'Too many wrong passwords. Try again in ' + (LOCKOUT_MS / 1000) + ' seconds.'));
        return;
      }
      save();
      cb(problem('credentials', wrongText || 'Wrong username or password.'));
    }

    function logout() {
      session = null;
    }

    // ---- quick sign in: Face ID, Touch ID, a fingerprint or the device's passcode ------------------------------------------
    // One person per device. Turning it on creates a passkey that lives in the device's secure hardware and can only be used
    // after their face, finger or passcode; signing in asks for it and checks the answer against the public key kept here
    // (nothing secret is kept). It is a quicker door to an account already on this device, never a replacement for the
    // password anywhere else. options.passkeys is the browser's WebAuthn and WebCrypto, made into callbacks by the page.
    var QUICK_TIMEOUT_MS = 60000;
    var quickBusy = false;

    function passkeysSupported() {
      try {
        return !!(options.passkeys && options.passkeys.supported());
      } catch (e) {
        return false;
      }
    }

    function catalogUser(id) {
      var users = state.catalog ? state.catalog.users : [];
      for (var i = 0; i < users.length; i++) {
        if (users[i].id === id) {
          return users[i];
        }
      }
      return null;
    }

    /** {supported, setUpFor: {id, name} | null, mine: whether it is set up for whoever is logged in}. */
    function quickSignInStatus() {
      var quick = state.quick || null;
      var who = quick ? catalogUser(quick.userId) : null;
      return {
        supported: passkeysSupported(),
        setUpFor: quick ? { id: quick.userId, name: who ? who.name : 'someone no longer in the shop' } : null,
        mine: !!(quick && session && quick.userId === session.id)
      };
    }

    function cancelledByPerson(error) {
      var name = error && error.name ? String(error.name) : String(error || '');
      return name.indexOf('NotAllowedError') >= 0 || name.indexOf('AbortError') >= 0;
    }

    /** Turns quick sign in on for whoever is logged in (the device asks for their face, finger or passcode once). cb(error). */
    function setUpQuickSignIn(cb) {
      if (!session) {
        cb(problem('input', 'Log in first.'));
        return;
      }
      if (!passkeysSupported()) {
        cb(problem('unsupported', 'This device\'s browser cannot do Face ID, fingerprint or passcode sign in.'));
        return;
      }
      if (quickBusy) {
        cb(problem('busy', 'Wait a moment.'));
        return;
      }
      var pk = options.passkeys;
      var who = session;
      quickBusy = true;
      pk.create({
        challenge: pk.randomBytes(32),
        rp: { name: 'NexaPOS Lite', id: pk.rpId },
        user: { id: pk.randomBytes(16), name: 'nexapos-lite-quick-sign-in', displayName: 'NexaPOS Lite quick sign in' },
        // ES256 only: what every phone, iPad and recent Windows PC offers.
        pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
        authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'discouraged' },
        timeout: QUICK_TIMEOUT_MS,
        attestation: 'none'
      }, function (error, made) {
        quickBusy = false;
        if (error) {
          cb(cancelledByPerson(error)
            ? problem('cancelled', 'Quick sign in was not turned on. If no Face ID, fingerprint or passcode question appeared, check one is turned on in the device\'s settings.')
            : problem('unsupported', 'This device could not set up quick sign in. Use your password instead.'));
          return;
        }
        if (!made || !made.rawId || !made.publicKey || made.algorithm !== -7) {
          cb(problem('unsupported', 'This browser cannot set up quick sign in (an iPhone or iPad needs iOS 16 or newer). Use your password instead.'));
          return;
        }
        if (session !== who) {
          cb(problem('logged_out', 'You were logged out. Log in and turn it on again.'));
          return;
        }
        state.quick = { userId: who.id, credentialId: bytesToB64url(made.rawId), publicKey: bytesToB64url(made.publicKey), rpId: pk.rpId };
        save();
        cb(null);
      });
    }

    /** Turns it off: only the person it is set up for, or an administrator. */
    function turnOffQuickSignIn() {
      if (!state.quick) {
        return { ok: true };
      }
      if (!session || (session.id !== state.quick.userId && session.roleName !== 'Admin')) {
        return { ok: false, message: 'Only the person it is set up for, or an administrator, can turn it off.' };
      }
      state.quick = null;
      save();
      return { ok: true };
    }

    /**
     * Checks the device's answer completely: the passkey set up here, for this site and page, to the question just asked,
     * unlocked by the person (user verified), and signed by the key kept at set-up. cb(true) or cb(false, why).
     */
    function checkAssertion(quick, challenge, answer, cb) {
      var pk = options.passkeys;
      if (!answer || !answer.authenticatorData || !answer.clientDataJSON || !answer.signature || !sameBytes(answer.rawId, b64urlToBytes(quick.credentialId))) {
        cb(false, 'another passkey');
        return;
      }
      var text = utf8Text(answer.clientDataJSON);
      var client = null;
      try {
        client = text === null ? null : JSON.parse(text);
      } catch (e) {
        client = null;
      }
      if (!client || client.type !== 'webauthn.get' || client.challenge !== bytesToB64url(challenge) || client.origin !== pk.origin) {
        cb(false, 'client data');
        return;
      }
      var data = answer.authenticatorData;
      // flags: 0x01 the person was present, 0x04 the person was verified (face, finger or passcode)
      if (data.length < 37 || (data[32] & 0x01) === 0 || (data[32] & 0x04) === 0) {
        cb(false, 'flags');
        return;
      }
      var raw = derToRawSignature(answer.signature);
      if (!raw) {
        cb(false, 'signature form');
        return;
      }
      pk.sha256(asciiBytes(quick.rpId), function (error, rpHash) {
        if (error || !sameBytes(rpHash, data.subarray(0, 32))) {
          cb(false, 'site');
          return;
        }
        pk.sha256(answer.clientDataJSON, function (error2, clientHash) {
          if (error2 || !clientHash) {
            cb(false, 'hash');
            return;
          }
          pk.verify(b64urlToBytes(quick.publicKey), concatBytes(data, clientHash), raw, function (error3, ok) {
            cb(!error3 && ok === true, error3 ? 'verify failed' : 'signature');
          });
        });
      });
    }

    /** Signs in the person quick sign in is set up for, after the device's face, finger or passcode check. cb(error, session). */
    function quickLogin(cb) {
      var quick = state.quick;
      if (!quick) {
        cb(problem('not_set_up', 'Quick sign in is not set up on this device.'));
        return;
      }
      if (!passkeysSupported()) {
        cb(problem('unsupported', 'This device\'s browser cannot do Face ID, fingerprint or passcode sign in.'));
        return;
      }
      if (!state.catalog) {
        cb(problem('input', 'The shop\'s cashiers have not been loaded yet. Connect to the internet and refresh.'));
        return;
      }
      if (quickBusy) {
        cb(problem('busy', 'Wait a moment.'));
        return;
      }
      var pk = options.passkeys;
      var challenge = pk.randomBytes(32);
      quickBusy = true;
      pk.get({
        challenge: challenge,
        rpId: quick.rpId,
        allowCredentials: [{ type: 'public-key', id: b64urlToBytes(quick.credentialId), transports: ['internal'] }],
        userVerification: 'required',
        timeout: QUICK_TIMEOUT_MS
      }, function (error, answer) {
        if (error || !answer) {
          quickBusy = false;
          cb(problem('cancelled', 'Quick sign in did not finish. Try again, or use your password.'));
          return;
        }
        checkAssertion(quick, challenge, answer, function (ok) {
          quickBusy = false;
          if (!ok || state.quick !== quick) {
            cb(problem('not_verified', 'This device could not prove it is you. Use your password.'));
            return;
          }
          var found = catalogUser(quick.userId);
          if (!found) {
            cb(problem('disabled', 'This person is no longer in the shop. Use a username and password.'));
            return;
          }
          if (found.status !== 'active') {
            cb(problem('disabled', 'This account is not active. Ask the owner.'));
            return;
          }
          state.failedLogins = 0;
          state.lockedUntil = 0;
          save();
          session = {
            id: found.id,
            name: found.name,
            username: found.username,
            roleId: found.roleId,
            roleName: ROLE_NAMES[found.roleId] || 'Staff'
          };
          cb(null, session);
        });
      });
    }

    /**
     * Paying on the iPad itself takes the page away to Paystack and back, which reloads the till and so logs the
     * cashier out. This gives the login back, and ONLY for the cashier who started a payment that is still waiting
     * (a payment started by someone else, an unknown or already settled one, or a cashier who has since been
     * switched off gets nothing). The page decides how long such a hand-back stays valid.
     */
    function restoreSession(userId, saleId) {
      if (!state.joined || !state.catalog || state.revoked) {
        return null;
      }
      var item = findOnline(saleId);
      if (!item) {
        return null;
      }
      var saleUser = null;
      for (var i = 0; i < item.original.length; i++) {
        if (item.original[i].table_name === 'sales') {
          saleUser = item.original[i].payload.userId;
        }
      }
      if (!userId || saleUser !== userId) {
        return null;
      }
      var users = state.catalog.users;
      for (var u = 0; u < users.length; u++) {
        if (users[u].id === userId && users[u].status === 'active') {
          session = {
            id: users[u].id,
            name: users[u].name,
            username: users[u].username,
            roleId: users[u].roleId,
            roleName: ROLE_NAMES[users[u].roleId] || 'Staff'
          };
          return session;
        }
      }
      return null;
    }

    // ---- reading the catalog -----------------------------------------------------------------------------
    function searchProducts(query, categoryId, includeInactive) {
      var catalog = state.catalog;
      if (!catalog) {
        return [];
      }
      var needle = String(query || '').toLowerCase().replace(/^\s+|\s+$/g, '');
      var out = [];
      for (var i = 0; i < catalog.products.length; i++) {
        var p = catalog.products[i];
        if (!includeInactive && p.status !== 'active') {
          continue;
        }
        if (categoryId && p.categoryId !== categoryId) {
          continue;
        }
        if (needle && (p.name || '').toLowerCase().indexOf(needle) < 0
            && (p.sku || '').toLowerCase().indexOf(needle) < 0
            && (p.barcode || '').toLowerCase().indexOf(needle) < 0) {
          continue;
        }
        out.push(p);
      }
      return out;
    }

    function categoryName(id) {
      var list = state.catalog ? state.catalog.categories : [];
      for (var i = 0; i < list.length; i++) {
        if (list[i].id === id) {
          return list[i].name;
        }
      }
      return '';
    }

    /** Whether the shop's licence lets the till work, by the SERVER's clock (a wrong iPad clock must not matter). */
    function licenseStatus() {
      var license = state.catalog ? state.catalog.license : null;
      if (!license || !license.state) {
        return { state: 'unknown', ok: true, message: 'The shop\'s licence has not been checked yet.' };
      }
      if (license.state === 'revoked') {
        return { state: 'revoked', ok: false, message: 'This shop\'s licence has been revoked.' };
      }
      if (license.never_expires === true) {
        return { state: 'ok', ok: true, message: 'Licence active.' };
      }
      var until = parseServerTime(license.valid_until);
      var serverNow = now() + (state.serverOffset || 0);
      if (until !== null && until < serverNow) {
        return { state: 'expired', ok: false, message: 'This shop\'s licence has expired. Ask the owner to renew it.' };
      }
      if (license.state !== 'active') {
        return { state: license.state, ok: false, message: 'This shop\'s licence is not active.' };
      }
      var days = until === null ? null : Math.ceil((until - serverNow) / 86400000);
      return { state: 'ok', ok: true, daysLeft: days, message: days === null ? 'Licence active.' : 'Licence active, ' + days + ' day' + (days === 1 ? '' : 's') + ' left.' };
    }

    /** The shop's licence in full (Settings > My License): status words, whether it ends, when, and how many days are left. */
    function licenseDetails() {
      var summary = licenseStatus();
      var license = state.catalog ? state.catalog.license : null;
      var until = license && license.valid_until ? parseServerTime(license.valid_until) : null;
      return {
        state: summary.state,
        ok: summary.ok,
        message: summary.message,
        neverExpires: !!(license && license.never_expires === true),
        validUntil: until,
        daysLeft: summary.daysLeft === undefined ? null : summary.daysLeft,
        // What is left when read now, by the shop's time (this iPad's clock corrected by how far it was from the shop's when the
        // shop data was last fetched), in milliseconds; null when the licence has no end.
        remainingMs: until === null ? null : until - (now() + (state.serverOffset || 0))
      };
    }

    // ---- selling -----------------------------------------------------------------------------------------
    function productMap() {
      var map = {};
      var list = state.catalog ? state.catalog.products : [];
      for (var i = 0; i < list.length; i++) {
        map[list[i].id] = list[i];
      }
      return map;
    }

    /** Why selling is not possible right now, or null. */
    function sellBlock() {
      if (!session) {
        return 'Log in first.';
      }
      if (!state.joined || !state.catalog) {
        return 'This iPad has not loaded the shop yet.';
      }
      if (state.revoked) {
        return 'This iPad is no longer allowed to use the shop.';
      }
      var license = licenseStatus();
      if (!license.ok) {
        return license.message;
      }
      return null;
    }

    /** The unsent sales are real sales the shop's server has not seen: they still take stock out. */
    function applyPendingToCatalog() {
      var map = productMap();
      for (var i = 0; i < state.outbox.length; i++) {
        if (state.outbox[i].status !== 'pending') {
          continue;
        }
        var changes = state.outbox[i].changes;
        for (var j = 0; j < changes.length; j++) {
          if (changes[j].table_name === 'stock_movements' && map[changes[j].payload.productId]) {
            map[changes[j].payload.productId].stockQty += changes[j].payload.quantity;
          }
        }
      }
    }

    function historyEntry(saleId) {
      for (var i = 0; i < state.history.length; i++) {
        if (state.history[i].receipt.saleId === saleId) {
          return state.history[i];
        }
      }
      return null;
    }

    /**
     * request: {cart, saleType, paymentMethod, discountCents, customerName, customerPhone, referenceNote, cashReceivedCents}
     * -> {ok:true, receipt} | {ok:false, message}. Saved on the iPad before anything is sent.
     */
    function sell(request) {
      var blocked = sellBlock();
      if (blocked) {
        return { ok: false, message: blocked };
      }
      var built = options.sale.build({
        cart: request.cart,
        products: productMap(),
        saleType: request.saleType,
        paymentMethod: request.paymentMethod,
        discountCents: request.discountCents,
        customerName: request.customerName,
        customerPhone: request.customerPhone,
        referenceNote: request.referenceNote,
        cashReceivedCents: request.cashReceivedCents,
        userId: session.id,
        deviceId: state.device.id,
        now: now,
        nextRev: state.nextRev,
        randomHex: random
      });
      if (!built.ok) {
        return built;
      }
      built.receipt.cashierName = session.name;
      commitBuilt(built, null);
      return { ok: true, receipt: built.receipt };
    }

    // ---- "M-Pesa Till/Paybill": a sale paid to the shop's own till or paybill ---------------------------------------------------
    // The customer pays the shop's till or paybill from their phone; Safaricom's message reaches the shop phone, which passes it on
    // to the shop (see the till phone, below). The sale is built first (so it has its id, number and total), the shop is asked to
    // USE the code on that sale - it says no when no such payment arrived, when it was for another amount, or when the code was
    // already used on another sale - and only then is the sale saved, as the apps' "M-Pesa (Manual)" sale with the code as its
    // reference. So it needs the internet, and one payment can never pay for two sales.
    var tillSelling = false;

    /** An M-Pesa code as typed ("ukh3 r3nl-tu") in its stored form, or null when it cannot be one. The shop's own rule. */
    function mpesaCode(typed) {
      var code = String(typed === undefined || typed === null ? '' : typed).replace(/[\s\-]+/g, '').toUpperCase();
      return /^[A-Z0-9]{8,12}$/.test(code) && /[A-Z]/.test(code) && /[0-9]/.test(code) ? code : null;
    }

    /** The most M-Pesa payments one sale may be paid with (a customer who sent part of the money, then the rest). */
    var TILL_MAX_PAYMENTS = 5;

    /**
     * The M-Pesa codes in what the cashier typed or tapped: one, or several separated by commas or "+" (spaces and dashes
     * inside a code are left out, as for one code). Each once, in the order given. [] when nothing was given; null when a
     * part is not a code. The same rule as the apps' (till_sale_service.dart mpesaCodesIn).
     */
    function mpesaCodes(typed) {
      var parts = String(typed === undefined || typed === null ? '' : typed).split(/[,+;\n]/);
      var codes = [];
      for (var i = 0; i < parts.length; i++) {
        if (parts[i].replace(/\s+/g, '') === '') { continue; }
        var code = mpesaCode(parts[i]);
        if (!code) { return null; }
        if (codes.indexOf(code) < 0) { codes.push(code); }
      }
      return codes;
    }

    /**
     * request: {cart, saleType, discountCents, code, acceptAmount, amounts}
     * code: one M-Pesa code, or several (comma-separated) when the customer paid in parts; amounts: the listed payments'
     * amounts by code (needed for several).
     * -> cb({ok:true, receipt, payment, payments, paidCents}) |
     *    cb({ok:false, code, message, paidCents?, totalCents?, payments?}) with code one of: input, offline, not_received,
     *    used, short, amount_differs (paid MORE than the total: the cashier may go ahead with acceptAmount and give the rest
     *    back in cash), amount_unknown (the message's amount could not be read: acceptAmount after checking the phone),
     *    not_listed (several codes, one not in the list), stale (the list showed another amount), unavailable, busy,
     *    logged_out, server.
     */
    function sellTill(request, cb) {
      var blocked = sellBlock();
      if (blocked) {
        cb({ ok: false, code: 'input', message: blocked });
        return;
      }
      if (tillSelling) {
        cb({ ok: false, code: 'busy', message: 'The M-Pesa payment is being checked. Wait a moment.' });
        return;
      }
      var codes = mpesaCodes(request && request.code);
      if (!codes || codes.length === 0) {
        cb({ ok: false, code: 'input', message: 'Pick the customer\'s payment, or type its M-Pesa code (the 10 letters and numbers at the start of the message).' });
        return;
      }
      if (codes.length > TILL_MAX_PAYMENTS) {
        cb({ ok: false, code: 'input', message: 'One sale can be paid with at most ' + TILL_MAX_PAYMENTS + ' M-Pesa payments.' });
        return;
      }
      if (codes.length > 1) {
        sellTillSeveral(request, codes, cb);
        return;
      }
      var code = codes[0];
      var startRev = state.nextRev;
      var built = options.sale.build({
        cart: request.cart,
        products: productMap(),
        saleType: request.saleType,
        paymentMethod: 'mpesa_manual',
        discountCents: request.discountCents,
        customerName: '',
        customerPhone: '',
        referenceNote: code,
        cashReceivedCents: null,
        userId: session.id,
        deviceId: state.device.id,
        now: now,
        nextRev: startRev,
        randomHex: random
      });
      if (!built.ok) {
        cb({ ok: false, code: 'input', message: built.message });
        return;
      }
      var receipt = built.receipt;
      var who = session;
      tillSelling = true;
      call('POST', 'payment_inbox_claim', {
        code: code,
        sale_id: receipt.saleId,
        sale_number: receipt.saleNumber,
        amount_cents: receipt.totalCents,
        require_message: true,
        accept_amount: request.acceptAmount === true
      }, function (error, body, status) {
        tillSelling = false;
        if (error) {
          cb(tillSaleRefusal(error, body, status, receipt.totalCents));
          return;
        }
        var payment = body && body.payment && typeof body.payment === 'object' ? tillPayment(body.payment) : null;
        if (!body || body.success !== true || !payment || payment.code !== code) {
          // The answer cannot be read: the code may or may not be held for this sale, so it is given back and nothing is saved.
          releaseTillCode(code, receipt.saleId);
          cb({ ok: false, code: 'server', message: 'The shop server sent an answer this till cannot read. Nothing was sold. Try again.' });
          return;
        }
        if (session !== who || sellBlock()) {
          // Logged out (or the till was stopped) while the shop was answering: nothing is sold, and the code is free again.
          releaseTillCode(code, receipt.saleId);
          cb({ ok: false, code: 'logged_out', message: 'You were logged out before the payment was checked. Nothing was sold. Log in and try again.' });
          return;
        }
        // Anything saved meanwhile took revisions: this sale's records move up to the next free ones (ids and times stay).
        var shift = state.nextRev - startRev;
        if (shift !== 0) {
          for (var i = 0; i < built.changes.length; i++) {
            built.changes[i].local_rev += shift;
            built.changes[i].payload.localRev += shift;
          }
          built.nextRev += shift;
        }
        receipt.cashierName = session.name;
        commitBuilt(built, null);
        cb({ ok: true, receipt: receipt, payment: payment, payments: [payment], paidCents: payment.amountCents });
      });
    }

    /**
     * The customer paid in two or more payments (say 200, then 50 for a sale of 250). Each must be one of the listed
     * payments (request.amounts), so its amount is known; together they must cover the sale, with none it does not need;
     * more than the sale is asked about first (amount_differs: the rest goes back in cash). Each code is then used on the
     * sale for exactly its own amount - the shop refuses a code another sale used - and only then is the sale saved, with
     * every code as its reference. When any code is refused, or the sale cannot be saved, the codes already used are given
     * back: nothing is sold, and the payments can still be used. The same flow as the apps' (TillSaleService).
     */
    function sellTillSeveral(request, codes, cb) {
      var known = request.amounts && typeof request.amounts === 'object' ? request.amounts : {};
      var amounts = [];
      var paid = 0;
      for (var i = 0; i < codes.length; i++) {
        var amount = known[codes[i]];
        if (!whole(amount) || amount <= 0) {
          cb({ ok: false, code: 'not_listed', message: codes[i] + ' is not one of the payments in the list (or its amount could not be read). When the customer paid in two or more payments, tap each of them in the list.' });
          return;
        }
        amounts.push(amount);
        paid += amount;
      }
      var startRev = state.nextRev;
      var built = options.sale.build({
        cart: request.cart,
        products: productMap(),
        saleType: request.saleType,
        paymentMethod: 'mpesa_manual',
        discountCents: request.discountCents,
        customerName: '',
        customerPhone: '',
        referenceNote: codes.join(', '),
        cashReceivedCents: null,
        userId: session.id,
        deviceId: state.device.id,
        now: now,
        nextRev: startRev,
        randomHex: random
      });
      if (!built.ok) {
        cb({ ok: false, code: 'input', message: built.message });
        return;
      }
      var receipt = built.receipt;
      var total = receipt.totalCents;
      function inMoney(cents) { return currencyCode() + ' ' + formatCents(cents); }
      if (paid < total) {
        cb({ ok: false, code: 'short', paidCents: paid, totalCents: total, payments: codes.length, message: 'These ' + codes.length + ' payments add up to ' + inMoney(paid) + ', which is ' + inMoney(total - paid) + ' less than this sale (' + inMoney(total) + '). Tap the customer\'s other payment too.' });
        return;
      }
      for (var j = 0; j < codes.length; j++) {
        if (paid - amounts[j] >= total) {
          cb({ ok: false, code: 'input', message: 'This sale does not need all of these payments: without ' + codes[j] + ' (' + inMoney(amounts[j]) + ') they still cover this sale (' + inMoney(total) + '). Tap it again to leave it out.' });
          return;
        }
      }
      if (paid > total && request.acceptAmount !== true) {
        cb({ ok: false, code: 'amount_differs', paidCents: paid, totalCents: total, payments: codes.length, message: 'The customer\'s ' + codes.length + ' payments add up to ' + inMoney(paid) + ' for a sale of ' + inMoney(total) + '.' });
        return;
      }
      var who = session;
      var used = [];
      var payments = [];
      function giveBack() {
        for (var k = 0; k < used.length; k++) { releaseTillCode(used[k], receipt.saleId); }
      }
      function claim(index) {
        if (index === codes.length) {
          tillSelling = false;
          if (session !== who || sellBlock()) {
            giveBack();
            cb({ ok: false, code: 'logged_out', message: 'You were logged out before the payments were checked. Nothing was sold. Log in and try again.' });
            return;
          }
          var shift = state.nextRev - startRev;
          if (shift !== 0) {
            for (var c = 0; c < built.changes.length; c++) {
              built.changes[c].local_rev += shift;
              built.changes[c].payload.localRev += shift;
            }
            built.nextRev += shift;
          }
          receipt.cashierName = session.name;
          commitBuilt(built, null);
          cb({ ok: true, receipt: receipt, payment: payments[0], payments: payments, paidCents: paid });
          return;
        }
        var code = codes[index];
        call('POST', 'payment_inbox_claim', {
          code: code,
          sale_id: receipt.saleId,
          sale_number: receipt.saleNumber,
          amount_cents: amounts[index],
          require_message: true,
          accept_amount: false
        }, function (error, body, status) {
          if (error) {
            tillSelling = false;
            giveBack();
            cb(severalRefusal(error, body, status, code, total));
            return;
          }
          var payment = body && body.payment && typeof body.payment === 'object' ? tillPayment(body.payment) : null;
          if (!body || body.success !== true || !payment || payment.code !== code) {
            // The answer cannot be read: this code may or may not be held for the sale - it is given back with the others.
            tillSelling = false;
            used.push(code);
            giveBack();
            cb({ ok: false, code: 'server', message: 'The shop server sent an answer this till cannot read. Nothing was sold. Try again.' });
            return;
          }
          used.push(code);
          payments.push(payment);
          claim(index + 1);
        });
      }
      tillSelling = true;
      claim(0);
    }

    /** What the shop said no to about one of several codes, in the till's words. */
    function severalRefusal(error, body, status, code, totalCents) {
      var reason = body && typeof body.reason === 'string' ? body.reason : '';
      if (reason === 'not_received') {
        return { ok: false, code: 'not_received', message: 'No M-Pesa payment with the code ' + code + ' has reached the shop yet. Check the code, or tap the payments in the list.' };
      }
      if (reason === 'amount_differs' || reason === 'amount_unknown') {
        return { ok: false, code: 'stale', message: 'The payment ' + code + ' is not for the amount the list showed. Refresh the list and tap the payments again.' };
      }
      return tillSaleRefusal(error, body, status, totalCents);
    }

    /** What the shop said no to, in the till's words. */
    function tillSaleRefusal(error, body, status, totalCents) {
      var reason = body && typeof body.reason === 'string' ? body.reason : '';
      if (error.code === 'offline') {
        return { ok: false, code: 'offline', message: 'Checking an M-Pesa payment needs the internet. Nothing was sold. Try again when this iPad is online, or take Cash.' };
      }
      if (reason === 'not_received') {
        return { ok: false, code: 'not_received', message: 'No M-Pesa payment with this code has reached the shop yet. Check the code, or wait a few seconds after the customer pays and try again.' };
      }
      if (reason === 'amount_differs' && body && whole(body.amount_cents)) {
        var paid = body.amount_cents;
        if (paid < totalCents) {
          return { ok: false, code: 'short', paidCents: paid, totalCents: totalCents, message: 'The customer paid ' + currencyCode() + ' ' + formatCents(paid) + ', which is ' + currencyCode() + ' ' + formatCents(totalCents - paid) + ' less than this sale (' + currencyCode() + ' ' + formatCents(totalCents) + '). Use a payment that covers the whole sale.' };
        }
        return { ok: false, code: 'amount_differs', paidCents: paid, totalCents: totalCents, message: 'The customer paid ' + currencyCode() + ' ' + formatCents(paid) + ' for a sale of ' + currencyCode() + ' ' + formatCents(totalCents) + '.' };
      }
      if (reason === 'amount_unknown') {
        return { ok: false, code: 'amount_unknown', totalCents: totalCents, message: 'The amount in this M-Pesa message could not be read.' };
      }
      if (status === 404 && !reason) {
        return { ok: false, code: 'unavailable', message: 'The shop server cannot check M-Pesa payments yet. Ask the owner to update it.' };
      }
      if ((error.code === 'unauthorized' || error.code === 'forbidden') && !reason) {
        return { ok: false, code: error.code, message: 'This iPad is not allowed to do this. Ask the owner to check Connected devices.' };
      }
      // anything else (a code already used on another sale: 'used') in the shop's own words
      return { ok: false, code: reason || error.code || 'server', message: error.message };
    }

    /** Gives a code back to the shop (best effort: a code that stays held for a sale that does not exist only blocks that code). */
    function releaseTillCode(code, saleId) {
      call('POST', 'payment_inbox_release', { code: code, sale_id: saleId }, function () {});
    }

    /** The payments the shop received in the last [hours] hours that no sale has used yet, newest first: cb(error) or cb(null, list). */
    function unusedTillPayments(hours, cb) {
      tillPayments(hours, function (error, result) {
        if (error) {
          cb(error);
          return;
        }
        var unused = [];
        for (var i = 0; i < result.payments.length; i++) {
          if (result.payments[i].messageReceived && !result.payments[i].used && result.payments[i].archivedAt === null) {
            unused.push(result.payments[i]);
          }
        }
        cb(null, unused, result.phones);
      });
    }

    /**
     * Archives a payment that arrived ([archived] true: it is no longer suggested at checkout, on any till of the shop) or
     * suggests it again (false). It stays in the shop's list of payments received, and its code can still be typed.
     * cb(error) or cb(null, payment).
     */
    function archiveTillPayment(code, archived, cb) {
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      if (!session) {
        cb(problem('input', 'Log in first.'));
        return;
      }
      var clean = mpesaCode(code);
      if (!clean) {
        cb(problem('input', 'That is not an M-Pesa code.'));
        return;
      }
      call('POST', 'payment_inbox_archive', { code: clean, archived: archived !== false }, function (error, body, status) {
        if (error) {
          if (body && body.reason === 'not_found') {
            cb(problem('not_found', 'The shop has no M-Pesa payment with this code.'));
            return;
          }
          cb(tillPhoneFailure(error, body, status));
          return;
        }
        var payment = body && body.payment && typeof body.payment === 'object' ? tillPayment(body.payment) : null;
        if (!payment || payment.code !== clean) {
          cb(problem('server', 'The shop server sent an answer this till cannot read. Try again.'));
          return;
        }
        cb(null, payment);
      });
    }

    /** Saves a built sale on the iPad (outbox, history, stock). Shared by cash/M-Pesa sales and online ones. */
    function commitBuilt(built, onlineInfo, kind) {
      state.nextRev = built.nextRev;
      state.outbox.push({ id: built.receipt.saleId, changes: built.changes, receipt: built.receipt, createdAt: now(), attempts: 0, status: 'pending', error: null, kind: kind || 'sale' });
      state.history.unshift({ receipt: built.receipt, status: 'queued', error: null, payment: onlineInfo ? 'awaiting' : null });
      if (state.history.length > 100) {
        state.history.length = 100;
      }
      adjustStock(built.changes);
      if (onlineInfo) {
        onlineInfo.original = built.changes;
        onlineInfo.receipt = built.receipt;
        state.online.push(onlineInfo);
      }
      save();
    }

    /** Moves the iPad's own stock figures by the stock movements of a batch (a sale takes out, a return puts back). */
    function adjustStock(changes) {
      var map = productMap();
      for (var i = 0; i < changes.length; i++) {
        if (changes[i].table_name === 'stock_movements' && map[changes[i].payload.productId]) {
          map[changes[i].payload.productId].stockQty += changes[i].payload.quantity;
        }
      }
    }

    // ---- support: the apps' Support conversations ------------------------------------------------------------------------------
    // The shop's own support endpoints (the same ones the apps use): every call is signed with this device's key and only ever
    // sees THIS shop's tickets. Photos travel as base64 (the page shrinks them first). Nothing here is kept on the iPad but the
    // count of replies waiting, which the Support button shows.
    var supportWaiting = 0;
    var MAX_SUPPORT_TEXT = 8000;
    var MAX_SUPPORT_PHOTOS = 4;

    function supportTicket(raw) {
      return {
        id: whole(raw.id) ? raw.id : 0,
        subject: typeof raw.subject === 'string' ? raw.subject : '',
        status: raw.status === 'pending' || raw.status === 'closed' ? raw.status : 'open',
        email: typeof raw.customer_email === 'string' ? raw.customer_email : '',
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
        updatedAt: typeof raw.updated_at === 'string' ? raw.updated_at : '',
        lastMessageId: whole(Number(raw.last_support_message_id)) && Number(raw.last_support_message_id) > 0 ? Number(raw.last_support_message_id) : 0
      };
    }

    function supportMessage(raw) {
      var reactions = [];
      var attachments = [];
      var i;
      if (isList(raw.reactions)) {
        for (i = 0; i < raw.reactions.length; i++) {
          if (raw.reactions[i] && typeof raw.reactions[i].emoji === 'string') {
            reactions.push({ sender: raw.reactions[i].sender === 'support' ? 'support' : 'customer', emoji: raw.reactions[i].emoji });
          }
        }
      }
      if (isList(raw.attachments)) {
        for (i = 0; i < raw.attachments.length; i++) {
          if (raw.attachments[i] && whole(raw.attachments[i].id)) {
            attachments.push({ id: raw.attachments[i].id, mime: String(raw.attachments[i].mime_type || '') });
          }
        }
      }
      var quote = raw.reply_to && typeof raw.reply_to === 'object' && whole(raw.reply_to.id)
        ? { id: raw.reply_to.id, sender: raw.reply_to.sender === 'support' ? 'support' : 'customer', snippet: String(raw.reply_to.snippet || '') }
        : null;
      return {
        id: whole(raw.id) ? raw.id : 0,
        sender: raw.sender === 'support' ? 'support' : 'customer',
        body: typeof raw.body === 'string' ? raw.body : '',
        createdAt: typeof raw.created_at === 'string' ? raw.created_at : '',
        replyTo: quote,
        reactions: reactions,
        attachments: attachments
      };
    }

    function supportFailure(error, status, cb, what) {
      if (error.code === 'unauthorized' || error.code === 'forbidden') {
        cb(problem(error.code, 'This iPad is not allowed to use support. Ask the owner to check Connected devices.'));
      } else if (status === 404 && what === 'list') {
        cb(problem('unavailable', 'The shop server cannot do support chat yet. Ask the owner to update it.'));
      } else {
        cb(error);
      }
    }

    function supportSignedIn() {
      return !!(state.device && state.device.apiKey && state.joined);
    }

    /** The shop's tickets, newest activity first: cb(error) or cb(null, [{id, subject, status, email, createdAt, updatedAt}]). */
    function supportList(cb) {
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      call('GET', 'support_list', null, function (error, body, status) {
        if (error) {
          supportFailure(error, status, cb, 'list');
          return;
        }
        if (!body || !isList(body.tickets)) {
          cb(problem('server', 'The shop server sent a support list this till cannot read. Try again later.'));
          return;
        }
        var tickets = [];
        var waiting = 0;
        for (var i = 0; i < body.tickets.length; i++) {
          var ticket = supportTicket(body.tickets[i] || {});
          if (ticket.id > 0) {
            tickets.push(ticket);
            if (ticket.status === 'pending') {
              waiting += 1;
            }
          }
        }
        supportWaiting = waiting;
        cb(null, tickets);
      });
    }

    /** One conversation, oldest message first: cb(error) or cb(null, {ticket, messages}). */
    function supportThread(ticketId, cb) {
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      call('GET', 'support_thread&ticket_id=' + encodeURIComponent(ticketId), null, function (error, body, status) {
        if (error) {
          supportFailure(error, status, cb, 'thread');
          return;
        }
        if (!body || !body.ticket || !isList(body.messages)) {
          cb(problem('server', 'The shop server sent a conversation this till cannot read. Try again later.'));
          return;
        }
        var messages = [];
        for (var i = 0; i < body.messages.length; i++) {
          var message = supportMessage(body.messages[i] || {});
          if (message.id > 0) {
            messages.push(message);
          }
        }
        cb(null, { ticket: supportTicket(body.ticket), messages: messages });
      });
    }

    function photoList(photos) {
      var out = [];
      for (var i = 0; i < photos.length; i++) {
        out.push({ data: photos[i] });
      }
      return out;
    }

    function supportEmailOk(text) {
      return text.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(text);
    }

    /**
     * Opens a ticket. request: {subject, message, email, photos: [base64 text, ...]} -> cb(error) or cb(null, ticketId).
     * The same checks and words as the server's (and the apps').
     */
    function supportOpen(request, cb) {
      var subject = String(request.subject || '').replace(/^\s+|\s+$/g, '');
      var message = String(request.message || '').replace(/^\s+|\s+$/g, '');
      var email = String(request.email || '').replace(/^\s+|\s+$/g, '');
      var photos = request.photos || [];
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      if (subject.length < 3 || subject.length > 160) {
        cb(problem('input', 'Subject must be between 3 and 160 characters.'));
        return;
      }
      if ((message === '' && !photos.length) || message.length > MAX_SUPPORT_TEXT) {
        cb(problem('input', 'Describe the issue in 1 to 8000 characters.'));
        return;
      }
      if (!supportEmailOk(email)) {
        cb(problem('input', 'Enter a valid email address, so we can send you a copy of every reply.'));
        return;
      }
      if (photos.length > MAX_SUPPORT_PHOTOS) {
        cb(problem('input', 'Attach up to 4 photos per message.'));
        return;
      }
      call('POST', 'support_open', { subject: subject, message: message, email: email, attachments: photoList(photos) }, function (error, body, status) {
        if (error) {
          supportFailure(error, status, cb, 'open');
          return;
        }
        if (!body || !whole(body.ticket_id)) {
          cb(problem('server', 'The shop server did not confirm the ticket. Look in your tickets before sending it again.'));
          return;
        }
        cb(null, body.ticket_id);
      });
    }

    /** Sends a message in a ticket (a closed ticket is reopened by it). request: {ticketId, message, photos, replyToId} -> cb(error) or cb(null, messageId). */
    function supportReply(request, cb) {
      var message = String(request.message || '').replace(/^\s+|\s+$/g, '');
      var photos = request.photos || [];
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      if ((message === '' && !photos.length) || message.length > MAX_SUPPORT_TEXT) {
        cb(problem('input', 'Message must be between 1 and 8000 characters.'));
        return;
      }
      if (photos.length > MAX_SUPPORT_PHOTOS) {
        cb(problem('input', 'Attach up to 4 photos per message.'));
        return;
      }
      var body = { ticket_id: request.ticketId, message: message, attachments: photoList(photos) };
      if (request.replyToId) {
        body.reply_to_id = request.replyToId;
      }
      call('POST', 'support_reply', body, function (error, response, status) {
        if (error) {
          supportFailure(error, status, cb, 'reply');
          return;
        }
        cb(null, response && whole(response.message_id) ? response.message_id : 0);
      });
    }

    /** Tells support that the replies up to this one have been read (the shop sees them as read). Quiet: a failure is simply tried again later. */
    function supportMarkRead(ticketId, throughMessageId, cb) {
      call('POST', 'support_mark_read', { ticket_id: ticketId, through_message_id: throughMessageId }, function (error) {
        (cb || function () {})(error || null);
      });
    }

    /** A reaction (one of SUPPORT_REACTIONS) on a message; emoji null or '' takes the shop's reaction off. */
    function supportReact(ticketId, messageId, emoji, cb) {
      call('POST', 'support_react', { ticket_id: ticketId, message_id: messageId, emoji: emoji || '' }, function (error, body, status) {
        if (error) {
          supportFailure(error, status, cb, 'react');
          return;
        }
        cb(null);
      });
    }

    function supportClose(ticketId, cb) {
      call('POST', 'support_close', { ticket_id: ticketId }, function (error, body, status) {
        if (error) {
          supportFailure(error, status, cb, 'close');
          return;
        }
        cb(null);
      });
    }

    /** What the page needs to fetch a photo of a ticket (it is private: the device key goes in the request). */
    function supportPhotoRequest(attachmentId) {
      if (!supportSignedIn() || !whole(attachmentId)) {
        return null;
      }
      return { url: baseUrl + '?action=support_attachment&id=' + encodeURIComponent(attachmentId), headers: { 'Authorization': 'Bearer ' + state.device.apiKey } };
    }

    // ---- "Manual Till/Paybill": the phone that passes the shop's M-Pesa payment messages on -------------------------------------
    // Customers pay the shop's own till or paybill. The phone that gets Safaricom's "payment received" SMS passes each one on to the
    // shop (an iPhone through a Shortcut, an Android phone through the app), and every till can then see what really arrived.
    // Setting a phone up, or removing one, is for an administrator, who types their own password again - and it is the SHOP SERVER
    // that checks it, not this iPad: whoever holds a phone's key could pass on a made-up payment.
    var phoneBusy = false;

    /** Why phones cannot be set up or removed here right now, or null. */
    function tillPhoneBlock() {
      if (!supportSignedIn()) {
        return 'This device has not joined a shop yet.';
      }
      if (!session) {
        return 'Log in first.';
      }
      if (session.roleName !== 'Admin') {
        return 'Only an administrator of the shop can set up or remove a phone.';
      }
      return null;
    }

    function tillPhone(raw) {
      return {
        id: whole(raw.id) ? raw.id : 0,
        label: typeof raw.label === 'string' ? raw.label : '',
        addedBy: typeof raw.added_by === 'string' ? raw.added_by : '',
        addedAt: supportTime(raw.added_at),
        lastMessageAt: supportTime(raw.last_message_at),
        // true once the phone's Shortcut passes on who each SMS came from (messages a person typed are then refused)
        senderCheck: raw.sender_check === true
      };
    }

    function tillPhoneList(list) {
      var phones = [];
      for (var i = 0; i < list.length; i++) {
        var phone = tillPhone(list[i] || {});
        if (phone.id > 0) {
          phones.push(phone);
        }
      }
      return phones;
    }

    /** One M-Pesa code as the shop knows it: its message (if it arrived) and the sale it was used on (if any). */
    function tillPayment(raw) {
      var used = raw.used && typeof raw.used === 'object'
        ? { saleNumber: typeof raw.used.sale_number === 'string' ? raw.used.sale_number : '', amountCents: whole(raw.used.amount_cents) ? raw.used.amount_cents : null, usedAt: supportTime(raw.used['at']) }
        : null;
      return {
        code: typeof raw.code === 'string' ? raw.code : '',
        messageReceived: raw.message_received === true,
        amountCents: whole(raw.amount_cents) ? raw.amount_cents : null,
        payerName: typeof raw.payer_name === 'string' ? raw.payer_name : '',
        payerPhone: typeof raw.payer_phone === 'string' ? raw.payer_phone : '',
        accountRef: typeof raw.account_ref === 'string' ? raw.account_ref : '',
        paidAtText: typeof raw.paid_at_text === 'string' ? raw.paid_at_text : '',
        receivedAt: supportTime(raw.received_at),
        phoneLabel: typeof raw.phone_label === 'string' ? raw.phone_label : '',
        archivedAt: supportTime(raw.archived_at),
        used: used
      };
    }

    /** The shop server's own words are kept when it gives a reason (wrong password, too many phones...); the rest is put plainly. */
    function tillPhoneFailure(error, body, status) {
      var reasoned = !!(body && typeof body.reason === 'string' && body.reason);
      if (status === 404 && !reasoned) {
        return problem('unavailable', 'The shop server cannot do this yet. Ask the owner to update it.');
      }
      if (error.code === 'unauthorized' || (error.code === 'forbidden' && !reasoned)) {
        return problem(error.code, 'This iPad is not allowed to do this. Ask the owner to check Connected devices.');
      }
      return problem(reasoned ? body.reason : error.code, error.message);
    }

    /** The address a phone sends each message to. */
    function tillPhoneAddress() {
      return baseUrl + '?action=payment_inbox_ingest';
    }

    /** The shop's phones: cb(error) or cb(null, {phones: [{id, label, addedBy, addedAt, lastMessageAt}], max}). */
    function tillPhones(cb) {
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      call('GET', 'payment_inbox_sources', null, function (error, body, status) {
        if (error) {
          cb(tillPhoneFailure(error, body, status));
          return;
        }
        if (!body || !isList(body.phones)) {
          cb(problem('server', 'The shop server sent a list of phones this till cannot read. Try again later.'));
          return;
        }
        cb(null, { phones: tillPhoneList(body.phones), max: whole(body.max_phones) && body.max_phones > 0 ? body.max_phones : 5 });
      });
    }

    /**
     * request: {label, password (the administrator's own)} -> cb({ok:false, message, code}) | cb({ok:true, key, phone, address}).
     * The key is given this ONCE: the shop keeps only a fingerprint of it, so it cannot be shown again.
     */
    function addTillPhone(request, cb) {
      var blocked = tillPhoneBlock();
      if (blocked) {
        cb({ ok: false, message: blocked, code: 'input' });
        return;
      }
      if (phoneBusy) {
        cb({ ok: false, message: 'Wait a moment.', code: 'busy' });
        return;
      }
      if (!request || !request.password) {
        cb({ ok: false, message: 'Enter your password.', code: 'input' });
        return;
      }
      phoneBusy = true;
      var who = session;
      call('POST', 'payment_inbox_add_source', { label: String(request.label || ''), user_id: session.id, password: String(request.password) }, function (error, body, status) {
        phoneBusy = false;
        if (error) {
          var failure = tillPhoneFailure(error, body, status);
          cb({ ok: false, message: failure.message, code: failure.code });
          return;
        }
        var phone = body && body.phone && typeof body.phone === 'object' ? tillPhone(body.phone) : null;
        if (!body || typeof body.key !== 'string' || !/^npk_[a-f0-9]{48}$/.test(body.key) || !phone || phone.id <= 0) {
          cb({ ok: false, message: 'The shop server sent a key this till cannot read. Remove the new phone from the list and set it up again.', code: 'server' });
          return;
        }
        if (session !== who) {
          // The key is for the administrator who asked, not for whoever is at the till now.
          cb({ ok: false, message: 'You were logged out before the key arrived. Log in, remove the phone that was just added, and set it up again.', code: 'logged_out' });
          return;
        }
        cb({ ok: true, key: body.key, phone: phone, address: tillPhoneAddress() });
      });
    }

    /** request: {phoneId, password (the administrator's own)} -> cb({ok:false, message, code}) | cb({ok:true, phones}). */
    function removeTillPhone(request, cb) {
      var blocked = tillPhoneBlock();
      if (blocked) {
        cb({ ok: false, message: blocked, code: 'input' });
        return;
      }
      if (phoneBusy) {
        cb({ ok: false, message: 'Wait a moment.', code: 'busy' });
        return;
      }
      if (!request || !whole(request.phoneId) || request.phoneId <= 0) {
        cb({ ok: false, message: 'Choose the phone to remove.', code: 'input' });
        return;
      }
      if (!request.password) {
        cb({ ok: false, message: 'Enter your password.', code: 'input' });
        return;
      }
      phoneBusy = true;
      call('POST', 'payment_inbox_remove_source', { phone_id: request.phoneId, user_id: session.id, password: String(request.password) }, function (error, body, status) {
        phoneBusy = false;
        if (error) {
          var failure = tillPhoneFailure(error, body, status);
          cb({ ok: false, message: failure.message, code: failure.code });
          return;
        }
        cb({ ok: true, phones: body && isList(body.phones) ? tillPhoneList(body.phones) : [] });
      });
    }

    /**
     * What the shop's phones passed on, and which codes its tills used, in the last [hours] hours - newest first.
     * cb(error) or cb(null, {payments: [{code, messageReceived, amountCents, payerName, payerPhone, accountRef, paidAtText, receivedAt, phoneLabel, used}], phones}).
     */
    function tillPayments(hours, cb) {
      if (!supportSignedIn()) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      var span = whole(hours) && hours >= 1 && hours <= 72 ? hours : 24;
      call('GET', 'payment_inbox_list&hours=' + span, null, function (error, body, status) {
        if (error) {
          cb(tillPhoneFailure(error, body, status));
          return;
        }
        if (!body || !isList(body.payments)) {
          cb(problem('server', 'The shop server sent payments this till cannot read. Try again later.'));
          return;
        }
        var payments = [];
        for (var i = 0; i < body.payments.length; i++) {
          var payment = tillPayment(body.payments[i] || {});
          if (payment.code) {
            payments.push(payment);
          }
        }
        cb(null, { payments: payments, phones: whole(body.phones) ? body.phones : 0 });
      });
    }

    // ---- refunds: the apps' Refund screen, for any sale of the shop ------------------------------------------------------------
    // An owner (Admin) or a Manager can refund, and must type their own password again first (as in the apps). The sale is read
    // from the shop (with what earlier refunds already gave back), the refund is saved on this iPad as its own sale with negative
    // amounts - exactly what the app writes - and sent with the sales. Money is never moved by NexaPOS: it is paid back by hand.
    var refunding = false;

    /** Why refunding is not possible right now, or null. */
    function refundBlock() {
      var blocked = sellBlock();
      if (blocked) {
        return blocked;
      }
      if (session.roleName !== 'Admin' && session.roleName !== 'Manager') {
        return 'Only an administrator or a manager can refund.';
      }
      return null;
    }

    /** How many refunds of a sale this iPad holds (waiting or refused): the sale on screen is out of date when that changes. */
    function refundsHere(saleId) {
      var count = 0;
      for (var i = 0; i < state.outbox.length; i++) {
        if (isRefundEntry(state.outbox[i]) && state.outbox[i].receipt.refundOfSaleId === saleId) {
          count += 1;
        }
      }
      return count;
    }

    function validRefundSource(body) {
      if (!body || typeof body !== 'object' || !body.sale || typeof body.sale !== 'object' || !isList(body.items) || !isList(body.lines) || !body.refunded || typeof body.refunded !== 'object') {
        return false;
      }
      var sale = body.sale;
      if (typeof sale.id !== 'string' || typeof sale.saleNumber !== 'string' || typeof sale.status !== 'string' || typeof sale.paymentMethod !== 'string' ||
          !whole(sale.subtotalCents) || !whole(sale.discountCents) || !whole(sale.totalCents) ||
          (sale.cashReceivedCents !== null && sale.cashReceivedCents !== undefined && !whole(sale.cashReceivedCents))) {
        return false;
      }
      var i;
      for (i = 0; i < body.items.length; i++) {
        var item = body.items[i];
        if (!item || typeof item.id !== 'string' || typeof item.itemName !== 'string' || !whole(item.quantity) || !whole(item.unitPriceCents) || !whole(item.costPriceCents)) {
          return false;
        }
      }
      for (i = 0; i < body.lines.length; i++) {
        if (!body.lines[i] || typeof body.lines[i].itemId !== 'string' || !whole(body.lines[i].refunded)) {
          return false;
        }
      }
      var keys = ['subtotalCents', 'discountCents', 'totalCents', 'cashCents'];
      for (i = 0; i < keys.length; i++) {
        if (!whole(body.refunded[keys[i]])) {
          return false;
        }
      }
      return true;
    }

    /**
     * Reads a sale from the shop with its lines and what is already given back, ready for quoteRefund / refundSale. Whatever this iPad
     * has waiting is sent first, so the shop's picture is complete. cb(error) or cb(null, source).
     */
    function loadSaleForRefund(saleId, cb) {
      var blocked = refundBlock();
      if (blocked) {
        cb(problem('input', blocked));
        return;
      }
      // Whatever waits here is sent first. If it cannot be (no internet, the shop busy) the sale can still be opened, unless the sale
      // itself or a refund of it is among what waits: the shop's picture of it would be incomplete.
      flush(function () {
        for (var i = 0; i < state.outbox.length; i++) {
          var entry = state.outbox[i];
          if (entry.status === 'pending' && ((isRefundEntry(entry) && entry.receipt.refundOfSaleId === saleId) || (entry.id === saleId && !isExpenseEntry(entry)))) {
            cb(problem('waiting', 'This sale (or a refund of it) is still waiting on this iPad to be sent to the shop. Connect to the internet and try again.'));
            return;
          }
        }
        call('GET', 'lite_sale&id=' + encodeURIComponent(saleId), null, function (error, body, status) {
          if (error) {
            if (error.code === 'unauthorized' || error.code === 'forbidden') {
              cb(problem(error.code, 'This iPad is not allowed to refund. Ask the owner to check Connected devices.'));
            } else if (status === 404 && body && body.message === 'The shop has no such sale.') {
              cb(problem('missing', 'The shop has no record of that sale, so it cannot be refunded.'));
            } else if (status === 404) {
              cb(problem('unavailable', 'The shop server cannot do refunds yet. Ask the owner to update it.'));
            } else {
              cb(error);
            }
            return;
          }
          if (!validRefundSource(body)) {
            cb(problem('server', 'The shop server sent a sale this till cannot read. Try again, or ask the owner to update the server.'));
            return;
          }
          cb(null, {
            sale: body.sale,
            cashierName: typeof body.cashierName === 'string' ? body.cashierName : '',
            items: body.items,
            lines: body.lines,
            refundCount: whole(body.refundCount) ? body.refundCount : 0,
            refunded: body.refunded,
            heldHere: refundsHere(saleId)
          });
        });
      });
    }

    /**
     * request: {source (from loadSaleForRefund), choices: [{itemId, quantity, restock}], reason, password (the person's own)}
     * -> cb({ok:true, receipt}) | cb({ok:false, message}). The refund is checked completely BEFORE the password is tried, then saved on
     * this iPad before anything is sent; call flush() afterwards.
     */
    function refundSale(request, cb) {
      var blocked = refundBlock();
      if (blocked) {
        cb({ ok: false, message: blocked });
        return;
      }
      if (refunding) {
        cb({ ok: false, message: 'A refund is being recorded. Wait a moment.' });
        return;
      }
      var source = request.source;
      if (!source || !source.sale || refundsHere(source.sale.id) !== source.heldHere) {
        cb({ ok: false, message: 'This sale has changed since it was opened. Open it again.' });
        return;
      }
      function attempt(rev) {
        return options.sale.buildRefund({
          source: source, choices: request.choices || [], reason: request.reason, products: productMap(),
          userId: session.id, deviceId: state.device.id, now: now, nextRev: rev, randomHex: random
        });
      }
      var first = attempt(state.nextRev);
      if (!first.ok) {
        cb(first);
        return;
      }
      if (!request.password) {
        cb({ ok: false, message: 'Enter your password.' });
        return;
      }
      var people = state.catalog.users;
      var me = null;
      for (var i = 0; i < people.length; i++) {
        if (people[i].id === session.id) {
          me = people[i];
        }
      }
      if (!me || me.status !== 'active' || (ROLE_NAMES[me.roleId] !== 'Admin' && ROLE_NAMES[me.roleId] !== 'Manager')) {
        cb({ ok: false, message: 'Only an administrator or a manager can refund.' });
        return;
      }
      if (state.lockedUntil > now()) {
        cb({ ok: false, message: 'Too many wrong passwords. Try again in ' + Math.ceil((state.lockedUntil - now()) / 1000) + ' seconds.' });
        return;
      }
      refunding = true;
      var who = session;
      options.bcrypt.compare(String(request.password), me.passwordHash, function (error, matches) {
        refunding = false;
        if (error || !matches) {
          failedAttempt(function (failure) { cb({ ok: false, message: failure.message }); }, 'That password is not right.');
          return;
        }
        state.failedLogins = 0;
        state.lockedUntil = 0;
        if (session !== who || refundBlock() || refundsHere(source.sale.id) !== source.heldHere) {
          save();
          cb({ ok: false, message: session !== who ? 'You were logged out. Log in and try again.' : (refundBlock() || 'This sale has changed since it was opened. Open it again.') });
          return;
        }
        var built = attempt(state.nextRev);
        if (!built.ok) {
          save();
          cb(built);
          return;
        }
        built.receipt.cashierName = session.name;
        commitBuilt(built, null, 'refund');
        cb({ ok: true, receipt: built.receipt });
      });
    }

    // ---- online (Paystack) payments -----------------------------------------------------------------------
    function currencyCode() {
      var business = state.catalog ? state.catalog.business : null;
      return business && business.currency ? String(business.currency).toUpperCase() : 'KES';
    }

    // ---- today's totals on this iPad ----------------------------------------------------------------------------
    var HISTORY_LIMIT = 100;

    /**
     * What this iPad sold today (since midnight, the iPad's own clock), from the sales it remembers: finished sales only -
     * an online payment still waiting, a cancelled one, and sales the shop refused or the owner removed are left out.
     * complete is false when the iPad may already have forgotten some of today's sales (it keeps the latest 100).
     */
    function todaySummary() {
      var start = new Date(now());
      start.setHours(0, 0, 0, 0);
      var from = start.getTime();
      var out = { sales: 0, items: 0, totalCents: 0, cashCents: 0, mpesaCents: 0, onlineCents: 0, refunds: 0, refundCents: 0, complete: true };
      for (var i = 0; i < state.history.length; i++) {
        var entry = state.history[i];
        var receipt = entry.receipt;
        if (receipt.createdAt < from) {
          continue;
        }
        if ((entry.status !== 'queued' && entry.status !== 'sent') || entry.payment === 'awaiting' || entry.payment === 'cancelled') {
          continue;
        }
        if (receipt.isRefund) {
          // money that went back to the customers: it is no sale, but it leaves the till (cash first, as for a split sale)
          out.refunds += 1;
          out.refundCents += receipt.totalCents;
          out.totalCents -= receipt.totalCents;
          if (receipt.paymentMethod === 'cash') {
            out.cashCents -= receipt.totalCents;
          } else if (receipt.paymentMethod === 'paystack') {
            out.cashCents -= receipt.cashBackCents || 0;
            out.onlineCents -= receipt.totalCents - (receipt.cashBackCents || 0);
          } else {
            out.mpesaCents -= receipt.totalCents;
          }
          continue;
        }
        out.sales += 1;
        out.totalCents += receipt.totalCents;
        for (var j = 0; j < receipt.lines.length; j++) {
          out.items += receipt.lines[j].quantity;
        }
        if (receipt.paymentMethod === 'cash') {
          out.cashCents += receipt.totalCents;
        } else if (receipt.paymentMethod === 'paystack') {
          out.onlineCents += receipt.totalCents;
        } else {
          out.mpesaCents += receipt.totalCents;
        }
      }
      var oldest = state.history.length > 0 ? state.history[state.history.length - 1].receipt.createdAt : 0;
      out.complete = state.history.length < HISTORY_LIMIT || oldest < from;
      return out;
    }

    // ---- the shop's reports --------------------------------------------------------------------------------------
    function whole(value) {
      return typeof value === 'number' && isFinite(value) && Math.floor(value) === value;
    }

    function isList(value) {
      return Object.prototype.toString.call(value) === '[object Array]';
    }

    /**
     * The shop's Reports for a period from reportRange - added up by the shop server across EVERY device, like the apps'
     * Reports screen. cb(error) or cb(null, report): the money in cents, the list of sales and of expenses, and
     * waitingHere = how many sales on THIS iPad have not reached the shop yet (they are not in the figures).
     */
    function loadReport(range, cb, withRecords) {
      if (!state.device || !state.device.apiKey || !state.joined) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      if (!range || !range.ok) {
        cb(problem('input', range && range.message ? range.message : 'Choose the period first.'));
        return;
      }
      var query = 'lite_report&from_utc=' + encodeURIComponent(range.fromUtc) + '&to_utc=' + encodeURIComponent(range.toUtc) +
        '&from_date=' + encodeURIComponent(range.fromDate) + '&to_date=' + encodeURIComponent(range.toDate) + (withRecords ? '&records=1' : '');
      call('GET', query, null, function (error, body, status) {
        if (error) {
          if (error.code === 'unauthorized' || error.code === 'forbidden') {
            cb(problem(error.code, 'This iPad is not allowed to see the shop reports. Ask the owner to check Connected devices.'));
          } else if (status === 404) {
            cb(problem('unavailable', 'The shop server cannot give reports yet. Ask the owner to update it.'));
          } else {
            cb(error);
          }
          return;
        }
        var report = body && body.report;
        var keys = ['salesTotalCents', 'transactionCount', 'cashReceivedCents', 'mpesaCents', 'expensesTotalCents', 'grossProfitCents', 'netProfitCents', 'grandTotalCents'];
        var ok = !!report && typeof report === 'object' && isList(report.sales) && isList(report.expenses);
        for (var i = 0; ok && i < keys.length; i++) {
          ok = whole(report[keys[i]]);
        }
        if (!ok) {
          cb(problem('server', 'The shop server sent a report this till cannot read. Try again, or ask the owner to update the server.'));
          return;
        }
        // Refunds: a server that does not know them yet sends none, which reads as "nothing refunded".
        var refunds = isList(report.refunds) ? report.refunds : [];
        var out = {
          range: range, waitingHere: outboxSummary().pending, salesTruncated: !!report.salesTruncated, expensesTruncated: !!report.expensesTruncated,
          sales: report.sales, expenses: report.expenses,
          refunds: refunds, refundsTruncated: !!report.refundsTruncated,
          refundsTotalCents: whole(report.refundsTotalCents) ? report.refundsTotalCents : 0,
          refundCount: whole(report.refundCount) ? report.refundCount : refunds.length
        };
        for (var k = 0; k < keys.length; k++) {
          out[keys[k]] = report[keys[k]];
        }
        cb(null, out);
      });
    }

    // ---- expenses: the apps' Expenses screen, for the whole shop -------------------------------------------------------
    // An owner (Admin) or a Manager can add and delete expenses, as in the apps. They are saved on this iPad first and sent
    // with the sales. The shop's sync only accepts a deletion from the device that entered the expense, so this iPad can only
    // delete the expenses it entered itself (the others are shown, without a Delete button).

    /** Why expenses cannot be used right now, or null. */
    function expenseBlock() {
      var blocked = sellBlock();
      if (blocked) {
        return blocked;
      }
      if (session.roleName !== 'Admin' && session.roleName !== 'Manager') {
        return 'Only an owner (Admin) or a Manager can use Expenses.';
      }
      return null;
    }

    function findExpenseEntry(id) {
      for (var i = 0; i < state.outbox.length; i++) {
        if (state.outbox[i].id === id) {
          return state.outbox[i];
        }
      }
      return null;
    }

    /**
     * request: {title, amountCents, expenseDate (yyyy-mm-dd), note} -> {ok:true, expense} | {ok:false, message}.
     * Saved on this iPad before anything is sent; call flush() afterwards.
     */
    function addExpense(request) {
      var blocked = expenseBlock();
      if (blocked) {
        return { ok: false, message: blocked };
      }
      var built = options.sale.buildExpense({
        title: request.title,
        amountCents: request.amountCents,
        expenseDate: request.expenseDate,
        note: request.note,
        userId: session.id,
        deviceId: state.device.id,
        now: now,
        nextRev: state.nextRev,
        randomHex: random
      });
      if (!built.ok) {
        return built;
      }
      state.nextRev = built.nextRev;
      state.outbox.push({ id: built.expense.id, changes: built.changes, receipt: null, createdAt: now(), attempts: 0, status: 'pending', error: null, kind: 'expense', expense: built.expense, enteredByName: session.name });
      save();
      return { ok: true, expense: built.expense };
    }

    /**
     * Deletes an expense from the list loadExpenses gave: one that is still waiting on this iPad is simply taken back (the shop
     * never saw it); one the shop holds is deleted with the app's own record, if THIS iPad entered it.
     */
    function deleteExpense(id) {
      var blocked = expenseBlock();
      if (blocked) {
        return { ok: false, message: blocked };
      }
      var waiting = findExpenseEntry(id);
      if (waiting && waiting.kind === 'expense') {
        if (flushing) {
          return { ok: false, message: 'The expense is being sent to the shop right now. Try again in a moment.' };
        }
        state.outbox.splice(state.outbox.indexOf(waiting), 1);
        save();
        return { ok: true, taken: true };
      }
      var known = lastExpenses[id];
      if (!known) {
        return { ok: false, message: 'That expense is not in the list any more. Reload the list.' };
      }
      var earlier = findExpenseEntry(id + ':delete');
      if (earlier && earlier.status === 'pending') {
        return { ok: false, message: 'That expense is already being deleted.' };
      }
      if (earlier) {
        state.outbox.splice(state.outbox.indexOf(earlier), 1);
      }
      var built = options.sale.deleteExpense({ original: known, deviceId: state.device.id, now: now, nextRev: state.nextRev });
      if (!built.ok) {
        return built;
      }
      state.nextRev = built.nextRev;
      state.outbox.push({ id: id + ':delete', changes: built.changes, receipt: null, createdAt: now(), attempts: 0, status: 'pending', error: null, kind: 'expense-delete', expense: known });
      save();
      return { ok: true };
    }

    /** Lets go of an expense entry the shop refused (it never reached the books). */
    function discardExpense(entryId) {
      var blocked = expenseBlock();
      if (blocked) {
        return { ok: false, message: blocked };
      }
      var entry = findExpenseEntry(entryId);
      if (!entry || !isExpenseEntry(entry) || entry.status !== 'rejected') {
        return { ok: false, message: 'That expense is not waiting.' };
      }
      state.outbox.splice(state.outbox.indexOf(entry), 1);
      save();
      return { ok: true };
    }

    var lastExpenses = {};

    /**
     * What this iPad has entered for a day and not sent yet, as list rows (the same shape loadExpenses gives). It is how the
     * list can still show them when there is no connection. `seen` (optional) = ids the shop already lists.
     */
    function waitingExpenses(day, seen) {
      var rows = [];
      if (expenseBlock()) {
        return rows;
      }
      for (var i = 0; i < state.outbox.length; i++) {
        var entry = state.outbox[i];
        if (entry.kind !== 'expense' || entry.status !== 'pending' || entry.expense.expenseDate !== day || (seen && seen[entry.id])) {
          continue;
        }
        rows.push({ id: entry.id, title: entry.expense.title, amountCents: entry.expense.amountCents, note: entry.expense.note || '', enteredByName: entry.enteredByName,
          createdAt: entry.expense.createdAt, mine: true, pending: true, deleting: false });
      }
      return rows;
    }

    /**
     * One day's expenses for the whole shop, oldest first (as in the apps), with what this iPad has entered but not sent yet merged in.
     * cb(error) or cb(null, {day, rows, totalCents, truncated, waiting, refused}); a row is {id, title, amountCents, note,
     * enteredByName, createdAt, mine (this iPad may delete it), pending (not sent yet), deleting (a deletion not sent yet)}.
     * A row being deleted stays visible, marked, and is left out of the total.
     */
    function loadExpenses(day, cb) {
      var blocked = expenseBlock();
      if (blocked) {
        cb(problem('input', blocked));
        return;
      }
      loadReport(reportRange('expenses', { date: day }), function (error, report) {
        if (error) {
          cb(error);
          return;
        }
        var deviceId = state.device.id;
        var rows = [];
        var seen = {};
        lastExpenses = {};
        var listedAway = 0;
        var i;
        for (i = 0; i < report.expenses.length; i++) {
          var listed = report.expenses[i];
          var record = listed.record && typeof listed.record === 'object' ? listed.record : null;
          var removing = findExpenseEntry(listed.id + ':delete');
          if (removing && removing.status !== 'pending') {
            removing = null;
          }
          seen[listed.id] = true;
          if (record) {
            lastExpenses[listed.id] = record;
          }
          rows.push({ id: listed.id, title: listed.title, amountCents: listed.amountCents, note: listed.note || '', enteredByName: listed.enteredByName, createdAt: listed.createdAt,
            mine: !!record && record.createdByDeviceId === deviceId && !record.deletedAt, pending: false, deleting: !!removing });
          if (removing) {
            listedAway += listed.amountCents;
          }
        }
        var waitingRows = waitingExpenses(day, seen);
        var addedCents = 0;
        for (i = 0; i < waitingRows.length; i++) {
          rows.push(waitingRows[i]);
          addedCents += waitingRows[i].amountCents;
        }
        var waiting = waitingRows.length;
        var refused = 0;
        for (i = 0; i < state.outbox.length; i++) {
          if (isExpenseEntry(state.outbox[i]) && state.outbox[i].status === 'rejected') {
            refused += 1;
          }
        }
        cb(null, { day: day, rows: rows, totalCents: report.expensesTotalCents - listedAway + addedCents, truncated: report.expensesTruncated, waiting: waiting, refused: refused });
      }, true);
    }

    // ---- the dashboard ------------------------------------------------------------------------------------------
    var DASHBOARD_DAYS = 7;

    /**
     * The two dashboard figures that need no server, from the catalog already on this iPad (the same rule as the apps):
     * Low Stock = every product whose stock is at or below its reorder level; Stock Value = cost price times stock,
     * added up over every product.
     */
    function stockFigures() {
      var lowStock = 0;
      var stockValue = 0;
      var products = state.catalog ? state.catalog.products : [];
      for (var p = 0; p < products.length; p++) {
        if (products[p].stockQty <= products[p].reorderLevel) {
          lowStock += 1;
        }
        stockValue += products[p].costPriceCents * products[p].stockQty;
      }
      return { lowStockCount: lowStock, stockValueCents: stockValue };
    }

    /**
     * What the apps' dashboard shows, for the whole shop: Sales Today and Net Profit Today with their change since yesterday,
     * the last 7 days (sales, expenses, net profit), Low Stock and Stock Value (these two from the catalog already on this
     * iPad). cb(error) or cb(null, {today, yesterday, salesChange, netProfitChange, last7, lowStockCount, stockValueCents,
     * waitingHere}); a figure set is {salesTotalCents, transactionCount, grossProfitCents, expensesTotalCents, netProfitCents}.
     */
    function loadDashboard(cb) {
      if (!state.device || !state.device.apiKey || !state.joined) {
        cb(problem('input', 'This device has not joined a shop yet.'));
        return;
      }
      var periods = dashboardPeriods(now(), DASHBOARD_DAYS);
      var query = 'lite_dashboard&bounds=' + encodeURIComponent(periods.bounds.join(',')) + '&dates=' + encodeURIComponent(periods.dates.join(','));
      call('GET', query, null, function (error, body, status) {
        if (error) {
          if (error.code === 'unauthorized' || error.code === 'forbidden') {
            cb(problem(error.code, 'This iPad is not allowed to see the shop figures. Ask the owner to check Connected devices.'));
          } else if (status === 404) {
            cb(problem('unavailable', 'The shop server cannot give the dashboard yet. Ask the owner to update it.'));
          } else {
            cb(error);
          }
          return;
        }
        var keys = ['salesTotalCents', 'transactionCount', 'grossProfitCents', 'expensesTotalCents', 'netProfitCents'];
        var list = body && body.days;
        var ok = isList(list) && list.length === DASHBOARD_DAYS;
        for (var i = 0; ok && i < list.length; i++) {
          for (var k = 0; ok && k < keys.length; k++) {
            ok = !!list[i] && whole(list[i][keys[k]]);
          }
        }
        if (!ok) {
          cb(problem('server', 'The shop server sent a dashboard this till cannot read. Try again, or ask the owner to update the server.'));
          return;
        }
        var days = [];
        for (var d = 0; d < list.length; d++) {
          var day = { date: periods.days[d] };
          for (var j = 0; j < keys.length; j++) {
            day[keys[j]] = list[d][keys[j]];
          }
          // what went back that day (a server that does not know refunds sends none); salesTotalCents is already net of it
          day.refundsCents = whole(list[d].refundsCents) ? list[d].refundsCents : 0;
          days.push(day);
        }
        var today = days[days.length - 1];
        var yesterday = days[days.length - 2];
        var stock = stockFigures();
        cb(null, {
          today: today, yesterday: yesterday, last7: days,
          salesChange: percentChange(today.salesTotalCents, yesterday.salesTotalCents),
          netProfitChange: percentChange(today.netProfitCents, yesterday.netProfitCents),
          lowStockCount: stock.lowStockCount, stockValueCents: stock.stockValueCents, waitingHere: outboxSummary().pending
        });
      });
    }

    // ---- printing a receipt -------------------------------------------------------------------------------------
    /** A business detail as trimmed text, '' when there is none. */
    function detailText(value) {
      return typeof value === 'string' ? value.replace(/^\s+|\s+$/g, '') : '';
    }

    /**
     * The shop's details for the top and bottom of a receipt (from the shop data the iPad already has), as the apps print
     * them (app 2.1.5): under the name the address, "P.O. Box ...", "Tel: ..." and "Email: ..."; above the thank-you, where
     * a customer can pay ("Paybill: 123456  Acc: 0011", "Buy Goods Till: ...", "Pochi la Biashara: ...").
     */
    function shopInfo() {
      var business = state.catalog && state.catalog.business ? state.catalog.business : {};
      var width = Number(business.paperWidthMm);
      var address = detailText(business.address);
      var poBox = detailText(business.poBox);
      var phone = detailText(business.phone);
      var email = detailText(business.email);
      var headerLines = [];
      if (address) { headerLines.push(address); }
      if (poBox) { headerLines.push(/^(p\.?\s*o\.?\s*)?box\b/i.test(poBox) ? poBox : 'P.O. Box ' + poBox); }
      if (phone) { headerLines.push(/^tel\b/i.test(phone) ? phone : 'Tel: ' + phone); }
      if (email) { headerLines.push('Email: ' + email); }
      var number = detailText(business.receiptPaymentNumber);
      var account = detailText(business.receiptPaymentAccount);
      var payTo = '';
      if (number) {
        if (business.receiptPaymentType === 'paybill') { payTo = 'Paybill: ' + number + (account ? '  Acc: ' + account : ''); }
        if (business.receiptPaymentType === 'buy_goods') { payTo = 'Buy Goods Till: ' + number; }
        if (business.receiptPaymentType === 'pochi') { payTo = 'Pochi la Biashara: ' + number; }
      }
      return {
        name: business.businessName ? String(business.businessName) : 'Shop',
        address: address,
        poBox: poBox,
        phone: phone,
        email: email,
        headerLines: headerLines,
        payTo: payTo,
        footer: business.receiptFooter ? String(business.receiptFooter) : '',
        currency: currencyCode(),
        paperWidthMm: width >= 40 && width <= 120 ? width : 58
      };
    }

    /** "9 Dec 2026 14:44" */
    function receiptDate(createdAt) {
      var d = new Date(createdAt);
      return d.getDate() + ' ' + MONTH_NAMES[d.getMonth()].slice(0, 3) + ' ' + d.getFullYear() + ' ' + two(d.getHours()) + ':' + two(d.getMinutes());
    }

    /** The lines every receipt ends with (app 2.1.6). */
    var RECEIPT_THANKS = 'Thank you for shopping with us!';
    var RECEIPT_SUPPORT = 'For installation send WhatsApp: 0768415017';

    function two(n) {
      return (n < 10 ? '0' : '') + n;
    }

    /**
     * The receipt, as plain data the page only has to draw - the same compact layout as the apps' receipt (app 2.1.6): the
     * shop's name and details (address, P.O. Box, Tel, Email); the receipt number, then the date and cashier on one line;
     * the items; Subtotal and Discount only when there is a discount, then TOTAL; how it was paid with the M-Pesa code on
     * one line; the sale type only for wholesale; where to pay the shop; the thank-you and WhatsApp lines, the shop's own
     * footer, the barcode, and "Powered by NEXAPOS" last. Amounts carry the currency ("KES 150.00"). A reprint says so.
     * Rows with text:true are written "Label: value" (just the value when there is no label); the others have the value
     * at the right edge.
     */
    function receiptSheet(receipt, reprint) {
      var shop = shopInfo();
      function money(cents) {
        return shop.currency + ' ' + formatCents(cents);
      }
      if (receipt.isRefund) {
        return refundSheet(receipt, reprint, shop, money);
      }
      var meta = [
        { label: 'Receipt #', value: receipt.saleNumber },
        { label: '', value: receiptDate(receipt.createdAt) + (receipt.cashierName ? ' | ' + receipt.cashierName : '') }
      ];
      if (receipt.customerName && receipt.customerName !== 'Walk-in customer') {
        meta.push({ label: 'Customer', value: receipt.customerName });
      }
      var lines = [];
      for (var i = 0; i < receipt.lines.length; i++) {
        var line = receipt.lines[i];
        lines.push({ name: line.name, quantity: line.quantity, unit: money(line.unitPriceCents), total: money(line.lineTotalCents) });
      }
      var totals = [];
      if (receipt.discountCents) {
        totals.push({ label: 'Subtotal', value: money(receipt.subtotalCents) });
        totals.push({ label: 'Discount', value: money(receipt.discountCents) });
      }
      totals.push({ label: 'TOTAL', value: money(receipt.totalCents), grand: true });
      var method = receipt.paymentMethod;
      var reference = method === 'mpesa_manual' && receipt.referenceNote ? ' | ' + receipt.referenceNote : '';
      var payment = [{ label: 'Paid', value: (method === 'cash' ? 'Cash' : 'M-Pesa') + reference, text: true }];
      if (method === 'cash' && receipt.cashReceivedCents !== null && receipt.cashReceivedCents !== undefined) {
        payment.push({ label: 'Cash received', value: money(receipt.cashReceivedCents) });
        payment.push({ label: receipt.changeDueCents < 0 ? 'Still owed' : 'Change due', value: money(Math.abs(receipt.changeDueCents)) });
      }
      if (receipt.saleType === 'wholesale') {
        payment.push({ label: 'Sale type', value: 'Wholesale', text: true });
      }
      return {
        widthMm: shop.paperWidthMm,
        shopName: shop.name,
        headerLines: shop.headerLines,
        payTo: shop.payTo,
        poweredBy: 'Powered by NEXAPOS',
        footer: shop.footer,
        thanks: RECEIPT_THANKS,
        support: RECEIPT_SUPPORT,
        barcodeValue: options.barcode ? options.barcode.receiptBarcodeValue(receipt.saleNumber) : '',
        reprint: !!reprint,
        meta: meta,
        lines: lines,
        totals: totals,
        payment: payment
      };
    }

    /**
     * A refund's receipt, laid out like the apps' REFUND receipt: the title, who refunded, which sale and why, what went back, the
     * money given back (and, for a sale paid partly in cash, how much of it was cash), and how it was paid back.
     */
    function refundSheet(receipt, reprint, shop, money) {
      var meta = [
        { label: 'Receipt #', value: receipt.saleNumber },
        { label: '', value: receiptDate(receipt.createdAt) + (receipt.cashierName ? ' | Refunded by ' + receipt.cashierName : '') }
      ];
      if (receipt.customerName && receipt.customerName !== 'Walk-in customer') {
        meta.push({ label: 'Customer', value: receipt.customerName });
      }
      if (receipt.refundOfSaleNumber) {
        meta.push({ label: 'Refund of', value: receipt.refundOfSaleNumber });
      }
      if (receipt.reason) {
        meta.push({ label: 'Reason', value: receipt.reason });
      }
      var lines = [];
      for (var i = 0; i < receipt.lines.length; i++) {
        var line = receipt.lines[i];
        lines.push({ name: line.name, quantity: line.quantity, unit: money(line.unitPriceCents), total: money(line.lineTotalCents) });
      }
      var method = receipt.paymentMethod;
      var payment = [{ label: 'Paid back', value: method === 'cash' ? 'Cash' : 'M-Pesa', text: true }];
      if (method === 'paystack' && receipt.cashBackCents !== null && receipt.cashBackCents !== undefined) {
        payment.push({ label: 'Cash back', value: money(receipt.cashBackCents) });
        payment.push({ label: 'M-Pesa back', value: money(receipt.totalCents - receipt.cashBackCents) });
      }
      var totals = [];
      if (receipt.discountCents) {
        totals.push({ label: 'Subtotal', value: money(receipt.subtotalCents) });
        totals.push({ label: 'Discount', value: money(receipt.discountCents) });
      }
      totals.push({ label: 'TOTAL REFUNDED', value: money(receipt.totalCents), grand: true });
      return {
        title: 'REFUND',
        widthMm: shop.paperWidthMm,
        shopName: shop.name,
        headerLines: shop.headerLines,
        payTo: shop.payTo,
        poweredBy: 'Powered by NEXAPOS',
        footer: shop.footer,
        thanks: RECEIPT_THANKS,
        support: RECEIPT_SUPPORT,
        barcodeValue: options.barcode ? options.barcode.receiptBarcodeValue(receipt.saleNumber) : '',
        reprint: !!reprint,
        meta: meta,
        lines: lines,
        totals: totals,
        payment: payment
      };
    }

    function addNotice(kind, text) {
      state.notices.unshift({ id: random(6), kind: kind, text: text, at: now() });
      if (state.notices.length > 20) {
        state.notices.length = 20;
      }
    }

    /** What an online sale was (items, type, discount), kept with it so a declined prompt can be sent again. */
    function rememberRequest(request) {
      var cart = [];
      for (var i = 0; i < request.cart.length; i++) {
        var line = request.cart[i];
        cart.push({ productId: line.productId, name: line.name, unitPriceCents: line.unitPriceCents, quantity: line.quantity });
      }
      return { cart: cart, saleType: request.saleType, discountCents: request.discountCents || 0, customerName: request.customerName || '' };
    }

    /**
     * Starts an online payment, in the app's order: Paystack is asked FIRST (it needs the internet), and only when it
     * has accepted the payment is the sale recorded as pending (stock reserved). Nothing is recorded if Paystack
     * does not accept it. cb(error) or cb(null, {receipt, authorizationUrl, reference}).
     *
     * Two ways to collect: Paystack's payment page (a link/QR the customer opens), or - when request.mpesaPhone is
     * given - an M-Pesa PIN prompt sent straight to that phone by the shop's server, with no page at all (the way
     * that works on an old iPad whose browser cannot open Paystack's page). Either way the sale is pending until the
     * payment is confirmed, and the rest of the flow (check, settle, cancel) is the same.
     */
    function startOnline(request, cb) {
      var blocked = sellBlock();
      if (blocked) {
        cb(problem('blocked', blocked));
        return;
      }
      var saleNumber = options.sale.newSaleNumber(state.device.id, now(), random);
      var cashierId = session.id; // the cashier may log out (idle) while Paystack answers; the sale is still theirs
      var cashierName = session.name;
      function buildNow() {
        var result = options.sale.build({
          cart: request.cart, products: productMap(), saleType: request.saleType, paymentMethod: 'paystack',
          discountCents: request.discountCents, customerName: request.customerName, customerPhone: request.customerPhone,
          userId: cashierId, deviceId: state.device.id, now: now, nextRev: state.nextRev, randomHex: random, saleNumber: saleNumber
        });
        if (result.ok) { result.receipt.cashierName = cashierName; }
        return result;
      }
      var built = buildNow();
      if (!built.ok) {
        cb(problem('input', built.message));
        return;
      }
      var startedAtRev = state.nextRev;
      var prompt = String(request.mpesaPhone || '').replace(/^\s+|\s+$/g, '');
      var body;
      if (prompt) {
        body = { amount: built.receipt.totalCents, currency: currencyCode(), reference: saleNumber, phone: prompt };
      } else {
        body = { email: 'till@nexapos.cc', amount: built.receipt.totalCents, currency: currencyCode(), reference: saleNumber, return_to: 'lite' };
        var phone = String(request.customerPhone || '').replace(/[^0-9+]/g, '');
        if (phone) {
          body.customer_phone = phone;
        }
      }
      call('POST', prompt ? 'charge_mobile_money' : 'initialize_transaction', body, function (error, response) {
        if (error) {
          cb(error.code === 'offline'
            ? problem('offline', 'Paying online needs the internet. Check the connection, or take cash instead.')
            : error);
          return;
        }
        var data = response && response.data ? response.data : null;
        if (prompt) {
          var asked = data ? String(data.status || '') : '';
          if (!response || response.status !== true || (asked !== 'pay_offline' && asked !== 'pending' && asked !== 'success')) {
            cb(problem('server', 'The M-Pesa prompt could not be sent. Nothing was charged. Check the number and try again.'));
            return;
          }
        } else if (!response || response.status !== true || !data || !data.authorization_url) {
          cb(problem('server', 'The payment service did not give a payment page. Nothing was charged. Try again.'));
          return;
        }
        // Something else may have used revision numbers while Paystack was answering: build again on the current ones.
        if (state.nextRev !== startedAtRev) {
          built = buildNow();
          if (!built.ok) {
            cb(problem('input', built.message));
            return;
          }
        }
        var link = prompt ? '' : String(data.authorization_url);
        commitBuilt(built, {
          saleId: built.receipt.saleId, saleNumber: saleNumber, amountCents: built.receipt.totalCents, currency: body.currency,
          authorizationUrl: link, viaPrompt: !!prompt, phone: prompt, ended: false, createdAt: now(),
          request: rememberRequest(request)
        });
        cb(null, { receipt: built.receipt, authorizationUrl: link, reference: saleNumber, viaPrompt: !!prompt });
      });
    }

    function findOnline(saleId) {
      for (var i = 0; i < state.online.length; i++) {
        if (state.online[i].saleId === saleId) {
          return state.online[i];
        }
      }
      return null;
    }

    /** Turns a waiting online sale into its settling batch (paid or cancelled), queued behind the sale itself. */
    function settleOnline(item, outcome) {
      if (state.online.indexOf(item) < 0) {
        return { ok: false, message: 'That payment was already settled.' };
      }
      var settled = options.sale.settle({ original: item.original, outcome: outcome, deviceId: state.device.id, now: now, nextRev: state.nextRev, randomHex: random });
      if (!settled.ok) {
        return settled;
      }
      state.nextRev = settled.nextRev;
      state.outbox.push({ id: item.saleId + ':' + outcome, changes: settled.changes, receipt: item.receipt, createdAt: now(), attempts: 0, status: 'pending', error: null, kind: 'settle-' + outcome });
      adjustStock(settled.changes.filter(function (c) { return c.table_name === 'stock_movements'; }));
      var shown = historyEntry(item.saleId);
      if (shown) {
        shown.payment = outcome;
      }
      state.online.splice(state.online.indexOf(item), 1);
      addNotice(outcome === 'paid' ? 'ok' : 'warn', outcome === 'paid'
        ? 'Payment received for sale ' + item.saleNumber + ' (' + currencyCode() + ' ' + formatCents(item.amountCents) + ').'
        : 'Sale ' + item.saleNumber + ' was cancelled and its stock put back.');
      save();
      return { ok: true };
    }

    /** Asks the server what Paystack says about one reference. cb(error) or cb(null, {paid, status}). */
    function verifyOne(item, cb) {
      call('GET', 'verify_transaction&reference=' + encodeURIComponent(item.saleNumber), null, function (error, response) {
        if (error) {
          cb(error.code === 'offline' ? error : problem(error.code, 'Could not check the payment yet.'));
          return;
        }
        var data = response && response.data ? response.data : {};
        var amountOk = Number(data.amount) === item.amountCents;
        var currencyOk = String(data.currency || '').toUpperCase() === item.currency;
        cb(null, { paid: response.status === true && String(data.status || '').toLowerCase() === 'success' && amountOk && currencyOk, status: String(data.status || ''), mismatch: String(data.status || '').toLowerCase() === 'success' && !(amountOk && currencyOk) });
      });
    }

    var checking = false;

    /**
     * Checks every online payment still waiting; a confirmed one is settled as paid. Not paid yet is NOT a failure:
     * the customer may still pay, so only the cashier cancelling ends a payment. cb(error|null, {paid, waiting}).
     */
    function checkOnline(cb) {
      cb = cb || function () {};
      if (checking) {
        cb(null, { paid: 0, waiting: state.online.length, busy: true });
        return;
      }
      var items = state.online.slice(0);
      var paid = 0;
      var stoppedBy = null;
      checking = true;
      (function next(index) {
        if (index >= items.length) {
          checking = false;
          cb(stoppedBy, { paid: paid, waiting: state.online.length });
          return;
        }
        verifyOne(items[index], function (error, result) {
          if (error) {
            stoppedBy = error;
            next(index + 1);
            return;
          }
          if (items[index].viaPrompt && /^(failed|abandoned|reversed|cancelled)$/.test(String(result.status || '').toLowerCase()) && !items[index].ended) {
            // The customer cancelled the prompt on their phone or it ran out (about 3 minutes): it will not be paid.
            // The sale still waits for the cashier to cancel it (which puts the stock back); this only says so.
            items[index].ended = true;
            save();
          }
          if (result.mismatch) {
            if (!items[index].mismatchNoticed) {
              // Said once per payment, not on every check.
              items[index].mismatchNoticed = true;
              addNotice('bad', 'Paystack reports a payment for sale ' + items[index].saleNumber + ' that does not match the amount. Tell the owner. The sale was NOT completed.');
              save();
            }
          } else if (result.paid && findOnline(items[index].saleId)) {
            if (settleOnline(items[index], 'paid').ok) {
              paid += 1;
            }
          }
          next(index + 1);
        });
      }(0));
    }

    /**
     * The cashier gives up on a waiting online payment. One last check first, so a payment that has just arrived is
     * never cancelled; with no internet it is refused (nothing can be checked), and the sale simply keeps waiting.
     */
    function cancelOnline(saleId, cb) {
      var item = findOnline(saleId);
      if (!item) {
        cb(problem('input', 'That payment is not waiting.'));
        return;
      }
      verifyOne(item, function (error, result) {
        if (error) {
          cb(problem(error.code, 'Cannot cancel until the payment can be checked. Check the internet connection, then try again.'));
          return;
        }
        if (!findOnline(saleId)) {
          // A check running at the same time has already settled it; there is nothing left to cancel.
          cb(problem('input', 'That payment was already settled.'));
          return;
        }
        if (result.paid) {
          settleOnline(item, 'paid');
          cb(null, { outcome: 'paid' });
          return;
        }
        if (result.mismatch) {
          cb(problem('input', 'Paystack shows a payment for this sale that does not match its amount, so it cannot be cancelled here. Tell the owner.'));
          return;
        }
        var cancelled = settleOnline(item, 'cancelled');
        if (!cancelled.ok) {
          cb(problem('input', cancelled.message));
          return;
        }
        cb(null, { outcome: 'cancelled' });
      });
    }

    /**
     * The customer did not approve an M-Pesa prompt (it was declined or ran out): send it again in one step.
     * Paystack wants a fresh reference for a fresh prompt, so the declined sale is cancelled (after the usual last
     * check - if the customer HAS paid in the meantime that is what happens, and no second prompt is sent) and the
     * same items are rung up again with a new prompt to [phone] (a corrected number is fine).
     * cb(error) | cb(null, {outcome:'paid', saleId}) | cb(null, {outcome:'started', started}) |
     * cb(null, {outcome:'restart-failed', message, request}) - the old sale is cancelled but the new prompt could
     * not be sent; request lets the screen put the cart back so nothing has to be typed again.
     */
    function retryPrompt(saleId, phone, cb) {
      var item = findOnline(saleId);
      if (!item || !item.viaPrompt) {
        cb(problem('input', 'That is not an M-Pesa prompt that is waiting.'));
        return;
      }
      if (!item.ended) {
        cb(problem('input', 'The customer can still approve the first prompt. Wait for it to end, or cancel it.'));
        return;
      }
      if (!item.request) {
        cb(problem('input', 'This sale cannot be repeated automatically. Cancel it and ring the sale up again.'));
        return;
      }
      var request = item.request;
      cancelOnline(saleId, function (error, outcome) {
        if (error) {
          cb(error);
          return;
        }
        if (outcome.outcome === 'paid') {
          cb(null, { outcome: 'paid', saleId: saleId });
          return;
        }
        startOnline({
          cart: request.cart, saleType: request.saleType, discountCents: request.discountCents,
          customerName: request.customerName, customerPhone: phone, mpesaPhone: phone
        }, function (startError, started) {
          if (startError) {
            cb(null, { outcome: 'restart-failed', message: startError.message, request: request });
            return;
          }
          cb(null, { outcome: 'started', started: started });
        });
      });
    }

    // ---- held sales: a sale set aside to serve someone else first ------------------------------------------------
    // Like the app's: kept only on this iPad (never sent to the shop), takes no stock and records no payment. It is a
    // saved cart - exactly what the screen had (items, sale type, discount, payment choice, number, cash typed) - so it
    // survives a reload and a log out, and is shown to whoever logs in next.
    var MAX_HELD = 50;

    /** The screen's cart, checked and trimmed to just what is kept; null when there is nothing sensible to hold. */
    function cleanDraft(draft) {
      if (!draft || typeof draft !== 'object' || !draft.cart || typeof draft.cart.length !== 'number' || draft.cart.length < 1 || draft.cart.length > 200) {
        return null;
      }
      var cart = [];
      for (var i = 0; i < draft.cart.length; i++) {
        var line = draft.cart[i];
        var qty = line ? Number(line.qty) : NaN;
        if (!line || typeof line.name !== 'string' || line.name === '' || !(qty >= 1) || qty > 100000 || Math.floor(qty) !== qty) {
          return null;
        }
        var productId = line.productId === null || line.productId === undefined ? null : String(line.productId);
        var kept = { productId: productId, name: line.name.slice(0, 200), qty: qty };
        if (productId === null) {
          var price = Number(line.priceCents);
          if (!(price >= 1) || Math.floor(price) !== price) {
            return null;
          }
          kept.priceCents = price;
        }
        cart.push(kept);
      }
      return {
        cart: cart,
        saleType: draft.saleType === 'wholesale' ? 'wholesale' : 'retail',
        discount: String(draft.discount || '').slice(0, 20),
        payment: draft.payment === 'paystack' || draft.payment === 'till' ? draft.payment : 'cash',
        phone: String(draft.phone || '').slice(0, 30),
        cashReceived: String(draft.cashReceived || '').slice(0, 20)
      };
    }

    function heldLabelUsed(label) {
      for (var i = 0; i < state.held.length; i++) {
        if (state.held[i].label === label) {
          return true;
        }
      }
      return false;
    }

    /** Sets the screen's cart aside. label is optional ("Held sale 1", 2, 3... when empty). {ok, held} | {ok:false, message}. */
    function holdSale(label, draft) {
      if (!session) {
        return { ok: false, message: 'Log in first.' };
      }
      var clean = cleanDraft(draft);
      if (!clean) {
        return { ok: false, message: 'There is nothing to hold.' };
      }
      if (state.held.length >= MAX_HELD) {
        return { ok: false, message: 'Too many held sales. Finish or throw away some first.' };
      }
      var text = String(label || '').replace(/^\s+|\s+$/g, '').slice(0, 60);
      if (!text) {
        var n = 1;
        while (heldLabelUsed('Held sale ' + n)) {
          n += 1;
        }
        text = 'Held sale ' + n;
      }
      var held = { id: random(8), label: text, heldAt: now(), heldBy: session.name, draft: clean };
      state.held.unshift(held);
      save();
      return { ok: true, held: held };
    }

    function heldList() {
      return state.held.slice(0);
    }

    /** Takes a held sale back (it leaves the list): {ok, held} | {ok:false}. */
    function resumeHeld(id) {
      for (var i = 0; i < state.held.length; i++) {
        if (state.held[i].id === id) {
          var held = state.held.splice(i, 1)[0];
          save();
          return { ok: true, held: held };
        }
      }
      return { ok: false, message: 'That held sale is not there any more.' };
    }

    function discardHeld(id) {
      for (var i = 0; i < state.held.length; i++) {
        if (state.held[i].id === id) {
          state.held.splice(i, 1);
          save();
          return { ok: true };
        }
      }
      return { ok: false, message: 'That held sale is not there any more.' };
    }

    function onlineList() {
      var out = [];
      for (var i = 0; i < state.online.length; i++) {
        out.push({ saleId: state.online[i].saleId, saleNumber: state.online[i].saleNumber, amountCents: state.online[i].amountCents, createdAt: state.online[i].createdAt, authorizationUrl: state.online[i].authorizationUrl, viaPrompt: !!state.online[i].viaPrompt, phone: state.online[i].phone || '', ended: !!state.online[i].ended, canRetry: !!(state.online[i].viaPrompt && state.online[i].ended && state.online[i].request) });
      }
      return out;
    }

    function dismissNotice(id) {
      for (var i = 0; i < state.notices.length; i++) {
        if (state.notices[i].id === id) {
          state.notices.splice(i, 1);
          save();
          return;
        }
      }
    }

    var flushing = false;
    var flushWaiting = [];

    /** A settle refused only because the sale is already in the very state it was settling to. */
    function alreadySettled(entry, message) {
      return (entry.kind === 'settle-paid' && String(message).indexOf("'paid' to 'paid'") >= 0)
        || (entry.kind === 'settle-cancelled' && String(message).indexOf("'cancelled' to 'cancelled'") >= 0)
        // an expense somebody already deleted (the very outcome wanted)
        || (entry.kind === 'expense-delete' && String(message).indexOf('is already deleted') >= 0);
    }

    function firstPending() {
      for (var i = 0; i < state.outbox.length; i++) {
        if (state.outbox[i].status === 'pending') {
          return state.outbox[i];
        }
      }
      return null;
    }

    function isExpenseEntry(entry) {
      return entry.kind === 'expense' || entry.kind === 'expense-delete';
    }

    function isRefundEntry(entry) {
      return entry.kind === 'refund';
    }

    /** pending / rejected are SALES (and their settlements); pendingExpenses / rejectedExpenses are the expenses entered on this iPad; pendingRefunds / rejectedRefunds its refunds. */
    function outboxSummary() {
      var pending = 0;
      var pendingExpenses = 0;
      var pendingRefunds = 0;
      var rejected = [];
      var rejectedExpenses = [];
      var rejectedRefunds = [];
      for (var i = 0; i < state.outbox.length; i++) {
        var entry = state.outbox[i];
        if (isExpenseEntry(entry)) {
          if (entry.status === 'pending') {
            pendingExpenses += 1;
          } else if (entry.status === 'rejected') {
            rejectedExpenses.push({ id: entry.id, title: entry.expense.title, amountCents: entry.expense.amountCents, deleting: entry.kind === 'expense-delete', message: entry.error, createdAt: entry.createdAt });
          }
        } else if (isRefundEntry(entry)) {
          if (entry.status === 'pending') {
            pendingRefunds += 1;
          } else if (entry.status === 'rejected') {
            rejectedRefunds.push({ id: entry.id, saleNumber: entry.receipt.saleNumber, refundOfSaleNumber: entry.receipt.refundOfSaleNumber, totalCents: entry.receipt.totalCents, message: entry.error, createdAt: entry.createdAt });
          }
        } else if (entry.status === 'pending') {
          pending += 1;
        } else if (entry.status === 'rejected') {
          rejected.push({ id: entry.id, saleNumber: entry.receipt.saleNumber, totalCents: entry.receipt.totalCents, message: entry.error, createdAt: entry.createdAt });
        }
      }
      return { pending: pending, rejected: rejected, pendingExpenses: pendingExpenses, rejectedExpenses: rejectedExpenses, pendingRefunds: pendingRefunds, rejectedRefunds: rejectedRefunds };
    }

    /**
     * Sends every waiting sale, oldest first. A sale the shop already holds is harmless to send again (the
     * server recognises it), so a lost reply cannot double-record anything. No internet or a server hiccup:
     * the sale stays and is tried again later. The server refusing it (422): it stays on the iPad as "not
     * recorded" - never deleted - and the next sale is still sent.
     */
    function flush(cb) {
      cb = cb || function () {};
      if (flushing) {
        flushWaiting.push(cb);
        return;
      }
      flushing = true;
      var sent = 0;
      var refused = 0;
      var stoppedBy = null;
      next();

      function finish() {
        flushing = false;
        var result = outboxSummary();
        result.sent = sent;
        result.refused = refused;
        var waiting = flushWaiting;
        flushWaiting = [];
        cb(stoppedBy && !sent ? stoppedBy : null, result);
        for (var w = 0; w < waiting.length; w++) {
          waiting[w](null, result);
        }
      }

      function next() {
        var entry = firstPending();
        if (!entry) {
          finish();
          return;
        }
        entry.attempts += 1;
        call('POST', 'push_changes', { changes: entry.changes }, function (error, body, status) {
          if (!error) {
            sent += 1;
            var index = state.outbox.indexOf(entry);
            if (index >= 0) {
              state.outbox.splice(index, 1);
            }
            var done = entry.receipt ? historyEntry(entry.receipt.saleId) : null;
            if (done) {
              done.status = 'sent';
            }
            save();
            next();
            return;
          }
          if (error.code === 'unauthorized' || error.code === 'forbidden') {
            state.revoked = true;
            stoppedBy = error;
            save();
            finish();
            return;
          }
          if (error.code === 'offline' || status >= 500 || status === 429 || status === 408) {
            stoppedBy = error;
            save();
            finish();
            return;
          }
          if (alreadySettled(entry, error.message)) {
            // Another device already recorded this very outcome: nothing is missing from the books.
            sent += 1;
            state.outbox.splice(state.outbox.indexOf(entry), 1);
            save();
            next();
            return;
          }
          entry.status = 'rejected';
          entry.error = error.message;
          refused += 1;
          var shown = entry.receipt ? historyEntry(entry.receipt.saleId) : null;
          if (shown) {
            shown.status = 'rejected';
            shown.error = error.message;
          }
          save();
          next();
        });
      }
    }

    /** Send what is waiting, then bring the catalog (and so the stock) up to date. */
    function sync(cb) {
      flush(function (flushError, flushed) {
        if (flushError && flushError.code === 'offline') {
          cb(flushError, flushed);
          return;
        }
        refresh(function (refreshError, status) {
          cb(refreshError || null, flushed, status);
        });
      });
    }

    /** Only the owner may let go of a sale the server refused: it is a real sale that is not in the books. */
    function discardRejected(saleId) {
      if (!session || session.roleName !== 'Admin') {
        return { ok: false, message: 'Only an owner (Admin) can remove a sale that was not recorded.' };
      }
      for (var i = 0; i < state.outbox.length; i++) {
        if (state.outbox[i].id === saleId && state.outbox[i].status === 'rejected') {
          state.outbox.splice(i, 1);
          var shown = historyEntry(saleId);
          if (shown) {
            shown.status = 'discarded';
          }
          save();
          return { ok: true };
        }
      }
      return { ok: false, message: 'That sale is not waiting.' };
    }

    function getStatus() {
      var catalog = state.catalog;
      return {
        hasDevice: !!state.device,
        joined: !!state.joined,
        revoked: !!state.revoked,
        hasCatalog: !!catalog,
        shopName: catalog && catalog.business ? catalog.business.businessName : '',
        currency: catalog && catalog.business ? catalog.business.currency : 'KES',
        fetchedAt: state.fetchedAt,
        serverOffsetMs: state.serverOffset || 0,
        productCount: catalog ? catalog.products.length : 0,
        license: licenseStatus(),
        storageOk: storageOk,
        deviceLabel: state.device ? state.device.label : '',
        deviceId: state.device ? state.device.id : '',
        pendingSales: outboxSummary().pending,
        pendingExpenses: outboxSummary().pendingExpenses,
        rejectedExpenses: outboxSummary().rejectedExpenses.length,
        pendingRefunds: outboxSummary().pendingRefunds,
        rejectedRefunds: outboxSummary().rejectedRefunds.length,
        onlineWaiting: state.online.length,
        heldSales: state.held.length,
        rejectedSales: outboxSummary().rejected.length,
        sellBlockedReason: sellBlock()
      };
    }

    function forget() {
      session = null;
      state = blank();
      memoryOnly = null;
      try {
        if (storage) {
          storage.removeItem(STORE_KEY);
        }
      } catch (e) {
        storageOk = false;
      }
    }

    return {
      join: join,
      refresh: refresh,
      login: login,
      logout: logout,
      quickSignInStatus: quickSignInStatus,
      setUpQuickSignIn: setUpQuickSignIn,
      turnOffQuickSignIn: turnOffQuickSignIn,
      quickLogin: quickLogin,
      restoreSession: restoreSession,
      currentUser: function () { return session; },
      searchProducts: searchProducts,
      categoryName: categoryName,
      categories: function () { return state.catalog ? state.catalog.categories : []; },
      getStatus: getStatus,
      forget: forget,
      sell: sell,
      licenseDetails: licenseDetails,
      supportList: supportList,
      supportThread: supportThread,
      supportOpen: supportOpen,
      supportReply: supportReply,
      supportMarkRead: supportMarkRead,
      supportReact: supportReact,
      supportClose: supportClose,
      supportPhotoRequest: supportPhotoRequest,
      supportRepliesWaiting: function () { return supportWaiting; },
      tillPhoneBlock: tillPhoneBlock,
      tillPhoneAddress: tillPhoneAddress,
      tillPhones: tillPhones,
      addTillPhone: addTillPhone,
      removeTillPhone: removeTillPhone,
      tillPayments: tillPayments,
      sellTill: sellTill,
      unusedTillPayments: unusedTillPayments,
      tillMatches: tillMatches,
      TILL_AUTO_MINUTES: TILL_AUTO_MINUTES,
      archiveTillPayment: archiveTillPayment,
      mpesaCode: mpesaCode,
      mpesaCodes: mpesaCodes,
      TILL_MAX_PAYMENTS: TILL_MAX_PAYMENTS,
      refundBlock: refundBlock,
      loadSaleForRefund: loadSaleForRefund,
      quoteRefund: function (source, choices) { return options.sale.quoteRefund(source, choices); },
      whyNotRefundable: function (source) { return options.sale.whyNotRefundable(source); },
      isPackLine: function (item) { return options.sale.isPackLine(item); },
      refundSale: refundSale,
      startOnline: startOnline,
      checkOnline: checkOnline,
      cancelOnline: cancelOnline,
      retryPrompt: retryPrompt,
      holdSale: holdSale,
      shopInfo: shopInfo,
      todaySummary: todaySummary,
      loadReport: loadReport,
      loadDashboard: loadDashboard,
      expenseBlock: expenseBlock,
      addExpense: addExpense,
      deleteExpense: deleteExpense,
      discardExpense: discardExpense,
      loadExpenses: loadExpenses,
      waitingExpenses: waitingExpenses,
      stockFigures: stockFigures,
      receiptSheet: receiptSheet,
      heldList: heldList,
      resumeHeld: resumeHeld,
      discardHeld: discardHeld,
      online: onlineList,
      notices: function () { return state.notices; },
      dismissNotice: dismissNotice,
      flush: flush,
      sync: sync,
      outbox: outboxSummary,
      history: function () { return state.history; },
      discardRejected: discardRejected,
      sellBlockedReason: sellBlock,
      formatCents: formatCents,
      parseCents: parseCents,
      _memoryOnly: function () { return memoryOnly; }
    };
  }

  // ---- support: times, headings and words (the apps' support_chat.dart) -------------------------------------------------------
  /** The reactions a message can get (the server accepts only these). */
  var SUPPORT_REACTIONS = ['\u2764\uFE0F', '\uD83D\uDC4D', '\uD83D\uDC4E', '\uD83D\uDE02', '\u203C\uFE0F', '\u2753'];
  var DAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  /** The server's "2026-10-06 13:00:21" is UTC: the moment it means, in milliseconds (null when there is none). */
  /** A payment newer than this (minutes) may complete a sale by itself; an older one is only suggested. */
  var TILL_AUTO_MINUTES = 10;

  /**
   * Which of the unused payments [payments] (newest first) fit a sale of [totalCents]:
   *   matches - the ones of exactly that amount, newest first (shown at checkout);
   *   others  - every other one (another amount, or an amount that could not be read; shown only when asked for);
   *   auto    - the payment the sale completes with by itself, or null: the ONLY one of that amount, and new (it reached
   *             the shop less than TILL_AUTO_MINUTES ago). Two or more of the same amount are for the cashier to choose
   *             from; an older lone one may be an earlier customer's, so it is only suggested.
   * [nowMs]: the time now. A payment that looks newer than now (this device's clock is slow) counts as new.
   */
  function tillMatches(payments, totalCents, nowMs) {
    var matches = [];
    var others = [];
    var list = payments || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (totalCents > 0 && p.amountCents !== null && p.amountCents === totalCents) {
        matches.push(p);
      } else {
        others.push(p);
      }
    }
    var auto = null;
    if (matches.length === 1 && matches[0].receivedAt !== null && nowMs - matches[0].receivedAt < TILL_AUTO_MINUTES * 60000) {
      auto = matches[0];
    }
    return { matches: matches, others: others, auto: auto };
  }

  function supportTime(text) {
    var raw = String(text || '').replace(/^\s+|\s+$/g, '');
    if (!raw) {
      return null;
    }
    var iso = raw.indexOf('T') >= 0 ? raw : raw.replace(' ', 'T') + 'Z';
    var ms = Date.parse(iso.replace(/(\.\d{3})\d+/, '$1'));
    return isFinite(ms) ? ms : null;
  }

  /** "Today", "Yesterday" or "Tue 6 Oct": the little heading above each day's messages (local days). */
  function supportDayLabel(ms, nowMs) {
    var day = new Date(ms);
    var today = new Date(nowMs);
    var a = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    var b = new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
    var days = Math.round((a - b) / 86400000);
    if (days === 0) {
      return 'Today';
    }
    if (days === 1) {
      return 'Yesterday';
    }
    return DAY_SHORT[day.getDay()] + ' ' + day.getDate() + ' ' + MONTH_SHORT[day.getMonth()];
  }

  /** "1:05 PM". */
  function supportClock(ms) {
    var d = new Date(ms);
    var hours = d.getHours();
    var minutes = d.getMinutes();
    return (hours % 12 === 0 ? 12 : hours % 12) + ':' + (minutes < 10 ? '0' : '') + minutes + ' ' + (hours < 12 ? 'AM' : 'PM');
  }

  function supportStatusLabel(status) {
    return status === 'pending' ? 'Reply from support' : (status === 'closed' ? 'Closed' : 'Waiting for support');
  }

  // ---- reports: which period is meant ----------------------------------------------------------------------------
  var MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var MAX_REPORT_DAYS = 400;

  function pad2(n) {
    return (n < 10 ? '0' : '') + n;
  }

  /** 1 -> 1st, 2 -> 2nd, 11 -> 11th, 22 -> 22nd (as the apps' Reports label a day). */
  function ordinal(day) {
    var lastTwo = day % 100;
    if (lastTwo >= 11 && lastTwo <= 13) {
      return day + 'th';
    }
    var last = day % 10;
    return day + (last === 1 ? 'st' : (last === 2 ? 'nd' : (last === 3 ? 'rd' : 'th')));
  }

  /** "2026-11-12" -> that calendar day at local midnight; null when it is not a real day. */
  function parseDay(text) {
    var found = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text === undefined || text === null ? '' : text));
    if (!found) {
      return null;
    }
    var year = Number(found[1]);
    var month = Number(found[2]);
    var day = Number(found[3]);
    if (year < 2000 || year > 2100) {
      return null;
    }
    var date = new Date(year, month - 1, day);
    if (date.getFullYear() !== year || date.getMonth() !== month - 1 || date.getDate() !== day) {
      return null;
    }
    return date;
  }

  function dayText(date) {
    return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate());
  }

  /**
   * What the shop server needs to know about a report period, worked out in THIS iPad's own local time (so "today" is the
   * shopkeeper's today): the start and end as UTC instants for sales, and plain dates for expenses; the end is the first
   * moment AFTER the period. Like the apps' Reports screen, with its four tabs:
   *   'day'      {date: '2026-11-12'}               Daily Sales Report
   *   'month'    {year: 2026, month: 11}            Monthly Sales Report
   *   'range'    {since: '2026-11-07', until: '2026-11-13'}   Selected Period Sales Report (either order)
   *   'expenses' {date: '2026-11-12'}               Expenses Report
   * -> {ok:true, mode, title, period, fromUtc, toUtc, fromDate, toDate, days} | {ok:false, message}
   */
  function reportRange(mode, input) {
    input = input || {};
    var start = null;
    var end = null;
    var title = '';
    var period = '';
    var bad = { ok: false, message: 'Choose a real date.' };
    if (mode === 'month') {
      var year = Number(input.year);
      var month = Number(input.month);
      if (!(year >= 2000 && year <= 2100) || !(month >= 1 && month <= 12) || Math.floor(year) !== year || Math.floor(month) !== month) {
        return { ok: false, message: 'Choose a month and a year.' };
      }
      start = new Date(year, month - 1, 1);
      end = new Date(year, month, 1);
      title = 'Monthly Sales Report';
      period = (MONTH_NAMES[month - 1] + ' ' + year).toUpperCase();
    } else if (mode === 'range') {
      var first = parseDay(input.since);
      var last = parseDay(input.until);
      if (!first || !last) {
        return bad;
      }
      if (first.getTime() > last.getTime()) {
        var swap = first;
        first = last;
        last = swap;
      }
      start = first;
      end = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1);
      title = 'Selected Period Sales Report';
      period = (ordinal(first.getDate()) + ' ' + MONTH_NAMES[first.getMonth()].slice(0, 3) + ' ' + first.getFullYear() + ' - ' +
        ordinal(last.getDate()) + ' ' + MONTH_NAMES[last.getMonth()].slice(0, 3) + ' ' + last.getFullYear()).toUpperCase();
    } else if (mode === 'day' || mode === 'expenses') {
      var day = parseDay(input.date);
      if (!day) {
        return bad;
      }
      start = day;
      end = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
      title = mode === 'day' ? 'Daily Sales Report' : 'Expenses Report';
      period = (ordinal(day.getDate()) + ' ' + MONTH_NAMES[day.getMonth()]).toUpperCase();
    } else {
      return { ok: false, message: 'Choose a report.' };
    }
    var days = Math.round((end.getTime() - start.getTime()) / 86400000);
    if (days > MAX_REPORT_DAYS) {
      return { ok: false, message: 'Choose a period of up to ' + MAX_REPORT_DAYS + ' days.' };
    }
    return {
      ok: true, mode: mode, title: title, period: period, days: days,
      fromUtc: start.toISOString(), toUtc: end.toISOString(), fromDate: dayText(start), toDate: dayText(end)
    };
  }

  // ---- the dashboard ----------------------------------------------------------------------------------------------
  /**
   * Whether the person signed in sees the shop's money on the dashboard: Sales Today, Net Profit Today, Stock Value and
   * the Last 7 Days. Admins and managers do; a cashier does not, and sees only Low Stock (the owner, 2026-11-23: "make
   * the cashier user not to be able to see daily sales or profits on the dashboard or stock value"). Like the apps, a
   * list of who may: anyone else (a role this page does not know, nobody signed in) sees nothing.
   */
  function canSeeShopFigures(user) {
    return !!user && (user.roleName === 'Admin' || user.roleName === 'Manager');
  }

  /**
   * The apps' "change since yesterday" badge (PercentChange.compare): up, down or flat, and by how many percent. When
   * yesterday was exactly zero there is nothing to compare with: today also zero is flat; anything else counts as +100%.
   * Rounding is half away from zero, like the apps.
   */
  function percentChange(current, previous) {
    if (previous === 0) {
      return current === 0 ? { percent: 0, direction: 'flat' } : { percent: 100, direction: 'up' };
    }
    var raw = (current - previous) / Math.abs(previous) * 100;
    var percent = raw < 0 ? -Math.round(-raw) : Math.round(raw);
    return { percent: percent, direction: percent > 0 ? 'up' : (percent < 0 ? 'down' : 'flat') };
  }

  /**
   * The last [days] local days ending with the one that contains [nowMs] (the iPad's own "today"), as the edges the shop
   * server wants: one more edge than days, as UTC instants and as plain dates. days[i] is the plain date of period i.
   */
  function dashboardPeriods(nowMs, days) {
    var today = new Date(nowMs);
    var bounds = [];
    var dates = [];
    for (var k = 0; k <= days; k++) {
      // edge 0 is the start of the first day; the last edge is the start of tomorrow (the end of today)
      var edge = new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1) + k);
      bounds.push(edge.toISOString());
      dates.push(dayText(edge));
    }
    return { bounds: bounds, dates: dates, days: dates.slice(0, days) };
  }

  // ---- is there a newer version of the till? -------------------------------------------------------------------
  /** The build label a page declares in <meta name="lite-build" content="...">, or null when it has none. */
  function pageBuild(html) {
    var metas = String(html || '').match(/<meta\b[^>]*>/gi) || [];
    for (var i = 0; i < metas.length; i++) {
      if (/\bname\s*=\s*["']lite-build["']/i.test(metas[i])) {
        var found = /\bcontent\s*=\s*["']([^"']*)["']/i.exec(metas[i]);
        return found ? found[1] : null;
      }
    }
    return null;
  }

  /**
   * What identifies one released version of the till page: its build label plus the ?v= number on each script. Read the
   * same way from the page that is running and from the page on the server. null when the text is not a till page (an
   * error page, a login wall) - then nothing is claimed about it.
   */
  function pageSignature(html) {
    var build = pageBuild(html);
    if (build === null) {
      return null;
    }
    var tags = String(html).match(/<script\b[^>]*>/gi) || [];
    var parts = [];
    for (var i = 0; i < tags.length; i++) {
      var src = /\bsrc\s*=\s*["']([^"']*)["']/i.exec(tags[i]);
      if (src) {
        var pieces = /^([^?#]*)(?:\?v=([^&#]*))?/.exec(src[1]);
        var file = pieces[1].split('/').pop();
        parts.push(file + '=' + (pieces[2] || ''));
      }
    }
    parts.sort();
    return build + '|' + parts.join('|');
  }

  /** True only when both pages are till pages and they are different versions. */
  function updateAvailable(runningHtml, latestHtml) {
    var running = pageSignature(runningHtml);
    var latest = pageSignature(latestHtml);
    return running !== null && latest !== null && running !== latest;
  }

  return { create: create, formatCents: formatCents, parseCents: parseCents, randomHex: randomHex, STORE_KEY: STORE_KEY, reportRange: reportRange, percentChange: percentChange, canSeeShopFigures: canSeeShopFigures, dashboardPeriods: dashboardPeriods, pageBuild: pageBuild, pageSignature: pageSignature, updateAvailable: updateAvailable, supportTime: supportTime, supportDayLabel: supportDayLabel, supportClock: supportClock, supportStatusLabel: supportStatusLabel, SUPPORT_REACTIONS: SUPPORT_REACTIONS, bytesToB64url: bytesToB64url, b64urlToBytes: b64urlToBytes, utf8Text: utf8Text, derToRawSignature: derToRawSignature };
}));
