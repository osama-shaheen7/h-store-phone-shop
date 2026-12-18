'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');
const { localDateStr, localDateTimeStr } = require('../src/services/localTime');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p14-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
const P = (egp) => Math.round(egp * 100);

function cashSaleNoCustomer(app, { imei = '111', cost = '10000', price = '11500' } = {}) {
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: imei, cost, salePrice: price,
    taxStatus: 'paid', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price }],
    payments: { cash: price },
  });
  assert.equal(sale.customerId, null);
  return { phone, sale };
}
function replacement(app, { imei = '222', cost = '40000', price = '46000', model = 'iPhone 15' } = {}) {
  return app.stock.purchasePhone({
    model, imei1: imei, cost, salePrice: price, taxStatus: 'paid', opening: true,
  });
}

test('exchange: cash sale with no customer, pricier replacement collects difference only', () => {
  const app = fresh();
  const { sale } = cashSaleNoCustomer(app);
  const other = replacement(app);
  const item = app.shop.getSale(sale.saleId).items[0];
  const cashBefore = app.stock.treasuryBalances().cash;
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال بموديل أعلى',
    customerId: null,
    settlement: { mode: 'money', method: 'cash' },
    newSale: { items: [{ type: 'device', deviceEntryId: other.id, price: '46000' }] },
  });
  assert.equal(ex.settlement.collectedPiasters, P(34500));
  assert.equal(ex.settlement.refundedPiasters, 0);
  assert.equal(ex.settlement.creditPiasters, 0);
  assert.equal(ex.settlement.debtPiasters, 0);
  assert.equal(ex.newSale.customerId, null);
  assert.equal(ex.newSale.newDebtPiasters, 0);
  assert.equal(app.stock.treasuryBalances().cash, cashBefore + P(34500));
  assert.equal(app.stock.listStock('111').phones.length, 1, 'الراجع رجع المخزن');
  assert.equal(app.stock.listStock('222').phones.length, 0, 'البديل اتباع');
  assert.equal(app.shop.listDebts().length, 0);
  app.close();
});

test('exchange: cash sale with no customer, cheaper replacement refunds difference by method', () => {
  const app = fresh();
  const { sale } = cashSaleNoCustomer(app, { price: '17000', cost: '15000' });
  app.shop.setOpeningTreasury({ method: 'vodafone', amount: '10000' });
  const other = replacement(app, { cost: '11000', price: '12500', model: 'iPhone 11' });
  const item = app.shop.getSale(sale.saleId).items[0];
  const before = app.stock.treasuryBalances();
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال بأرخص',
    customerId: null,
    settlement: { mode: 'money', method: 'vodafone', amount: '4500' },
    newSale: { items: [{ type: 'device', deviceEntryId: other.id, price: '12500' }] },
  });
  assert.equal(ex.settlement.refundedPiasters, P(4500));
  assert.equal(ex.settlement.differencePiasters, -P(4500));
  const after = app.stock.treasuryBalances();
  assert.equal(after.cash, before.cash, 'الكاش ما اتلمسش');
  assert.equal(after.vodafone, before.vodafone - P(4500));
  assert.equal(ex.newSale.newDebtPiasters, 0);
  app.close();
});

test('exchange: partial difference with no customer is rejected without partial writes', () => {
  const app = fresh();
  const { sale } = cashSaleNoCustomer(app);
  const other = replacement(app);
  const item = app.shop.getSale(sale.saleId).items[0];
  assert.throws(() => app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال',
    customerId: null,
    settlement: { mode: 'money', method: 'cash', amount: '10000' },
    newSale: { items: [{ type: 'device', deviceEntryId: other.id, price: '46000' }] },
  }), /عميل مسجل/);
  assert.equal(app.shop.getSale(sale.saleId).sale.status, 'completed');
  assert.equal(app.stock.listStock('222').phones.length, 1, 'البديل لسه في المخزن');
  assert.equal(app.stock.listStock('111').phones.length, 0, 'الأصلي لسه مباع');
  app.close();
});

