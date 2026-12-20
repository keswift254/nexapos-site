// The shop's search (store.js searchWords/searchScore, owner 2026-12-21: "I searched iPhone 12 and the most correct product
// was not shown"). Run: node --test tests/shop-search.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const window = { addEventListener() {}, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} } };
const document = { currentScript: null, addEventListener() {}, querySelectorAll() { return []; } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'store.js'), 'utf8'), { window, document });
const S = window.NexaShop;

const phones = ['128GB', '256GB'].map((label) => ({ label, extra_cents: 0 }));
// like the live shop on 2026-12-21, newest first (the order the server sends)
const products = () => [
  { id: 9, name: 'Apple iPhone 15 Pro Max 256GB - Fully Unlocked', description: 'A17 Pro chip.', options: { storage: [{ label: '256GB', extra_cents: 0 }] } },
  { id: 8, name: 'Apple iPhone 11 pro max Fully unlocked', description: 'Triple 12MP cameras.', options: {} },
  { id: 6, name: 'Apple iPhone 13 5G Fully unlocked', description: 'Super Retina XDR.', options: { storage: phones } },
  { id: 4, name: 'Apple iPhone 12 5G Fully unlocked', description: 'A14 Bionic.', options: { storage: phones } },
  { id: 2, name: 'SAMSUNG GALAXY Z FLIP5', description: 'Foldable smartphone.', options: {} },
];
const find = (text) => {
  const words = S.searchWords(text);
  return products().map((p) => [p, S.searchScore(p, words)]).filter(([, s]) => s > 0)
    .sort((a, b) => b[1] - a[1]).map(([p]) => p.id);
};

test('"iPhone 12" puts the iPhone 12 first (it came last before: newest first, and "12" matched "128GB")', () => {
  assert.equal(find('iPhone 12')[0], 4);
  assert.equal(find('iphone12')[0], 4, 'letters and numbers still split');
  assert.equal(find('IPHONE   12')[0], 4);
});

test('a number only partly matched ranks below the whole number', () => {
  const ids = find('iPhone 12');
  assert.ok(ids.indexOf(4) < ids.indexOf(6), 'iPhone 12 before the iPhone 13 that comes in 128GB');
  assert.ok(ids.indexOf(4) < ids.indexOf(8), 'and before the iPhone 11 with 12MP cameras');
});

test('every typed word must still be found somewhere (nothing new is let in)', () => {
  assert.deepEqual(find('iPhone 12 galaxy'), []);
  assert.deepEqual(find('pixel'), []);
  assert.deepEqual(find('flip 5'), [2]);
  assert.deepEqual(find('samsung flip'), [2]);
  assert.deepEqual(find('phone').includes(2), true, 'a word of 4+ letters may be inside a word ("smartphone")');
});

test('typing a model name first shows that model', () => {
  assert.equal(find('iphone 13')[0], 6);
  assert.equal(find('11 pro max')[0], 8);
  assert.equal(find('iphone 15 pro')[0], 9);
  assert.equal(find('iphone 1')[0] !== undefined, true, 'half-typed numbers still find items');
});

test('no words: every item fits', () => {
  assert.equal(S.searchScore(products()[0], []), 1);
});
