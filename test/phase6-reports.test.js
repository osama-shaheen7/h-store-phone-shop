'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p6-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);
const today = () => {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};

test('phase6: expense reduces net profit, withdrawal only treasury, different methods', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: '111', cost: '13000', salePrice: '15000',
    taxStatus: 'paid', opening: true,
  });
  app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '15000' }],
    payments: { cash: '15000' },
  });
  app.shop.addExpense({ amount: '500', method: 'vodafone', category: 'كهرباء', allowNegativeTreasury: true });
  app.shop.addWithdrawal({ amount: '2000', method: 'cash', notes: 'مصروف شخصي' });
  const report = app.shop.report({});
  assert.equal(report.salesProfitPiasters, P(2000));
  assert.equal(report.expensesPiasters, P(500));
  assert.equal(report.withdrawalsPiasters, P(2000));
  assert.equal(report.netProfitPiasters, P(1500), 'المسحوب لا يخصم من الربح');
  assert.equal(app.stock.treasuryBalances().cash, P(13000));
  assert.equal(app.stock.treasuryBalances().vodafone, P(-500));
  app.close();
});

test('phase6: day closing with cash shortage settlement and closed-day guard', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '1000' });
  const phone = app.stock.purchasePhone({
    model: 'Samsung', imei1: '222', cost: '8000', salePrice: '10000',
    taxStatus: 'paid', opening: true,
  });
  app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '10000' }],
    payments: { cash: '10000' },
  });
  // الرصيد الحسابي 11000، العد الفعلي 10900، عجز 100
  assert.throws(
    () => app.shop.closeDay({ businessDate: today(), counted: { cash: '10900' } }),
    /سبب التسوية/);
  const closing = app.shop.closeDay({
    businessDate: today(), counted: { cash: '10900' },
    varianceReason: 'عجز عد موثق',
  });
  assert.equal(closing.bookBalances.cash, P(11000));
  assert.equal(closing.variance.cash, P(-100));
  assert.equal(closing.endBalances.cash, P(10900));
  assert.equal(closing.totals.salesNetPiasters, P(10000));
  assert.equal(app.stock.treasuryBalances().cash, P(10900));

  // تسجيل بتاريخ اليوم المقفل من غير سبب تصحيح مرفوض، وبسبب مسموح وموثق
  assert.throws(
    () => app.shop.addExpense({ amount: '50', method: 'cash', expenseAt: today() }),
    /مقفل/);
  app.shop.addExpense({
    amount: '50', method: 'cash', expenseAt: today(),
    correctionReason: 'مصروف اتنسى واتسجل بعد التقفيل',
  });
  assert.equal(app.stock.treasuryBalances().cash, P(10850));
  app.close();
});

test('phase6: opening customer debt and supplier due without fake profit or treasury effect', () => {
  const app = fresh();
  const debt = app.shop.createManualDebt({
    customerName: 'عميل دفتر', amount: '3000', sourceType: 'opening',
    reason: 'دين من الدفتر',
  });
  const due = app.shop.createOpeningSupplierDue({
    supplierName: 'مورد دفتر', amount: '4000',
  });
  assert.equal(app.shop.listDebts()[0].remaining_amount_piasters, P(3000));
  assert.equal(app.stock.supplierStatement(due.supplierId).balanceOwedPiasters, P(4000));
  assert.deepEqual(app.stock.treasuryBalances(), { cash: 0, vodafone: 0, instapay: 0 });
  assert.equal(app.shop.report({}).netProfitPiasters, 0);
  app.shop.payDebt({ debtId: debt.id, amount: '3000', method: 'cash' });
  assert.equal(app.stock.treasuryBalances().cash, P(3000));
  app.close();
});

test('phase6: monthly report figures trace to operations; dashboard and audit search', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: '999', cost: '13000', salePrice: '15000',
    taxStatus: 'unpaid', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '15000' }],
    payments: { cash: '5000' }, customerName: 'عميل تقرير',
  });
  const month = today().slice(0, 7);
  const report = app.shop.report({ from: `${month}-01`, to: today() });
  assert.equal(report.salesNetPiasters, P(15000));
  assert.equal(report.salesProfitPiasters, P(2000));
  assert.equal(report.newDebtsPiasters, P(10000));
  assert.equal(report.remainingDebtsPiasters, P(10000));
  assert.equal(report.topModels[0].model, 'iPhone 12');
  assert.equal(report.salesByMethod.cash, P(5000));

  const dash = app.shop.dashboard();
  assert.equal(dash.salesTodayPiasters, P(15000));
  assert.equal(dash.totalCustomerDebtsPiasters, P(10000));
  assert.equal(dash.backupReminder, true);

  const log = app.shop.auditLog({ search: sale.saleId });
  assert.ok(log.some((row) => row.action === 'sale_created'));
  const history = app.shop.deviceHistory('999');
  assert.equal(history.entries[0].purchase_cost_piasters, P(13000));
  assert.equal(history.sales[0].customer_name, 'عميل تقرير');
  assert.equal(history.sales[0].unit_price_piasters, P(15000));
  app.close();
});

test('phase6: settings shop name and first screen', () => {
  const app = fresh();
  assert.equal(app.shop.getSettings().shop_name, 'H store');
  app.shop.updateSettings({ shopName: 'محل النور', firstScreen: 'stock' });
  assert.equal(app.getStatus().shopName, 'محل النور');
  assert.equal(app.getStatus().firstScreen, 'stock');
  app.close();
});
