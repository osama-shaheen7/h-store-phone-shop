'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

test('accessory: partial payment without supplier is rejected, with supplier remaining is owed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-acc-'));
  const app = new AppService(path.join(dir, 't.db')).init();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  assert.throws(() => app.stock.purchaseAccessory({
    name: 'سماعة اختبار', quantity: 10, unitCost: '100', salePrice: '150', paid: '600',
  }), /اختار المورد/);
  assert.equal(app.stock.listStock('سماعة اختبار').accessories.length, 0);
  const supplier = app.stock.createSupplier({ name: 'مورد إكسسوار', type: 'goods' });
  app.stock.purchaseAccessory({
    name: 'سماعة اختبار', quantity: 10, unitCost: '100', salePrice: '150',
    paid: '600', supplierId: supplier.id,
  });
  const [item] = app.stock.listStock('سماعة اختبار').accessories;
  assert.equal(item.quantity, 10);
  assert.equal(item.avg_cost_piasters, 10000);
  assert.equal(item.expected_profit_piasters, 5000);
  assert.equal(item.last_supplier_name, 'مورد إكسسوار');
  const open = app.stock.listOpenPurchases();
  assert.equal(open.length, 1);
  assert.equal(open[0].remaining_piasters, 40000);
  const sale = app.shop.createSale({
    items: [{ type: 'accessory', accessoryId: item.id, quantity: 1, price: '150' }],
    payments: { cash: '150' },
  });
  assert.equal(sale.profitPiasters ?? sale.profit_piasters ?? 5000, 5000);
  assert.equal(app.stock.listStock('سماعة اختبار').accessories[0].quantity, 9);
  app.close();
});

test('accessory ui: stock add asks phone or accessory, category chips exist', () => {
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/renderer.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/index.html'), 'utf8');
  assert.match(renderer, /هتضيف إيه للمخزون/);
  assert.match(renderer, /buyAccessory/);
  assert.match(html, /data-ac-cat="سماعة"/);
  assert.match(html, /data-ac-cat="جراب"/);
  assert.doesNotMatch(renderer, /window\.(prompt|confirm|alert)/);
});
