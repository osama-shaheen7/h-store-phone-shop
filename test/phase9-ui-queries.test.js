'use strict';

// استعلامات قراءة فقط لتبسيط الواجهة: آخر عملاء/موردين أولًا،
// موديلات سابقة للإكمال التلقائي، وبحث شامل من الرئيسية.
// لا تغيّر أي حسابات، والترتيب الافتراضي القديم يفضل زي ما هو.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p9-'));
  return new AppService(path.join(dir, 'test.db')).init();
}

test('ui queries: customers recent-first puts latest activity first, default stays alphabetical', () => {
  const app = fresh();
  app.shop.createCustomer({ name: 'أحمد قديم', phone: '0100' });
  const recent = app.shop.createCustomer({ name: 'زياد جديد', phone: '0111' });
  // نشاط حديث للعميل التاني: دين يدوي
  app.shop.createManualDebt({ customerId: recent.id, amount: '500' });

  const alpha = app.shop.listCustomers('').map((c) => c.name);
  assert.deepEqual(alpha, ['أحمد قديم', 'زياد جديد'], 'الافتراضي أبجدي كما كان');

  const recentFirst = app.shop.listCustomers('', { recentFirst: true });
  assert.equal(recentFirst[0].name, 'زياد جديد', 'آخر عميل اتعامل أولًا');
  assert.equal(recentFirst[0].open_debt_piasters, 50000);
  assert.equal(app.shop.listCustomers('زياد', { recentFirst: true }).length, 1);
});

test('ui queries: suppliers recent-first, type filter, and search', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  const goods = app.stock.createSupplier({ name: 'مورد بضاعة', type: 'goods' });
  const external = app.stock.createSupplier({ name: 'محل خارجي', type: 'external_repair' });
  app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'UIQ-1', cost: '8000', salePrice: '9500',
    taxStatus: 'paid', supplierId: goods.id, method: 'cash',
  });

  const recentFirst = app.stock.listSuppliers({ recentFirst: true });
  assert.equal(recentFirst[0].name, 'مورد بضاعة', 'آخر مورد اتشرى منه أولًا');

  const onlyExternal = app.stock.listSuppliers({ type: 'external_repair', recentFirst: true });
  assert.deepEqual(onlyExternal.map((s) => s.id), [external.id]);

  assert.equal(app.stock.listSuppliers({ search: 'خارجي' }).length, 1);
  assert.equal(app.stock.listSuppliers().length, 2, 'الافتراضي من غير فلاتر يرجع الكل');
});

test('ui queries: known models and accessory names are distinct for autocomplete', () => {
  const app = fresh();
  app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'UIQ-2', cost: '13000', taxStatus: 'paid', opening: true,
  });
  app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'UIQ-3', cost: '12500', taxStatus: 'unpaid', opening: true,
  });
  app.stock.purchasePhone({
    model: 'Samsung A15', imei1: 'UIQ-4', cost: '6000', taxStatus: 'unpaid', opening: true,
  });
  app.stock.purchaseAccessory({ name: 'شاحن سريع', quantity: 5, unitCost: '100', opening: true });
  app.stock.purchaseAccessory({ name: 'جراب', quantity: 3, unitCost: '50', opening: true });

  const models = app.stock.knownModels();
  assert.deepEqual([...models].sort(), ['Samsung A15', 'iPhone 12']);
  assert.deepEqual([...app.stock.knownAccessoryNames()].sort(), ['جراب', 'شاحن سريع']);
});

test('ui queries: global search finds phone, customer, supplier, and repair', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  const supplier = app.stock.createSupplier({ name: 'مورد البحث', type: 'goods' });
  app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'SEARCH-99', cost: '20000', salePrice: '22000',
    taxStatus: 'paid', supplierId: supplier.id, method: 'cash',
  });
  app.shop.createCustomer({ name: 'عميل البحث', phone: '0123' });
  app.shop.createRepairOrder({
    customerName: 'عميل البحث', deviceDescription: 'iPhone 13',
    fault: 'شاشة', repairType: 'simple', agreedAmount: '1000',
  });

  const byImei = app.shop.globalSearch('SEARCH-99');
  assert.equal(byImei.phones.length, 1);
  assert.equal(byImei.phones[0].model, 'iPhone 13');
  assert.equal(byImei.devices.length, 1);

  const byName = app.shop.globalSearch('البحث');
  assert.equal(byName.customers.length, 1);
  assert.equal(byName.suppliers.length, 1);
  assert.equal(byName.repairs.length, 1);
  assert.equal(byName.repairs[0].order_number, 1);

  const empty = app.shop.globalSearch('   ');
  assert.deepEqual(empty, { phones: [], devices: [], customers: [], suppliers: [], repairs: [] });
});
