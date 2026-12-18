'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p10-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

test('phase10: other item with cost => revenue, frozen cost, profit, treasury, no stock pollution', () => {
  const app = fresh();
  const sale = app.shop.createSale({
    items: [{ type: 'other', name: 'وصلة شحن أصلية', price: '300', cost: '180' }],
    payments: { cash: '300' },
  });
  assert.equal(sale.salesTotalPiasters, P(300));
  assert.equal(sale.profitPiasters, P(120));
  assert.equal(sale.collectedPiasters, P(300));
  assert.equal(sale.newDebtPiasters, 0);
  assert.equal(app.stock.treasuryBalances().cash, P(300));
  // لا صنف وهمي في المخزون ولا حركة مخزون
  assert.equal(app.stock.listStock('').accessories.length, 0);
  const detail = app.shop.getSale(sale.saleId);
  assert.equal(detail.items.length, 1);
  assert.equal(detail.items[0].item_type, 'other');
  assert.equal(detail.items[0].other_name, 'وصلة شحن أصلية');
  assert.equal(detail.items[0].item_name, 'وصلة شحن أصلية');
  assert.equal(detail.items[0].unit_cost_frozen_piasters, P(180));
  assert.equal(detail.items[0].profit_piasters, P(120));
  assert.match(app.shop.listSales({ search: 'وصلة' })[0].items_summary, /وصلة شحن أصلية/);
  app.close();
});

test('phase10: other item without cost needs explicit confirmation, then profit = price', () => {
  const app = fresh();
  const input = {
    items: [{ type: 'other', name: 'تركيب اسكرينة', price: '100' }],
    payments: { vodafone: '100' },
    idempotencyKey: 'other-nocost-1',
  };
  assert.throws(() => app.shop.createSale(input), (err) => {
    assert.equal(err.code, 'NEEDS_CONFIRMATION');
    assert.equal(err.confirmFlag, 'allowZeroOrBelowCostSale');
    assert.match(err.message, /مش كاتب تكلفة/);
    return true;
  });
  assert.equal(app.shop.listSales().length, 0, 'الرفض لا يسجل شيئًا');
  const sale = app.shop.createSale({ ...input, allowZeroOrBelowCostSale: true });
  assert.equal(sale.profitPiasters, P(100));
  assert.equal(app.stock.treasuryBalances().vodafone, P(100));
  app.close();
});

test('phase10: other item below cost and zero price still hit the existing guard', () => {
  const app = fresh();
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'other', name: 'سماعة', price: '150', cost: '200' }],
    payments: { cash: '150' },
  }), (err) => err.code === 'NEEDS_CONFIRMATION' && /أقل من التكلفة/.test(err.message));
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'other', name: 'هدية', price: '0', cost: '50' }],
    payments: {},
  }), (err) => err.code === 'NEEDS_CONFIRMATION' && /بسعر صفر/.test(err.message));
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'other', name: '  ', price: '100', cost: '50' }],
    payments: { cash: '100' },
  }), /اكتب اسم الحاجة/);
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'other', name: 'حاجة', cost: '50' }],
    payments: { cash: '100' },
  }), /اكتب سعر بيع/);
  assert.equal(app.shop.listSales().length, 0);
  app.close();
});

test('phase10: other item debt remainder + mixed with phone in one sale + idempotent duplicate', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: '999', cost: '13000', salePrice: '15000',
    taxStatus: 'paid', opening: true,
  });
  const input = {
    items: [
      { type: 'device', deviceEntryId: phone.id, price: '15000' },
      { type: 'other', name: 'جراب هدية مع الجهاز', price: '200', cost: '80' },
    ],
    payments: { cash: '10000', instapay: '200' },
    customerName: 'عميل غيره',
    idempotencyKey: 'other-mixed-1',
  };
  const sale = app.shop.createSale(input);
  assert.equal(sale.salesTotalPiasters, P(15200));
  assert.equal(sale.profitPiasters, P(2120));
  assert.equal(sale.collectedPiasters, P(10200));
  assert.equal(sale.newDebtPiasters, P(5000));
  const debts = app.shop.listDebts();
  assert.equal(debts.length, 1);
  assert.equal(debts[0].remaining_amount_piasters, P(5000));

  const again = app.shop.createSale(input);
  assert.equal(again.duplicate, true);
  assert.equal(app.shop.listSales().length, 1, 'لا بيعة مكررة');
  assert.equal(app.shop.listDebts().length, 1, 'لا دين مكرر');
  assert.equal(app.stock.treasuryBalances().cash, P(10000));
  app.close();
});

