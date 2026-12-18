'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p4-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

function sellPhone(app, { imei = '111', cost = '13000', price = '15000', payments = { cash: '5000' } } = {}) {
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: imei, cost, salePrice: price,
    taxStatus: 'paid', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price }],
    payments, customerName: 'عميل مرتجع',
  });
  return { phone, sale };
}

test('phase4: cancel before collection reverses stock, profit and debt', () => {
  const app = fresh();
  const { sale } = sellPhone(app, { payments: {} });
  assert.equal(sale.newDebtPiasters, P(15000));
  const item = app.shop.getSale(sale.saleId).items[0];
  const ret = app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'العميل تراجع قبل الاستلام',
  });
  assert.equal(ret.type, 'cancel_sale');
  assert.equal(ret.debtCancelledPiasters, P(15000));
  assert.equal(ret.refundedPiasters, 0);
  assert.equal(app.stock.listStock('111').phones.length, 1);
  assert.equal(app.shop.listDebts().length, 0);
  assert.equal(app.shop.report({}).salesProfitPiasters, 0);
  assert.equal(app.shop.getSale(sale.saleId).sale.status, 'cancelled');
  app.close();
});

test('phase4: cancel after partial debt collection refunds collected and cancels rest', () => {
  const app = fresh();
  const { sale } = sellPhone(app); // دفع 5000، دين 10000
  const debt = app.shop.listDebts()[0];
  app.shop.payDebt({ debtId: debt.id, amount: '4000', method: 'vodafone' });
  assert.equal(app.stock.treasuryBalances().cash, P(5000));
  assert.equal(app.stock.treasuryBalances().vodafone, P(4000));

  const item = app.shop.getSale(sale.saleId).items[0];
  // المحصل فعليًا 9000، والدين المتبقي 6000
  const ret = app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'رجع الجهاز',
    refundPayments: { cash: '5000', vodafone: '4000' },
    debtCancelled: '6000',
  });
  assert.equal(ret.returnValuePiasters, P(15000));
  assert.equal(ret.refundedPiasters, P(9000));
  assert.equal(ret.debtCancelledPiasters, P(6000));
  assert.deepEqual(app.stock.treasuryBalances(), { cash: 0, vodafone: 0, instapay: 0 });
  assert.equal(app.shop.listDebts().length, 0);
  assert.equal(app.stock.listStock('111').phones.length, 1);
  assert.equal(app.shop.report({}).salesProfitPiasters, 0);
  app.close();
});

test('phase4: return with credit balance, then credit used in later sale and refunded', () => {
  const app = fresh();
  const { sale } = sellPhone(app, { payments: { cash: '15000' } });
  const item = app.shop.getSale(sale.saleId).items[0];
  const ret = app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'مرتجع برصيد دائن',
    creditAmount: '15000',
  });
  assert.equal(ret.creditPiasters, P(15000));
  assert.equal(app.stock.treasuryBalances().cash, P(15000), 'الفلوس لسه في الخزنة');
  let statement = app.shop.customerStatement(sale.customerId);
  assert.equal(statement.creditPiasters, P(15000));

  const acc = app.stock.purchaseAccessory({
    name: 'سماعة', quantity: 1, unitCost: '200', salePrice: '300', opening: true,
  });
  const sale2 = app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 1, price: '300' }],
    payments: {}, creditUsed: '300', customerId: sale.customerId,
  });
  assert.equal(sale2.collectedPiasters, 0);
  assert.equal(sale2.newDebtPiasters, 0);
  statement = app.shop.customerStatement(sale.customerId);
  assert.equal(statement.creditPiasters, P(14700));

  app.shop.refundCustomerCredit({
    customerId: sale.customerId, amount: '14700', method: 'cash',
  });
  assert.equal(app.shop.customerStatement(sale.customerId).creditPiasters, 0);
  assert.equal(app.stock.treasuryBalances().cash, P(300));
  app.close();
});

test('phase4: partial accessory return reverses only returned part', () => {
  const app = fresh();
  const acc = app.stock.purchaseAccessory({
    name: 'جراب', quantity: 10, unitCost: '50', salePrice: '80', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 5, price: '80' }],
    payments: { cash: '400' },
  });
  assert.equal(sale.profitPiasters, P(150));
  const item = app.shop.getSale(sale.saleId).items[0];
  const ret = app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: item.id, quantity: 2 }],
    reason: 'رجع قطعتين',
    refundPayments: { cash: '160' },
  });
  assert.equal(ret.type, 'return_partial');
  assert.equal(ret.profitReversedPiasters, P(60));
  assert.equal(app.stock.listStock('جراب').accessories[0].quantity, 7);
  assert.equal(app.stock.treasuryBalances().cash, P(240));
  assert.equal(app.shop.report({}).salesProfitPiasters, P(90));
  assert.equal(app.shop.getSale(sale.saleId).sale.status, 'partially_returned');
  app.close();
});

