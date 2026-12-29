/*
 * Expiry dates in the Lite till (Chemist features): the batch that sells next, worked out from the batches the shop
 * server sends ("batches") and the stock the iPad has NOW, by the apps' own rule (app 2.1.14 remainingPerBatch /
 * nextToSellByProduct / ShelfExpiry.label). The cases are the app's own (test/domain/services/chemist_data_test.dart)
 * and the platform's (tests/verify_lite_expiry.php), so all three show the same expiry for the same shelf.
 *
 * Run: node tests/lite/expiry.test.js
 */
'use strict';

var assert = require('assert');
var Sale = require('../../lite/lite-sale.js');

var tests = [];
function test(name, fn) { tests.push({ name: name, fn: fn }); }

var TODAY = '2027-01-15';
function batch(number, expiry, received) { return { batchNumber: number, expiryDate: expiry, received: received }; }
function shown(stock, batches, today) {
  var e = Sale.shelfExpiry({ stockQty: stock, batches: batches }, today || TODAY);
  return e === null ? null : e.expiryDate + ' ' + (e.batchNumber === null ? '-' : e.batchNumber) + ' +' + e.otherBatches;
}
// the platform sends them earliest first; the order must not matter
var ABC = [batch('A', '2027-01-31', 10), batch('C', '2027-03-31', 15), batch('B', '2027-06-30', 20)];

test('the stock on the shelf is the latest-expiring stock: the earliest of what is left sells next', function () {
  assert.strictEqual(shown(45, ABC), '2027-01-31 A +2');
  assert.strictEqual(shown(30, ABC), '2027-03-31 C +1', 'A gone, 10 of C');
  assert.strictEqual(shown(25, ABC), '2027-03-31 C +1', '5 of C');
  assert.strictEqual(shown(20, ABC), '2027-06-30 B +0', 'exactly B: C is gone');
  assert.strictEqual(shown(3, ABC), '2027-06-30 B +0');
  assert.strictEqual(shown(45, ABC.slice().reverse()), '2027-01-31 A +2', 'any order');
});

test('selling here moves it on at once (the iPad stock goes down between two catalogs)', function () {
  var panadol = { stockQty: 25, batches: [batch('P1', '2027-03-31', 10), batch('P2', '2027-08-31', 20), batch('P3', '2027-12-31', 6)] };
  assert.strictEqual(Sale.shelfExpiry(panadol, TODAY).label, 'Exp 08-2027 \u00b7 Batch P2 \u00b7 +1 more batch');
  panadol.stockQty = 36;
  assert.strictEqual(Sale.shelfExpiry(panadol, TODAY).label, 'Exp 03-2027 \u00b7 Batch P1 \u00b7 +2 more batches');
  panadol.stockQty = 6;
  assert.strictEqual(Sale.shelfExpiry(panadol, TODAY).label, 'Exp 12-2027 \u00b7 Batch P3');
});

test('nothing on the shelf, stock below zero, no batches or Chemist features off: no expiry', function () {
  assert.strictEqual(shown(0, ABC), null);
  assert.strictEqual(shown(-4, ABC), null);
  assert.strictEqual(shown(10, []), null);
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 10 }, TODAY), null, 'an older server sends no batches');
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 10, batches: null }, TODAY), null);
  assert.strictEqual(Sale.shelfExpiry(null, TODAY), null);
});

test('a batch never holds more than it received (the rest of the stock came in without a date)', function () {
  assert.strictEqual(shown(500, [batch(null, '2027-01-31', 10), batch(null, '2027-06-30', 20)]), '2027-01-31 - +1');
});

test('same expiry: filled from the larger batch number, the smaller one sells next', function () {
  var same = [batch('X2', '2027-01-31', 10), batch('X1', '2027-01-31', 10)];
  assert.strictEqual(shown(15, same), '2027-01-31 X1 +1');
  assert.strictEqual(shown(10, same), '2027-01-31 X2 +0');
});

test('the apps\' words: Exp / Expired MM-YYYY, the batch when there is one, more batches counted', function () {
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 5, batches: [batch(' B12 ', '2027-05-31', 5)] }, TODAY).label, 'Exp 05-2027 \u00b7 Batch B12');
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 5, batches: [batch(null, '2027-05-31', 5)] }, TODAY).label, 'Exp 05-2027');
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 5, batches: [batch('  ', '2027-05-31', 5)] }, TODAY).label, 'Exp 05-2027', 'a blank batch number is no batch');
  var expired = Sale.shelfExpiry({ stockQty: 12, batches: [batch('I1', '2026-12-31', 12)] }, TODAY);
  assert.strictEqual(expired.label, 'Expired 12-2026 \u00b7 Batch I1');
  assert.strictEqual(expired.expired, true);
});

test('good up to and including its expiry day, expired the day after (the iPad\'s own date)', function () {
  var b = [batch('A', '2027-01-31', 3)];
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 3, batches: b }, '2027-01-31').expired, false);
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 3, batches: b }, '2027-02-01').expired, true);
  assert.strictEqual(Sale.shelfExpiry({ stockQty: 3, batches: b }, '2027-02-01').label, 'Expired 01-2027 \u00b7 Batch A');
});

test('the whole answer, and odd batches the server should never send are left out', function () {
  assert.deepStrictEqual(Sale.shelfExpiry({ stockQty: 3, batches: [batch('A', '2027-01-31', 3)] }, TODAY),
    { expiryDate: '2027-01-31', batchNumber: 'A', otherBatches: 0, expired: false, label: 'Exp 01-2027 \u00b7 Batch A' });
  var odd = [batch('BAD', '31-01-2027', 5), batch('ZERO', '2027-02-28', 0), batch('NEG', '2027-02-28', -2), batch('HALF', '2027-02-28', 1.5),
    { batchNumber: 'NODATE', received: 4 }, null, batch('OK', '2027-09-30', 2)];
  assert.strictEqual(shown(20, odd), '2027-09-30 OK +0');
});

test('asking changes nothing', function () {
  var product = { stockQty: 30, batches: ABC.slice() };
  var before = JSON.stringify(product);
  Sale.shelfExpiry(product, TODAY);
  assert.strictEqual(JSON.stringify(product), before);
});

var failed = 0;
tests.forEach(function (t) {
  try { t.fn(); console.log('ok   ' + t.name); } catch (e) { failed++; console.log('FAIL ' + t.name + '\n     ' + e.message); }
});
console.log(tests.length - failed + ' of ' + tests.length + ' passed');
process.exit(failed ? 1 : 0);