test('phase10: returning an other item settles money and profit with no stock change', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '1000' });
  const sale = app.shop.createSale({
    items: [{ type: 'other', name: 'وصلة', price: '300', cost: '180' }],
    payments: { cash: '300' },
    customerName: 'عميل مرتجع',
  });
  const itemId = app.shop.getSale(sale.saleId).items[0].id;
  const ret = app.shop.returnSale({
    saleId: sale.saleId,
    items: [{ saleItemId: itemId, quantity: 1 }],
    reason: 'العميل رجعها',
    refundPayments: { cash: '300' },
  });
  assert.equal(ret.returnValuePiasters, P(300));
  assert.equal(ret.profitReversedPiasters, P(120));
  assert.equal(app.stock.treasuryBalances().cash, P(1000));
  assert.equal(app.stock.listStock('').accessories.length, 0);
  app.close();
});

test('phase10: migration 4 upgrades an old sale_items table keeping rows', () => {
  const { DatabaseSync } = require('node:sqlite');
  const migration = require('../src/db/migrations/004_other_sale_items');
  const db = new DatabaseSync(':memory:');
  db.exec(`
    CREATE TABLE sales (id TEXT PRIMARY KEY);
    CREATE TABLE device_stock_entries (id TEXT PRIMARY KEY);
    CREATE TABLE accessory_items (id TEXT PRIMARY KEY);
    CREATE TABLE sale_items (
      id TEXT PRIMARY KEY,
      sale_id TEXT NOT NULL REFERENCES sales(id),
      item_type TEXT NOT NULL CHECK (item_type IN ('device','accessory')),
      device_stock_entry_id TEXT REFERENCES device_stock_entries(id),
      accessory_item_id TEXT REFERENCES accessory_items(id),
      quantity INTEGER NOT NULL CHECK (quantity > 0),
      unit_price_piasters INTEGER NOT NULL CHECK (unit_price_piasters >= 0),
      unit_cost_frozen_piasters INTEGER NOT NULL CHECK (unit_cost_frozen_piasters >= 0),
      total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
      profit_piasters INTEGER NOT NULL,
      returned_quantity INTEGER NOT NULL DEFAULT 0 CHECK (returned_quantity >= 0),
      CHECK (
        (item_type = 'device' AND device_stock_entry_id IS NOT NULL AND accessory_item_id IS NULL)
        OR (item_type = 'accessory' AND accessory_item_id IS NOT NULL AND device_stock_entry_id IS NULL)
      )
    );
    CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
    INSERT INTO sales VALUES ('s1');
    INSERT INTO accessory_items VALUES ('a1');
    INSERT INTO sale_items VALUES ('i1','s1','accessory',NULL,'a1',2,8000,5000,16000,6000,1);
  `);
  migration.up(db);
  const row = db.prepare('SELECT * FROM sale_items WHERE id = ?').get('i1');
  assert.equal(row.quantity, 2);
  assert.equal(row.returned_quantity, 1);
  assert.equal(row.other_name, null);
  db.prepare(`INSERT INTO sale_items
    (id, sale_id, item_type, other_name, quantity, unit_price_piasters,
     unit_cost_frozen_piasters, total_piasters, profit_piasters)
    VALUES ('i2','s1','other','وصلة',1,30000,18000,30000,12000)`).run();
  assert.throws(() => db.prepare(`INSERT INTO sale_items
    (id, sale_id, item_type, quantity, unit_price_piasters,
     unit_cost_frozen_piasters, total_piasters, profit_piasters)
    VALUES ('i3','s1','other',1,100,50,100,50)`).run(), /CHECK/);
  db.close();
});
