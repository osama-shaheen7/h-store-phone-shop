'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p5-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

test('phase5: simple repair, part 300, deposit, delivery remainder, revenue timing', () => {
  const app = fresh();
  const parts = app.stock.createSupplier({ name: 'محل قطع', type: 'repair_parts' });
  const order = app.shop.createRepairOrder({
    customerName: 'عميل صيانة', deviceDescription: 'Samsung A15',
    fault: 'تغيير شاشة', repairType: 'simple', agreedAmount: '900',
  });
  assert.equal(order.orderNumber, 1);
  const cost = app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'شاشة', amount: '300', kind: 'part',
  });
  // v1.7: التكلفة بتتجمع على حساب محل قطع الغيار الثابت للتسوية الشهرية،
  // فالخزنة ما بتتأثرش وقت تسجيل التكلفة.
  assert.equal(cost.remainingPiasters, P(300));
  assert.equal(app.stock.treasuryBalances().cash, 0);
  assert.equal(app.stock.supplierStatement(parts.id).balanceOwedPiasters, P(300),
    'أول محل قطع بيبقى هو المحل الثابت');
  // القطعة لا تدخل المخزن إطلاقًا
  assert.equal(app.stock.listStock('').accessories.length, 0);
  assert.equal(app.stock.listStock('شاشة').accessories.length, 0);

  app.shop.addRepairPayment({ repairOrderId: order.id, amount: '200', method: 'cash' });
  // العربون تحصيل مقدم، لا إيراد ولا ربح قبل التسليم
  let report = app.shop.report({});
  assert.equal(report.repairRevenuePiasters, 0);
  assert.equal(report.repairProfitPiasters, 0);
  assert.equal(report.collectionsTotalPiasters, P(200));

  const delivered = app.shop.deliverRepair({
    repairOrderId: order.id, payments: { vodafone: '700' },
    keepDirectCostPayable: true,
  });
  assert.equal(delivered.revenuePiasters, P(900));
  assert.equal(delivered.directCostPiasters, P(300));
  assert.equal(delivered.profitPiasters, P(600));
  assert.equal(delivered.newDebtPiasters, 0);
  report = app.shop.report({});
  assert.equal(report.repairProfitPiasters, P(600));
  assert.equal(app.stock.treasuryBalances().cash, P(200));
  assert.equal(app.stock.treasuryBalances().vodafone, P(700));
  // التسوية الشهرية بتنقص الخزنة والمستحق بس، الربح ثابت.
  app.shop.settleRepairShop({ role: 'parts', method: 'cash', allowNegativeTreasury: true });
  assert.equal(app.stock.treasuryBalances().cash, P(-100));
  assert.equal(app.shop.report({}).repairProfitPiasters, P(600));
  app.close();
});

test('phase5: delivery with remainder creates debt; unpaid direct cost stays payable (v1.8 no gate)', () => {
  const app = fresh();
  const order = app.shop.createRepairOrder({
    customerName: 'عميل ب', deviceDescription: 'iPhone 11', fault: 'بطارية',
    repairType: 'simple', agreedAmount: '1000',
  });
  const cost = app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'بطارية', amount: '400',
    paid: '0', supplierName: 'محل قطع آجل', kind: 'part',
  });
  assert.equal(cost.remainingPiasters, P(400));
  // v1.8: مفيش بوابة — المستحق للمحل الثابت بيبقى للتسوية الشهرية افتراضيًا.
  const delivered = app.shop.deliverRepair({
    repairOrderId: order.id, payments: { cash: '600' },
  });
  assert.equal(delivered.profitPiasters, P(600));
  assert.equal(delivered.newDebtPiasters, P(400));
  assert.equal(app.shop.listDebts().length, 1);
  assert.equal(app.shop.listOpenRepairCosts().length, 1);
  app.shop.payRepairCost({ costId: cost.id, amount: '400', method: 'cash' });
  assert.equal(app.shop.listOpenRepairCosts().length, 0);
  assert.equal(app.shop.report({}).repairProfitPiasters, P(600), 'سداد المحل لا يغير الربح');
  app.close();
});

