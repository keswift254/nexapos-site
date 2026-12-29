(function () {
  'use strict';
  var S = window.NexaShop, el = S.el;
  var view = document.getElementById('view');
  var catalog = null;     // {products, paystack}
  var search = '';
  var category = '';     // '' = all; kept while the visitor opens items and comes back
  var sortBy = 'new';
  var sortChosen = false;   // the visitor picked an order; until then a search shows the best matches first
  var SORTS = [['best', 'Best match'], ['new', 'Newest'], ['low', 'Price: low to high'], ['high', 'Price: high to low'], ['rated', 'Top rated'], ['name', 'Name: A to Z']];

  function setTitle(text) { document.title = text ? text + ' | NexaPOS shop' : 'Shop | NexaPOS'; }
  function clear() { while (view.firstChild) view.removeChild(view.firstChild); window.scrollTo(0, 0); }
  function problem(text, retry) {
    clear();
    view.appendChild(el('div', { class: 'empty' }, [
      el('p', { text: text }),
      retry ? el('button', { class: 'btn', type: 'button', text: 'Try again', onclick: retry }) : null
    ]));
  }
  function picture(id, alt, small) {
    return id ? el('img', { src: S.imageUrl(id, small), alt: alt || '', loading: 'lazy' }) : el('span', { class: 'none', 'aria-hidden': 'true', text: '🛍' });
  }
  function stockTag(p) {
    if (!p.in_stock) return el('span', { class: 'tag out', text: 'Sold out' });
    if (p.few_left) return el('span', { class: 'tag', text: 'Only ' + p.few_left + ' left' });
    return null;
  }
  /** A dot colour for a colour choice the owner typed ("Mint green", "Phantom Black", "Sky blue"), or null when unknown. */
  // (2026-12-28) "titanium", "metallic"... only name the finish: "Black Titanium" is black, "Blue Titanium" blue; alone they are grey
  var COLOUR_WORDS = { mint: '#98e0c2', cream: '#efe6d2', graphite: '#4a4b52', midnight: '#1f2937', starlight: '#f2ead9',
    champagne: '#e9d8b4', bronze: '#a97142', burgundy: '#7f1d2d', rosegold: '#e8b7a6', spacegrey: '#5b5d63', spacegray: '#5b5d63', phantomblack: '#1c1c1e', pinkgold: '#e8c4b8',
    naturaltitanium: '#a8a296', deserttitanium: '#bfa48f', whitetitanium: '#ecebe6', blacktitanium: '#3b3b3d', bluetitanium: '#3f4b5c', natural: '#a8a296' };
  var FINISH_WORDS = { titanium: '#8a8a8f', metallic: '#8a8a8f', steel: '#8a8a8f', aluminium: '#b8bcc2', aluminum: '#b8bcc2', matte: null, glossy: null };
  function swatchColour(label) {
    var all = String(label || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
    var joined = all.join('');
    if (COLOUR_WORDS[joined]) return COLOUR_WORDS[joined];
    var words = all.filter(function (w) { return !(w in FINISH_WORDS); });
    var plain = words.join('');
    if (plain && COLOUR_WORDS[plain]) return COLOUR_WORDS[plain];
    for (var i = 0; i < words.length; i++) if (COLOUR_WORDS[words[i]]) return COLOUR_WORDS[words[i]];
    var tries = (plain ? [plain] : []).concat(words.slice().reverse());
    for (var j = 0; j < tries.length; j++) if (window.CSS && CSS.supports && CSS.supports('color', tries[j])) return tries[j];
    for (var k = 0; k < all.length; k++) if (FINISH_WORDS[all[k]]) return FINISH_WORDS[all[k]];
    return null;
  }
  /** Coloured dots under a product's photo in the list: up to 4, then "+3" (like phone shops show their colours). */
  function swatches(p) {
    var colours = (p.options || {}).colour || [];
    if (colours.length < 2) return null;
    var dots = [];
    colours.forEach(function (c) {
      var col = swatchColour(c.label);
      if (col && dots.length < 4) { var d = el('span', { class: 'dot', title: c.label }); d.style.background = col; dots.push(d); }
    });
    var rest = colours.length - dots.length;
    if (rest > 0) dots.push(el('span', { class: 'more', text: dots.length ? '+' + rest : colours.length + ' colours' }));
    return el('div', { class: 'swatches', 'aria-label': colours.length + ' colours' }, dots);
  }
  /** True when the customer's choices change the price (e.g. 256GB costs more), so the list says "Starting at". */
  function pricesVary(p) {
    var pairs = (p.options || {}).prices || [];
    return pairs.some(function (x) { return x.extra_cents !== pairs[0].extra_cents; }) || S.GROUPS.some(function (g) {
      var c = (p.options || {})[g[0]] || [];
      return c.some(function (o) { return o.extra_cents !== c[0].extra_cents; });
    });
  }
  /** How much a discount takes off a usual price, in whole percent (at least 1): the price now and the usual one. */
  function percentOff(now, was) {
    return Math.max(1, Math.round(100 * (was - now) / was));
  }
  /** "12 bought · 3 left" under "Add to cart" (owner 2026-12-20); "Sold out" when none are left. */
  function buyStats(p) {
    var parts = [];
    parts.push(el('span', { text: (p.sold || 0) + ' bought' }));
    if (!p.in_stock) parts.push(el('span', { class: 'out', text: 'Sold out' }));
    else if (p.stock_left !== null && p.stock_left !== undefined) parts.push(el('span', { class: p.stock_left <= 5 ? 'few' : '', text: p.stock_left + ' left' }));
    return el('p', { class: 'buy-stats' }, parts);
  }
  /** "12 Nov 2026" from a "2026-11-12 12:00:00" time (UTC). */
  function day(utc) {
    var d = new Date(String(utc).replace(' ', 'T') + 'Z');
    return isNaN(d.getTime()) ? '' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  }
  function askAbout(p) {
    var text = 'Hello, I would like to know more about: ' + p.name + ' (' + S.money(p.price_cents) + ')\nhttps://nexapos.cc/shop/#/p/' + p.id;
    if (window.NexaposChat && window.NexaposChat.ask) window.NexaposChat.ask(text);
  }

  function loadCatalog(force) {
    if (catalog && !force) return Promise.resolve(catalog);
    return S.api('store_products').then(function (r) {
      if (!r.data.success) throw new Error(r.data.message || 'The shop could not be loaded.');
      catalog = r.data;
      return catalog;
    });
  }

  // ---- the shop window ----------------------------------------------------------------------------------------------
  function showList() {
    setTitle('');
    loadCatalog(true).then(function (c) {
      clear();
      view.appendChild(el('h1', { text: 'Shop' }));
      view.appendChild(el('p', { class: 'soft', text: 'Delivered to you. Questions? Tap "Ask about this" on any item and we will reply here in the chat.' }));
      var grid = el('div', { class: 'grid' });
      var count = el('span', { class: 'soft small' });
      var box = el('input', { type: 'search', placeholder: 'Search the shop', 'aria-label': 'Search the shop', autocomplete: 'off', enterkeyhint: 'search', value: search, oninput: function () { search = box.value; fill(); },
        onkeydown: function (e) { if (e.key === 'Enter') { e.preventDefault(); box.blur(); } } });
      var sorter = el('select', { class: 'sorter', 'aria-label': 'Sort the items', onchange: function () { sortBy = sorter.value; sortChosen = true; fill(); } },
        SORTS.map(function (s) { return el('option', { value: s[0], text: s[1] }); }));
      view.appendChild(el('div', { class: 'toolbar pinned' }, [box, sorter, count]));
      // the categories the owner gave the items, each with how many it has; none given = no row
      var counts = {};
      c.products.forEach(function (p) { if (p.category) counts[p.category] = (counts[p.category] || 0) + 1; });
      var names = Object.keys(counts).sort(function (a, b) { return a.localeCompare(b); });
      if (names.indexOf(category) === -1) category = '';
      var cats = el('div', { class: 'cats', role: 'group', 'aria-label': 'Categories' });
      function drawCats() {
        while (cats.firstChild) cats.removeChild(cats.firstChild);
        [['', 'All', c.products.length]].concat(names.map(function (n) { return [n, n, counts[n]]; })).forEach(function (k) {
          cats.appendChild(el('button', { type: 'button', class: category === k[0] ? 'on' : '', 'aria-pressed': category === k[0] ? 'true' : 'false',
            onclick: function () { category = k[0]; drawCats(); fill(); } }, [k[1] + ' ', el('span', { class: 'n', text: String(k[2]) })]));
        });
      }
      if (names.length) { drawCats(); view.appendChild(cats); }
      view.appendChild(grid);
      // search: which items match and how well (store.js searchScore - the best fit first while a search is typed)
      // a big shop shows 24 items at a time (a "Show more" button adds the next 24); search always looks through all of them
      var PAGE = 24, limit = PAGE, lastSearch = null;
      var more = el('button', { type: 'button', class: 'btn more-btn', onclick: function () { limit += PAGE; fill(); } });
      view.appendChild(more);
      function fill() {
        while (grid.firstChild) grid.removeChild(grid.firstChild);
        var words = S.searchWords(search);
        // until the visitor picks an order, a search shows the best matches first; with no search "Best match" is the newest
        var order = !sortChosen && words.length ? 'best' : sortBy;
        if (order === 'best' && !words.length) order = 'new';
        sorter.value = !sortChosen && words.length ? 'best' : sortBy;
        var key = search + '|' + category + '|' + order;
        if (key !== lastSearch) { lastSearch = key; limit = PAGE; }
        more.hidden = true;
        var score = {};
        var shown = c.products.filter(function (p) {
          if (category !== '' && p.category !== category) return false;
          score[p.id] = S.searchScore(p, words);
          return score[p.id] > 0;
        });
        // items that can be bought first; then the visitor's order (the server sends the newest first)
        var place = {};
        c.products.forEach(function (p, i) { place[p.id] = i; });
        shown.sort(function (a, b) {
          // the best match: the closest fits first (whatever their stock), then items that can be bought, then the newest
          if (order === 'best' && score[a.id] !== score[b.id]) return score[b.id] - score[a.id];
          if (a.in_stock !== b.in_stock) return a.in_stock ? -1 : 1;
          var d = 0;
          if (order === 'low') d = S.lowestPrice(a) - S.lowestPrice(b);
          else if (order === 'high') d = S.lowestPrice(b) - S.lowestPrice(a);
          else if (order === 'rated') d = ((b.rating || 0) - (a.rating || 0)) || (b.reviews - a.reviews);
          else if (order === 'name') d = a.name.localeCompare(b.name);
          return d || place[a.id] - place[b.id];
        });
        count.textContent = words.length || category ? shown.length + ' of ' + c.products.length : c.products.length + (c.products.length === 1 ? ' item' : ' items');
        if (shown.length === 0) {
          grid.appendChild(el('p', { class: 'empty', text: !c.products.length ? 'The shop has no items yet. Check back soon.'
            : words.length ? 'Nothing matches "' + search.trim() + '"' + (category ? ' in ' + category : '') + '.' : 'Nothing in ' + category + ' just now.' }));
          return;
        }
        shown.slice(0, limit).forEach(function (p) {
          // (owner 2026-12-20) on phones one product a row: photo + colour dots on the left; name, stars, "Starting at", price on the right
          var low = S.lowestPrice(p);
          grid.appendChild(el('a', { class: 'card product', href: '#/p/' + p.id }, [
            el('div', { class: 'pic-col' }, [el('div', { class: 'pic' }, [picture(p.images[0], p.name, true)]), swatches(p)]),
            el('div', { class: 'body' }, [
              el('span', { class: 'name', text: p.name }),
              p.reviews ? el('span', { class: 'rating', title: p.rating + ' out of 5 from ' + p.reviews + (p.reviews === 1 ? ' review' : ' reviews') }, [
                S.stars(p.rating), el('span', { class: 'rating-num', text: ' ' + p.rating + '/5 (' + Number(p.reviews).toLocaleString('en-KE') + ')' })]) : null,
              pricesVary(p) ? el('span', { class: 'from', text: 'Starting at' }) : null,
              el('span', { class: 'price', text: S.money(low) }),
              p.was_price_cents ? el('span', { class: 'was-price' }, [el('s', { text: S.money(low - p.price_cents + p.was_price_cents) }), el('span', { class: 'off', text: ' -' + percentOff(low, low - p.price_cents + p.was_price_cents) + '%' })]) : null,
              el('span', { class: 'ship-note', text: '+ last-mile delivery' }),
              p.sold ? el('span', { class: 'sold-note', text: p.sold + ' bought' }) : null,
              stockTag(p)
            ])
          ]));
        });
        if (shown.length > limit) {
          more.hidden = false;
          more.textContent = 'Show more (' + (shown.length - limit) + ' more)';
        }
      }
      fill();
    }).catch(function (e) { problem(e.message, showList); });
  }

  // ---- one product --------------------------------------------------------------------------------------------------
  function showProduct(id) {
    S.api('store_product', { query: { id: id } }).then(function (r) {
      if (!r.data.success) { problem(r.data.message || 'This product could not be loaded.', r.status === 0 ? function () { showProduct(id); } : null); return; }
      var p = r.data.product;
      setTitle(p.name);
      clear();
      var current = 0;   // the photo shown big
      var main = el('div', p.images.length ? { class: 'main zoomable', role: 'button', tabindex: '0', title: 'See the photos full screen',
        'aria-label': 'See the photos of ' + p.name + ' full screen',
        onclick: function () { openViewer(current); },
        onkeydown: function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openViewer(current); } } } : { class: 'main' }, [picture(p.images[0], p.name)]);
      var thumbs = el('div', { class: 'thumbs' });
      function showPhoto(imageId) {
        var i = p.images.indexOf(imageId);
        if (i === -1) return;
        current = i;
        main.replaceChild(picture(imageId, p.name), main.firstChild);
        Array.prototype.forEach.call(thumbs.children, function (t, n) { t.classList.toggle('on', n === i); });
      }
      /** (owner 2026-12-21) the photos full screen (store.js photoViewer); closing it leaves the last photo seen as the big one. */
      function openViewer(start) {
        S.photoViewer({ urls: p.images.map(function (imageId) { return S.imageUrl(imageId); }), start: start, label: 'Photos of ' + p.name,
          alts: p.images.map(function () { return p.name; }),
          onClose: function (at) { if (document.body.contains(main)) { showPhoto(p.images[at]); main.focus(); } } });
      }
      p.images.forEach(function (imageId, i) {
        thumbs.appendChild(el('button', { type: 'button', class: i === 0 ? 'on' : '', 'aria-label': 'Photo ' + (i + 1), onclick: function () { showPhoto(imageId); } },
          [el('img', { src: S.imageUrl(imageId, true), alt: '', loading: 'lazy' })]));
      });
      var qty = 1;
      var qtyText = el('span', { text: '1' });
      var max = p.stock_left || p.few_left || 1000;
      var added = el('p', { class: 'msg ok', role: 'status' });
      // (2026-12-20 owner) "View cart (2)" next to Add to cart, once the cart has something
      var viewCart = el('a', { class: 'btn view-cart', href: '#/cart' });
      function drawViewCart() { var n = S.cartCount(); viewCart.textContent = 'View cart (' + n + ')'; viewCart.hidden = n === 0; }
      drawViewCart();
      // storage / colour / condition: one choice of each group the owner filled in (a group of one is chosen already)
      var chosen = {};
      var priceText = el('div', { class: 'price' });
      var wasText = el('div', { class: 'was-price', hidden: !p.was_price_cents });
      var pickers = el('div', { class: 'pickers' });
      // the price of what is chosen so far; a group not chosen yet counts at its cheapest ("From ...")
      function drawPrice() {
        var price = p.price_cents, open = false;
        S.GROUPS.forEach(function (g) {
          var choices = (p.options || {})[g[0]];
          if (!choices || !choices.length) return;
          var hit = choices.filter(function (o) { return o.label === chosen[g[0]]; })[0];
          if (hit) { price += hit.extra_cents; return; }
          var extras = choices.map(function (o) { return o.extra_cents; });
          if (Math.min.apply(null, extras) !== Math.max.apply(null, extras)) open = true;
          price += Math.min.apply(null, extras);
        });
        // (owner 2026-12-21) a price for each mix of choices (2026-12-28: any groups): the mixes still possible with what is chosen
        if (S.hasPairs(p)) {
          var left = p.options.prices.filter(function (x) { return priceGroups.every(function (g) { return !chosen[g] || x[g] === chosen[g]; }); });
          var pairExtras = (left.length ? left : p.options.prices).map(function (x) { return x.extra_cents; });
          if (Math.min.apply(null, pairExtras) !== Math.max.apply(null, pairExtras)) open = true;
          price += Math.min.apply(null, pairExtras);
        }
        priceText.textContent = (open ? 'From ' : '') + S.money(price);
        // (2026-12-20) a discount: the usual price crossed out (with the same choices), how much is saved, until when
        if (p.was_price_cents) {
          while (wasText.firstChild) wasText.removeChild(wasText.firstChild);
          var was = price - p.price_cents + p.was_price_cents;
          wasText.appendChild(el('s', { text: S.money(was) }));
          wasText.appendChild(el('span', { class: 'off', text: ' Save ' + percentOff(price, was) + '%' }));
          if (p.sale_ends) wasText.appendChild(el('span', { class: 'soft', text: ' · offer ends ' + day(p.sale_ends + ' 12:00:00') }));
        }
      }
      // with a price table, a choice the owner does not sell in any mix is greyed out, and so is one not sold with the
      // choices made above it (e.g. a colour not sold in the storage chosen); choosing drops a choice below it that no longer fits
      var redraws = [];
      var priceGroups = S.priceGroups(p);
      function above(group) { return priceGroups.slice(0, priceGroups.indexOf(group)); }
      function sold(group, label) {
        if (priceGroups.indexOf(group) < 0) return true;
        return p.options.prices.some(function (x) { return x[group] === label && above(group).every(function (g) { return !chosen[g] || x[g] === chosen[g]; }); });
      }
      function notSoldWords(group) {
        var made = above(group).filter(function (g) { return chosen[g]; }).map(function (g) { return g === 'condition' ? S.conditionWords(chosen[g]) : chosen[g]; });
        return 'Not available' + (made.length ? ' in ' + made.join(' ') : '');
      }
      S.GROUPS.forEach(function (g) {
        var choices = (p.options || {})[g[0]];
        if (!choices || !choices.length) return;
        if (choices.length === 1 && sold(g[0], choices[0].label)) chosen[g[0]] = choices[0].label;
        var row = el('div', { class: 'chips', role: 'radiogroup', 'aria-label': g[1] });
        function drawChips() {
          while (row.firstChild) row.removeChild(row.firstChild);
          choices.forEach(function (o) {
            var on = chosen[g[0]] === o.label, can = sold(g[0], o.label);
            // (owner 2026-12-21) a colour shows its dot before its name, to match it with the photos
            var dotColour = g[0] === 'colour' ? swatchColour(o.label) : null, dot = null;
            if (dotColour) { dot = el('span', { class: 'chip-dot', 'aria-hidden': 'true' }); dot.style.background = dotColour; }
            row.appendChild(el('button', { type: 'button', role: 'radio', 'aria-checked': on ? 'true' : 'false', class: on ? 'on' : '', disabled: !can,
              title: can ? '' : notSoldWords(g[0]),
              text: dot ? null : g[0] === 'condition' ? S.conditionWords(o.label) : o.label, onclick: function () {
                chosen[g[0]] = o.label;
                // a choice below that no longer fits is dropped; when only one is left (512GB: only Natural Titanium), it is chosen
                if (priceGroups.indexOf(g[0]) >= 0) priceGroups.slice(priceGroups.indexOf(g[0]) + 1).forEach(function (later) {
                  if (chosen[later] && !sold(later, chosen[later])) delete chosen[later];
                  var can = ((p.options || {})[later] || []).filter(function (c) { return sold(later, c.label); });
                  if (!chosen[later] && can.length === 1) { chosen[later] = can[0].label; if (can[0].image_id) showPhoto(can[0].image_id); }
                });
                redraws.forEach(function (f) { f(); }); drawPrice(); added.textContent = '';
                if (o.image_id) showPhoto(o.image_id); // the colour's own photo
              } }, dot ? [dot, o.label] : null));
          });
        }
        redraws.push(drawChips);
        drawChips();
        pickers.appendChild(el('div', { class: 'picker' }, [el('span', { class: 'picker-name', text: g[1] }), row]));
      });
      drawPrice();
      var buy = el('div', {}, [
        pickers,
        el('div', { class: 'row' }, [
          el('div', { class: 'qty' }, [
            el('button', { type: 'button', 'aria-label': 'One less', text: '−', onclick: function () { qty = Math.max(1, qty - 1); qtyText.textContent = qty; } }),
            qtyText,
            el('button', { type: 'button', 'aria-label': 'One more', text: '+', onclick: function () { qty = Math.min(max, qty + 1); qtyText.textContent = qty; } })
          ]),
          el('button', { class: 'btn primary', type: 'button', text: 'Add to cart', disabled: !p.in_stock, onclick: function () {
            var missing = S.GROUPS.filter(function (g) { var c = (p.options || {})[g[0]]; return c && c.length && !chosen[g[0]]; });
            if (missing.length) { added.className = 'msg err'; var names = missing.map(function (g) { return g[1].toLowerCase(); });
              added.textContent = 'Choose the ' + (names.length > 1 ? names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1] : names[0]) + ' first.'; return; }
            S.addToCart(p, qty, Object.assign({}, chosen));
            drawViewCart();
            added.className = 'msg ok';
            added.textContent = qty + ' added to your cart.';
          } }),
          viewCart
        ]),
        buyStats(p),
        p.confirm_first ? el('p', { class: 'confirm-note', text: 'We check this item is available before you pay: send an order request, we confirm it, then you pay.' }) : null,
        added
      ]);
      var descText = el('div', { class: 'description clamp', text: p.description || '' });
      var moreBtn = el('button', { class: 'link-btn', type: 'button', hidden: true, text: 'Read more', onclick: function () {
        var open = descText.classList.toggle('open');
        moreBtn.textContent = open ? 'Show less' : 'Read more';
      } });
      var description = p.description ? el('div', { class: 'desc-box' }, [el('h2', { class: 'desc-title', text: 'Description' }), descText, moreBtn]) : null;
      view.appendChild(el('a', { class: 'back', href: '#/', text: '← Back to the shop' }));
      view.appendChild(el('div', { class: 'detail' }, [
        el('div', { class: 'gallery' }, [main, p.images.length > 1 ? thumbs : null]),
        el('div', { class: 'card' }, [
          el('h1', { text: p.name }),
          priceText,
          wasText,
          // (owner 2026-12-21) last-mile delivery is added in the cart, by region
          el('p', { class: 'ship-note', text: (function () {
            var low = S.lowestDelivery(r.data.delivery, p.delivery_kind || 'phone');
            return 'The price includes shipping. Last-mile delivery to your door is added in the cart' + (low !== null ? ': from ' + S.money(low) + ', by town.' : ', by town.');
          })() }),
          p.shipping_time ? el('p', { class: 'ship-time' }, [el('strong', { text: 'Shipping time: ' }), document.createTextNode(p.shipping_time)]) : null,
          el('a', { class: 'rating-line', href: '#reviews', onclick: function (e) { e.preventDefault(); var r = document.getElementById('reviews'); if (r) r.scrollIntoView({ behavior: 'smooth' }); } }, p.reviews
            ? [el('span', { class: 'rating', text: S.stars(p.rating) }), el('strong', { text: ' ' + p.rating + ' out of 5' }), el('span', { class: 'soft', text: ' · ' + p.reviews + (p.reviews === 1 ? ' review' : ' reviews') })]
            : [el('span', { class: 'rating', text: '☆☆☆☆☆' }), el('span', { class: 'soft', text: ' No reviews yet' })]),
          buy,
          el('p', {}, [el('button', { class: 'btn', type: 'button', text: '💬 Ask about this', onclick: function () { askAbout(p); } })]),
          description
        ])
      ]));
      // a long description is folded under the buttons, so the choices and "Add to cart" never need scrolling to
      if (descText.scrollHeight > descText.clientHeight + 4) { descText.classList.add('folded'); moreBtn.hidden = false; }
      else descText.classList.remove('clamp');
      var reviews = el('section', { class: 'reviews card', id: 'reviews' }, [el('h2', { text: 'Reviews' })]);
      if (p.review_list.length === 0) reviews.appendChild(el('p', { class: 'soft', text: 'No reviews yet. Customers can give stars, write a review and add photos once an item has been delivered to them.' }));
      if (p.reviews) {
        // the average and how many gave 5, 4, 3, 2 and 1 stars
        var bars = el('div', { class: 'star-bars' });
        [5, 4, 3, 2, 1].forEach(function (n) {
          var count = (p.rating_counts || {})[n] || 0;
          bars.appendChild(el('div', { class: 'star-bar', 'aria-label': n + ' stars: ' + count }, [
            el('span', { text: n + ' ★' }), el('span', { class: 'bar' }, [el('span', { style: 'width:' + Math.round(100 * count / p.reviews) + '%' })]), el('span', { class: 'soft', text: String(count) })
          ]));
        });
        reviews.appendChild(el('div', { class: 'rating-summary' }, [
          el('div', { class: 'big-rating' }, [el('strong', { text: String(p.rating) }), el('span', { class: 'rating', text: S.stars(p.rating) }),
            el('span', { class: 'soft small', text: p.reviews + (p.reviews === 1 ? ' review' : ' reviews') })]),
          bars
        ]));
      }
      // (owner 2026-12-24) a review photo opens full screen with previous / next through every review's photos, each with
      // who sent it and their stars; the small copies load in the list
      var reviewPhotos = [];
      p.review_list.forEach(function (rv) {
        (rv.images || []).forEach(function (imageId) { reviewPhotos.push({ id: imageId, alt: 'Photo from ' + rv.name, caption: rv.name + ' \u00b7 ' + S.stars(rv.rating) }); });
      });
      function openReviewPhoto(imageId) {
        var start = 0;
        reviewPhotos.forEach(function (ph, n) { if (ph.id === imageId) start = n; });
        S.photoViewer({ urls: reviewPhotos.map(function (ph) { return S.imageUrl(ph.id); }), start: start, label: 'Photos from reviews of ' + p.name,
          alts: reviewPhotos.map(function (ph) { return ph.alt; }), captions: reviewPhotos.map(function (ph) { return ph.caption; }) });
      }
      p.review_list.forEach(function (rv) {
        var photos = (rv.images || []).length ? el('div', { class: 'review-photos' }, rv.images.map(function (imageId, n) {
          return el('button', { type: 'button', class: 'photo-open', 'aria-label': 'See photo ' + (n + 1) + ' from ' + rv.name + ' full screen', onclick: function () { openReviewPhoto(imageId); } },
            [el('img', { src: S.imageUrl(imageId, true), alt: 'Photo from ' + rv.name, loading: 'lazy' })]);
        })) : null;
        reviews.appendChild(el('div', { class: 'review' }, [
          el('div', { class: 'row' }, [el('span', { class: 'rating', text: S.stars(rv.rating) }), el('strong', { text: rv.name }), el('span', { class: 'soft small', text: S.when(rv.created_at) })]),
          rv.verified ? el('p', { class: 'verified', text: '✓ Verified purchase' + (rv.delivered_at ? ' · delivered ' + day(rv.delivered_at) : '') }) : null,
          rv.auto ? el('p', { class: 'soft small auto-review', text: 'Automatic rating: no problem reported within 5 days of delivery.' }) : null,
          rv.body && !rv.auto ? el('p', { text: rv.body }) : null,
          photos
        ]));
      });
      view.appendChild(reviews);
    });
  }

  // ---- the cart and checkout ----------------------------------------------------------------------------------------
  function showCart() {
    setTitle('Cart');
    loadCatalog(true).then(function (c) {
      var byId = {};
      c.products.forEach(function (p) { byId[p.id] = p; });
      // the cart follows the shop: removed items go, prices and names are today's
      var list = S.cart().filter(function (l) { return byId[l.id] && S.optionExtra(byId[l.id], l.opts) !== null; }).map(function (l) {
        var p = byId[l.id], words = S.optionWords(p, l.opts);
        return { id: l.id, qty: l.qty, opts: l.opts, name: p.name + (words ? ' (' + words + ')' : ''), price_cents: p.price_cents + S.optionExtra(p, l.opts), image: p.images[0] || null };
      });
      var dropped = S.cart().length - list.length;
      S.saveCart(list);
      clear();
      view.appendChild(el('a', { class: 'back', href: '#/', text: '← Keep shopping' }));
      view.appendChild(el('h1', { text: 'Your cart' }));
      if (dropped > 0) view.appendChild(el('p', { class: 'note warn', text: dropped === 1 ? 'An item in your cart is no longer for sale, or its choices changed, and was taken out.' : dropped + ' items in your cart are no longer for sale, or their choices changed, and were taken out.' }));
      if (list.length === 0) { view.appendChild(el('div', { class: 'empty' }, [el('p', { text: 'Your cart is empty.' }), el('a', { class: 'btn primary', href: '#/', text: 'Go to the shop' })])); return; }

      var lines = el('div', { class: 'card' });
      var totalText = el('span');
      var hooks = {};   // the checkout's totals follow the quantities
      function total() { return list.reduce(function (t, l) { return t + l.price_cents * l.qty; }, 0); }
      function drawLines() {
        while (lines.firstChild) lines.removeChild(lines.firstChild);
        list.forEach(function (l, i) {
          var p = byId[l.id];
          var qtyText = el('span', { text: String(l.qty) });
          lines.appendChild(el('div', { class: 'line' }, [
            el('div', { class: 'thumb' }, [l.image ? el('img', { src: S.imageUrl(l.image, true), alt: '' }) : null]),
            el('div', {}, [
              el('a', { href: '#/p/' + l.id, text: l.name }),
              el('div', { class: 'soft small', text: S.money(l.price_cents) + ' each' }),
              stockTag(p),
              el('div', { class: 'row', style: 'margin-top:6px' }, [
                el('div', { class: 'qty' }, [
                  el('button', { type: 'button', 'aria-label': 'One less ' + l.name, text: '−', onclick: function () { if (l.qty > 1) { l.qty--; S.saveCart(list); drawLines(); } } }),
                  qtyText,
                  el('button', { type: 'button', 'aria-label': 'One more ' + l.name, text: '+', onclick: function () { if (l.qty < (p.few_left || 1000)) { l.qty++; S.saveCart(list); drawLines(); } } })
                ]),
                el('button', { class: 'btn small danger', type: 'button', text: 'Remove', onclick: function () { list.splice(i, 1); S.saveCart(list); if (list.length) drawLines(); else showCart(); } })
              ])
            ]),
            el('strong', { text: S.money(l.price_cents * l.qty) })
          ]));
        });
        totalText.textContent = S.money(total());
        if (hooks.changed) hooks.changed();
      }
      drawLines();

      var side = el('div', {});
      view.appendChild(el('div', { class: 'layout' }, [lines, side]));
      function drawSide() {
        while (side.firstChild) side.removeChild(side.firstChild);
        if (!S.token()) {
          side.appendChild(el('div', { class: 'card' }, [el('div', { class: 'total' }, [el('span', { text: 'Items' }), totalText]),
            el('p', { class: 'soft small', style: 'margin:6px 0 0', text: 'Last-mile delivery to your door is added at checkout, by town.' })]));
          side.appendChild(S.signInBox(function () { drawSide(); }, 'Enter your email to order: we send you a 4-digit code. New here? The same code creates your account - no password needed. Your orders show under Account.'));
          return;
        }
        S.api('store_me', { auth: true }).then(function (r) {
          if (!r.data.success) { drawSide(); return; }
          checkout(side, r.data.customer, c, list, total, hooks);
        });
      }
      drawSide();
    }).catch(function (e) { problem(e.message, showCart); });
  }

  function checkout(side, me, c, list, itemsTotal, hooks) {
    while (side.firstChild) side.removeChild(side.firstChild);
    var paystackOn = !!c.paystack;
    // the M-Pesa PIN prompt at checkout, unless an item in the cart is one the owner confirms first
    var held = list.filter(function (l) { var p = c.products.filter(function (x) { return x.id === l.id; })[0]; return p && p.confirm_first; });
    var promptOn = !!c.mpesa_prompt && held.length === 0;
    // (owner 2026-12-21) last-mile delivery: the customer's region gives the fee (one per order, the highest of its items);
    // a region with no fee for an item, or "Somewhere else", is confirmed by the owner, so only an order request is offered
    var kinds = list.map(function (l) { var p = c.products.filter(function (x) { return x.id === l.id; })[0]; return (p && p.delivery_kind) || 'phone'; });
    // (owner 2026-12-21) every Kenyan town, by county; the owner's own places that are not towns or counties first
    var region = el('select', { id: 'd-region', required: true });
    region.appendChild(el('option', { value: '', text: 'Choose your town' }));
    var groups = (c.delivery && c.delivery.towns) || [];
    var known = {};
    groups.forEach(function (g) { known[g.county.toLowerCase()] = true; g.towns.forEach(function (t) { known[t.toLowerCase()] = true; }); });
    var ownPlaces = ((c.delivery && c.delivery.regions) || []).filter(function (r) { return !known[r.region.toLowerCase()]; });
    if (ownPlaces.length) {
      var own = el('optgroup', { label: groups.length ? 'Other places' : 'Places' });
      ownPlaces.forEach(function (r) { own.appendChild(el('option', { value: r.region, text: r.region })); });
      region.appendChild(own);
    }
    groups.forEach(function (g) {
      var group = el('optgroup', { label: g.county + ' County' });
      g.towns.forEach(function (t) { group.appendChild(el('option', { value: t, text: t })); });
      region.appendChild(group);
    });
    if (c.delivery) region.appendChild(el('option', { value: c.delivery.other, text: c.delivery.other + ' (not on the list)' }));
    region.value = S.savedRegion();
    if (region.selectedIndex < 0) region.value = '';
    var regionTouched = false;
    var picked = el('span', { class: 'ship-note', text: 'Picked from your address. Change it if it is not right.', hidden: true });
    function delivery() { return S.deliveryFee(c.delivery, region.value, kinds); }
    // (owner 2026-12-21) a coupon the owner gave this account: its amount comes off the order
    var coupon = null;
    function total() { var d = delivery(); return itemsTotal() + (d.fee || 0) - (coupon ? coupon.amount_cents : 0); }
    var itemsText = el('span'), feeWords = el('span'), feeText = el('span'), totalText = el('span');
    function field(id, label, value, attrs) {
      var input = el(attrs && attrs.textarea ? 'textarea' : 'input', Object.assign({ id: id, value: value || '' }, attrs && attrs.input || {}));
      if (attrs && attrs.textarea) input.value = value || '';
      return { input: input, nodes: [el('label', { for: id, text: label }), input] };
    }
    var name = field('d-name', 'Name', me.name, { input: { autocomplete: 'name', maxlength: '120', required: true } });
    var phone = field('d-phone', 'Phone', me.phone, { input: { type: 'tel', autocomplete: 'tel', maxlength: '20', required: true, placeholder: '07XX XXX XXX' } });
    var address = field('d-address', 'Delivery address', me.address, { input: { autocomplete: 'street-address', maxlength: '300', required: true, placeholder: 'Building, street or area' } });
    var town = field('d-town', 'Town', me.town, { input: { autocomplete: 'address-level2', maxlength: '80', required: true } });
    var notes = field('d-notes', 'Notes for delivery (optional)', '', { textarea: true, input: { maxlength: '500', rows: '2' } });
    var pay = promptOn ? 'mpesa' : paystackOn ? 'paystack' : 'request';
    var chosenPay = pay;   // what the customer picked (kept while the fee is confirmed first)
    var mpesaPhone = field('d-mpesa', 'M-Pesa number to pay from', me.phone, { input: { type: 'tel', autocomplete: 'tel', maxlength: '20', placeholder: '07XX XXX XXX' } });
    var mpesaWrap = el('div', { class: 'choice-extra' }, mpesaPhone.nodes);
    function sendWords() { return pay === 'mpesa' ? 'Pay ' + S.money(Math.ceil(total() / 100) * 100) + ' with M-Pesa' : pay === 'paystack' ? 'Pay now' : 'Send order request'; }
    function choice(value, title, words) {
      var radio = el('input', { type: 'radio', name: 'pay', value: value, checked: pay === value, onchange: function () { pay = value; chosenPay = value; send.textContent = sendWords(); mpesaWrap.hidden = pay !== 'mpesa'; } });
      return el('label', { class: 'choice', 'data-pay': value }, [radio, el('span', {}, [el('strong', { text: title }), el('span', { class: 'soft small', text: words })])]);
    }
    var message = el('p', { class: 'msg', role: 'status' });
    var send = el('button', { class: 'btn primary block', type: 'submit', text: sendWords() });
    mpesaWrap.hidden = pay !== 'mpesa';
    // the same number as the delivery phone until the customer types another
    var mpesaTouched = false;
    mpesaPhone.input.addEventListener('input', function () { mpesaTouched = true; });
    phone.input.addEventListener('input', function () { if (!mpesaTouched) mpesaPhone.input.value = phone.input.value; });
    // the delivery address is typed once and kept on the account: with one saved, it shows as a short summary
    var saved = !!(me.name && me.phone && me.address && me.town);
    var keep = el('input', { type: 'checkbox', id: 'd-keep', checked: true });
    var fieldsBox = el('div', {}, name.nodes.concat(phone.nodes, address.nodes, town.nodes, [
      el('label', { class: 'check' }, [keep, ' Save as my delivery address for next time'])
    ]));
    var summary = el('div', { class: 'saved-address' }, [
      el('div', {}, [
        el('strong', { text: me.name }), el('span', { class: 'soft', text: ' · ' + me.phone }), el('br'),
        el('span', { text: me.address + ', ' + me.town })
      ]),
      el('button', { class: 'btn small', type: 'button', text: 'Change', onclick: function () { summary.hidden = true; fieldsBox.hidden = false; name.input.focus(); } })
    ]);
    summary.hidden = !saved;
    fieldsBox.hidden = saved;
    var confirmNote = el('p', { class: 'note info', hidden: true });
    var payChoices = [];
    // the coupon box: type a code (or pick one of the account's coupons) and Apply; checked with the shop before it counts
    var couponInput = el('input', { id: 'd-coupon', maxlength: '24', autocomplete: 'off', placeholder: 'Coupon code', 'aria-label': 'Coupon code' });
    var couponMsg = el('p', { class: 'msg small', role: 'status' });
    var couponLine = el('div', { class: 'sub-total', hidden: true });
    var mine = el('div', { class: 'coupon-mine' });
    function applyCoupon(code) {
      code = String(code || couponInput.value).trim();
      if (!code) { couponMsg.className = 'msg small err'; couponMsg.textContent = 'Type the coupon code.'; return; }
      couponMsg.className = 'msg small'; couponMsg.textContent = 'Checking...';
      S.api('store_check_coupon', { auth: true, body: { code: code } }).then(function (r) {
        if (!r.data.success) { coupon = null; couponMsg.className = 'msg small err'; couponMsg.textContent = r.data.message || 'This coupon does not work.'; refresh(); return; }
        coupon = r.data.coupon; couponInput.value = coupon.code;
        couponMsg.className = 'msg small ok'; couponMsg.textContent = 'Coupon ' + coupon.code + ': ' + S.money(coupon.amount_cents) + ' off.';
        refresh();
      });
    }
    function removeCoupon() { coupon = null; couponInput.value = ''; couponMsg.textContent = ''; refresh(); }
    var couponBox = el('div', { class: 'coupon-box' }, [
      el('label', { for: 'd-coupon', text: 'Coupon (optional)' }),
      el('div', { class: 'coupon-row' }, [couponInput, el('button', { class: 'btn small', type: 'button', text: 'Apply', onclick: function () { applyCoupon(); } })]),
      mine, couponMsg
    ]);
    couponInput.addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyCoupon(); } });
    S.api('store_my_coupons', { auth: true }).then(function (r) {
      if (!r.data.success || !r.data.coupons.length) return;
      mine.appendChild(el('span', { class: 'soft small', text: 'Your coupons: ' }));
      r.data.coupons.forEach(function (k) {
        mine.appendChild(el('button', { class: 'chip-btn', type: 'button', text: k.code + ' · ' + S.money(k.amount_cents) + ' off', onclick: function () { applyCoupon(k.code); } }));
      });
    });
    /** The totals and the payment choices for the region chosen now. */
    function refresh() {
      var d = delivery();
      itemsText.textContent = S.money(itemsTotal());
      feeWords.textContent = 'Last-mile delivery' + (d.chosen && region.value !== (c.delivery && c.delivery.other) ? ' (' + region.value + ')' : '');
      feeText.textContent = !d.chosen ? 'choose your town' : d.fee === null ? 'we tell you' : S.money(d.fee);
      couponLine.hidden = !coupon;
      while (couponLine.firstChild) couponLine.removeChild(couponLine.firstChild);
      if (coupon) {
        couponLine.appendChild(el('span', {}, ['Coupon ' + coupon.code + ' ', el('button', { class: 'link-btn', type: 'button', text: 'remove', onclick: removeCoupon })]));
        couponLine.appendChild(el('span', { text: '−' + S.money(coupon.amount_cents) }));
        if (coupon.amount_cents >= itemsTotal() + (d.fee || 0)) { couponMsg.className = 'msg small err'; couponMsg.textContent = 'Coupon ' + coupon.code + ' takes ' + S.money(coupon.amount_cents) + ' off: use it on an order of more than that.'; }
      }
      totalText.textContent = S.money(total()) + (d.chosen && d.fee === null ? ' + delivery' : '');
      // (owner 2026-12-21) a delivery fee we still confirm: pay for the items now, the delivery fee is invoiced later
      var feeLater = d.chosen && d.fee === null;
      confirmNote.hidden = !feeLater;
      confirmNote.textContent = feeLater ? 'We confirm the delivery fee to ' + (region.value === c.delivery.other ? 'your place' : region.value) + '. You can pay for the items now: we then send you an invoice for the delivery, to pay on your order. Or send an order request and we reply with the fee first.' : '';
      pay = chosenPay;
      payChoices.forEach(function (label) { var radio = label.querySelector('input'); radio.checked = radio.value === pay; });
      mpesaWrap.hidden = pay !== 'mpesa';
      send.textContent = sendWords();
    }
    region.addEventListener('change', function () { regionTouched = true; picked.hidden = true; S.saveRegion(region.value); refresh(); });
    // (owner 2026-12-21) the delivery town follows what is written in the address (the Town box first), until the customer
    // chooses one in the list themselves; it is not remembered for next time unless they choose it
    function pickFromAddress(first) {
      if (regionTouched) return;
      var names = [].slice.call(region.options).map(function (o) { return o.value; }).filter(function (v) { return v && v !== (c.delivery && c.delivery.other); });
      var found = S.placeInText(names, [town.input.value, address.input.value]);
      if (!found || found === region.value) return;
      region.value = found;
      picked.hidden = false;
      if (first !== true) refresh();   // on opening, the totals are drawn once everything is built
    }
    town.input.addEventListener('input', pickFromAddress);
    address.input.addEventListener('input', pickFromAddress);
    if (!region.value) pickFromAddress(true);
    hooks.changed = refresh;
    if (promptOn) payChoices.push(choice('mpesa', 'Pay now with M-Pesa', 'You get the M-Pesa PIN prompt on your phone. Enter your PIN and the order is paid.'));
    if (paystackOn) payChoices.push(choice('paystack', 'Pay now with Paystack', 'Card or M-Pesa on Paystack\'s secure page.'));
    payChoices.push(choice('request', 'Send an order request', 'We confirm your order first, then send you the payment details here and by email.'));
    var form = el('form', { class: 'card' }, [
      el('h2', { text: 'Delivery' }),
      // (owner 2026-12-28) never the email on screen: the username, only its first and last letters
      el('p', { class: 'soft small', text: me.username ? 'Signed in as ' + (me.username.length <= 2 ? me.username.charAt(0) + '•••' : me.username.charAt(0) + '•••' + me.username.slice(-1)) : 'Signed in' }),
      summary, fieldsBox,
      el('label', { for: 'd-region', text: 'Delivery town (for the last-mile delivery fee)' }), region, picked
    ].concat(notes.nodes, [
      el('h2', { text: 'Payment', style: 'margin-top:22px' }),
      confirmNote,
      promptOn ? payChoices[0] : null,
      promptOn ? mpesaWrap : null,
      c.mpesa_prompt && held.length ? el('p', { class: 'note info', text: held.map(function (l) { return l.name; }).join(', ') + (held.length === 1 ? ' is' : ' are') + ' confirmed with you before you pay, so send an order request: we reply with the price and delivery, then you pay with M-Pesa.' }) : null
    ], payChoices.slice(promptOn ? 1 : 0), [
      couponBox,
      el('div', { class: 'sub-total' }, [el('span', { text: 'Items' }), itemsText]),
      el('div', { class: 'sub-total' }, [feeWords, feeText]),
      couponLine,
      el('div', { class: 'total' }, [el('span', { text: 'Total' }), totalText]),
      send, message,
      el('p', { class: 'soft small', text: 'Prices include shipping; last-mile delivery to your door is added by town (one fee per order).' })
    ]));
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (!delivery().chosen) { message.className = 'msg err'; message.textContent = 'Choose your delivery town.'; region.focus(); return; }
      send.disabled = true; message.className = 'msg'; message.textContent = pay === 'paystack' ? 'Opening the payment page...' : pay === 'mpesa' ? 'Sending the M-Pesa prompt to your phone...' : 'Sending...';
      S.api('store_place_order', { auth: true, body: {
        payment: pay,
        mpesa_phone: pay === 'mpesa' ? mpesaPhone.input.value : '',
        items: list.map(function (l) { return { product_id: l.id, quantity: l.qty, options: l.opts || {} }; }),
        delivery: { name: name.input.value, phone: phone.input.value, address: address.input.value, town: town.input.value, region: region.value, notes: notes.input.value },
        save_address: !fieldsBox.hidden && keep.checked,
        coupon: coupon ? coupon.code : ''
      } }).then(function (r) {
        if (r.status === 401) { showCart(); return; }
        if (!r.data.success) {
          send.disabled = false; message.className = 'msg err'; message.textContent = r.data.message || 'The order could not be sent.';
          if (r.data.order) { S.saveCart([]); message.textContent += ' Your order ' + r.data.order.number + ' is saved under Account, where you can pay for it.'; }
          return;
        }
        S.saveCart([]);
        if (r.data.authorization_url && /^https:\/\//.test(r.data.authorization_url)) { window.location.href = r.data.authorization_url; return; }
        if (pay === 'mpesa') { window.location.href = '/account/?prompted=' + encodeURIComponent(r.data.order.number) + '&sent=' + (r.data.prompt && r.data.prompt.ok ? '1' : '0'); return; }
        window.location.href = '/account/?placed=' + encodeURIComponent(r.data.order.number);
      });
    });
    side.appendChild(form);
    refresh();
  }

  function route() {
    var hash = window.location.hash.replace(/^#/, '');
    var m = /^\/p\/(\d+)$/.exec(hash);
    if (m) showProduct(Number(m[1]));
    else if (hash === '/cart') showCart();
    else showList();
  }
  window.addEventListener('hashchange', route);
  route();
})();
