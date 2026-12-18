'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { openDatabase, runMigrations } = require('../src/db/database');
const { StockService } = require('../src/services/stockService');

function freshService() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p2-'));
  const db = openDatabase(path.join(dir, 'test.db'));
  runMigrations(db);
  return { db, stock: new StockService(db) };
}

function count(db, table) {
  return db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get().c;
}

test('two phones of same model at different costs are independent units', () => {
  const { db, stock } = freshService();
  stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 12', imei1: '111', cost: '15000', salePrice: '17000', taxStatus: 'paid', batteryPercent: 87, storage: '128 جيجا' });
  stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 12', imei1: '222', cost: '15500', salePrice: '17000', taxStatus: 'unpaid', batteryPercent: 91, storage: '128 جيجا' });
  const { phones } = stock.listStock('iPhone 12');
  assert.equal(phones.length, 2);
  const costs = phones.map((p) => p.purchase_cost_piasters).sort((a, b) => a - b);
  assert.deepEqual(costs, [1500000, 1550000]);
  assert.deepEqual(phones.map((p) => p.expected_profit_piasters).sort((a, b) => a - b), [150000, 200000]);
  // بحث برقم IMEI
  assert.equal(stock.listStock('222').phones.length, 1);
  db.close();
});

test('buying a phone cash decreases treasury cash by exactly the paid amount', () => {
  const { db, stock } = freshService();
  assert.deepEqual(stock.treasuryBalances(), { cash: 0, vodafone: 0, instapay: 0 });
  stock.purchasePhone({ allowNegativeTreasury: true, model: 'Samsung A15', imei1: '333', cost: '8000', method: 'cash' });
  assert.equal(stock.treasuryBalances().cash, -800000);
  assert.equal(stock.treasuryBalances().vodafone, 0);
  // دفع جزئي بفودافون كاش: الخزنة تنقص بالمدفوع بس، والباقي التزام
  const supplier = stock.createSupplier({ name: 'مورد بضاعة', type: 'goods' });
  stock.purchasePhone({ allowNegativeTreasury: true, model: 'Samsung A16', imei1: '444', cost: '10000', paid: '4000', method: 'vodafone', supplierId: supplier.id });
  assert.equal(stock.treasuryBalances().vodafone, -400000);
  const statement = stock.supplierStatement(supplier.id);
  assert.equal(statement.balanceOwedPiasters, 600000);
  db.close();
});

test('partial credit purchase then later supplier payment; overpayment rejected', () => {
  const { db, stock } = freshService();
  const supplier = stock.createSupplier({ name: 'تاجر جملة', type: 'goods' });
  stock.purchasePhone({ allowNegativeTreasury: true,
    model: 'iPhone 13', imei1: '555', cost: '20000', paid: '12000',
    method: 'cash', supplierId: supplier.id,
  });
  const open = stock.listOpenPurchases();
  assert.equal(open.length, 1);
  assert.equal(open[0].remaining_piasters, 800000);

  stock.paySupplier({ allowNegativeTreasury: true, purchaseId: open[0].id, amount: '5000', method: 'instapay' });
  assert.equal(stock.supplierStatement(supplier.id).balanceOwedPiasters, 300000);
  assert.equal(stock.treasuryBalances().cash, -1200000);
  assert.equal(stock.treasuryBalances().instapay, -500000);
  // السداد لا يغير تكلفة الجهاز ولا ربحه المتوقع
  assert.equal(stock.listStock('555').phones[0].purchase_cost_piasters, 2000000);

  assert.throws(
    () => stock.paySupplier({ allowNegativeTreasury: true, purchaseId: open[0].id, amount: '3000.01', method: 'cash' }),
    /أكبر من المتبقي/
  );
  assert.equal(stock.supplierStatement(supplier.id).balanceOwedPiasters, 300000);

  stock.paySupplier({ allowNegativeTreasury: true, purchaseId: open[0].id, amount: '3000', method: 'cash' });
  assert.equal(stock.supplierStatement(supplier.id).balanceOwedPiasters, 0);
  assert.equal(stock.listOpenPurchases().length, 0);
  assert.equal(stock.listSuppliers()[0].balance_owed_piasters, 0);
  db.close();
});

test('weighted average cost of accessories, in piasters', () => {
  const { db, stock } = freshService();
  stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'شاحن سريع', quantity: 10, unitCost: '50', salePrice: '80' });
  stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'شاحن سريع', quantity: 10, unitCost: '60' });
  let item = stock.listStock('شاحن').accessories[0];
  assert.equal(item.quantity, 20);
  assert.equal(item.avg_cost_piasters, 5500); // 55 جنيه

  const second = freshService();
  second.stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'جراب', quantity: 10, unitCost: '50' });
  second.stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'جراب', quantity: 30, unitCost: '60' });
  item = second.stock.listStock('جراب').accessories[0];
  assert.equal(item.quantity, 40);
  assert.equal(item.avg_cost_piasters, 5750); // 57.50 جنيه
  db.close();
  second.db.close();
});

