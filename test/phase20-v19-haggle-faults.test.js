'use strict';

/**
 * v1.9: سعر البيع مش ثابت (فصال) — سعر المخزن سعر بداية، والسعر المتفق
 * عليه لكل سطر هو اللي بيتحسب في الربح بالتكلفة المجمدة. الصيانة ممكن
 * عطلين، والسعر المقترح مجموع آخر سعر لكل عطل على نفس الموديل، و«أخرى»
 * بتتفتح خانة كتابة وبتتعرض بنصها بدل كلمة «أخرى».
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');
const { openDatabase } = require('../src/db/database');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/renderer.js'), 'utf8');
const P = (egp) => Math.round(egp * 100);

function fresh() {
  const app = new AppService(':memory:').init();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  return app;
}

test('v1.9 haggle: agreed price per line drives profit, cost stays frozen', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V19-H-1', storage: '128 جيجا',
    batteryPercent: 90, taxStatus: 'unpaid', cost: '15000',
    salePrice: '17000', opening: true,
  });
  const acc = app.stock.purchaseAccessory({
    name: 'شاحن سريع', quantity: 5, unitCost: '150', salePrice: '250',
    opening: true,
  });
  // فصال لتحت على الموبايل (17000 -> 16200) ولفوق على الشاحن (250 -> 300)
  // و«غيره» بسعر متفق عليه وكمية 2.
  const sale = app.shop.createSale({
    items: [
      { type: 'device', deviceEntryId: phone.id, price: '16200' },
      { type: 'accessory', accessoryId: acc.id, quantity: 2, price: '300' },
      { type: 'other', name: 'تركيب اسكرينة', quantity: 2, price: '80', cost: '30' },
    ],
    payments: { cash: '16960' },
  });
  assert.equal(sale.salesTotalPiasters, P(16200 + 600 + 160));
  assert.equal(sale.profitPiasters, P(1200 + 300 + 100),
    'profit from agreed prices, not starting prices');
  const detail = app.shop.getSale(sale.saleId);
  const deviceLine = detail.items.find((i) => i.item_type === 'device');
  assert.equal(deviceLine.unit_price_piasters, P(16200));
  assert.equal(deviceLine.unit_cost_frozen_piasters, P(15000), 'cost frozen');
  // سعر بداية المخزن ما اتغيرش بالفصال.
  const stock = app.stock.listStock('');
  assert.equal(stock.accessories[0].sale_price_piasters, P(250));
  app.close();
});

test('v1.9 haggle below cost still needs explicit confirmation', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'V19-H-2', cost: '10000',
    salePrice: '12000', opening: true,
  });
  assert.throws(() => app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '9500' }],
    payments: { cash: '9500' },
  }), /أقل من التكلفة/);
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '9500' }],
    payments: { cash: '9500' }, allowZeroOrBelowCostSale: true,
  });
  assert.equal(sale.profitPiasters, P(-500), 'confirmed loss recorded honestly');
  app.close();
});

test('v1.9 starting price editable from stock, no accounting side effects', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'V19-SP-1', cost: '20000',
    salePrice: '23000', opening: true,
  });
  const acc = app.stock.purchaseAccessory({
    name: 'جراب', quantity: 3, unitCost: '50', salePrice: '120', opening: true,
  });
  const before = app.shop.treasuryBalancesAsOf(null);
  app.stock.updateStartingPrice({ deviceEntryId: phone.id, price: '22500' });
  app.stock.updateStartingPrice({ accessoryId: acc.id, price: '100' });
  const stock = app.stock.listStock('');
  assert.equal(stock.phones[0].sale_price_piasters, P(22500));
  assert.equal(stock.phones[0].expected_profit_piasters, P(2500));
  assert.equal(stock.accessories[0].sale_price_piasters, P(100));
  assert.deepEqual(app.shop.treasuryBalancesAsOf(null), before,
    'treasury untouched by starting-price edit');
  assert.throws(
    () => app.stock.updateStartingPrice({ deviceEntryId: phone.id, price: '-5' }),
    /سالب/);
  app.close();
});

test('v1.9 two faults: stored as list, hint is sum of last price per fault+model', () => {
  const app = fresh();
  // تاريخ: شاشة على iPhone 12 بـ1100، بطارية على iPhone 12 بـ650،
  // وشاشة على موديل تاني أحدث بـ1300 (المفروض ما تتلخبطش مع نفس الموديل).
  app.shop.createRepairOrder({
    customerName: 'أ', deviceDescription: 'iPhone 12', fault: 'شاشة',
    faults: ['شاشة'], agreedAmount: '1100',
  });
  app.shop.createRepairOrder({
    customerName: 'ب', deviceDescription: 'iPhone 12', fault: 'بطارية',
    faults: ['بطارية'], agreedAmount: '650',
  });
  app.shop.createRepairOrder({
    customerName: 'ج', deviceDescription: 'iPhone 13', fault: 'شاشة',
    faults: ['شاشة'], agreedAmount: '1300',
  });
  const hint = app.shop.repairPriceHints({
    faults: ['شاشة', 'بطارية'], device: 'iPhone 12',
  });
  assert.equal(hint.totalPiasters, P(1750), '1100 + 650 on same model');
  assert.equal(hint.exactModel, true);
  assert.deepEqual(hint.missing, []);

  const order = app.shop.createRepairOrder({
    customerName: 'عميل عطلين', deviceDescription: 'iPhone 12',
    fault: 'شاشة، بطارية', faults: ['شاشة', 'بطارية'], agreedAmount: '1700',
  });
  const row = app.shop.listRepairOrders({}).find((r) => r.id === order.id);
  assert.deepEqual(JSON.parse(row.faults_json), ['شاشة', 'بطارية']);
  assert.equal(row.fault, 'شاشة، بطارية');

  // طلب العطلين إجماليه (1700) ما يبوّظش سعر الشاشة لوحدها بعد كده.
  const after = app.shop.repairPriceHint({ fault: 'شاشة', device: 'iPhone 12' });
  assert.equal(after.agreedPiasters, P(1100),
    'two-fault total is not a single-fault price');
  app.close();
});

test('v1.9 other fault: text required, shown instead of أخرى everywhere', () => {
  const app = fresh();
  assert.throws(() => app.shop.createRepairOrder({
    customerName: 'أ', deviceDescription: 'iPhone 12', fault: 'أخرى',
    faults: ['أخرى'], agreedAmount: '500',
  }), /اكتب العطل/);
  app.shop.createRepairOrder({
    customerName: 'تاريخ', deviceDescription: 'iPhone 12', fault: 'بطارية',
    faults: ['بطارية'], agreedAmount: '650',
  });
  const order = app.shop.createRepairOrder({
    customerName: 'ب', deviceDescription: 'iPhone 12',
    fault: 'بطارية، أخرى', faults: ['بطارية', 'أخرى'],
    otherFaultText: 'زرار الباور بيعلق', agreedAmount: '900',
  });
  const row = app.shop.listRepairOrders({}).find((r) => r.id === order.id);
  assert.equal(row.fault, 'بطارية، زرار الباور بيعلق', 'no bare أخرى in display text');
  assert.deepEqual(JSON.parse(row.faults_json), ['بطارية', 'زرار الباور بيعلق']);
  // البحث بنص العطل المكتوب يلاقي الطلب.
  const found = app.shop.listRepairOrders({ search: 'الباور' });
  assert.equal(found.length, 1, 'search by written fault text');
  // عطل مكتوب مالوش سعر سابق: بيبقى بره المجموع وبيتقال في missing.
  const hint = app.shop.repairPriceHints({
    faults: ['بطارية', 'زرار الباور بيعلق'], device: 'iPhone 12',
  });
  assert.deepEqual(hint.missing, ['زرار الباور بيعلق']);
  app.close();
});

test('v1.9 quick repair with two faults + other text', () => {
  const app = fresh();
  const quick = app.shop.quickRepair({
    customerName: 'واقف', deviceDescription: 'iPhone 11',
    fault: 'سوفت وير، الشحن بيقطع', faults: ['سوفت وير', 'أخرى'],
    otherFaultText: 'الشحن بيقطع', agreedAmount: '700',
    costAmount: '200', costDescription: 'سوفت وير + الشحن بيقطع',
  });
  assert.equal(quick.profitPiasters, P(500));
  const row = app.shop.listRepairOrders({}).find((r) => r.id === quick.id);
  assert.equal(row.fault, 'سوفت وير، الشحن بيقطع');
  assert.deepEqual(JSON.parse(row.faults_json), ['سوفت وير', 'الشحن بيقطع']);
  app.close();
});

test('v1.9 migration 009: old repair orders still display, faults_json additive', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v19-mig-'));
  const dbPath = path.join(dir, 'old.db');
  const db = openDatabase(dbPath);
  const migDir = path.join(ROOT, 'src/db/migrations');
  db.exec(`CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')))`);
  for (const file of fs.readdirSync(migDir).sort()) {
    const mig = require(path.join(migDir, file));
    if (mig.version > 8) continue;
    if (mig.disableForeignKeys) db.exec('PRAGMA foreign_keys = OFF');
    mig.up(db);
    if (mig.disableForeignKeys) db.exec('PRAGMA foreign_keys = ON');
    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
      .run(mig.version, mig.name);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('shop_name', 'H store')").run();
  db.prepare(`INSERT INTO repair_orders
    (id, order_number, customer_name, device_description, fault, repair_type,
     status, agreed_amount_piasters, received_at, operation_date, entry_date)
    VALUES ('r-old', 1, 'عميل قديم', 'iPhone 12', 'شاشة، استلمت معاه: جراب',
     'simple', 'in_repair', 110000, '2026-12-01 10:00:00', '2026-12-01', '2026-12-01')`).run();
  db.close();

  const app = new AppService(dbPath).init();
  assert.equal(app.getStatus().schemaVersion, 11);
  const rows = app.shop.listRepairOrders({});
  assert.equal(rows.length, 1, 'old order survived');
  assert.equal(rows[0].fault, 'شاشة، استلمت معاه: جراب', 'old display unchanged');
  assert.equal(rows[0].faults_json, null);
  // وسعر الشاشة القديم لسه بيتعرف من النص القديم.
  const hint = app.shop.repairPriceHint({ fault: 'شاشة', device: 'iPhone 12' });
  assert.equal(hint.agreedPiasters, P(1100));
  app.close();
});

test('v1.9 exchange: replacement agreed price haggled, profit follows', () => {
  const app = fresh();
  const first = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V19-EX-1', cost: '15000',
    salePrice: '17000', opening: true,
  });
  const replacement = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'V19-EX-2', cost: '20000',
    salePrice: '23500', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: first.id, price: '16500' }],
    payments: { cash: '16500' },
  });
  const detail = app.shop.getSale(sale.saleId);
  // البديل بداية بيعه 23500 واتفاصلوا على 22800: الفرق 6300.
  const result = app.shop.exchangeSale({
    saleId: sale.saleId,
    returnItems: [{ saleItemId: detail.items[0].id, quantity: 1, resellable: true }],
    reason: 'استبدال بموديل أحدث',
    customerId: null,
    settlement: { mode: 'money', method: 'cash', amount: '6300' },
    newSale: {
      items: [{ type: 'device', deviceEntryId: replacement.id, price: '22800' }],
    },
  });
  assert.equal(result.newSale.salesTotalPiasters, P(22800));
  assert.equal(result.newSale.profitPiasters, P(2800));
  assert.equal(result.settlement.collectedPiasters, P(6300));
  app.close();
});

test('v1.9 delivery: final amount editable at delivery (haggle/extra fault)', () => {
  const app = fresh();
  const order = app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'iPhone 12',
    fault: 'شاشة، بطارية', faults: ['شاشة', 'بطارية'], agreedAmount: '1750',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'شاشة + بطارية', amount: '900', kind: 'part',
  });
  app.shop.addRepairPayment({
    repairOrderId: order.id, amount: '500', method: 'cash',
  });
  const delivered = app.shop.deliverRepair({
    repairOrderId: order.id, finalAmount: '1600', payments: { cash: '1100' },
  });
  assert.equal(delivered.revenuePiasters, P(1600));
  assert.equal(delivered.profitPiasters, P(700));
  assert.equal(delivered.newDebtPiasters, 0);
  app.close();
});

test('v1.9 ui static: haggle labels, other-fault field, no browser dialogs', () => {
  assert.ok(html.includes('سعر بداية البيع'), 'buy labels say starting price');
  assert.ok(html.includes('id="repOtherFault"'), 'other fault text field');
  assert.ok(html.includes('id="repOtherAccessory"'), 'other accessory text field');
  assert.ok(html.includes('ممكن عطلين مع بعض'), 'two faults hinted in label');
  assert.ok(js.includes('السعر النهائي المتفق عليه'), 'final agreed price per sale line');
  assert.ok(!js.includes('بعد الفصال'), 'no haggle wording in sale flow');
  assert.ok(js.includes('lineProfitText'), 'live diff + profit in summary');
  assert.ok(js.includes('data-line-qty'), 'qty stepper in sale summary');
  assert.ok(js.includes('editStartingPriceFlow'), 'edit starting price from stock');
  assert.ok(js.includes('repairPriceHints') || js.includes('faults, device'),
    'multi-fault hint call');
  assert.ok(js.includes('finalAmount: answer.finalAmount'),
    'editable final amount at delivery');
  assert.ok(js.includes("payMethod.sr"), 'supplier return refund method choice');
  assert.doesNotMatch(js, /window\.(prompt|confirm|alert)\s*\(/);
  assert.ok(!js.includes('مش متأكد'), 'tax two states only');
});

function electronCommand() {
  const bin = process.platform === 'win32'
    ? path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
    : path.join(ROOT, 'node_modules', '.bin', 'electron');
  if (!fs.existsSync(bin)) return null;
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    const xvfb = spawnSync('which', ['xvfb-run'], { encoding: 'utf8' });
    if (xvfb.status !== 0) return null;
    return { cmd: 'xvfb-run', args: ['-a', bin, '--no-sandbox', ROOT] };
  }
  return { cmd: bin, args: ['--no-sandbox', ROOT] };
}

test('v1.9 ui click-through: haggle sale + two-fault repair with أخرى text', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v19-ui-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V19-UI-1', storage: '128 جيجا',
    batteryPercent: 90, taxStatus: 'unpaid', cost: '15000',
    salePrice: '17000', opening: true,
  });
  // تاريخ أسعار أعطاف على نفس الموديل: شاشة 1100 + بطارية 650.
  seed.shop.createRepairOrder({
    customerName: 'تاريخ شاشة', deviceDescription: 'iPhone 12', fault: 'شاشة',
    faults: ['شاشة'], agreedAmount: '1100',
  });
  seed.shop.createRepairOrder({
    customerName: 'تاريخ بطارية', deviceDescription: 'iPhone 12', fault: 'بطارية',
    faults: ['بطارية'], agreedAmount: '650',
  });
  seed.close();

  const script = `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, label) => {
      for (let i = 0; i < 80; i += 1) {
        const value = fn();
        if (value) return value;
        await wait(200);
      }
      throw new Error('timeout waiting for ' + label);
    };
    const out = {};

    // بيع بالفصال: بداية 17000، اتفقوا على 16200، الربح يتحدث لحظيًا.
    document.querySelector('[data-tab="sale"]').click();
    const row = await waitFor(() => document.querySelector('[data-sale-phone]'), 'sale row');
    row.click();
    const priceInput = await waitFor(
      () => document.querySelector('[data-line-price]'), 'line price input');
    out.startValue = priceInput.value;
    out.lineLabel = priceInput.closest('label').textContent.trim().slice(0, 40);
    priceInput.value = '16200';
    priceInput.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(300);
    out.lineProfit = document.querySelector('[data-line-profit]').textContent;
    out.saleCash = document.getElementById('saleCash').value;
    out.saleTotal = document.getElementById('saleTotal').textContent;
    document.getElementById('saleForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم البيع'),
      'haggle sale toast');
    out.saleToast = document.getElementById('toast').textContent;

    // صيانة عطلين: شاشة + بطارية = مقترح 1750، وبعدين أخرى بنصها.
    document.querySelector('[data-tab="repairs"]').click();
    await wait(600);
    document.getElementById('repairIntakeToggle').click();
    await wait(400);
    document.getElementById('repCustomerName').value = 'عميل عطلين';
    const device = document.getElementById('repDevice');
    device.value = 'iPhone 12';
    device.dispatchEvent(new Event('change', { bubbles: true }));
    document.querySelector('#repFaultChips [data-chip-value="شاشة"]').click();
    document.querySelector('#repFaultChips [data-chip-value="بطارية"]').click();
    await waitFor(() => document.getElementById('repAgreed').value === '1750',
      'sum hint autofill');
    out.hint = document.getElementById('repFaultPriceHint').textContent;
    out.agreedSum = document.getElementById('repAgreed').value;
    // تعديل يدوي ما يتكتبش فوقه لما الاختيارات تتغير.
    const agreed = document.getElementById('repAgreed');
    agreed.value = '1700';
    agreed.dispatchEvent(new Event('input', { bubbles: true }));
    document.querySelector('#repFaultChips [data-chip-value="أخرى"]').click();
    await wait(400);
    out.otherVisible = !document.getElementById('repOtherFaultWrap')
      .classList.contains('hidden');
    out.agreedKept = agreed.value;
    document.getElementById('repOtherFault').value = 'زرار الباور بيعلق';
    document.getElementById('repairForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم استلام الجهاز'),
      'two-fault repair toast');
    await wait(800);
    out.boardText = document.getElementById('repairsBoard').textContent;
    return JSON.stringify(out);
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT,
    timeout: 180000,
    encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '1366',
      PHONE_SHOP_WINDOW_HEIGHT: '900',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-v19.png'),
      PHONE_SHOP_SCREENSHOT_TAB: 'repairs',
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || ''}`);
  const line = (result.stdout || '').split('\n')
    .find((l) => l.startsWith('SCREENSHOT_SCRIPT_RESULT'));
  assert.ok(line, `script result missing: ${result.stdout} ${result.stderr}`);
  const out = JSON.parse(line.slice('SCREENSHOT_SCRIPT_RESULT '.length));
  assert.equal(out.startValue, '17000', 'line starts at starting price');
  assert.ok(out.lineLabel.includes('السعر النهائي المتفق عليه'), out.lineLabel);
  assert.ok(!out.lineLabel.includes('بعد الفصال'), out.lineLabel);
  assert.ok(out.lineProfit.includes('نزّل 800'), out.lineProfit);
  assert.ok(out.lineProfit.includes('ربح 1,200'), out.lineProfit);
  assert.equal(out.saleCash, '16200', 'cash follows agreed price');
  assert.ok(out.hint.includes('1,100') && out.hint.includes('650'), out.hint);
  assert.equal(out.agreedSum, '1750');
  assert.equal(out.otherVisible, true, 'أخرى opens text field');
  assert.equal(out.agreedKept, '1700', 'manual price not overwritten');
  assert.ok(out.boardText.includes('زرار الباور بيعلق'), 'other text in list');
  assert.ok(!out.boardText.includes('أخرى'), 'no bare أخرى in list');

  const check = new AppService(dbPath).init();
  const sales = check.shop.listSales({});
  assert.equal(sales.length, 1);
  assert.equal(sales[0].total_piasters, P(16200));
  const orders = check.shop.listRepairOrders({});
  const twoFault = orders.find((o) => o.customer_name === 'عميل عطلين');
  assert.ok(twoFault, 'two-fault order saved');
  assert.deepEqual(JSON.parse(twoFault.faults_json),
    ['شاشة', 'بطارية', 'زرار الباور بيعلق']);
  assert.equal(twoFault.agreed_amount_piasters, P(1700));
  check.close();
});
