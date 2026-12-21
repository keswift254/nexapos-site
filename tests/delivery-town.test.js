// The checkout's delivery town picked from what the customer wrote (store.js placeInText, owner 2026-12-21: "delivery town
// is automatically selected from what is written at the address unless a person changes it").
// Run: node --test tests/delivery-town.test.js
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const window = { addEventListener() {}, localStorage: { getItem() { return null; }, setItem() {}, removeItem() {} } };
const document = { currentScript: null, addEventListener() {}, querySelectorAll() { return []; } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'store.js'), 'utf8'), { window, document });
const S = window.NexaShop;

const places = ['Testville', 'Nairobi', 'Kisii', 'Thika', 'Ruiru', 'Kahawa West', 'Kahawa Sukari', "Moi's Bridge", 'Karen', 'South B', 'Wote'];
const pick = (town, address) => S.placeInText(places, [town, address]);

test('the Town box is read first', () => {
  assert.equal(pick('Kisii', 'Near Thika Road Mall'), 'Kisii');
  assert.equal(pick('kisii town', ''), 'Kisii');
  assert.equal(pick('  NAIROBI ', ''), 'Nairobi');
});
test('then the address; the place written last wins', () => {
  assert.equal(pick('', 'Thika Road, Roysambu, Nairobi'), 'Nairobi');
  assert.equal(pick('', 'Kenol stage, opposite the market, Ruiru'), 'Ruiru');
  assert.equal(pick('somewhere', 'Thika Road, Ruiru'), 'Ruiru');
});
test('whole words only, longer names first', () => {
  assert.equal(pick('', 'Kisiini estate'), '');
  assert.equal(pick('', 'Kahawa West, near the church'), 'Kahawa West');
  assert.equal(pick('', 'South Bend'), '');
  assert.equal(pick('', 'Estate in South B'), 'South B');
  assert.equal(pick("Mois Bridge", ''), "Moi's Bridge");
  assert.equal(pick("moi’s bridge", ''), "Moi's Bridge");
});
test('nothing written, or nothing on the list: no choice', () => {
  assert.equal(pick('', ''), '');
  assert.equal(pick('Lusaka', 'Cairo Road'), '');
  assert.equal(S.placeInText([], ['Nairobi']), '');
  assert.equal(S.placeInText(['', 'Nairobi'], [undefined, null, 'nairobi']), 'Nairobi');
});