test('duplicate IMEI in stock, invalid battery, and overpayment are rejected atomically', () => {
  const { db, stock } = freshService();
  stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 11', imei1: '999', cost: '9000' });
  const before = {
    entries: count(db, 'device_stock_entries'),
    purchases: count(db, 'purchases'),
    treasury: count(db, 'treasury_movements'),
    movements: count(db, 'stock_movements'),
  };
  assert.throws(
    () => stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 11', imei1: '999', cost: '8500' }),
    /موجود في المخزن/
  );
  assert.throws(
    () => stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 11', imei1: '888', cost: '8500', batteryPercent: 101 }),
    /0 إلى 100/
  );
  assert.throws(
    () => stock.purchasePhone({ allowNegativeTreasury: true, model: 'iPhone 11', imei1: '777', cost: '8500', paid: '9000' }),
    /أكبر من إجمالي الشراء/
  );
  assert.throws(
    () => stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'سماعة', quantity: 2, unitCost: '100', paid: '250' }),
    /أكبر من إجمالي الشراء/
  );
  // لا كتابة جزئية من أي محاولة فاشلة
  assert.equal(count(db, 'device_stock_entries'), before.entries);
  assert.equal(count(db, 'purchases'), before.purchases);
  assert.equal(count(db, 'treasury_movements'), before.treasury);
  assert.equal(count(db, 'stock_movements'), before.movements);
  assert.equal(stock.listStock('سماعة').accessories.length, 0);
  db.close();
});

test('opening stock from the notebook: no treasury outflow, no supplier liability', () => {
  const { db, stock } = freshService();
  stock.purchasePhone({ allowNegativeTreasury: true,
    model: 'iPhone XR', imei1: '1212', cost: '7000', salePrice: '8200',
    taxStatus: 'unpaid', opening: true,
  });
  stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'اسكرينة', quantity: 15, unitCost: '40', salePrice: '90', opening: true });
  assert.deepEqual(stock.treasuryBalances(), { cash: 0, vodafone: 0, instapay: 0 });
  assert.equal(count(db, 'purchases'), 0);
  assert.equal(count(db, 'treasury_movements'), 0);
  assert.equal(stock.listOpenPurchases().length, 0);
  const { phones, accessories } = stock.listStock('');
  assert.equal(phones.length, 1);
  assert.equal(accessories[0].quantity, 15);
  const movements = db.prepare('SELECT movement_type FROM stock_movements').all();
  assert.ok(movements.every((m) => m.movement_type === 'opening_in'));
  db.close();
});

test('manual quantity adjustment needs a reason, logs movement and audit, rejects negative stock', () => {
  const { db, stock } = freshService();
  const { id } = stock.purchaseAccessory({ allowNegativeTreasury: true, name: 'كابل', quantity: 10, unitCost: '30' });
  assert.throws(
    () => stock.adjustAccessoryQuantity({ accessoryId: id, delta: -2, reason: '' }),
    /سبب تعديل الكمية/
  );
  assert.throws(
    () => stock.adjustAccessoryQuantity({ accessoryId: id, delta: -11, reason: 'جرد' }),
    /سالبة/
  );
  stock.adjustAccessoryQuantity({ accessoryId: id, delta: -2, reason: 'جرد فعلي: قطعتين تالفين' });
  assert.equal(stock.listStock('كابل').accessories[0].quantity, 8);
  const movement = db.prepare(
    "SELECT * FROM stock_movements WHERE movement_type = 'manual_adjustment'"
  ).get();
  assert.equal(movement.quantity_delta, -2);
  assert.match(movement.reason, /جرد فعلي/);
  const auditRow = db.prepare(
    "SELECT * FROM audit_log WHERE action = 'accessory_quantity_adjusted'"
  ).get();
  assert.ok(auditRow);
  db.close();
});

test('idempotency: same purchase key does not duplicate stock or treasury', () => {
  const { db, stock } = freshService();
  const args = {
    model: 'iPhone 14', imei1: '3434', cost: '30000', method: 'cash',
    idempotencyKey: 'purchase-phone-3434', allowNegativeTreasury: true,
  };
  const first = stock.purchasePhone(args);
  const second = stock.purchasePhone(args);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.id, first.id);
  assert.equal(stock.listStock('3434').phones.length, 1);
  assert.equal(count(db, 'purchases'), 1);
  assert.equal(stock.treasuryBalances().cash, -3000000);

  const accArgs = { name: 'سماعة بلوتوث', quantity: 5, unitCost: '200', idempotencyKey: 'purchase-acc-1', allowNegativeTreasury: true };
  stock.purchaseAccessory(accArgs);
  stock.purchaseAccessory(accArgs);
  assert.equal(stock.listStock('سماعة').accessories[0].quantity, 5);
  db.close();
});

test('supplier types and statement include purchases and payments', () => {
  const { db, stock } = freshService();
  const parts = stock.createSupplier({ name: 'محل قطع غيار', type: 'repair_parts' });
  const external = stock.createSupplier({ name: 'مركز صيانة', type: 'external_repair' });
  assert.throws(() => stock.createSupplier({ name: 'س', type: 'wrong' }), /نوع المورد/);
  const suppliers = stock.listSuppliers();
  assert.equal(suppliers.length, 2);
  assert.ok(suppliers.every((s) => s.balance_owed_piasters === 0));
  const statement = stock.supplierStatement(parts.id);
  assert.equal(statement.supplier.type, 'repair_parts');
  assert.equal(statement.balanceOwedPiasters, 0);
  assert.ok(external.id);
  db.close();
});