test('phase5: heavy repair external 800 on credit, customer 1200, profit 400 at delivery', () => {
  const app = fresh();
  const external = app.stock.createSupplier({ name: 'محل خارجي', type: 'external_repair' });
  const order = app.shop.createRepairOrder({
    customerName: 'عميل تقيل', deviceDescription: 'iPhone 11', fault: 'بوردة',
    repairType: 'heavy', agreedAmount: '1200', externalSupplierId: external.id,
  });
  app.shop.setRepairStatus({ repairOrderId: order.id, status: 'sent_external' });
  const cost = app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'حساب المحل الخارجي', amount: '800',
    paid: '0', supplierId: external.id, kind: 'external',
  });
  assert.equal(app.stock.supplierStatement(external.id).balanceOwedPiasters, P(800));
  app.shop.setRepairStatus({ repairOrderId: order.id, status: 'returned_external' });
  app.shop.setRepairStatus({ repairOrderId: order.id, status: 'ready' });
  const delivered = app.shop.deliverRepair({
    repairOrderId: order.id, payments: { cash: '1200' }, keepDirectCostPayable: true,
  });
  assert.equal(delivered.profitPiasters, P(400));
  assert.equal(app.shop.report({}).repairProfitPiasters, P(400));
  assert.equal(app.stock.supplierStatement(external.id).balanceOwedPiasters, P(800));

  app.shop.payRepairCost({ costId: cost.id, amount: '800', method: 'instapay', allowNegativeTreasury: true });
  assert.equal(app.stock.supplierStatement(external.id).balanceOwedPiasters, 0);
  assert.equal(app.stock.treasuryBalances().instapay, P(-800));
  assert.equal(app.shop.report({}).repairProfitPiasters, P(400), 'سداد الخارجي لا يغير الربح');
  app.close();
});

test('phase5: external cost adjustment warns on loss', () => {
  const app = fresh();
  const order = app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'جهاز', fault: 'عطل',
    repairType: 'heavy', agreedAmount: '1000',
  });
  const cost = app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'حساب خارجي', amount: '700',
    paid: '0', supplierName: 'خارجي', kind: 'external',
  });
  assert.equal(cost.lossWarning, false);
  const adjusted = app.shop.adjustRepairDirectCost({
    costId: cost.id, newAmount: '1100', reason: 'بعد الفحص ظهر عطل إضافي',
  });
  assert.equal(adjusted.lossWarning, true);
  assert.equal(adjusted.expectedProfitPiasters, P(-100));
  app.close();
});

test('phase5: unrepaired close-out settles deposit, records cost loss, no fake profit', () => {
  const app = fresh();
  const order = app.shop.createRepairOrder({
    customerName: 'عميل رفض', deviceDescription: 'جهاز', fault: 'عطل',
    repairType: 'simple', agreedAmount: '900',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'قطعة اتشرت', amount: '300', kind: 'part',
  });
  app.shop.addRepairPayment({ repairOrderId: order.id, amount: '500', method: 'cash' });
  // تسوية: رد 300 + مقابل كشف 200 = العربون 500
  const closed = app.shop.closeRepairNotRepaired({
    repairOrderId: order.id, reason: 'العميل رفض الإصلاح',
    refundAmount: '300', refundMethod: 'cash', inspectionFee: '200',
    keepDirectCostPayable: true, allowNegativeTreasury: true,
  });
  assert.equal(closed.status, 'not_repaired');
  assert.equal(closed.revenuePiasters, P(200));
  assert.equal(closed.directCostPiasters, P(300));
  assert.equal(closed.profitPiasters, P(-100));
  assert.equal(app.shop.report({}).repairProfitPiasters, P(-100));
  // الخزنة قبل التسوية: +500 عربون -300 رد = 200، والقطعة مستحقة للمحل الثابت
  assert.equal(app.stock.treasuryBalances().cash, P(200));
  app.shop.settleRepairShop({ role: 'parts', method: 'cash', allowNegativeTreasury: true });
  assert.equal(app.stock.treasuryBalances().cash, P(-100));
  app.close();
});
