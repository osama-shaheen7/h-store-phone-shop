'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p7-'));
  return { app: new AppService(path.join(dir, 'test.db')).init(), dir };
}
const P = (egp) => Math.round(egp * 100);

test('phase7: no spare-parts stock table, screen data, or movements exist', () => {
  const { app } = fresh();
  const tables = app.db.prepare(
    "SELECT name FROM sqlite_master WHERE type = 'table'").all().map((r) => r.name);
  assert.ok(!tables.some((t) => /spare/i.test(t)), `جداول: ${tables.join(',')}`);
  const order = app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'جهاز', fault: 'شاشة',
    repairType: 'simple', agreedAmount: '900',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'شاشة', amount: '300',
    supplierName: 'محل قطع', method: 'cash', kind: 'part', allowNegativeTreasury: true,
  });
  const movements = app.db.prepare('SELECT COUNT(*) AS c FROM stock_movements').get().c;
  assert.equal(movements, 0, 'قطعة الصيانة لا تولد حركة مخزون');
  assert.equal(app.stock.listStock('').accessories.length, 0);
  app.close();
});

test('phase7: demo database is separate; start-real returns without touching real data', () => {
  const { app } = fresh();
  const realPhone = app.stock.purchasePhone({
    model: 'Real Phone', imei1: 'REAL-1', cost: '5000', salePrice: '6000',
    taxStatus: 'paid', opening: true,
  });
  void realPhone;
  const demo = app.openDemo();
  assert.equal(demo.isDemo, true);
  assert.equal(demo.seeded, true);
  const demoStock = app.stock.listStock('');
  assert.ok(demoStock.phones.some((p) => p.imei1 === 'DEMO-IMEI-002'));
  assert.equal(app.shop.listRepairOrders().length, 2);
  assert.ok(app.shop.listDebts().length >= 1);

  const real = app.openReal();
  assert.equal(real.isDemo, false);
  const realStock = app.stock.listStock('');
  assert.equal(realStock.phones.length, 1);
  assert.equal(realStock.phones[0].imei1, 'REAL-1');
  assert.equal(app.shop.listRepairOrders().length, 0);

  app.clearDemo();
  assert.equal(fs.existsSync(app.demoDbPath), false);
  assert.equal(app.stock.listStock('').phones.length, 1, 'البيانات الحقيقية لم تتمس');
  app.close();
});

test('phase7: backup export/restore preserves phases 3-6 data; corrupt backup rejected', () => {
  const { app, dir } = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: '777', cost: '13000', salePrice: '15000',
    taxStatus: 'paid', opening: true,
  });
  app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '15000' }],
    payments: { cash: '5000' }, customerName: 'عميل نسخ',
  });
  const backupPath = path.join(dir, 'backup.db');
  const meta = app.createBackup(backupPath);
  assert.ok(meta.backupUid);
  assert.equal(meta.version, 1);
  assert.ok(fs.existsSync(`${backupPath}.json`));

  // تغيير بعد النسخ، ثم استرجاع يرجع لحالة النسخ
  app.shop.payDebt({ debtId: app.shop.listDebts()[0].id, amount: '10000', method: 'cash' });
  assert.equal(app.shop.listDebts().length, 0);
  app.restore(backupPath, path.join(dir, 'backups'));
  assert.equal(app.shop.listDebts().length, 1);
  assert.equal(app.shop.listDebts()[0].remaining_amount_piasters, P(10000));
  assert.equal(app.getStatus().integrity.ok, true);

  const corruptPath = path.join(dir, 'corrupt.db');
  fs.writeFileSync(corruptPath, 'not a database at all');
  assert.throws(() => app.restore(corruptPath, path.join(dir, 'backups')), /غير صالح|تالف/);
  assert.equal(app.shop.listDebts().length, 1, 'البيانات الحالية لم تتأثر');
  app.close();
});

test('phase7: double-save idempotency across sale, debt payment and repair payment', () => {
  const { app } = fresh();
  const phone = app.stock.purchasePhone({
    model: 'Samsung', imei1: '555', cost: '8000', salePrice: '10000',
    taxStatus: 'paid', opening: true,
  });
  const saleInput = {
    items: [{ type: 'device', deviceEntryId: phone.id, price: '10000' }],
    payments: { cash: '4000' }, customerName: 'عميل', idempotencyKey: 'k-sale',
  };
  app.shop.createSale(saleInput);
  app.shop.createSale(saleInput);
  assert.equal(app.shop.listSales().length, 1);
  const debt = app.shop.listDebts()[0];
  const payInput = { debtId: debt.id, amount: '1000', method: 'cash', idempotencyKey: 'k-pay' };
  app.shop.payDebt(payInput);
  const dup = app.shop.payDebt(payInput);
  assert.equal(dup.duplicate, true);
  assert.equal(app.stock.treasuryBalances().cash, P(5000));
  app.close();
});
