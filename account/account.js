(function () {
  'use strict';
  var S = window.NexaShop, el = S.el;
  var view = document.getElementById('view');
  var params = new URLSearchParams(window.location.search);
  var banner = null;      // a note shown once at the top (order placed, payment back from Paystack)
  // (2026-12-21) the review email links to /account/#reviews: that tab opens (after signing in, too)
  var tab = location.hash === '#downloads' ? 'downloads' : location.hash === '#reviews' ? 'reviews' : 'orders';
  var me = null;
  var watch = null;       // re-checks orders waiting for an M-Pesa payment, so a matched payment shows by itself

  function clear() { while (view.firstChild) view.removeChild(view.firstChild); }

  // (owner 2026-12-28 "I dont want the users email displayed anywhere lets use thier username and if possible hide it again
  // only show the first and last letters") e.g. "w•••1"; the same as the server's Store::maskedUsername
  function hidden(u) { u = String(u || ''); return u === '' ? '' : u.length <= 2 ? u.charAt(0) + '•••' : u.charAt(0) + '•••' + u.slice(-1); }
  function hiddenEmail(e) { e = String(e || ''); var at = e.lastIndexOf('@'); return at < 1 ? hidden(e) : hidden(e.slice(0, at)) + e.slice(at); }
  /** Where an order goes, without empty parts (was "Amina, · ,") and without a name that is really an email. */
  function deliverTo(d) {
    var name = String(d.name || '').trim();
    if (name.indexOf('@') !== -1 || name === 'Buyer') name = '';
    return [[name, d.phone].filter(Boolean).join(', '), [d.address, d.town].filter(Boolean).join(', ')].filter(Boolean);
  }

  function start() {
    clear();
    // (owner 2026-12-28) a receipt's QR code opens /account/#check=R-NUMBER.CODE: anyone may check it, signed in or not
    var check = /^#check=(R-[A-Za-z0-9-]{4,40})\.([0-9a-fA-F]{16})$/.exec(location.hash);
    if (check) { receiptCheck(check[1], check[2]); return; }
    if (!S.token()) { signedOut(); return; }
    S.api('store_me', { auth: true }).then(function (r) {
      if (r.status === 401 || !r.data.success) { if (r.status === 0) { offline(); return; } signedOut(); return; }
      me = r.data.customer;
      afterReturn().then(draw);
    });
  }

  function offline() {
    clear();
    view.appendChild(el('div', { class: 'empty' }, [el('p', { text: 'No connection. Check your internet and try again.' }), el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: start })]));
  }

  function signedOut() {
    clear();
    if (tab === 'downloads') {
      // (2026-12-20 owner) the POS downloads, for anyone with an account; new people register on the home page
      view.appendChild(el('h1', { text: 'NexaPOS downloads' }));
      view.appendChild(el('p', { class: 'soft', text: 'Sign in to your account to download NexaPOS for Windows, Android, iPhone, iPad and Mac.' }));
      view.appendChild(S.signInBox(function () { start(); }));
      view.appendChild(el('p', { class: 'soft', style: 'margin-top:14px' }, [document.createTextNode('New to NexaPOS? '), el('a', { href: '/#get-started', text: 'Register on the home page' }), document.createTextNode(' to get the download.')]));
      return;
    }
    view.appendChild(el('h1', { text: 'Account' }));
    view.appendChild(el('p', { class: 'soft', text: 'Follow your shop orders, pay for them and review what was delivered.' }));
    // (owner 2026-12-21) one box signs in AND signs up: email + an emailed code (password / authenticator optional, later)
    view.appendChild(S.signInBox(function () { start(); }));
  }

  /** Back from Paystack (?paid=NUMBER) or from the shop (?placed=NUMBER): check the payment and say how it went. */
  function afterReturn() {
    var paid = params.get('paid'), placed = params.get('placed'), prompted = params.get('prompted');
    if (paid || placed || prompted) history.replaceState(null, '', '/account/');
    if (prompted) {
      banner = params.get('sent') === '1'
        ? { kind: 'info', text: 'Check your phone: enter your M-Pesa PIN to pay for order ' + prompted + '. This page shows the payment as soon as it comes through.' }
        : { kind: 'warn', text: 'Your order ' + prompted + ' is saved, but the M-Pesa prompt could not be sent just now. Tap "Send the M-Pesa prompt" on the order to try again.' };
      return Promise.resolve();
    }
    if (placed) { banner = { kind: 'ok', text: 'Thank you - your order request ' + placed + ' was sent. We will confirm it and send the payment details here and by email.' }; return Promise.resolve(); }
    if (!paid) return Promise.resolve();
    banner = { kind: 'info', text: 'Checking your payment...' };
    return S.api('store_check_order', { auth: true, body: { number: paid } }).then(function (r) {
      var o = r.data.order;
      if (o && ['paid', 'processing', 'shipped', 'delivered'].indexOf(o.status) !== -1) banner = { kind: 'ok', text: 'Payment received for order ' + o.number + '. Thank you! We will let you know when it is on the way.' };
      else if (o) banner = { kind: 'warn', text: 'Paystack has not confirmed the payment for ' + o.number + ' yet. If you paid, it shows here within a few minutes - tap "Check payment" on the order.' };
      else banner = null;
    });
  }

  function draw() {
    clearTimeout(watch);
    clear();
    view.appendChild(el('div', { class: 'row', style: 'justify-content:space-between' }, [
      el('div', {}, [el('h1', { text: 'Account' }), el('p', { class: 'soft', style: 'margin:0', text: me.username ? 'Signed in as ' + hidden(me.username) : '' })]),
      el('button', { class: 'btn small', type: 'button', text: 'Sign out', onclick: function () { S.api('store_sign_out', { auth: true, body: {} }).then(function () { S.setToken(null); banner = null; start(); }); } })
    ]));
    if (banner) view.appendChild(el('p', { class: 'note ' + banner.kind, style: 'margin-top:14px', text: banner.text }));
    var tabs = el('div', { class: 'tabs', role: 'tablist' });
    var body = el('div', {});
    [['orders', 'Orders'], ['reviews', 'Reviews'], ['details', 'Delivery address'], ['profile', 'My profile'], ['security', 'Security & sign in'], ['downloads', 'Point of sale Downloads']].forEach(function (t) {
      tabs.appendChild(el('button', { type: 'button', role: 'tab', class: tab === t[0] ? 'on' : '', 'aria-selected': tab === t[0] ? 'true' : 'false', text: t[1], onclick: function () {
        tab = t[0]; banner = null;
        history.replaceState(null, '', tab === 'downloads' ? '/account/#downloads' : tab === 'reviews' ? '/account/#reviews' : '/account/');
        draw();
      } }));
    });
    view.appendChild(tabs);
    view.appendChild(body);
    if (tab === 'orders') orders(body); else if (tab === 'reviews') reviews(body); else if (tab === 'profile') profile(body); else if (tab === 'security') body.appendChild(security()); else if (tab === 'downloads') downloads(body); else details(body);
  }

  function problemIn(box, r) {
    if (r.status === 401) { signedOut(); return; }
    box.appendChild(el('p', { class: 'note err', text: r.data.message || 'That did not work. Try again.' }));
  }

  // ---- orders -------------------------------------------------------------------------------------------------------
  function orders(box) {
    box.appendChild(el('p', { class: 'soft', text: 'Loading your orders...' }));
    S.api('store_my_orders', { auth: true }).then(function (r) {
      while (box.firstChild) box.removeChild(box.firstChild);
      if (!r.data.success) { problemIn(box, r); return; }
      var couponSpot = el('div', {});
      box.appendChild(couponSpot);
      myCoupons(couponSpot);
      if (r.data.orders.length === 0) { box.appendChild(el('div', { class: 'empty' }, [el('p', { text: 'No orders yet.' }), el('a', { class: 'btn primary', href: '/shop/', text: 'Go to the shop' })])); return; }
      // (owner 2026-12-28: "when users dashboard has shown delivered they dont have to go to reviews page") a delivered
      // order has its review forms right on it; a product bought twice is reviewed on its newest delivered order
      var canReview = {};
      (r.data.reviewable || []).forEach(function (item) { canReview[item.product_id] = item; });
      var reviewShown = {};
      r.data.orders.forEach(function (o) { box.appendChild(orderCard(o, canReview, reviewShown)); });
      if (!watchPrompts(r.data.orders, 0)) watchPayments(r.data.orders, 0);
    });
  }

  /** (owner 2026-12-21) the coupons the shop gave this account: typed (or picked) at checkout. */
  function myCoupons(spot) {
    S.api('store_my_coupons', { auth: true }).then(function (r) {
      if (!r.data.success || !r.data.coupons.length) return;
      var card = el('div', { class: 'card coupon-card' }, [el('strong', { text: r.data.coupons.length === 1 ? 'You have a coupon' : 'You have ' + r.data.coupons.length + ' coupons' })]);
      r.data.coupons.forEach(function (k) {
        card.appendChild(el('div', { class: 'coupon-item' }, [
          el('code', { text: k.code }), el('span', { text: ' ' + S.money(k.amount_cents) + ' off your next order' + (k.expires_on ? ' · use it by ' + day(k.expires_on) : '') }),
          k.note ? el('div', { class: 'soft small', text: k.note }) : null
        ]));
      });
      card.appendChild(el('p', { class: 'soft small', style: 'margin:6px 0 0', text: 'Use it at checkout in the shop (it works only on this account, once, on an order of more than its amount).' }));
      card.appendChild(el('a', { class: 'btn small primary', href: '/shop/', text: 'Go to the shop' }));
      spot.appendChild(card);
    });
  }

  /** What the customer reads when money for an order arrived (paid in parts: what is paid and what is left). */
  function paidWords(o) {
    if (o.invoice) return 'Payment received for order ' + o.number + '. Thank you! Your receipt is on the order and in your email.';
    if (o.parts && o.balance_cents > 0) return 'Payment received for order ' + o.number + ': ' + S.money(o.paid_cents) + ' paid, ' + S.money(o.balance_cents) + ' left to pay. Your receipt is on the order and in your email.';
    return 'Payment received for order ' + o.number + '. Thank you! Your receipt is on the order and in your email.';
  }

  /** An order still waiting for (more) money: unpaid, or paid in parts with something left. */
  function owing(o) { return ['pending_payment', 'awaiting_payment'].indexOf(o.status) !== -1 || !!(o.parts && o.balance_cents > 0 && o.status !== 'cancelled' && (!o.invoice || o.invoice.amount_cents > 0)); }

  /** While an M-Pesa PIN prompt waits on the customer's phone, ask every 4 seconds (2 minutes at most). */
  function watchPrompts(list, round) {
    var waiting = list.filter(function (o) { return o.mpesa_prompt && o.mpesa_prompt.status === 'waiting' && owing(o); });
    if (waiting.length === 0 || round >= 30) return false;
    watch = setTimeout(function () {
      if (document.hidden) { watchPrompts(list, round + 1); return; }
      S.api('store_check_order', { auth: true, body: { number: waiting[0].number } }).then(function (r) {
        if (!r.data.success || tab !== 'orders') return;
        var o = r.data.order;
        if (o.parts ? o.paid_cents > (waiting[0].paid_cents || 0) : ['pending_payment', 'awaiting_payment'].indexOf(o.status) === -1) {
          banner = { kind: 'ok', text: paidWords(o) };
          draw();
        } else if (o.mpesa_prompt && o.mpesa_prompt.status !== 'waiting') {
          banner = { kind: 'warn', text: o.mpesa_prompt.message };
          draw();
        } else {
          watchPrompts(list, round + 1);
        }
      });
    }, 4000);
    return true;
  }

  /** While an order waits for an M-Pesa payment, look again every 20 seconds (10 minutes at most, only while the page is seen). */
  function watchPayments(list, round) {
    var waiting = list.filter(function (o) { return o.can_pay_mpesa; }).map(function (o) { return o.number; });
    var paidBefore = {};
    list.forEach(function (o) { paidBefore[o.number] = o.paid_cents || 0; });
    if (waiting.length === 0 || round >= 30) return;
    watch = setTimeout(function () {
      if (document.hidden) { watchPayments(list, round + 1); return; }
      S.api('store_my_orders', { auth: true }).then(function (r) {
        if (!r.data.success || tab !== 'orders') return;
        var paid = r.data.orders.filter(function (o) { return waiting.indexOf(o.number) !== -1 && (!o.can_pay_mpesa || (o.paid_cents || 0) > paidBefore[o.number]); });
        if (paid.length > 0) {
          banner = paid[0].receipt ? { kind: 'ok', text: paidWords(paid[0]) } : null;
          draw();
        } else {
          watchPayments(r.data.orders, round + 1);
        }
      });
    }, 20000);
  }

  // ---- receipt (printable) ---------------------------------------------------------------------------------------------
  function receipt(o) {
    clearTimeout(watch);
    clear();
    var r = o.receipt, d = o.delivery;
    view.appendChild(el('div', { class: 'row no-print', style: 'margin-bottom:14px' }, [
      el('button', { class: 'btn small', type: 'button', text: '← Back to my orders', onclick: function () { draw(); } }),
      el('button', { class: 'btn primary small', type: 'button', text: 'Print or save as PDF', onclick: function () { window.print(); } })
    ]));
    // (owner 2026-12-21 "the receipts ... too plain") a branded receipt: header with the PAID badge, the details, an items
    // table, the payment, where it goes; prints on one clean page
    // (owner 2026-12-29) a recorded sale with an invoiced balance: PART PAID, but the balance is not shown
    var part = !!(r.payments && (r.balance_cents > 0 || r.part_payment));
    function cell(tag, text, cls) { return el(tag, { class: cls || null, text: text }); }
    var box = el('article', { class: 'card receipt' }, [
      el('div', { class: 'rc-band' }, [
        el('div', { class: 'rc-brand' }, [el('span', { class: 'rc-logo', text: 'N' }), el('div', {}, [el('strong', { text: 'NexaPOS' }), el('div', { class: 'rc-sub', text: 'nexapos.cc' })])]),
        el('div', { class: 'rc-title' }, [el('strong', { text: 'RECEIPT' }), el('div', { class: 'rc-sub', text: r.number })])
      ]),
      el('div', { class: 'rc-body' }, [
        el('div', { class: 'rc-status' }, [el('span', { class: 'rc-badge' + (part ? ' part' : ''), text: part ? 'PART PAID' : 'PAID' }),
          el('span', { class: 'soft small', text: r.part_payment ? 'Thank you - partial payment received.' : part ? 'Thank you - the rest is shown below.' : 'Thank you for your order!' })]),
        el('dl', { class: 'rc-meta' }, [
          cell('dt', 'Date'), cell('dd', S.when(r.paid_at)),
          cell('dt', 'Order'), cell('dd', o.number),
          // (owner 2026-12-28 "customer just repeats the email twice") the partly hidden username only, never the email
          cell('dt', 'Customer'), cell('dd', me && me.username ? hidden(me.username) : (deliverTo({ name: d.name })[0] || '-')),
          cell('dt', 'Paid by'), cell('dd', r.payments ? (r.payments.length === 1 ? '1 payment' : r.payments.length + ' payments') : r.method + (r.reference ? ' (' + r.reference + ')' : ''))
        ])
      ])
    ]);
    var body = box.querySelector('.rc-body');
    var rows = el('tbody');
    o.items.forEach(function (i) {
      rows.appendChild(el('tr', {}, [cell('td', i.name), cell('td', String(i.quantity), 'num'), cell('td', S.money(i.unit_price_cents), 'num'), cell('td', S.money(i.line_total_cents), 'num')]));
    });
    var dl = S.deliveryLine(o);
    if (dl) rows.appendChild(el('tr', { class: 'rc-extra' }, [el('td', { colspan: '3', text: dl[0] }), cell('td', dl[1], 'num')]));
    if (o.discount_cents > 0) rows.appendChild(el('tr', { class: 'rc-extra' }, [el('td', { colspan: '3', text: 'Coupon ' + o.coupon_code }), cell('td', '−' + S.money(o.discount_cents), 'num')]));
    body.appendChild(el('table', { class: 'rc-items' }, [
      el('thead', {}, [el('tr', {}, [cell('th', 'Item'), cell('th', 'Qty', 'num'), cell('th', 'Price', 'num'), cell('th', 'Amount', 'num')])]),
      rows,
      el('tfoot', {}, [el('tr', {}, [el('td', { colspan: '3', text: 'Total' }), cell('td', S.money(o.total_cents), 'num')])])
    ]));
    var pay = el('div', { class: 'rc-pay' }, [el('div', { class: 'rc-label', text: 'Payment' })]);
    function payRow(label, amount, cls) { pay.appendChild(el('div', { class: 'rc-row' + (cls ? ' ' + cls : '') }, [el('span', { text: label }), el('span', { text: amount })])); }
    if (r.payments) {
      // (2026-12-21) paid in parts: each payment, then what is paid and what is left
      r.payments.forEach(function (p, i) { payRow('Payment ' + (i + 1) + ' · ' + S.when(p.at) + ' · ' + p.method + (p.reference ? ' (' + p.reference + ')' : ''), S.money(p.amount_cents)); });
      payRow('Paid so far', S.money(r.amount_cents), 'paid');
      if (r.part_payment) payRow('Partial payment', 'invoice for the balance to follow', 'left');
      else if (r.balance_cents > 0) payRow('Left to pay', S.money(r.balance_cents), 'left'); else payRow('Fully paid', '✓', 'paid');
    } else {
      payRow(r.method + (r.reference ? ' (' + r.reference + ')' : ''), S.money(r.amount_cents));
      payRow('Paid', S.money(r.amount_cents), 'paid');
    }
    body.appendChild(pay);
    var where = deliverTo(d);
    if (where.length) body.appendChild(el('div', { class: 'rc-ship' }, [el('div', { class: 'rc-label', text: 'Deliver to' })].concat(where.map(function (line) { return el('div', { text: line }); }))));
    // (owner 2026-12-28 "add a qr code to it") scanning it asks the NexaPOS server whether this receipt is genuine
    var qr = receiptQr(r.check_url);
    if (qr) body.appendChild(el('div', { class: 'rc-check' }, [qr, el('div', {}, [el('strong', { text: 'Scan to check this receipt' }),
      el('div', { class: 'soft small', text: 'The code checks with the NexaPOS server that this receipt is genuine.' })])]));
    body.appendChild(el('p', { class: 'rc-thanks', text: 'Thank you for shopping with NexaPOS · nexapos.cc' }));
    view.appendChild(box);
    window.scrollTo(0, 0);
  }

  // ---- (owner 2026-12-28 "create a donwnloadabe agrrement in users dashboard .. legal terms regarding me doing the delevery as
  // a greed and have a witness area for signature") one per confirmed order, filled in from the order; printed or saved as a
  // PDF like the receipt, then signed on paper by the seller, the buyer and a witness
  var AGREEMENT_STATUSES = ['awaiting_payment', 'paid', 'processing', 'shipped', 'delivered'];
  // (owner 2026-12-28 "make it possible to sign the agreement just on the website ... I the admin will just do a one time
  // signature then buyer will just sign there on the website digitally") the owner's signature is saved once in the shop admin;
  // the buyer (and a witness, if they like) sign here. The server keeps the signatures and which words were signed
  // (AGREEMENT_TERMS: change it whenever the words below change); a signed agreement shows the order as it was signed.
  var AGREEMENT_TERMS = '2026-12-29';
  function agreement(o) {
    clearTimeout(watch);
    clear();
    view.appendChild(el('p', { class: 'soft', text: 'Opening the agreement...' }));
    S.api('store_agreement', { auth: true, query: { number: o.number } }).then(function (r) {
      if (r.status === 401) { signedOut(); return; }
      if (!r.data.success) {
        clear();
        view.appendChild(el('button', { class: 'btn small', type: 'button', text: '← Back to my orders', onclick: function () { draw(); } }));
        view.appendChild(el('p', { class: 'msg err', text: r.data.message || 'The agreement could not be opened. Try again.' }));
        return;
      }
      drawAgreement(o, r.data.agreement, false);
    });
  }

  function drawAgreement(live, a, justSigned) {
    clear();
    var signed = !!a.signed;
    var o = signed && a.snapshot ? a.snapshot : live;
    var d = o.delivery || {};
    var buyer = signed ? a.buyer.name : (deliverTo({ name: d.name })[0] || '');
    var where = [d.address, d.town].filter(Boolean).join(', ');
    var dl = S.deliveryLine(o);
    var paid = o.paid_cents || 0;
    var left = o.balance_cents > 0 ? o.balance_cents : 0;
    view.appendChild(el('div', { class: 'row no-print', style: 'margin-bottom:14px' }, [
      el('button', { class: 'btn small', type: 'button', text: '← Back to my orders', onclick: function () { draw(); } }),
      el('button', { class: 'btn primary small', type: 'button', text: 'Download (print or save as PDF)', onclick: function () { window.print(); } })
    ]));
    if (justSigned) view.appendChild(el('p', { class: 'ag-done no-print', text: '✓ Signed. Thank you - the agreement is kept with your order. Download a copy for yourself.' }));
    view.appendChild(el('p', { class: 'soft small no-print', style: 'margin:0 0 14px', text: signed
      ? 'Signed on the website on ' + S.when(a.signed_at) + '. Save it as a PDF or print it to keep a copy.'
      : (a.can_sign ? 'Read it, then sign it at the bottom of this page with your finger or the mouse.'
        : (a.seller ? 'This order cannot be signed on the website now. You can save it as a PDF or print it.'
          : 'Signing on the website opens soon. Meanwhile you can save it as a PDF or print it.')) }));
    function cell(tag, text, cls) { return el(tag, { class: cls || null, text: text }); }
    function blank(label, value) { return el('div', { class: 'ag-field' }, [el('span', { class: 'ag-label', text: label }), el('span', { class: 'ag-line', text: value || '' })]); }
    function sigField(label, url, who) {
      return el('div', { class: 'ag-field' }, [el('span', { class: 'ag-label', text: label }),
        el('span', { class: 'ag-line ag-sigline' }, [url ? el('img', { class: 'ag-sig', src: url, alt: 'Signature of ' + who }) : null])]);
    }
    function sign(title, fields) { return el('div', { class: 'ag-sign' }, [el('div', { class: 'rc-label', text: title })].concat(fields)); }
    var items = el('tbody');
    (o.items || []).forEach(function (i) { items.appendChild(el('tr', {}, [cell('td', i.name), cell('td', String(i.quantity), 'num'), cell('td', S.money(i.line_total_cents), 'num')])); });
    if (dl) items.appendChild(el('tr', { class: 'rc-extra' }, [el('td', { colspan: '2', text: dl[0] }), cell('td', dl[1], 'num')]));
    if (o.discount_cents > 0) items.appendChild(el('tr', { class: 'rc-extra' }, [el('td', { colspan: '2', text: 'Coupon ' + o.coupon_code }), cell('td', '−' + S.money(o.discount_cents), 'num')]));
    var when = o.eta_date ? day(o.eta_date) : 'the day agreed between the Seller and the Buyer';
    var terms = [
      ['The goods', 'The Seller sells the Buyer the goods listed above, as described in the NexaPOS shop at nexapos.cc, for the total shown.'],
      ['Delivery by the Seller', 'The Seller arranges and carries out the delivery of the goods to the delivery address above, on or before ' + when + '. The Seller tells the Buyer in good time if the delivery will be late, and agrees a new day with the Buyer.'],
      ['Risk until handover', 'The goods stay at the Seller\'s risk until they are handed over to the Buyer, or to a person the Buyer names, at the delivery address. Loss of or damage to the goods before the handover is the Seller\'s responsibility.'],
      ['Payment', 'The Buyer pays the total as agreed in the order. ' + (o.invoice && (o.part_payment || left > 0) ? 'At the time of this agreement ' + S.money(paid) + ' has been paid; the rest is paid by invoice, as the Seller sends it. The Seller may hold the goods until it is paid, unless both agree otherwise.' : left > 0 ? 'At the time of this agreement ' + S.money(paid) + ' has been paid and ' + S.money(left) + ' is left to pay; the Seller may hold the goods until it is paid, unless both agree otherwise.' : (paid > 0 ? 'At the time of this agreement ' + S.money(paid) + ' has been paid.' : 'The Seller may hold the goods until the total is paid, unless both agree otherwise.'))],
      ['Checking the goods', 'At the handover the Buyer checks the goods and notes any visible damage or missing item in the delivery record below. A fault that could not be seen at the handover is reported to the Seller as soon as it is found.'],
      ['If the Buyer is not there', 'If the Buyer, or the person the Buyer named, is not at the delivery address at the agreed time, the Seller contacts the Buyer to agree a new time. A delivery fee for the extra trip may be charged if both agree to it first.'],
      ['If the goods are not delivered', 'If the Seller cannot deliver the goods within 30 days after the agreed day, the Buyer may cancel the order and the Seller refunds what was paid for the goods not delivered.'],
      ['Contact', 'Each party uses the contact details in the order to reach the other; NexaPOS can also be reached through the chat at nexapos.cc.'],
      ['Law', 'This agreement is made under the laws of Kenya. The parties first try to settle any disagreement between themselves; if they cannot, it goes before the courts of Kenya. Nothing in this agreement takes away a right the Buyer has under Kenyan consumer law.'],
      ['Signing', 'The Seller and the Buyer sign below, on the website at nexapos.cc or on paper; a witness may sign beside the Buyer. The parties agree that a signature made on the website binds them as a signature on paper does. Each keeps a copy.']
    ];
    var list = el('ol', { class: 'ag-terms' });
    terms.forEach(function (t) { list.appendChild(el('li', {}, [el('strong', { text: t[0] + '. ' }), document.createTextNode(t[1])])); });
    var seller = a.seller || null;
    var witness = signed ? a.witness : null;
    var signedDay = signed ? S.when(a.signed_at) : '';
    var box = el('article', { class: 'card receipt agreement' }, [
      el('div', { class: 'rc-band' }, [
        el('div', { class: 'rc-brand' }, [el('span', { class: 'rc-logo', text: 'N' }), el('div', {}, [el('strong', { text: 'NexaPOS' }), el('div', { class: 'rc-sub', text: 'nexapos.cc' })])]),
        el('div', { class: 'rc-title' }, [el('strong', { text: 'AGREEMENT' }), el('div', { class: 'rc-sub', text: 'AG-' + o.number })])
      ]),
      el('div', { class: 'rc-body' }, [
        el('h2', { class: 'ag-title', text: 'Sale and delivery agreement' }),
        el('dl', { class: 'rc-meta' }, [
          cell('dt', 'Order'), cell('dd', o.number), cell('dt', 'Order date'), cell('dd', S.when(o.created_at)),
          cell('dt', 'Seller'), cell('dd', 'NexaPOS (nexapos.cc)'),
          cell('dt', 'Buyer'), cell('dd', buyer || '________________________'),
          cell('dt', 'Buyer\'s phone'), cell('dd', d.phone || '________________'),
          cell('dt', 'Deliver to'), cell('dd', where || '________________________'),
          cell('dt', 'Delivery by'), cell('dd', o.eta_date ? day(o.eta_date) : 'The day agreed by both')
        ]),
        el('table', { class: 'rc-items' }, [
          el('thead', {}, [el('tr', {}, [cell('th', 'Goods'), cell('th', 'Qty', 'num'), cell('th', 'Amount', 'num')])]),
          items,
          el('tfoot', {}, [el('tr', {}, [el('td', { colspan: '2', text: 'Total' }), cell('td', S.money(o.total_cents), 'num')])])
        ]),
        el('div', { class: 'rc-label', style: 'margin-top:16px', text: 'Terms' }),
        list,
        el('div', { class: 'ag-record' }, [
          el('div', { class: 'rc-label', text: 'Delivery record (filled in at the handover)' }),
          blank('Date and time delivered'),
          el('div', { class: 'ag-field' }, [el('span', { class: 'ag-label', text: 'Goods received' }), el('span', { class: 'ag-check', text: '☐ In good order, complete      ☐ With a problem (write it below)' })]),
          blank('Problem noted'),
          blank('Received by (name)')
        ]),
        el('div', { class: 'ag-signs' }, [
          sign('The Seller', [blank('Name', seller ? seller.name : ''), sigField('Signature', seller ? seller.signature : null, 'the Seller'), blank('Date', signedDay)]),
          sign('The Buyer', [blank('Name', buyer), blank('ID / passport no.', signed ? a.buyer.id_no : ''), sigField('Signature', signed ? a.buyer.signature : null, 'the Buyer'), blank('Date', signedDay)]),
          sign('Witness', [blank('Name', witness ? witness.name : ''), blank('ID / passport no.', witness ? witness.id_no : ''), blank('Phone', witness ? witness.phone : ''), sigField('Signature', witness ? witness.signature : null, 'the witness'), blank('Date', witness ? signedDay : '')])
        ]),
        el('p', { class: 'rc-thanks', text: 'NexaPOS · nexapos.cc · Agreement AG-' + o.number + (signed ? ' · signed on the website ' + signedDay + ' · fingerprint ' + a.fingerprint : '') })
      ])
    ]);
    view.appendChild(box);
    var form = !signed && a.can_sign ? signForm(live, buyer) : null;
    if (form) { view.appendChild(form.box); form.ready(); }
    window.scrollTo(0, 0);
  }

  /** The signing part under an unsigned agreement: the buyer's name, ID and signature, an optional witness, "I agree". */
  function signForm(o, buyerName) {
    var message = el('p', { class: 'msg', role: 'status' });
    function say(text, ok) { message.className = 'msg ' + (ok ? 'ok' : 'err'); message.textContent = text; }
    var name = el('input', { id: 'ag-name', type: 'text', maxlength: '120', autocomplete: 'name', value: buyerName });
    var idNo = el('input', { id: 'ag-id', type: 'text', maxlength: '40', autocomplete: 'off' });
    var pad = signaturePad('Your signature');
    var wName = el('input', { id: 'ag-wname', type: 'text', maxlength: '120', autocomplete: 'off' });
    var wId = el('input', { id: 'ag-wid', type: 'text', maxlength: '40', autocomplete: 'off' });
    var wPhone = el('input', { id: 'ag-wphone', type: 'tel', maxlength: '30', autocomplete: 'off' });
    var wPad = signaturePad('Witness signature');
    var wBox = el('div', { class: 'ag-witness', hidden: true }, [
      el('label', { for: 'ag-wname', text: 'Witness full name' }), wName,
      el('label', { for: 'ag-wid', text: 'Witness ID / passport no. (optional)' }), wId,
      el('label', { for: 'ag-wphone', text: 'Witness phone (optional)' }), wPhone,
      wPad.box
    ]);
    var wToggle = el('button', { class: 'btn small', type: 'button', text: '+ Add a witness (optional)', style: 'margin-top:14px' });
    wToggle.addEventListener('click', function () {
      wBox.hidden = !wBox.hidden;
      wToggle.textContent = wBox.hidden ? '+ Add a witness (optional)' : '− Remove the witness';
      if (wBox.hidden) { wName.value = ''; wId.value = ''; wPhone.value = ''; }
      wPad.fit();
    });
    var agree = el('input', { id: 'ag-agree', type: 'checkbox' });
    var go = el('button', { class: 'btn primary', type: 'button', text: '✍ Sign the agreement', style: 'margin-top:14px' });
    go.addEventListener('click', function () {
      var witness = !wBox.hidden;
      if (name.value.trim().length < 2) { say('Write your full name.'); name.focus(); return; }
      if (!pad.signed()) { say('Sign in your box with your finger or the mouse.'); return; }
      if (witness && (wName.value.trim().length < 2 || !wPad.signed())) { say('The witness writes their full name and signs in their box, or remove the witness.'); return; }
      if (!agree.checked) { say('Tick the box to say you have read the agreement and agree to it.'); return; }
      var body = { number: o.number, terms_version: AGREEMENT_TERMS, agree: true, buyer_name: name.value.trim(), buyer_id_no: idNo.value.trim(), buyer_signature: pad.png() };
      if (witness) { body.witness_name = wName.value.trim(); body.witness_id_no = wId.value.trim(); body.witness_phone = wPhone.value.trim(); body.witness_signature = wPad.png(); }
      go.disabled = true;
      message.className = 'msg'; message.textContent = 'Signing...';
      S.api('store_sign_agreement', { auth: true, body: body }).then(function (r) {
        go.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        if (!r.data.success) { say(r.data.message || 'It could not be signed. Try again.'); return; }
        o.agreement_signed_at = r.data.agreement.signed_at;
        drawAgreement(o, r.data.agreement, true);
      });
    });
    var box = el('section', { class: 'card ag-form no-print' }, [
      el('h2', { style: 'margin:0 0 4px;font-size:18px', text: 'Sign this agreement' }),
      el('p', { class: 'soft small', style: 'margin:0' }, ['Your signature goes on the agreement above, beside the seller\'s. Once signed it cannot be changed. How we keep these details: ',
        el('a', { href: '/privacy.html', target: '_blank', rel: 'noopener', text: 'Privacy Policy' }), '.']),
      el('label', { for: 'ag-name', text: 'Your full name' }), name,
      el('label', { for: 'ag-id', text: 'ID / passport no. (optional)' }), idNo,
      pad.box,
      wToggle, wBox,
      el('label', { class: 'ag-agree', for: 'ag-agree' }, [agree, document.createTextNode(' I have read this agreement and I agree to it.')]),
      go, message
    ]);
    return { box: box, ready: function () { pad.fit(); } };
  }

  /** A box to sign in with a finger, pen or mouse; png() gives the signature on white, at most 900 pixels wide. */
  function signaturePad(label) {
    var canvas = el('canvas', { class: 'ag-pad', role: 'img', 'aria-label': label + ': sign here with your finger or the mouse' });
    var ctx = null;
    var ink = 0;
    var last = null;
    function fit() {
      var w = canvas.clientWidth;
      var h = canvas.clientHeight;
      if (!w || !h) return;
      var r = window.devicePixelRatio || 1;
      canvas.width = Math.round(w * r);
      canvas.height = Math.round(h * r);
      ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ink = 0;
      last = null;
    }
    function point(e) {
      var b = canvas.getBoundingClientRect();
      var s = canvas.width / (b.width || 1);
      return { x: (e.clientX - b.left) * s, y: (e.clientY - b.top) * s, s: s };
    }
    canvas.addEventListener('pointerdown', function (e) {
      if (!ctx) fit();
      if (!ctx) return;
      e.preventDefault();
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* old browsers */ }
      last = point(e);
      ctx.fillStyle = '#111827';
      ctx.beginPath(); ctx.arc(last.x, last.y, 1.3 * last.s, 0, Math.PI * 2); ctx.fill();
    });
    canvas.addEventListener('pointermove', function (e) {
      if (!last) return;
      e.preventDefault();
      var p = point(e);
      ctx.strokeStyle = '#111827'; ctx.lineWidth = 2.6 * p.s; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      ink += Math.sqrt((p.x - last.x) * (p.x - last.x) + (p.y - last.y) * (p.y - last.y)) / p.s;
      last = p;
    });
    function end() { last = null; }
    canvas.addEventListener('pointerup', end);
    canvas.addEventListener('pointercancel', end);
    canvas.addEventListener('lostpointercapture', end);
    var box = el('div', { class: 'ag-padbox' }, [
      el('div', { class: 'ag-padhead' }, [el('span', { class: 'ag-label', text: label }), el('button', { class: 'btn small', type: 'button', text: 'Clear', onclick: function () { fit(); } })]),
      canvas,
      el('div', { class: 'ag-padline soft small', text: 'Sign above the line' })
    ]);
    return {
      box: box,
      fit: fit,
      signed: function () { return ink > 60; },
      png: function () {
        var w = Math.min(canvas.width, 900);
        var h = Math.max(20, Math.round(canvas.height * w / canvas.width));
        var out = document.createElement('canvas');
        out.width = w; out.height = h;
        var c = out.getContext('2d');
        c.fillStyle = '#ffffff'; c.fillRect(0, 0, w, h);
        c.drawImage(canvas, 0, 0, w, h);
        return out.toDataURL('image/png');
      }
    };
  }

  /** (owner 2026-12-28) the authenticator setup: key without spaces, its QR code (drawn here, nothing sent anywhere), a Copy button. */
  function totpKey(d) { return String(d.key || d.key_words || '').replace(/\s+/g, ''); }
  function totpQr(uri) {
    if (!uri || typeof window.qrcode !== 'function') return null;
    try {
      var q = window.qrcode(0, 'M');
      q.addData(uri);
      q.make();
      return el('img', { class: 'totp-qr', src: q.createDataURL(5, 4), alt: 'QR code to scan with your authenticator app',
        style: 'display:block;width:200px;height:200px;image-rendering:pixelated;background:#fff;border-radius:12px;margin:8px 0' });
    } catch (e) { return null; }
  }
  function copyKeyButton(key) {
    var b = el('button', { class: 'btn small', type: 'button', text: 'Copy the key', style: 'margin-top:6px', onclick: function () {
      function done() { b.textContent = 'Copied'; setTimeout(function () { b.textContent = 'Copy the key'; }, 2000); }
      function fallback() {   // older or locked-down browsers: select the key and copy the selection
        var node = b.parentNode && b.parentNode.querySelector('.key-words');
        if (!node) { b.textContent = 'Select the key and copy it'; return; }
        var range = document.createRange();
        range.selectNodeContents(node);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        var ok = false;
        try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
        if (ok) done(); else b.textContent = 'The key is selected: copy it';
      }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(key).then(done, fallback);
      else fallback();
    } });
    return b;
  }
  /** The receipt's QR code (drawn here with /lite/qrcode.js, nothing sent anywhere); null if it cannot be drawn. */
  function receiptQr(url) {
    if (!url || typeof window.qrcode !== 'function') return null;
    try {
      var q = window.qrcode(0, 'M');
      q.addData(url);
      q.make();
      return el('img', { class: 'rc-qr', src: q.createDataURL(4, 2), alt: 'QR code to check this receipt with NexaPOS' });
    } catch (e) { return null; }
  }

  /** (owner 2026-12-28 "when the qr code is scanned it just shows the reciet is authentic .. it checks against nexapos servers") */
  function receiptCheck(number, code) {
    clear();
    view.appendChild(el('h1', { text: 'Receipt check' }));
    var out = el('div', { class: 'card rc-verify', role: 'status' }, [el('p', { class: 'soft', text: 'Checking with the NexaPOS server...' })]);
    view.appendChild(out);
    view.appendChild(el('p', { class: 'soft small', style: 'margin-top:14px' }, [el('a', { href: '/shop/#/', text: 'Go to the NexaPOS shop' })]));
    S.api('store_receipt_check', { query: { r: number, c: code } }).then(function (r) {
      while (out.firstChild) out.removeChild(out.firstChild);
      if (r.status === 0) {
        out.appendChild(el('p', { text: 'No connection, so the receipt could not be checked. Check your internet and try again.' }));
        out.appendChild(el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: function () { receiptCheck(number, code); } }));
        return;
      }
      if (!r.data.success || r.data.authentic !== true || !r.data.receipt) {
        out.className = 'card rc-verify bad';
        out.appendChild(el('div', { class: 'rc-verify-mark', 'aria-hidden': 'true', text: '✗' }));
        out.appendChild(el('h2', { text: 'Not confirmed' }));
        out.appendChild(el('p', { text: r.data.message || 'This receipt could not be checked. Scan the code on the receipt again, or ask the shop.' }));
        return;
      }
      var x = r.data.receipt;
      out.className = 'card rc-verify ok';
      out.appendChild(el('div', { class: 'rc-verify-mark', 'aria-hidden': 'true', text: '✓' }));
      out.appendChild(el('h2', { text: 'Authentic NexaPOS receipt' }));
      out.appendChild(el('p', { class: 'soft', text: 'Checked just now with the NexaPOS server. The receipt you were shown should say the same:' }));
      var meta = [el('dt', { text: 'Receipt' }), el('dd', { text: x.number }), el('dt', { text: 'Order' }), el('dd', { text: x.order_number }),
        el('dt', { text: 'Paid on' }), el('dd', { text: S.when(x.paid_at) }), el('dt', { text: 'Amount paid' }), el('dd', { text: S.money(x.amount_cents) })];
      if (x.part_payment) meta.push(el('dt', { text: 'Payment' }), el('dd', { text: 'Partial payment' }));
      else if (x.balance_cents > 0) meta.push(el('dt', { text: 'Left to pay' }), el('dd', { text: S.money(x.balance_cents) }));
      out.appendChild(el('dl', { class: 'rc-meta' }, meta));
    });
  }

  function orderCard(o, canReview, reviewShown) {
    var card = el('article', { class: 'card order' });
    var message = el('p', { class: 'msg', role: 'status' });
    function act(action, busyText, after) {
      return function (e) {
        var button = e.currentTarget; button.disabled = true; message.className = 'msg'; message.textContent = busyText;
        S.api(action, { auth: true, body: { number: o.number } }).then(function (r) {
          button.disabled = false;
          if (r.status === 401) { signedOut(); return; }
          if (!r.data.success) { message.className = 'msg err'; message.textContent = r.data.message || 'That did not work.'; return; }
          after(r.data);
        });
      };
    }
    var buttons = el('div', { class: 'row', style: 'margin-top:12px' }, [
      o.can_pay_online ? el('button', { class: 'btn primary small', type: 'button', text: 'Pay now with Paystack', onclick: act('store_pay_order', 'Opening the payment page...', function (d) {
        if (d.authorization_url && /^https:\/\//.test(d.authorization_url)) window.location.href = d.authorization_url;
      }) }) : null,
      o.receipt ? el('button', { class: 'btn primary small', type: 'button', text: '🧾 Receipt', onclick: function () { receipt(o); } }) : null,
      AGREEMENT_STATUSES.indexOf(o.status) !== -1 || o.agreement_signed_at ? el('button', { class: 'btn small', type: 'button', text: o.agreement_signed_at ? '📄 Delivery agreement ✓ signed' : '📄 Delivery agreement', onclick: function () { agreement(o); } }) : null,
      o.status === 'pending_payment' ? el('button', { class: 'btn small', type: 'button', text: 'Check payment', onclick: act('store_check_order', 'Checking...', function (d) {
        if (d.order.status === o.status) { message.className = 'msg'; message.textContent = 'No payment has come through yet.'; } else { draw(); }
      }) }) : null,
      el('button', { class: 'btn small', type: 'button', text: '💬 Chat about this order', onclick: function () {
        if (window.NexaposChat && window.NexaposChat.ask) window.NexaposChat.ask('Hello, about my order ' + o.number + ' (' + S.money(o.total_cents) + '): ');
      } }),
      o.can_cancel ? el('button', { class: 'btn small danger', type: 'button', text: 'Cancel order', onclick: function (e) {
        if (!window.confirm('Cancel order ' + o.number + '?')) return;
        act('store_cancel_order', 'Cancelling...', function () { draw(); })(e);
      } }) : null
    ]);
    card.appendChild(el('div', { class: 'order-head' }, [
      el('h2', { style: 'margin:0', text: 'Order ' + o.number }),
      el('span', { class: 'status ' + o.status, text: o.status_words })
    ]));
    card.appendChild(el('p', { class: 'soft small', style: 'margin:4px 0 10px', text: 'Placed ' + S.when(o.created_at) + ' · ' + (o.payment === 'paystack' ? 'Paystack' : o.payment === 'mpesa' ? 'M-Pesa' : o.payment === 'manual' ? 'Bought from NexaPOS' : 'Order request') }));
    if (o.status !== 'cancelled') card.appendChild(tracker(o));
    var active = ['delivered', 'cancelled'].indexOf(o.status) === -1;
    if (o.eta_date && active) {
      card.appendChild(el('div', { class: 'eta' }, [el('span', { class: 'eta-icon', 'aria-hidden': 'true', text: '🚚' }), el('div', {}, [
        el('span', { class: 'soft small', text: 'Estimated delivery' }), el('strong', { text: day(o.eta_date) })
      ])]));
    }
    var latest = o.history[o.history.length - 1];
    if (latest && latest.note && o.history.length > 1) {
      card.appendChild(el('div', { class: 'latest' }, [
        el('span', { class: 'soft small', text: 'Latest update · ' + S.when(latest.at) }), el('p', { text: latest.note })
      ]));
    }
    if (o.status === 'requested') card.appendChild(el('p', { class: 'note info', text: 'We are checking your order. The payment details will show here and arrive by email once we confirm it.' }));
    // (2026-12-21) paid in parts: the parts, what is paid, and what to pay now
    var partsOpen = !!(o.parts && (o.balance_cents > 0 || o.part_payment) && o.status !== 'cancelled');
    if (o.invoice) {
      // (owner 2026-12-29 "they just see partial payment and an invoice will be sent soon") never the balance left: only
      // "Partial payment", and the invoice to pay now once one is sent
      var due = o.invoice.amount_cents;
      var bal = el('div', { class: 'parts-box' }, [el('strong', { text: !partsOpen ? 'Fully paid' : due > 0 ? 'Invoice: pay ' + S.money(due) + ' now' : 'Partial payment' })]);
      if (partsOpen && due <= 0) bal.appendChild(el('p', { class: 'note info', style: 'margin:8px 0 0', text: 'An invoice for the remaining balance will be sent to you soon. You will get it by email and pay it here with M-Pesa.' }));
      else if (partsOpen) bal.appendChild(el('p', { class: 'soft small', style: 'margin:6px 0 0', text: 'Partial payment received. Pay this invoice here with M-Pesa.' }));
      else bal.appendChild(el('p', { class: 'soft small', style: 'margin:6px 0 0', text: 'Thank you - this order is fully paid.' }));
      card.appendChild(bal);
    } else if (o.parts) {
      var parts = el('div', { class: 'parts-box' }, [el('strong', { text: partsOpen ? 'Pay now: ' + S.money(o.due_now_cents) + ' (part ' + o.parts.part_now + ' of ' + o.parts.list.length + ')' : 'Paid in ' + o.parts.list.length + ' parts' })]);
      o.parts.list.forEach(function (p, i) {
        var done = p.paid_cents >= p.amount_cents;
        parts.appendChild(el('div', { class: 'row part' + (done ? ' done' : ''), style: 'justify-content:space-between' }, [
          el('span', { text: (done ? '✓ ' : '') + 'Part ' + (i + 1) }),
          el('span', { text: S.money(p.amount_cents) + (done ? ' paid' : p.paid_cents > 0 ? ' (' + S.money(p.paid_cents) + ' paid)' : '') })
        ]));
      });
      parts.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;margin-top:4px' }, [el('span', { text: 'Paid so far' }), el('strong', { text: S.money(o.paid_cents) })]));
      if (partsOpen) parts.appendChild(el('div', { class: 'row', style: 'justify-content:space-between' }, [el('span', { text: 'Left to pay' }), el('strong', { text: S.money(o.balance_cents) })]));
      card.appendChild(parts);
    }
    if (o.payment_details && (o.status === 'awaiting_payment' || partsOpen)) {
      card.appendChild(el('div', { class: 'paybox' }, [el('strong', { text: 'How to pay' }), document.createElement('br'), o.payment_details]));
    }
    if (o.can_qr_mpesa) card.appendChild(qrBox(o));
    if (o.can_prompt_mpesa) card.appendChild(promptBox(o));
    if (o.can_pay_mpesa) card.appendChild(mpesaBox(o));
    o.items.forEach(function (i) {
      card.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;padding:4px 0' }, [
        el('span', { text: i.quantity + ' × ' + i.name }), el('span', { text: S.money(i.line_total_cents) })
      ]));
      // (2026-12-21) photos of the item, when we recorded the sale with them (only you see them)
      if (i.photos && i.photos.length) {
        card.appendChild(S.orderPhotos(i.photos, i.name));
      }
    });
    // (2026-12-21) last-mile delivery under the items; orders from before it say shipping included
    var feeLine = S.deliveryLine(o);
    if (feeLine) card.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;padding:4px 0' }, [el('span', { text: feeLine[0] }), el('span', { text: feeLine[1] })]));
    if (o.discount_cents > 0) card.appendChild(el('div', { class: 'row', style: 'justify-content:space-between;padding:4px 0' }, [el('span', { text: 'Coupon ' + o.coupon_code }), el('span', { text: '−' + S.money(o.discount_cents) })]));
    card.appendChild(el('div', { class: 'total' }, [el('span', { text: feeLine ? 'Total' : 'Total (shipping included)' }), el('span', { text: S.money(o.total_cents) + (o.delivery_fee_pending ? ' + delivery' : '') })]));
    var d = o.delivery;
    var where = deliverTo(d).concat(d.notes ? [d.notes] : []);
    if (where.length) card.appendChild(el('p', { class: 'soft small', text: 'Deliver to ' + where.join(' · ') }));
    if (o.status === 'delivered' && canReview) {
      var toReview = [];
      o.items.forEach(function (i) {
        var item = i.product_id !== null && i.product_id !== undefined ? canReview[i.product_id] : null;
        if (item && !reviewShown[item.product_id]) { reviewShown[item.product_id] = true; toReview.push(item); }
      });
      if (toReview.length) card.appendChild(orderReviews(toReview));
    }
    var history = el('ol', { class: 'history' });
    o.history.slice().reverse().forEach(function (h) {
      history.appendChild(el('li', {}, [
        el('strong', { text: h.status_words }), ' ', el('span', { class: 'soft', text: S.when(h.at) }),
        h.note ? el('span', { class: 'note-text', text: h.note }) : null
      ]));
    });
    card.appendChild(el('details', { open: active }, [el('summary', { text: 'All updates (' + o.history.length + ')' }), history]));
    card.appendChild(buttons);
    card.appendChild(message);
    return card;
  }

  /** "Mon 22 Dec" (this year) or "Mon 22 Dec 2027" from "2027-12-22". */
  function day(ymd) {
    var d = new Date(ymd + 'T12:00:00');
    if (isNaN(d.getTime())) return ymd;
    var options = { weekday: 'short', day: 'numeric', month: 'short' };
    if (d.getFullYear() !== new Date().getFullYear()) options.year = 'numeric';
    return d.toLocaleDateString('en-GB', options);
  }

  /** Ordered -> Confirmed -> Paid -> In preparation -> On the way -> Delivered, with the steps done ticked. */
  function tracker(o) {
    // (owner 2026-12-29) something still left to pay: the step says "Part paid", not "Paid"
    var steps = ['Ordered', 'Confirmed', o.parts && (o.balance_cents > 0 || o.part_payment) ? 'Part paid' : 'Paid', 'In preparation', 'On the way', 'Delivered'];
    var at = { requested: 0, pending_payment: 1, awaiting_payment: 1, paid: 2, processing: 3, shipped: 4, delivered: 5 }[o.status];
    if (at === undefined) at = 0;
    var list = el('ol', { class: 'tracker', 'aria-label': 'Order progress: ' + steps[at] });
    steps.forEach(function (name, i) {
      list.appendChild(el('li', { class: i < at ? 'done' : (i === at ? 'done now' : ''), 'aria-current': i === at ? 'step' : null }, [
        el('span', { class: 'dot', 'aria-hidden': 'true', text: i <= at ? '✓' : String(i + 1) }), el('span', { class: 'step-name', text: name })
      ]));
    });
    return list;
  }

  /** "Pay with M-Pesa": the PIN prompt on the customer's phone (Safaricom Daraja). */
  function promptBox(o) {
    var last = o.mpesa_prompt;
    if (last && last.status === 'paid') last = null;   // (2026-12-21) a part already paid: this prompt is for the next one
    var phone = el('input', { type: 'tel', autocomplete: 'tel', maxlength: '20', value: o.delivery.phone, 'aria-label': 'M-Pesa number to pay from' });
    var message = el('p', { class: 'msg', role: 'status' });
    var waiting = last && last.status === 'waiting';
    var button = el('button', { class: 'btn primary small', type: 'button', text: waiting ? 'Send the prompt again' : 'Send the M-Pesa prompt', onclick: function () {
      button.disabled = true; message.className = 'msg'; message.textContent = 'Sending the M-Pesa prompt to your phone...';
      S.api('store_mpesa_prompt', { auth: true, body: { number: o.number, phone: phone.value } }).then(function (r) {
        button.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        if (!r.data.success) { message.className = 'msg err'; message.textContent = r.data.message || 'The prompt could not be sent. Try again.'; return; }
        banner = { kind: 'info', text: r.data.message + ' This page shows the payment as soon as it comes through.' };
        draw();
      });
    } });
    return el('div', { class: 'mpesa-box' }, [
      el('strong', { text: 'Pay ' + S.money(Math.ceil((o.parts ? o.due_now_cents : o.total_cents) / 100) * 100) + ' with M-Pesa' }),
      last ? el('p', { class: 'small ' + (last.status === 'failed' ? 'warn-text' : ''), style: 'margin:4px 0 8px', text: last.message + (last.status === 'waiting' ? ' (sent to ' + last.phone + ')' : '') })
        : el('p', { class: 'small', style: 'margin:4px 0 8px', text: 'You get the M-Pesa PIN prompt on your phone. Enter your PIN and ' + (o.invoice ? 'the invoice is paid.' : o.parts && o.balance_cents > o.due_now_cents ? 'this part is paid.' : 'the order is paid.') }),
      el('label', { class: 'small', text: 'M-Pesa number' }), phone,
      el('div', { class: 'row', style: 'margin-top:8px' }, [button]), message
    ]);
  }

  /** The M-Pesa QR code of a confirmed order: scanned with the M-Pesa app, it fills in the till and the amount. */
  function qrBox(o) {
    var message = el('p', { class: 'msg', role: 'status' });
    var shown = el('div', {});
    var button = el('button', { class: 'btn small', type: 'button', text: 'Show the M-Pesa QR code', onclick: function () {
      button.disabled = true; message.className = 'msg'; message.textContent = 'Getting the QR code...';
      S.api('store_order_qr', { auth: true, body: { number: o.number } }).then(function (r) {
        button.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        if (!r.data.success || typeof r.data.qr !== 'string' || r.data.qr.indexOf('data:image/png;base64,') !== 0) {
          message.className = 'msg err'; message.textContent = r.data.message || 'The QR code could not be shown. Use the till number above.'; return;
        }
        message.textContent = '';
        button.hidden = true;
        while (shown.firstChild) shown.removeChild(shown.firstChild);
        shown.appendChild(el('img', { class: 'qr-img', src: r.data.qr, width: '220', height: '220', alt: 'M-Pesa QR code: till ' + r.data.till + ', ' + S.money(r.data.amount_cents) }));
        shown.appendChild(el('p', { class: 'small', style: 'margin:6px 0 0', text: 'Open the M-Pesa app, tap Scan QR and scan this: till ' + r.data.till + ' and ' + S.money(r.data.amount_cents) + ' are filled in. Pay from ' + r.data.phone + ' and your payment shows here by itself.' }));
        shown.appendChild(el('a', { class: 'small', href: r.data.qr, download: 'mpesa-' + o.number + '.png', text: 'Save the QR picture' }));
      });
    } });
    return el('div', { class: 'mpesa-box' }, [
      el('strong', { text: 'Pay by scanning' }),
      el('p', { class: 'small', style: 'margin:4px 0 8px', text: 'Looking at this on a computer? Scan a QR code with the M-Pesa app on your phone instead of typing the till number and amount.' }),
      button, shown, message
    ]);
  }

  /** Paid with M-Pesa: usually seen by itself within a minute; if not, the customer pastes the message M-Pesa sent them. */
  function mpesaBox(o) {
    var text = el('textarea', { rows: '3', maxlength: '2000', placeholder: 'Paste the whole M-Pesa message here, e.g. QFT4ABC123 Confirmed. Ksh...', 'aria-label': 'Your M-Pesa message for order ' + o.number });
    var message = el('p', { class: 'msg', role: 'status' });
    var button = el('button', { class: 'btn primary small', type: 'button', text: 'Confirm my payment', onclick: function () {
      if (text.value.trim() === '') { message.className = 'msg err'; message.textContent = 'Paste the M-Pesa message first.'; return; }
      button.disabled = true; message.className = 'msg'; message.textContent = 'Checking your payment...';
      S.api('store_pay_mpesa', { auth: true, body: { number: o.number, message: text.value } }).then(function (r) {
        button.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        if (!r.data.success) { message.className = 'msg err'; message.textContent = r.data.message || 'That did not work. Try again.'; return; }
        banner = { kind: 'ok', text: paidWords(r.data.order || o) };
        draw();
      });
    } });
    return el('div', { class: 'mpesa-box' }, [
      el('strong', { text: 'Paid with M-Pesa?' }),
      el('p', { class: 'small', style: 'margin:4px 0 8px', text: 'Your payment usually shows here by itself within a minute. If this order still says it is waiting, paste the M-Pesa message you got after paying.' }),
      text, el('div', { class: 'row', style: 'margin-top:8px' }, [button]), message
    ]);
  }

  // ---- reviews ------------------------------------------------------------------------------------------------------
  function reviews(box) {
    S.api('store_my_orders', { auth: true }).then(function (r) {
      if (!r.data.success) { problemIn(box, r); return; }
      if (r.data.reviewable.length === 0) { box.appendChild(el('p', { class: 'empty', text: 'Once an order has been delivered you can review its items here.' })); return; }
      r.data.reviewable.forEach(function (item) { box.appendChild(reviewCard(item)); });
    });
  }

  /** The review forms on a delivered order: open for what is not reviewed yet, a short line (with Edit) for the rest. */
  function orderReviews(items) {
    var waiting = items.filter(function (item) { return !item.rating || item.auto; }).length;
    var box = el('div', { class: 'order-reviews' }, [
      el('h3', { text: waiting ? (items.length === 1 ? 'Review what you bought' : 'Review what you bought (' + waiting + ' of ' + items.length + ' to go)') : 'Your reviews' }),
      waiting ? el('p', { class: 'soft small', style: 'margin:0 0 6px', text: 'Your stars and words help other buyers. What you type is kept on this device until you post it.' }) : null
    ]);
    items.forEach(function (item) {
      if (!item.rating || item.auto || hasDraft(item)) { box.appendChild(reviewCard(item, true)); return; }
      var line = el('div', { class: 'review-done' }, [
        el('span', { text: '✓ ' + item.name + ' · ' + '★'.repeat(item.rating) + '☆'.repeat(5 - item.rating) }),
        el('button', { class: 'btn small', type: 'button', text: 'Edit review', onclick: function () { box.replaceChild(reviewCard(item, true), line); } })
      ]);
      box.appendChild(line);
    });
    return box;
  }

  // ---- a review being written is kept on this device (owner 2026-12-28: "save user revies as they type beforeposting so they
  // can servive a refresh"): stars, words and photos, per account and product, until it is posted (or 30 days pass)
  var DRAFT_DAYS = 30;
  function draftKey(item) { return 'nexapos.shop.reviewDraft.' + ((me && (me.username || me.email)) || '') + '.' + item.product_id; }
  function readDraft(item) {
    try {
      var d = JSON.parse(window.localStorage.getItem(draftKey(item)) || 'null');
      if (!d || typeof d !== 'object' || !(Date.now() - (d.at || 0) < DRAFT_DAYS * 86400000)) return null;
      return {
        rating: d.rating >= 1 && d.rating <= 5 ? Math.round(d.rating) : 0,
        body: typeof d.body === 'string' ? d.body.slice(0, 1000) : '',
        photos: Array.isArray(d.photos) ? d.photos.filter(function (id) { return typeof id === 'number' && id > 0; }).slice(0, 4) : [],
        previews: d.previews && typeof d.previews === 'object' ? d.previews : {}
      };
    } catch (e) { return null; }
  }
  function hasDraft(item) { return readDraft(item) !== null; }
  function forgetDraft(item) { try { window.localStorage.removeItem(draftKey(item)); } catch (e) { /* private mode */ } }
  function keepDraft(item, rating, body, photos, previews) {
    var same = rating === (item.auto ? 0 : (item.rating || 0)) && body === (item.body || '') && photos.join(',') === (item.images || []).join(',');
    if (same) { forgetDraft(item); return; }
    var kept = {};
    photos.forEach(function (id) { if (previews[id]) kept[id] = previews[id]; });
    var d = { rating: rating, body: body, photos: photos, previews: kept, at: Date.now() };
    try { window.localStorage.setItem(draftKey(item), JSON.stringify(d)); }
    catch (e) {
      // a full device: keep the words and stars at least (the photos stay attached; only their preview is not kept)
      try { d.previews = {}; window.localStorage.setItem(draftKey(item), JSON.stringify(d)); } catch (e2) { /* private mode */ }
    }
  }

  function reviewCard(item, inline) {
    var draft = readDraft(item);
    var rating = draft && draft.rating ? draft.rating : (item.auto ? 0 : (item.rating || 0));
    var stars = el('div', { class: 'star-pick', role: 'radiogroup', 'aria-label': 'Stars for ' + item.name });
    function drawStars() {
      while (stars.firstChild) stars.removeChild(stars.firstChild);
      for (var n = 1; n <= 5; n++) {
        (function (n) {
          stars.appendChild(el('button', { type: 'button', role: 'radio', 'aria-checked': rating === n ? 'true' : 'false', 'aria-label': n + (n === 1 ? ' star' : ' stars'), text: n <= rating ? '★' : '☆', onclick: function () { rating = n; drawStars(); keep(); } }));
        })(n);
      }
    }
    drawStars();
    var text = el('textarea', { maxlength: '1000', rows: '3', placeholder: 'What did you think? (optional)', 'aria-label': 'Your review of ' + item.name });
    text.value = draft ? draft.body : (item.body || '');
    var message = el('p', { class: 'msg', role: 'status' });
    // photos with the review (up to 4): shrunk on the phone, sent when chosen, kept with the review when it is posted
    var photos = draft ? draft.photos.slice() : (item.images || []).slice();
    var previews = draft ? draft.previews : {};   // a photo just added shows from this phone: the shop serves it only once the review is posted
    function keep() { keepDraft(item, rating, text.value, photos, previews); }
    text.addEventListener('input', keep);
    var draftNote = draft ? el('p', { class: 'note info' }, [
      'We kept the review you were writing. Post it when you are ready. ',
      el('button', { class: 'linkish', type: 'button', text: 'Start again', onclick: function () {
        forgetDraft(item);
        rating = item.auto ? 0 : (item.rating || 0); text.value = item.body || ''; photos = (item.images || []).slice(); previews = {};
        drawStars(); drawPhotos();
        if (draftNote.parentNode) draftNote.parentNode.removeChild(draftNote);
      } })
    ]) : null;
    var photoBox = el('div', { class: 'review-photos' });
    var file = el('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp', multiple: true, hidden: true, onchange: function () {
      var files = Array.prototype.slice.call(file.files || []);
      file.value = '';
      (function next() {
        var f = files.shift();
        if (!f) return;
        if (photos.length >= 4) { message.className = 'msg err'; message.textContent = 'At most 4 photos.'; return; }
        message.className = 'msg'; message.textContent = 'Adding the photo...';
        var shrunk = '';
        S.shrinkPhoto(f).then(function (data) { shrunk = data; return S.api('store_upload_review_image', { auth: true, body: { data: data } }); }).then(function (r) {
          if (r.status === 401) { signedOut(); return; }
          if (!r.data.success) { message.className = 'msg err'; message.textContent = r.data.message || 'The photo could not be added.'; return; }
          previews[r.data.id] = shrunk;
          photos.push(r.data.id); drawPhotos(); keep();
          message.className = 'msg'; message.textContent = 'Photo added. Post the review to share it.';
          next();
        }, function (e) { message.className = 'msg err'; message.textContent = e.message; });
      })();
    } });
    function drawPhotos() {
      while (photoBox.firstChild) photoBox.removeChild(photoBox.firstChild);
      photos.forEach(function (imageId, i) {
        var img = el('img', { src: previews[imageId] || S.imageUrl(imageId), alt: 'Your photo ' + (i + 1) });
        // a kept photo whose preview was not kept (the shop serves it only once posted): a plain tile, still attached
        img.onerror = function () {
          img.onerror = null;
          if (img.parentNode) img.parentNode.replaceChild(el('span', { class: 'photo-kept', role: 'img', 'aria-label': 'Photo ' + (i + 1) + ' (added)', text: '📷' }), img);
        };
        photoBox.appendChild(el('span', { class: 'review-photo' }, [
          img,
          el('button', { type: 'button', 'aria-label': 'Remove photo ' + (i + 1), text: '✕', onclick: function () { photos.splice(i, 1); drawPhotos(); keep(); } })
        ]));
      });
      addPhoto.hidden = photos.length >= 4;
    }
    var addPhoto = el('button', { class: 'btn small', type: 'button', text: '📷 Add photos', onclick: function () { file.click(); } });
    drawPhotos();
    var save = el('button', { class: 'btn primary small', type: 'button', text: item.rating && !item.auto ? 'Update review' : 'Post review', onclick: function () {
      if (!rating) { message.className = 'msg err'; message.textContent = 'Choose 1 to 5 stars.'; return; }
      save.disabled = true;
      S.api('store_save_review', { auth: true, body: { product_id: item.product_id, rating: rating, body: text.value, images: photos } }).then(function (r) {
        save.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        message.className = 'msg ' + (r.data.success ? 'ok' : 'err');
        // (owner 2026-12-28: a buyer saw only "Server error.") no connection or a fault on the shop's side: the review is kept
        // on this device (keep() runs as they type), so say so and ask them to try again
        if (!r.data.success && (r.status === 0 || r.status >= 500)) { keep(); message.textContent = (r.status === 0 ? 'No connection.' : 'The shop could not save it just now.') + ' Your review is kept on this device: press ' + save.textContent + ' again in a minute.'; return; }
        message.textContent = r.data.success ? 'Thank you for your review.' : (r.data.message || 'It could not be saved.');
        if (r.data.success) {
          item.rating = rating; item.auto = false; item.body = text.value; item.images = photos.slice();
          forgetDraft(item); save.textContent = 'Update review';
          if (draftNote && draftNote.parentNode) draftNote.parentNode.removeChild(draftNote);
        }
      });
    } });
    return el('div', { class: inline ? 'review-inline' : 'card order' }, [
      el('h3', {}, [el('a', { href: '/shop/#/p/' + item.product_id, text: item.name })]),
      draftNote,
      item.hidden ? el('p', { class: 'note warn', text: 'Your review of this item is not shown in the shop.' }) : null,
      item.auto ? el('p', { class: 'note info', text: 'This item got an automatic 5-star rating because no review came within 5 days of delivery (the shop shows it as automatic). Give your own stars and words any time.' }) : null,
      el('p', { class: 'soft small', style: 'margin:0 0 4px', text: 'Your stars' }), stars, text, photoBox,
      el('div', { class: 'row', style: 'margin-top:10px' }, [addPhoto, save]), file, message
    ]);
  }

  // ---- details ------------------------------------------------------------------------------------------------------
  function details(box) {
    var fields = [['name', 'Name', 'name', 'text'], ['phone', 'Phone', 'tel', 'tel'], ['address', 'Delivery address', 'street-address', 'text'], ['town', 'Town', 'address-level2', 'text']];
    var inputs = {};
    var message = el('p', { class: 'msg', role: 'status' });
    var form = el('form', { class: 'card', style: 'max-width:520px' }, [
      el('h2', { style: 'margin:4px 0 0;font-size:18px', text: 'Delivery address' }),
      el('p', { class: 'soft small', text: 'Saved for your orders, so you do not type it again at checkout. Change it here any time.' })
    ]);
    fields.forEach(function (f) {
      inputs[f[0]] = el('input', { id: 'me-' + f[0], type: f[3], autocomplete: f[2], value: me[f[0]] || '', maxlength: f[0] === 'address' ? '300' : '120' });
      form.appendChild(el('label', { for: 'me-' + f[0], text: f[1] }));
      form.appendChild(inputs[f[0]]);
    });
    var save = el('button', { class: 'btn primary', type: 'submit', text: 'Save', style: 'margin-top:16px' });
    form.appendChild(save);
    form.appendChild(message);
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      save.disabled = true;
      var body = {};
      Object.keys(inputs).forEach(function (k) { body[k] = inputs[k].value; });
      S.api('store_update_me', { auth: true, body: body }).then(function (r) {
        save.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        message.className = 'msg ' + (r.data.success ? 'ok' : 'err');
        message.textContent = r.data.success ? 'Saved.' : (r.data.message || 'It could not be saved.');
        if (r.data.success) me = r.data.customer;
      });
    });
    box.appendChild(form);
  }

  // ---- my profile: username and email (security and sign in: its own tab) --------------------------------------------------------------
  function profile(box) {
    box.appendChild(el('div', { class: 'card', style: 'max-width:520px' }, [
      el('h2', { style: 'margin:4px 0 8px;font-size:18px', text: 'My profile' }),
      me.username ? el('p', {}, [el('span', { class: 'soft small', text: 'Your username' }), el('br'), shown(me.username, hidden(me.username)),
        el('span', { class: 'soft small', style: 'display:block', text: 'Your reviews and receipts show only its first and last letters (' + hidden(me.username) + '); never your email or name.' })]) : null,
      el('p', {}, [el('span', { class: 'soft small', text: 'Your email' }), el('br'), shown(me.email, hiddenEmail(me.email))])
    ]));
  }

  /** (owner 2026-12-28) partly hidden on screen; "Show" for the person themself. */
  function shown(full, part) {
    var text = el('strong', { text: part });
    var button = el('button', { class: 'linkish', type: 'button', style: 'margin-left:8px', text: 'Show', 'aria-pressed': 'false' });
    button.onclick = function () {
      var open = button.getAttribute('aria-pressed') !== 'true';
      text.textContent = open ? full : part; button.textContent = open ? 'Hide' : 'Show'; button.setAttribute('aria-pressed', open ? 'true' : 'false');
    };
    return el('span', {}, [text, button]);
  }

  function security() {
    var card = el('div', { class: 'card', style: 'max-width:520px' });   // (owner 2026-12-21) its own tab now
    function msg() { return el('p', { class: 'msg', role: 'status' }); }
    function tell(node, kind, text) { node.className = 'msg' + (kind ? ' ' + kind : ''); node.textContent = text; }
    function call(action, body, button, out, done) {
      button.disabled = true; tell(out, '', 'One moment...');
      S.api(action, { auth: true, body: body }).then(function (r) {
        button.disabled = false;
        if (r.status === 401) { signedOut(); return; }
        if (!r.data.success) { tell(out, 'err', r.data.message || 'That did not work. Try again.'); return; }
        if (r.data.customer) me = r.data.customer;
        done(r.data);
      });
    }
    function codeList(codes) {
      return el('div', {}, [
        el('p', { class: 'small', style: 'margin:10px 0 0' }, [el('strong', { text: 'Your backup codes. ' }), 'Each works once instead of the app code - keep them somewhere safe (not on this phone alone). They are shown only now.']),
        el('div', { class: 'code-list' }, codes.map(function (c) { return el('span', { text: c }); })),
        el('button', { class: 'btn small', type: 'button', text: 'Copy the codes', onclick: function () { navigator.clipboard && navigator.clipboard.writeText(codes.join('\n')); } })
      ]);
    }
    card.appendChild(el('h2', { style: 'margin:4px 0 4px;font-size:18px', text: 'Security and sign in' }));

    // password
    var current = el('input', { type: 'password', id: 'sec-current', autocomplete: 'current-password', maxlength: '200' });
    var fresh = el('input', { type: 'password', id: 'sec-new', autocomplete: 'new-password', minlength: '8', maxlength: '200' });
    var again = el('input', { type: 'password', id: 'sec-again', autocomplete: 'new-password', maxlength: '200' });
    var pwOut = msg();
    var pwBtn = el('button', { class: 'btn primary small', type: 'submit', text: me.has_password ? 'Change password' : 'Set password', style: 'margin-top:10px' });
    var pwForm = el('form', {}, [
      el('h3', { style: 'margin:14px 0 2px;font-size:16px', text: 'Password' }),
      el('p', { class: 'soft small', style: 'margin:0 0 6px', text: me.has_password ? 'You can sign in with your email and password, or with an emailed code.' : 'No password yet: you sign in with a code we email you. Set one to sign in faster.' }),
      me.has_password ? el('label', { for: 'sec-current', text: 'Current password' }) : null, me.has_password ? current : null,
      el('label', { for: 'sec-new', text: 'New password (at least 8 characters)' }), fresh,
      el('label', { for: 'sec-again', text: 'New password again' }), again,
      pwBtn, pwOut
    ]);
    pwForm.addEventListener('submit', function (e) {
      e.preventDefault();
      if (fresh.value.length < 8) { tell(pwOut, 'err', 'Use a password of at least 8 characters.'); return; }
      if (fresh.value !== again.value) { tell(pwOut, 'err', 'The two new passwords are not the same.'); return; }
      call('store_change_password', { current: current.value, password: fresh.value }, pwBtn, pwOut, function () {
        banner = { kind: 'ok', text: 'Your password is saved. You were signed out on your other devices.' };
        draw();
      });
    });
    card.appendChild(pwForm);

    // authenticator app
    var totpBox = el('div', {});
    card.appendChild(el('h3', { style: 'margin:18px 0 2px;font-size:16px', text: 'Authenticator app (two-step sign-in)' }));
    card.appendChild(totpBox);
    function drawTotp() {
      while (totpBox.firstChild) totpBox.removeChild(totpBox.firstChild);
      var out = msg();
      if (!me.totp_on) {
        var on = el('button', { class: 'btn small', type: 'button', text: 'Turn on', onclick: function () {
          call('store_totp_begin', {}, on, out, function (d) {
            while (totpBox.firstChild) totpBox.removeChild(totpBox.firstChild);
            var code = el('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', placeholder: '123456', 'aria-label': 'Code from the app' });
            var confirmBtn = el('button', { class: 'btn primary small', type: 'button', text: 'Turn on', onclick: function () {
              call('store_totp_enable', { code: code.value.trim() }, confirmBtn, out2, function (r) {
                while (totpBox.firstChild) totpBox.removeChild(totpBox.firstChild);
                totpBox.appendChild(el('p', { class: 'note ok', text: 'Two-step sign-in is on. Signing in now also asks for the code from your app.' }));
                totpBox.appendChild(codeList(r.backup_codes));
                totpBox.appendChild(el('button', { class: 'btn small', type: 'button', text: 'Done - I saved them', style: 'margin-top:8px', onclick: function () { drawTotp(); } }));
              });
            } });
            var out2 = msg();
            totpBox.appendChild(el('ol', { class: 'small', style: 'padding-left:18px' }, [
              el('li', { text: 'Install an authenticator app on your phone (Google Authenticator, Microsoft Authenticator...).' }),
              // (owner 2026-12-28) a QR code to scan, the key without spaces and a Copy button (QR drawn here: nothing is sent anywhere)
              el('li', {}, ['In the app, add an account and scan this QR code:', totpQr(d.uri)]),
              el('li', {}, ['Or choose ', el('em', { text: 'Enter a setup key' }), ' and paste this key (time based): ', el('div', { class: 'key-words', text: totpKey(d) }), copyKeyButton(totpKey(d))]),
              el('li', {}, ['On this phone? ', el('a', { href: d.uri, text: 'Open it in the authenticator app' }), ' instead.']),
              el('li', { text: 'Type the 6-digit code the app shows:' })
            ]));
            totpBox.appendChild(el('div', { class: 'row' }, [code, confirmBtn]));
            totpBox.appendChild(out2);
          });
        } });
        totpBox.appendChild(el('p', { class: 'soft small', style: 'margin:0 0 8px', text: 'Off. Turn it on and signing in also needs a 6-digit code from an app on your phone - so nobody gets in with only your password or email.' }));
        totpBox.appendChild(on);
        totpBox.appendChild(out);
        return;
      }
      var code = el('input', { type: 'text', autocomplete: 'one-time-code', maxlength: '12', placeholder: '123456', 'aria-label': 'Code from the app' });
      var newCodes = el('button', { class: 'btn small', type: 'button', text: 'New backup codes', onclick: function () {
        call('store_backup_codes', { code: code.value.trim() }, newCodes, out, function (r) {
          tell(out, 'ok', 'New backup codes made; the old ones no longer work.');
          totpBox.appendChild(codeList(r.backup_codes));
        });
      } });
      var off = el('button', { class: 'btn small', type: 'button', text: 'Turn off', onclick: function () {
        if (!confirm('Turn two-step sign-in off? Then your password or an emailed code alone signs in.')) return;
        call('store_totp_disable', { code: code.value.trim() }, off, out, function () { drawTotp(); });
      } });
      totpBox.appendChild(el('p', { class: 'soft small', style: 'margin:0 0 8px', text: 'On. Signing in asks for the code from your app' + (typeof me.backup_codes_left === 'number' ? ' (backup codes left: ' + me.backup_codes_left + ')' : '') + '. To make new backup codes or turn it off, type a code from the app:' }));
      totpBox.appendChild(el('div', { class: 'row' }, [code, newCodes, off]));
      totpBox.appendChild(out);
    }
    drawTotp();

    // other devices
    var othersOut = msg();
    var others = el('button', { class: 'btn small', type: 'button', text: 'Sign out on all my other devices', onclick: function () {
      call('store_sign_out_others', {}, others, othersOut, function () { tell(othersOut, 'ok', 'Done. Only this device is signed in now.'); });
    } });
    card.appendChild(el('h3', { style: 'margin:18px 0 6px;font-size:16px', text: 'Devices' }));
    card.appendChild(others);
    card.appendChild(othersOut);
    return card;
  }

  // ---- the NexaPOS downloads (2026-12-20 owner): the same links as the home page, for signed-in account holders --------
  // The Windows 7/8 browser setup never changes (it opens the web edition); the rest come from latest_version.
  var BROWSER_SETUP_URL = 'https://nexapos-downloads.condojuniur.workers.dev/NexaPOS-Setup-Windows7-8-1.0.58.exe';
  function downloads(box) {
    var card = el('div', { class: 'card' }, [el('p', { class: 'soft', text: 'Loading the downloads...' })]);
    box.appendChild(card);
    S.api('latest_version', {})
      .then(function (r) {
        var d = r.data;
        if (tab !== 'downloads') return;
        if (!d || !d.success || !d.windows_installer_url || !d.android_url) throw new Error('no links');
        while (card.firstChild) card.removeChild(card.firstChild);
        card.appendChild(el('h2', { style: 'margin-top:0', text: 'Download NexaPOS' + (d.version ? ' ' + d.version : '') }));
        // Windows: 10/11, or 7/8/8.1 64-bit (own installer when this release has one), or 7/8/8.1 32-bit (the browser setup)
        var winNote = el('div', { class: 'soft small' });
        var winLink = el('a', { class: 'btn primary', download: '' });
        var winSelect = el('select', { 'aria-label': 'Your version of Windows', onchange: drawWindows }, [
          el('option', { value: 'modern', text: 'Windows 10 / 11' }),
          el('option', { value: 'legacy64', text: 'Windows 7 / 8 / 8.1 (64-bit)' }),
          el('option', { value: 'legacy32', text: 'Windows 7 / 8 / 8.1 (32-bit)' })
        ]);
        var m = /Windows NT (\d+)\.(\d+)/.exec(navigator.userAgent);
        if (m && (Number(m[1]) < 6 || (Number(m[1]) === 6 && Number(m[2]) <= 3))) winSelect.value = /Win64|WOW64|x64/i.test(navigator.userAgent) ? 'legacy64' : 'legacy32';
        function drawWindows() {
          var href = d.windows_installer_url, label = 'Download installer', note = 'Desktop app for Windows 10 or 11, 64-bit.';
          if (winSelect.value === 'legacy64' && d.windows_legacy_installer_url) {
            href = d.windows_legacy_installer_url; label = 'Download Windows 7/8 installer'; note = 'Desktop app for 64-bit Windows 7 (Service Pack 1), 8 and 8.1.';
          } else if (winSelect.value !== 'modern') {
            href = BROWSER_SETUP_URL; label = 'Download Windows 7/8 setup'; note = 'A small setup that opens NexaPOS in Chrome, Edge or Firefox (one must already be installed).';
          }
          winLink.href = href; winLink.textContent = label; winNote.textContent = note;
        }
        drawWindows();
        function row(icon, name, extra, button) {
          return el('div', { class: 'dl-row' }, [el('div', { class: 'dl-plat' }, [el('span', { class: 'dl-icon', 'aria-hidden': 'true', text: icon }), el('div', {}, [el('strong', { text: name })].concat(extra))]), button]);
        }
        card.appendChild(row('🖥️', 'Windows', [winSelect, winNote], winLink));
        card.appendChild(row('📱', 'Android', [el('div', { class: 'soft small', text: 'Android 8.0 or newer.' })], el('a', { class: 'btn primary', href: d.android_url, download: '', text: 'Download' })));
        card.appendChild(row('🍎', 'iPhone, iPad & Mac', [el('div', { class: 'soft small', text: 'Use NexaPOS in Safari: open it, then Share > Add to Home Screen (Mac: File > Add to Dock).' })], el('a', { class: 'btn primary', href: '/app/', text: 'Open NexaPOS' })));
        card.appendChild(el('p', { class: 'soft small', style: 'margin-bottom:0', text: 'Install the app and open it: choose a plan and pay in the app (card or M-Pesa) and it activates by itself. Reinstalled or changed phone? Tap "Already paid? Restore my license" and use the email you paid with.' }));
      })
      .catch(function () {
        if (tab !== 'downloads') return;
        while (card.firstChild) card.removeChild(card.firstChild);
        card.appendChild(el('p', { text: 'The downloads could not be loaded. Check your internet and try again.' }));
        card.appendChild(el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: function () { draw(); } }));
      });
  }

  // the Downloads link in the menu, while already on this page
  window.addEventListener('hashchange', function () {
    if (location.hash === '#downloads' && tab !== 'downloads') { tab = 'downloads'; banner = null; if (me && S.token()) draw(); else signedOut(); }
    else if (location.hash === '#reviews' && tab !== 'reviews') { tab = 'reviews'; banner = null; if (me && S.token()) draw(); else signedOut(); }
  });

  start();
})();
