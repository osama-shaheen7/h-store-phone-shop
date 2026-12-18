'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p3-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

test('phase3: 15000 sale, 13000 cost, 5000 cash => profit 2000, debt 10000, cash +5000 only', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '20000' });
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: '111', cost: '13000', salePrice: '15000',
    taxStatus: 'paid', method: 'cash',
  });
  assert.equal(app.stock.treasuryBalances().cash, P(7000));
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '15000' }],
    payments: { cash: '5000' }, customerName: 'عميل أ',
  });
  assert.equal(sale.salesTotalPiasters, P(15000));
  assert.equal(sale.profitPiasters, P(2000));
  assert.equal(sale.collectedPiasters, P(5000));
  assert.equal(sale.newDebtPiasters, P(10000));
  assert.deepEqual(sale.treasuryIncreases, { cash: P(5000), vodafone: 0, instapay: 0 });
  assert.equal(app.stock.treasuryBalances().cash, P(12000));
  assert.equal(app.stock.listStock('111').phones.length, 0);
  const debts = app.shop.listDebts();
  assert.equal(debts.length, 1);
  assert.equal(debts[0].remaining_amount_piasters, P(10000));
  app.close();
});

test('phase3: mixed payment, unpaid tax sells directly, oversell and overpayment rejected', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: '222', cost: '10000', salePrice: '12000',
    taxStatus: 'unpaid', opening: true,
  });
  // الضريبة مش مدفوعة حالة عادية: البيع يتم على طول من غير تأكيد
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '12000' }],
    payments: { cash: '5000', vodafone: '3000', instapay: '2000' },
    customerName: 'عميل ب',
  });
  assert.equal(sale.needsTaxConfirmation, undefined);
  assert.equal(sale.collectedPiasters, P(10000));
  assert.equal(sale.newDebtPiasters, P(2000));
  assert.deepEqual(app.stock.treasuryBalances(),
    { cash: P(5000), vodafone: P(3000), instapay: P(2000) });

  assert.throws(() => app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '12000' }],
    payments: { cash: '12000' },
  }), /مش متاح/);

  const acc = app.stock.purchaseAccessory({
    name: 'جراب', quantity: 2, unitCost: '50', salePrice: '80', opening: true,
  });
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 3, price: '80' }],
    payments: { cash: '240' },
  }), /أكبر من المتاح/);
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 1, price: '80' }],
    payments: { cash: '81' },
  }), /أكبر من إجمالي البيع/);
  app.close();
});

test('phase3: debt repayment by different method, overpayment rejected, idempotent sale', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'Samsung', imei1: '333', cost: '8000', salePrice: '10000',
    taxStatus: 'paid', opening: true,
  });
  const input = {
    items: [{ type: 'device', deviceEntryId: phone.id, price: '10000' }],
    payments: { cash: '4000' }, customerName: 'عميل ج', idempotencyKey: 'sale-once',
  };
  const sale = app.shop.createSale(input);
  const again = app.shop.createSale(input);
  assert.equal(again.duplicate, true);
  assert.equal(app.shop.listSales().length, 1);
  assert.equal(app.shop.listDebts().length, 1);

  const debt = app.shop.listDebts()[0];
  const pay = app.shop.payDebt({ debtId: debt.id, amount: '2500', method: 'vodafone' });
  assert.equal(pay.remainingPiasters, P(3500));
  assert.equal(app.stock.treasuryBalances().vodafone, P(2500));
  assert.throws(
    () => app.shop.payDebt({ debtId: debt.id, amount: '3500.01', method: 'cash' }),
    /أكبر من المتبقي/);
  app.shop.payDebt({ debtId: debt.id, amount: '3500', method: 'instapay' });
  assert.equal(app.shop.listDebts().length, 0);
  const statement = app.shop.customerStatement(sale.customerId);
  assert.equal(statement.openDebtPiasters, 0);
  assert.equal(statement.sales.length, 1);
  app.close();
});

test('phase3: frozen accessory cost; later purchase does not change old profit', () => {
  const app = fresh();
  const acc = app.stock.purchaseAccessory({
    name: 'شاحن', quantity: 10, unitCost: '50', salePrice: '80', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: acc.id, quantity: 5, price: '80' }],
    payments: { cash: '400' },
  });
  assert.equal(sale.profitPiasters, P(150));
  app.stock.purchaseAccessory({ name: 'شاحن', quantity: 10, unitCost: '60', opening: true });
  const item = app.stock.listStock('شاحن').accessories[0];
  assert.equal(item.quantity, 15);
  // (5*50 + 10*60) / 15 = 56.666.. => 5667 قرش
  assert.equal(item.avg_cost_piasters, 5667);
  const stored = app.shop.getSale(sale.saleId);
  assert.equal(stored.items[0].unit_cost_frozen_piasters, P(50));
  assert.equal(stored.items[0].profit_piasters, P(150));
  assert.equal(app.shop.report({}).salesProfitPiasters, P(150));
  app.close();
});