test('exchange: with registered customer, credit mode leaves credit or debt', () => {
  const app = fresh();
  const { sale } = cashSaleNoCustomer(app, { price: '17000', cost: '15000' });
  const customer = app.shop.createCustomer({ name: 'عميل استبدال' });
  const cheaper = replacement(app, { cost: '11000', price: '12500', model: 'iPhone 11' });
  const item = app.shop.getSale(sale.saleId).items[0];
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال بأرخص والباقي رصيد',
    customerId: customer.id,
    settlement: { mode: 'credit', method: 'cash' },
    newSale: { items: [{ type: 'device', deviceEntryId: cheaper.id, price: '12500' }] },
  });
  assert.equal(ex.settlement.creditPiasters, P(4500));
  assert.equal(ex.settlement.refundedPiasters, 0);
  assert.equal(app.shop.customerStatement(customer.id).creditPiasters, P(4500));
  assert.equal(ex.newSale.customerId, customer.id);

  // استبدال تاني بأغلى والفرق دين على نفس العميل
  const pricier = replacement(app, { imei: '333', cost: '20000', price: '24000', model: 'iPhone 13' });
  const item2 = app.shop.getSale(ex.newSaleId).items[0];
  const ex2 = app.shop.exchangeSale({
    saleId: ex.newSaleId,
    returnItems: [{ saleItemId: item2.id, quantity: 1 }],
    reason: 'استبدال بأعلى والفرق دين',
    customerId: customer.id,
    settlement: { mode: 'credit', method: 'cash' },
    newSale: { items: [{ type: 'device', deviceEntryId: pricier.id, price: '24000' }] },
  });
  assert.equal(ex2.settlement.debtPiasters, P(11500));
  assert.equal(ex2.newSale.newDebtPiasters, P(11500));
  assert.equal(app.shop.customerStatement(customer.id).openDebtPiasters, P(11500));
  app.close();
});

test('exchange: partial money with customer leaves remainder as debt', () => {
  const app = fresh();
  const { sale } = cashSaleNoCustomer(app);
  const customer = app.shop.createCustomer({ name: 'عميل جزئي' });
  const other = replacement(app);
  const item = app.shop.getSale(sale.saleId).items[0];
  const ex = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: item.id, quantity: 1 }],
    reason: 'استبدال ودفع جزء',
    customerId: customer.id,
    settlement: { mode: 'money', method: 'instapay', amount: '20000' },
    newSale: { items: [{ type: 'device', deviceEntryId: other.id, price: '46000' }] },
  });
  assert.equal(ex.settlement.collectedPiasters, P(20000));
  assert.equal(ex.settlement.debtPiasters, P(14500));
  assert.equal(app.stock.treasuryBalances().instapay, P(20000));
  app.close();
});

test('local time: helper uses device timezone around midnight (Africa/Cairo)', () => {
  const script = `
    const { localDateStr, localDateTimeStr } = require(${JSON.stringify(
      path.join(__dirname, '..', 'src', 'services', 'localTime.js'))});
    const d = new Date('2026-12-15T22:24:00Z');
    console.log(localDateStr(d) + ' ' + localDateTimeStr(d));
  `;
  const out = execFileSync(process.execPath, ['-e', script], {
    env: { ...process.env, TZ: 'Africa/Cairo' }, encoding: 'utf8',
  }).trim();
  assert.equal(out, '2026-12-16 2026-12-16 00:24:00');
});

test('local time: no UTC business dates left in src, created_at is local', () => {
  const srcDir = path.join(__dirname, '..', 'src');
  const files = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.name.endsWith('.js')) files.push(full);
    }
  };
  walk(srcDir);
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(!text.includes('toISOString'), `${file} still uses toISOString`);
    assert.ok(!/datetime\('now'\)/.test(text), `${file} still uses UTC datetime('now')`);
    assert.ok(!/julianday\('now'\)/.test(text), `${file} still uses UTC julianday('now')`);
  }
  const app = fresh();
  const customer = app.shop.createCustomer({ name: 'عميل توقيت' });
  const row = app.db.prepare('SELECT created_at FROM customers WHERE id = ?').get(customer.id);
  assert.equal(row.created_at.slice(0, 10), localDateStr());
  assert.ok(Math.abs(Date.parse(row.created_at.replace(' ', 'T'))
    - Date.parse(localDateTimeStr().replace(' ', 'T'))) < 120000);
  // تقفيل اليوم من غير تاريخ بيقفل على النهاردة المحلي
  const closing = app.shop.closeDay({ counted: {} });
  assert.equal(closing.businessDate, localDateStr());
  app.close();
});

test('report: top models excludes returned/cancelled and nets partial returns', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  const mk = (imei, model, price) => app.stock.purchasePhone({
    model, imei1: imei, cost: '5000', salePrice: price, taxStatus: 'paid', opening: true,
  });
  const a1 = mk('A1', 'iPhone 13', '23000');
  const a2 = mk('A2', 'iPhone 13', '23000');
  const b1 = mk('B1', 'iPhone 12', '17000');
  const sell = (phone, price) => app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price }],
    payments: { cash: price },
  });
  const saleA1 = sell(a1, '23000');
  sell(a2, '23000');
  const saleB = sell(b1, '17000');
  // مرتجع كامل لواحد من iPhone 13 وإلغاء iPhone 12
  app.shop.returnSale({
    saleId: saleA1.saleId,
    items: [{ saleItemId: app.shop.getSale(saleA1.saleId).items[0].id, quantity: 1 }],
    reason: 'مرتجع', refundPayments: { cash: '23000' },
  });
  app.shop.returnSale({
    saleId: saleB.saleId,
    items: [{ saleItemId: app.shop.getSale(saleB.saleId).items[0].id, quantity: 1 }],
    reason: 'إلغاء', refundPayments: { cash: '17000' },
  });
  const top = app.shop.report({}).topModels;
  assert.deepEqual(top.map((m) => [m.model, m.sold_count, m.sales_piasters]),
    [['iPhone 13', 1, P(23000)]]);
  app.close();
});

