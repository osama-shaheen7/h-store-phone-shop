'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');
const { poundsToPiasters, normalizeDigits } = require('../src/db/validate');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p28-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

function phone(app, { imei, model, cost, price }) {
  return app.stock.purchasePhone({
    model, imei1: imei, cost, salePrice: price, taxStatus: 'unpaid', opening: true,
  });
}

test('v1.11: return of exchange replacement refunds difference and gives old device back', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const old11 = phone(app, { imei: '111', model: 'iPhone 11', cost: '8000', price: '9500' });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: old11.id, price: '9500' }],
    payments: { cash: '9500' },
  });
  const new13 = phone(app, { imei: '333', model: 'iPhone 13', cost: '20000', price: '23000' });
  const item11 = app.shop.getSale(sale.saleId).items[0];
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item11.id, quantity: 1 }],
    reason: 'استبدال', customerId: null,
    settlement: { mode: 'money', method: 'cash' },
    newSale: { items: [{ type: 'device', deviceEntryId: new13.id, price: '23000' }] },
  });
  assert.equal(ex.settlement.collectedPiasters, P(13500));
  assert.equal(app.stock.treasuryBalances().cash, P(50000 + 9500 + 13500));
  const detail = app.shop.getSale(ex.newSaleId);
  assert.equal(detail.exchangeOrigin.oldDeviceInStock, true);
  assert.equal(detail.exchangeOrigin.oldDevices[0].model, 'iPhone 11');
  // محاولة رد قيمة البديل كاملة بتترفض برسالة واضحة
  assert.throws(() => app.shop.returnSale({
    saleId: ex.newSaleId,
    items: [{ saleItemId: detail.items[0].id, quantity: 1 }],
    reason: 'رجع البديل', refundPayments: { cash: '23000' },
  }), /رد الفرق اللي دفعه العميل بس/);
  const ret = app.shop.returnSale({
    saleId: ex.newSaleId,
    items: [{ saleItemId: detail.items[0].id, quantity: 1 }],
    reason: 'رجع البديل وعايز جهازه القديم',
    refundPayments: { cash: '13500' },
  });
  assert.equal(ret.exchangeUnwind, true);
  assert.equal(ret.refundedPiasters, P(13500));
  // الخزنة رجعت زي بعد البيعة الأصلية بالظبط
  assert.equal(app.stock.treasuryBalances().cash, P(50000 + 9500));
  // القديم مع العميل (مش في المخزن)، البديل رجع المخزن
  assert.equal(app.stock.listStock('111').phones.length, 0);
  assert.equal(app.stock.listStock('333').phones.length, 1);
  // الربح = ربح البيعة الأصلية بس، وصافي المبيعات = 9500
  const report = app.shop.report({});
  assert.equal(report.salesProfitPiasters, P(1500));
  assert.equal(report.salesNetPiasters, P(9500));
  assert.equal(app.shop.getSale(sale.saleId).sale.status, 'completed');
  assert.equal(app.shop.getSale(ex.newSaleId).sale.status, 'returned');
  assert.equal(app.shop.listDebts().length, 0);
  app.close();
});

test('v1.11: unwind cheaper exchange collects back the refunded difference', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const oldPhone = phone(app, { imei: '111', model: 'iPhone 13', cost: '20000', price: '23000' });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: oldPhone.id, price: '23000' }],
    payments: { cash: '23000' },
  });
  const cheaper = phone(app, { imei: '222', model: 'iPhone 11', cost: '8000', price: '9500' });
  const item = app.shop.getSale(sale.saleId).items[0];
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال بأرخص', customerId: null,
    settlement: { mode: 'money', method: 'cash' },
    newSale: { items: [{ type: 'device', deviceEntryId: cheaper.id, price: '9500' }] },
  });
  assert.equal(ex.settlement.refundedPiasters, P(13500));
  const detail = app.shop.getSale(ex.newSaleId);
  const ret = app.shop.returnSale({
    saleId: ex.newSaleId,
    items: [{ saleItemId: detail.items[0].id, quantity: 1 }],
    reason: 'إلغاء الاستبدال',
    collectPayments: { cash: '13500' },
  });
  assert.equal(ret.exchangeUnwind, true);
  assert.equal(app.stock.treasuryBalances().cash, P(50000 + 23000));
  assert.equal(app.stock.listStock('111').phones.length, 0);
  assert.equal(app.stock.listStock('222').phones.length, 1);
  assert.equal(app.shop.report({}).salesProfitPiasters, P(3000));
  assert.equal(app.shop.report({}).salesNetPiasters, P(23000));
  app.close();
});

test('v1.11: Arabic-Indic and Eastern digits and commas accepted for money', () => {
  assert.equal(normalizeDigits('٢٢٬٠٠٠'), '22000');
  assert.equal(poundsToPiasters('٢٢٠٠٠'), P(22000));
  assert.equal(poundsToPiasters('۲۲,۰۰۰٫٥٠'), P(22000.5));
  assert.equal(poundsToPiasters('22,000'), P(22000));
  assert.throws(() => poundsToPiasters('٢٢الف'), /المبلغ مكتوب غلط/);
  const app = fresh();
  const p = phone(app, { imei: '999', model: 'iPhone 13', cost: '٢٠٠٠٠', price: '٢٣٠٠٠' });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: p.id, price: '٢٢٠٠٠' }],
    payments: { cash: '٢٢٬٠٠٠' },
  });
  assert.equal(sale.salesTotalPiasters, P(22000));
  assert.equal(sale.profitPiasters, P(2000));
  assert.equal(app.stock.treasuryBalances().cash, P(22000));
  app.close();
});
