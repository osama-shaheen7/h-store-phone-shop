'use strict';

// اختبارات تراجع بعد مراجعة خارجية (Claude):
// معالج نماذج مكرر في الواجهة، بيع نفس الجهاز مرتين في عملية واحدة،
// وحراس تأكيد للبيع بصفر/تحت التكلفة وللخزنة بالسالب.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p8-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);
function count(app, table) {
  return app.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
}
function assertNeedsConfirmation(fn, flag) {
  assert.throws(fn, (err) => {
    assert.equal(err.code, 'NEEDS_CONFIRMATION');
    assert.equal(err.confirmFlag, flag);
    return true;
  });
}

test('regression: renderer.js has exactly one formHandler definition', () => {
  const src = fs.readFileSync(
    path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');
  const defs = src.match(/function\s+formHandler\s*\(/g) || [];
  assert.equal(defs.length, 1, 'تعريف واحد بس لمعالج النماذج');
  assert.ok(!src.includes('[object Promise]'));
  // المعالج الموحد: انتظار، منع إرسال مزدوج، مسح النموذج بعد النجاح بس
  assert.match(src, /dataset\.submitting/);
  assert.match(src, /btn\.disabled = true/);
});

test('regression: same device twice in one sale is rejected, no partial writes', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'DUP-1', cost: '13000', salePrice: '15000',
    taxStatus: 'paid', opening: true,
  });
  const before = {
    sales: count(app, 'sales'), items: count(app, 'sale_items'),
    treasury: count(app, 'treasury_movements'), debts: count(app, 'debts'),
  };
  assert.throws(() => app.shop.createSale({
    items: [
      { type: 'device', deviceEntryId: phone.id, price: '15000' },
      { type: 'device', deviceEntryId: phone.id, price: '15000' },
    ],
    payments: { cash: '30000' },
  }), /متكرر مرتين/);
  assert.equal(count(app, 'sales'), before.sales);
  assert.equal(count(app, 'sale_items'), before.items);
  assert.equal(count(app, 'treasury_movements'), before.treasury);
  assert.equal(count(app, 'debts'), before.debts);
  assert.equal(app.stock.listStock('DUP-1').phones.length, 1, 'الجهاز لسه في المخزن');
  app.close();
});

test('regression: duplicate accessory line in one sale is rejected, no oversell', () => {
  const app = fresh();
  const acc = app.stock.purchaseAccessory({
    name: 'جراب', quantity: 5, unitCost: '50', salePrice: '80', opening: true,
  });
  assert.throws(() => app.shop.createSale({
    items: [
      { type: 'accessory', accessoryId: acc.id, quantity: 3, price: '80' },
      { type: 'accessory', accessoryId: acc.id, quantity: 3, price: '80' },
    ],
    payments: { cash: '480' },
  }), /متكرر/);
  assert.equal(count(app, 'sales'), 0);
  assert.equal(app.stock.listStock('جراب').accessories[0].quantity, 5);
  // سطر واحد بالكمية الكاملة شغال عادي
  const sale = app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 5, price: '80' }],
    payments: { cash: '400' },
  });
  assert.equal(sale.salesTotalPiasters, P(400));
  assert.equal(app.stock.listStock('جراب').accessories[0].quantity, 0);
  app.close();
});