test('phase4: refund without return keeps stock and cost, reduces profit once', () => {
  const app = fresh();
  const { sale } = sellPhone(app, { payments: { cash: '15000' } });
  const refund = app.shop.refundWithoutReturn({
    saleId: sale.saleId, amount: '500', method: 'cash', reason: 'خصم اتفاقي',
  });
  assert.equal(refund.amountPiasters, P(500));
  assert.equal(app.stock.listStock('111').phones.length, 0, 'الجهاز ما رجعش المخزون');
  assert.equal(app.stock.treasuryBalances().cash, P(14500));
  assert.equal(app.shop.report({}).salesProfitPiasters, P(1500));
  app.close();
});

test('phase4: damaged return is not available for sale', () => {
  const app = fresh();
  const { sale } = sellPhone(app, { payments: { cash: '15000' } });
  const item = app.shop.getSale(sale.saleId).items[0];
  app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: item.id, quantity: 1, resellable: false }],
    reason: 'رجع مكسور',
    refundPayments: { cash: '15000' },
  });
  assert.equal(app.stock.listStock('111').phones.length, 0);
  const history = app.shop.deviceHistory('111');
  assert.equal(history.entries[0].status, 'damaged');
  app.close();
});

test('phase4: exchange with price difference settles as linked return plus sale', () => {
  const app = fresh();
  const { sale } = sellPhone(app, { payments: { cash: '15000' } });
  const other = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: '222', cost: '16000', salePrice: '18000',
    taxStatus: 'paid', opening: true,
  });
  const item = app.shop.getSale(sale.saleId).items[0];
  const exchange = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال بموديل أعلى',
    creditAmount: '15000',
    newSale: {
      items: [{ type: 'device', deviceEntryId: other.id, price: '18000' }],
      payments: { cash: '3000' }, creditUsed: '15000',
    },
  });
  assert.equal(exchange.newSale.salesTotalPiasters, P(18000));
  assert.equal(exchange.newSale.newDebtPiasters, 0);
  assert.equal(app.stock.listStock('111').phones.length, 1, 'الأول رجع المخزون');
  assert.equal(app.stock.listStock('222').phones.length, 0, 'التاني اتباع');
  assert.equal(app.stock.treasuryBalances().cash, P(18000));
  app.close();
});

test('phase4: supplier return reduces stock and liability, refund is receipt', () => {
  const app = fresh();
  const supplier = app.stock.createSupplier({ name: 'مورد', type: 'goods' });
  app.stock.purchaseAccessory({
    name: 'اسكرينة', quantity: 10, unitCost: '100', salePrice: '150',
    supplierId: supplier.id, paid: '600', method: 'cash', allowNegativeTreasury: true,
  });
  const purchase = app.shop.listPurchases()[0];
  const line = app.shop.getPurchase(purchase.id).items[0];
  // مرتجع 4 قطع بقيمة 400: تخفيض مستحق 400 (المتبقي أصلًا 400)
  const ret = app.shop.returnToSupplier({
    purchaseId: purchase.id,
    items: [{ purchaseItemId: line.id, quantity: 4 }],
    reason: 'عيب تصنيع',
  });
  assert.equal(ret.returnValuePiasters, P(400));
  assert.equal(ret.liabilityReducedPiasters, P(400));
  assert.equal(app.stock.listStock('اسكرينة').accessories[0].quantity, 6);
  assert.equal(app.stock.supplierStatement(supplier.id).balanceOwedPiasters, 0);
  assert.equal(app.stock.treasuryBalances().cash, P(-600));

  // مرتجع تاني مع استرداد نقدي
  const ret2 = app.shop.returnToSupplier({
    purchaseId: purchase.id,
    items: [{ purchaseItemId: line.id, quantity: 2 }],
    reason: 'عيب تصنيع',
    refundAmount: '200', refundMethod: 'cash',
  });
  assert.equal(ret2.refundedPiasters, P(200));
  assert.equal(app.stock.treasuryBalances().cash, P(-400));
  assert.equal(app.stock.listStock('اسكرينة').accessories[0].quantity, 4);
  app.close();
});
