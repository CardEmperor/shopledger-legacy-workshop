var test = require('node:test');
var assert = require('node:assert');

var ledger = require('../lib/ledger');
var inventory = require('../lib/inventory');
var orders = require('../lib/orders');
var invoice = require('../lib/invoice');
var reports = require('../lib/reports');

// Fresh copy of the sample data for every test; the file itself is never written
function sampleDb() {
  return JSON.parse(JSON.stringify(require('../data/db.json')));
}

test('settlement amounts sent as strings are added, not concatenated', function () {
  var db = sampleDb();
  var before = ledger.listCustomers(db)[0];
  ledger.recordSettlement(db, 1, '500', 'cash');
  ledger.recordSettlement(db, 1, '100.50', 'cash');
  var after = ledger.listCustomers(db)[0];
  assert.strictEqual(after.totalSettled, before.totalSettled + 600.5);
  assert.strictEqual(after.balance, 631.51);
  assert.strictEqual(db.settlements[0].amount, 100.5);
});

test('invalid settlement amounts are rejected without touching the balance', function () {
  ['abc', '', '0', '-5', '0.001', 'Infinity', null, undefined].forEach(function (bad) {
    var db = sampleDb();
    assert.strictEqual(ledger.recordSettlement(db, 1, bad).ok, false, String(bad));
    assert.deepStrictEqual(db, sampleDb());
  });
});

test('invoices agree with every saved order', function () {
  var recon = reports.getGstReconciliation(sampleDb());
  assert.strictEqual(recon.totalChecked, 8);
  assert.strictEqual(recon.mismatchCount, 0);
});

test('invoice prints the saved total, and flags one that does not match its lines', function () {
  var db = sampleDb();
  var order = orders.get(db, 1004);
  var html = invoice.render(order);
  assert.ok(html.indexOf('Invoice Total</td><td class="r">₹2194.50') !== -1);
  assert.strictEqual(html.indexOf('Reconciliation Notice'), -1);

  order.total = 2000;
  html = invoice.render(order);
  assert.ok(html.indexOf('Invoice Total</td><td class="r">₹2000.00') !== -1);
  assert.ok(html.indexOf('Reconciliation Notice') !== -1);
  assert.strictEqual(reports.getGstReconciliation(db).mismatchCount, 1);
});

test('cancelling restores stock once and leaves wholesale reservations alone', function () {
  var db = sampleDb();
  var rice = inventory.find(db.products, 1); // stock 18, reserved 2
  var items = [{ id: 1, qty: 5, price: 640 }];
  inventory.reserve(db.products, items);
  var order = orders.add(db, { items: items, total: 3360 });
  assert.strictEqual(rice.stock, 13);

  assert.ok(orders.cancel(db, order.id).ok);
  assert.strictEqual(rice.stock, 18);
  assert.strictEqual(rice.reserved, 2);

  assert.strictEqual(orders.cancel(db, order.id).ok, false);
  assert.strictEqual(rice.stock, 18);
});

test('all sellable stock can be sold, but no more', function () {
  var products = sampleDb().products; // rice: 16 sellable
  assert.ok(inventory.check(products, [{ id: 1, qty: 16 }]).ok);
  assert.ok(!inventory.check(products, [{ id: 1, qty: 17 }]).ok);
});

test('repeated lines for one product are checked together', function () {
  var products = sampleDb().products;
  assert.ok(inventory.check(products, [{ id: 1, qty: 8 }, { id: 1, qty: 8 }]).ok);
  assert.ok(!inventory.check(products, [{ id: 1, qty: 9 }, { id: 1, qty: 8 }]).ok);
});

function ids(list) {
  return list.map(function (o) { return o.id; });
}

test('orders sort newest first across months and years', function () {
  assert.deepStrictEqual(ids(orders.list(sampleDb())), [1008, 1007, 1006, 1005, 1004, 1003, 1002, 1001]);
});

test('date range filter is inclusive and chronological', function () {
  var db = sampleDb();
  assert.deepStrictEqual(ids(orders.list(db, { from: '2022-01-05', to: '2022-01-30' })), [1004, 1003, 1002]);
  assert.deepStrictEqual(ids(orders.list(db, { to: '31/12/2021' })), [1001]);
});