test('guard: zero-price and below-cost sales need explicit confirmation', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'ZERO-1', cost: '9000', salePrice: '10000',
    taxStatus: 'paid', opening: true,
  });
  // سعر صفر من غير تأكيد: يترفض ولا يتسجل شيء
  assertNeedsConfirmation(() => app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '0' }],
    payments: {},
  }), 'allowZeroOrBelowCostSale');
  assert.equal(count(app, 'sales'), 0);
  assert.equal(app.stock.listStock('ZERO-1').phones.length, 1);

  // تحت التكلفة من غير تأكيد: يترفض برضه
  assertNeedsConfirmation(() => app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '8000' }],
    payments: { cash: '8000' },
  }), 'allowZeroOrBelowCostSale');
  assert.equal(count(app, 'sales'), 0);

  // مع التأكيد الصريح: يمشي والخسارة ظاهرة في الربح
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '8000' }],
    payments: { cash: '8000' },
    allowZeroOrBelowCostSale: true,
  });
  assert.equal(sale.profitPiasters, P(-1000));
  assert.equal(app.stock.listStock('ZERO-1').phones.length, 0);

  // بيع بسعر طبيعي فوق التكلفة لا يحتاج تأكيدًا
  const phone2 = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'ZERO-2', cost: '9000', salePrice: '10000',
    taxStatus: 'paid', opening: true,
  });
  const normal = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone2.id, price: '10000' }],
    payments: { cash: '10000' },
  });
  assert.equal(normal.profitPiasters, P(1000));
  app.close();
});

test('guard: purchase/payment driving treasury negative needs explicit confirmation', () => {
  const app = fresh();
  // شراء كاش والخزنة فاضية: يترفض من غير تأكيد، ولا أثر جزئي
  assertNeedsConfirmation(() => app.stock.purchasePhone({
    model: 'Samsung A15', imei1: 'NEG-1', cost: '8000', method: 'cash',
  }), 'allowNegativeTreasury');
  assert.equal(app.stock.listStock('NEG-1').phones.length, 0);
  assert.equal(count(app, 'purchases'), 0);
  assert.equal(count(app, 'treasury_movements'), 0);
  assert.deepEqual(app.stock.treasuryBalances(), { cash: 0, vodafone: 0, instapay: 0 });

  // مع التأكيد: يمشي والرصيد يبقى سالبًا بوعي صاحب المحل
  app.stock.purchasePhone({
    model: 'Samsung A15', imei1: 'NEG-1', cost: '8000', method: 'cash',
    allowNegativeTreasury: true,
  });
  assert.equal(app.stock.treasuryBalances().cash, P(-8000));

  // مصروف يزود السالب: يترفض من غير تأكيد ويمشي معاه
  assertNeedsConfirmation(
    () => app.shop.addExpense({ amount: '500', method: 'cash', category: 'كهرباء' }),
    'allowNegativeTreasury');
  assert.equal(count(app, 'expenses'), 0);
  app.shop.addExpense({
    amount: '500', method: 'cash', category: 'كهرباء', allowNegativeTreasury: true,
  });
  assert.equal(app.stock.treasuryBalances().cash, P(-8500));

  // دفع في حدود الرصيد لا يحتاج تأكيدًا
  app.shop.setOpeningTreasury({ method: 'vodafone', amount: '1000' });
  app.shop.addExpense({ amount: '400', method: 'vodafone', category: 'إنترنت' });
  assert.equal(app.stock.treasuryBalances().vodafone, P(600));
  app.close();
});

test('guard: supplier payment driving treasury negative needs confirmation', () => {
  const app = fresh();
  const supplier = app.stock.createSupplier({ name: 'مورد', type: 'goods' });
  app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'NEG-2', cost: '20000', paid: '0',
    method: 'cash', supplierId: supplier.id,
  });
  const open = app.stock.listOpenPurchases();
  assert.equal(open.length, 1);
  assertNeedsConfirmation(
    () => app.stock.paySupplier({ purchaseId: open[0].id, amount: '5000', method: 'cash' }),
    'allowNegativeTreasury');
  assert.equal(app.stock.supplierStatement(supplier.id).balanceOwedPiasters, P(20000));
  app.stock.paySupplier({
    purchaseId: open[0].id, amount: '5000', method: 'cash', allowNegativeTreasury: true,
  });
  assert.equal(app.stock.supplierStatement(supplier.id).balanceOwedPiasters, P(15000));
  assert.equal(app.stock.treasuryBalances().cash, P(-5000));
  app.close();
});