test('ui fixes: svg icons, contrast, chips cannot deselect, audit labels, empty stock', () => {
  const root = path.join(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
  assert.ok(!/[\u{1F000}-\u{1FAFF}]/u.test(html), 'emoji icons remain in index.html');
  assert.ok(!/[\u{1F000}-\u{1FAFF}]/u.test(renderer), 'emoji remain in renderer.js');
  assert.ok(html.includes('<symbol id="i-home"') && html.includes('<use href="#i-cart">'));
  assert.ok(renderer.includes("cancel_sale: 'إلغاء بيعة'"));
  assert.ok(renderer.includes('المخزن فاضي لسه'));
  assert.ok(!renderer.includes('wasOnly'), 'chip deselect logic remains');
  assert.ok(html.includes('id="repairIntakeToggle"'));
  assert.ok(!html.includes('data-tax="unknown"'), 'third tax option remains');
  assert.equal((html.match(/data-tax=/g) || []).length, 2);
  assert.ok(html.includes('class="toggle-btn tax-unpaid active"'));
  assert.ok(!renderer.includes('needsTaxConfirmation'), 'tax warning dialog remains');
  assert.ok(!renderer.includes('taxAttention'), 'home tax alert remains');
  assert.ok(html.includes('id="repairActionsDetails"'));
  // تباين النص الثانوي ≥ 4.5:1 على خلفية الصفحة والسطح
  const muted = css.match(/--muted:\s*(#[0-9a-f]{6})/i)[1];
  const lum = (hex) => {
    const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const ratio = (a, b) => {
    const [l1, l2] = [lum(a), lum(b)];
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  assert.ok(ratio(muted, '#f6f2ea') >= 4.5, `muted on bg ${ratio(muted, '#f6f2ea')}`);
  assert.ok(ratio(muted, '#fffdf8') >= 4.5, `muted on surface ${ratio(muted, '#fffdf8')}`);
});

test('tax: only paid/unpaid, default unpaid, legacy value maps to unpaid', () => {
  const app = fresh();
  const def = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'TAX-1', cost: '10000', salePrice: '12000', opening: true,
  });
  const legacy = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'TAX-2', cost: '10000', salePrice: '12000',
    taxStatus: 'unknown', opening: true,
  });
  const paid = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'TAX-3', cost: '10000', salePrice: '12000',
    taxStatus: 'paid', opening: true,
  });
  const phones = app.stock.listStock('TAX').phones;
  assert.equal(phones.find((p) => p.entry_id === def.id).tax_status, 'unpaid');
  assert.equal(phones.find((p) => p.entry_id === legacy.id).tax_status, 'unpaid');
  assert.equal(phones.find((p) => p.entry_id === paid.id).tax_status, 'paid');
  assert.throws(() => app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'TAX-4', cost: '1', taxStatus: 'maybe', opening: true,
  }), /حالة الضريبة/);
  // مش مدفوعة حالة عادية: البيع يتم على طول من غير حوار تأكيد
  const warn = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: def.id, price: '12000' }],
    payments: { cash: '12000' },
  });
  assert.equal(warn.needsTaxConfirmation, undefined);
  assert.equal(warn.salesTotalPiasters, P(12000));
  const ok = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: paid.id, price: '12000' }],
    payments: { cash: '12000' },
  });
  assert.equal(ok.needsTaxConfirmation, undefined);
  app.close();
});

test('tax: migration converts existing third-state rows to unpaid', () => {
  const { DatabaseSync } = require('node:sqlite');
  const migration = require('../src/db/migrations/006_tax_two_states');
  const db = new DatabaseSync(':memory:');
  db.exec(`CREATE TABLE device_stock_entries (
    id TEXT PRIMARY KEY, tax_status TEXT NOT NULL DEFAULT 'unknown')`);
  db.prepare("INSERT INTO device_stock_entries VALUES ('a', 'unknown'), ('b', 'paid')").run();
  migration.up(db);
  const rows = db.prepare('SELECT id, tax_status FROM device_stock_entries ORDER BY id').all();
  assert.deepEqual(rows.map((r) => [r.id, r.tax_status]), [['a', 'unpaid'], ['b', 'paid']]);
  db.prepare("INSERT INTO device_stock_entries VALUES ('c', 'unknown')").run();
  assert.equal(db.prepare("SELECT tax_status FROM device_stock_entries WHERE id = 'c'").get().tax_status,
    'unpaid');
  db.close();
});
