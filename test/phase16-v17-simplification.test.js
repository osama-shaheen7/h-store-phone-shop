'use strict';

/**
 * v1.7: تبسيط من أنظمة محلات تليفونات تانية (أفكار بس):
 * مخزن سطور موديلات، قائمة موديلات بتتسكرول، أسهم فلوس 100،
 * شراء بيفتح على المستعمل، بيع كاش افتراضي والدين ثانوي،
 * ومحلا صيانة ثابتان بتسوية شهرية.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');
const { openDatabase } = require('../src/db/database');
const migration7 = require('../src/db/migrations/007_fixed_repair_shops');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/renderer.js'), 'utf8');
const P = (egp) => Math.round(egp * 100);

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v17-'));
  return new AppService(path.join(dir, 'test.db')).init();
}

test('v1.7 money: spinner step is 100 EGP everywhere, exact typing still submits', () => {
  assert.ok(!html.includes('step="0.01"'), 'no piaster spinner in HTML');
  assert.ok(!js.includes("step: '0.01'") && !js.includes('step="0.01"'),
    'no piaster spinner in dialogs or sale lines');
  const moneyInputs = html.match(/<input[^>]*type="number"[^>]*>/g) || [];
  const money = moneyInputs.filter((tag) => /جنيه/.test(tag)
    || /id="(saleCash|saleVodafone|saleInstapay|saleCredit|phCost|phSalePrice|phPaid|acUnitCost|acSalePrice|acPaid|payAmount|srRefund|rcAmount|rpAmount|repAgreed|repDeposit|payDebtAmount|mdAmount|creditAmount|expAmount|wdAmount|countedCash|countedVodafone|countedInstapay|otAmount|osAmount|qaPrice|qaCost|otherPrice|otherCost)"/.test(tag));
  assert.ok(money.length >= 25, `money inputs found: ${money.length}`);
  for (const tag of money) assert.ok(tag.includes('step="100"'), tag);
  // الكميات والبطارية مش فلوس، خطوتها تفضل 1.
  assert.ok(html.includes('id="acQty" type="number" min="1" step="1"'));
  assert.ok(html.includes('id="phBattery" type="number" min="0" max="100" step="1"'));
  // step=100 من غير منع تحقق المتصفح كان هيمنع مبلغ دقيق زي 12345.67
  assert.ok(js.includes('form.noValidate = true'), 'exact typed amounts submit');
  assert.ok(js.includes('step: 100'), 'dialog money fields step 100');
});

test('v1.7 model picker: custom scrollable list, iPhone 7 to 18 Pro Max oldest first', () => {
  assert.ok(!html.includes('knownModelsList'), 'browser datalist gone');
  assert.ok(!html.includes('list="knownModelsList"'));
  const block = js.slice(js.indexOf('const IPHONE_MODELS = ['),
    js.indexOf('];', js.indexOf('const IPHONE_MODELS = [')));
  const models = [...block.matchAll(/'(iPhone [^']+)'/g)].map((m) => m[1]);
  assert.equal(models[0], 'iPhone 7');
  assert.equal(models[1], 'iPhone 7 Plus');
  assert.equal(models[models.length - 1], 'iPhone 18 Pro Max');
  for (const variant of ['iPhone 8 Plus', 'iPhone XS Max', 'iPhone SE (2020)',
    'iPhone 12 mini', 'iPhone 13 Pro Max', 'iPhone SE (2022)', 'iPhone 14 Plus',
    'iPhone 15 Pro', 'iPhone 16e', 'iPhone 17 Air', 'iPhone 18', 'iPhone 18 Plus',
    'iPhone 18 Pro']) {
    assert.ok(models.includes(variant), variant);
  }
  const generation = (m) => {
    if (m.includes('SE (2020)')) return 11.5;
    if (m.includes('SE (2022)')) return 13.5;
    const n = m.match(/iPhone (\d+)/);
    return n ? Number(n[1]) : 10; // X / XR / XS
  };
  for (let i = 1; i < models.length; i += 1) {
    assert.ok(generation(models[i]) >= generation(models[i - 1]),
      `oldest-to-newest at ${models[i]}`);
  }
  assert.ok(js.includes("modelPicker('phModel')"), 'buy uses picker');
  assert.ok(js.includes("modelPicker('repDevice')"), 'repair intake uses picker');
  assert.ok(js.includes('normalizeModelText'), 'type-to-filter');
  assert.ok(css.includes('.model-picker-list {'), 'picker list style');
  assert.ok(css.includes('overflow-y: auto;'), 'list scrolls itself');
  assert.ok(css.includes('overscroll-behavior: contain;'),
    'mouse wheel scrolls the list, not the page');
});

test('v1.7 stock: no summary cards, no duplicate search, grouped rows, neutral tax', () => {
  assert.ok(!html.includes('id="stockSummary"'), 'summary cards gone');
  assert.ok(!html.includes('id="stockSearch"'), 'duplicate stock search gone');
  assert.ok(html.includes('id="stockAddBtn"'), 'big add-to-stock button');
  assert.ok(html.includes('+ إضافة للمخزون'));
  assert.ok(html.includes('id="stockLine"'), 'one-line count/value');
  assert.ok(html.includes('id="stockFilters"'), 'tax filter chips stay');
  assert.equal((html.match(/id="topSearch"/g) || []).length, 1, 'one header search');
  assert.ok(js.includes("currentTab === 'stock'"), 'header search filters stock');
  assert.ok(js.includes('data-stock-group'), 'model-grouped rows');
  assert.ok(js.includes('data-stock-sell'), 'unit sell button');
  assert.ok(js.includes('data-stock-acc-sell'), 'accessory quantity row sell button');
  assert.ok(js.includes('stockGroupKey'), 'grouped by model+storage');
  assert.ok(js.includes("unpaid: 'gray'"), 'unpaid tax badge is neutral, no warning');
  assert.ok(!js.includes('ضريبة مش مدفوعة</div>'), 'no unpaid-tax summary card');
});

test('v1.7 buy/sale: شراء opens buy-used, sale defaults full cash, debt is secondary', () => {
  assert.ok(html.includes('data-tab="purchase"'), 'purchase tab');
  assert.ok(!html.includes('شراء وموردين'), 'sidebar renamed to شراء');
  assert.ok(js.includes("if (tab === 'purchase') showPurchasePanel('buyPhone')"),
    'شراء opens buy-used directly');
  assert.ok(html.includes('data-panel="buyAccessory"'), 'accessories small tab');
  assert.ok(html.includes('data-panel="suppliers"'), 'suppliers small tab');
  assert.ok(js.includes("supplierType: 'goods'"), 'accessories keep multiple goods suppliers');
  assert.ok(html.includes('id="phCheckAll"'), 'quick inspection: all OK chip');

  const debtDetails = html.indexOf('id="saleDebtDetails"');
  assert.ok(debtDetails > 0, 'debt behind a clear secondary option');
  assert.ok(html.indexOf('data-quick-pay="debt"') > debtDetails,
    'all-debt chip inside secondary option');
  assert.ok(html.indexOf('id="saleCustomerPicker"') > debtDetails,
    'customer picker inside secondary option');
  assert.ok(!html.includes('data-method="debt"'), 'no debt pay-method button up front');
  assert.ok(js.includes("let salePayActive = new Set(['cash'])"), 'cash is the default');
  assert.ok(html.includes('الكل كاش جاهز'), 'cash prefilled wording');
});

test('v1.7 repairs: one fixed parts shop + one fixed external shop, monthly settlement', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '20000' });
  app.shop.setOpeningTreasury({ method: 'vodafone', amount: '10000' });
  app.shop.setOpeningTreasury({ method: 'instapay', amount: '10000' });
  assert.deepEqual(app.shop.getSettings().parts_shop_name, 'محل قطع الغيار');
  assert.deepEqual(app.shop.getSettings().external_shop_name, 'محل الصيانة الخارجية');

  const simple = app.shop.createRepairOrder({
    customerName: 'عميل بسيط', customerPhone: '01000000001',
    deviceDescription: 'iPhone 12', fault: 'شاشة', repairType: 'simple',
    agreedAmount: '1000',
  });
  const heavy = app.shop.createRepairOrder({
    customerName: 'عميل تقيل', deviceDescription: 'iPhone 11', fault: 'بوردة',
    repairType: 'heavy', agreedAmount: '1500',
    externalSupplierId: 'ignored-even-if-passed',
  });
  const settlement0 = app.shop.repairSettlement();
  const externalShop = settlement0.shops.find((s) => s.role === 'external');
  assert.equal(app.shop.getRepairOrder(heavy.id).order.external_supplier_id,
    externalShop.supplierId, 'heavy goes to the fixed external shop, no choice');

  app.shop.addRepairDirectCost({
    repairOrderId: simple.id, description: 'شاشة', amount: '300', kind: 'part',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: simple.id, description: 'بطارية', amount: '200', kind: 'part',
    supplierName: 'محل تاني مفروض يتجاهل',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: heavy.id, description: 'حساب خارجي', amount: '800', kind: 'external',
  });

  let settlement = app.shop.repairSettlement();
  const parts = settlement.shops.find((s) => s.role === 'parts');
  const external = settlement.shops.find((s) => s.role === 'external');
  assert.equal(parts.name, 'محل قطع الغيار');
  assert.equal(external.name, 'محل الصيانة الخارجية');
  assert.equal(parts.monthRemainingPiasters, P(500), 'costs accumulate this month');
  assert.equal(parts.totalRemainingPiasters, P(500));
  assert.equal(external.totalRemainingPiasters, P(800));
  assert.equal(settlement.totalRemainingPiasters, P(1300));
  // الخزنة ما اتأثرتش بتسجيل التكاليف، هي مستحق لحد التسوية.
  assert.equal(app.stock.treasuryBalances().cash, P(20000));

  // أسماء المحلين بتتعدل من الإعدادات.
  app.shop.updateSettings({
    partsShopName: 'محل النور لقطع الغيار', externalShopName: 'مركز الصيانة المتقدم',
  });
  assert.equal(app.shop.getSettings().parts_shop_name, 'محل النور لقطع الغيار');
  assert.equal(app.shop.repairSettlement().shops[0].name, 'محل النور لقطع الغيار');

  // ما ينفعش حساب تاني لنفس الدور.
  const again = app.stock.createSupplier({ name: 'محل قطع آخر', type: 'repair_parts' });
  assert.equal(again.id, parts.supplierId, 'second parts shop returns the fixed account');

  // عربون العميل تحصيل مقدم، والربح عند التسليم بس.
  app.shop.addRepairPayment({ repairOrderId: simple.id, amount: '400', method: 'cash' });
  assert.equal(app.shop.report({}).repairProfitPiasters, 0, 'deposit is not profit');
  const delivered = app.shop.deliverRepair({
    repairOrderId: simple.id, payments: { cash: '600' }, keepDirectCostPayable: true,
  });
  assert.equal(delivered.profitPiasters, P(500), 'profit at delivery: 1000 - 500');

  // تسوية جزئية بتتوزع على الأقدم، وتنقص الخزنة والمستحق من غير ما تغير الربح.
  const cashBefore = app.stock.treasuryBalances().cash;
  const settled = app.shop.settleRepairShop({
    role: 'parts', amount: '400', method: 'vodafone', idempotencyKey: 'settle-1',
  });
  assert.equal(settled.remainingPiasters, P(100));
  assert.deepEqual(settled.allocations.map((a) => a.amountPiasters), [P(300), P(100)],
    'oldest costs settled first');
  assert.equal(app.stock.treasuryBalances().cash, cashBefore, 'vodafone settlement');
  assert.equal(app.stock.treasuryBalances().vodafone, P(10000 - 400));
  assert.equal(app.shop.report({}).repairProfitPiasters, P(500),
    'settlement does not change profit');
  const dup = app.shop.settleRepairShop({
    role: 'parts', amount: '400', method: 'vodafone', idempotencyKey: 'settle-1',
  });
  assert.equal(dup.duplicate, true, 'double settle click is idempotent');

  settlement = app.shop.repairSettlement();
  assert.equal(settlement.shops[0].monthSettledPiasters, P(400));
  assert.equal(settlement.shops[0].monthRemainingPiasters, P(100));
  assert.throws(
    () => app.shop.settleRepairShop({ role: 'parts', amount: '101', method: 'cash' }),
    /أكبر من المستحق/);
  // تسوية الكل من غير مبلغ.
  const rest = app.shop.settleRepairShop({ role: 'external', method: 'instapay' });
  assert.equal(rest.amountPiasters, P(800));
  assert.equal(rest.remainingPiasters, 0);
  app.close();
});

test('v1.7 migration: old repair shops consolidate into one fixed account per role', () => {
  const db = openDatabase(':memory:');
  db.exec(`
    CREATE TABLE suppliers (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, phone TEXT, type TEXT NOT NULL,
      notes TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')));
    CREATE TABLE repair_orders (
      id TEXT PRIMARY KEY, external_supplier_id TEXT);
    CREATE TABLE repair_direct_costs (
      id TEXT PRIMARY KEY, repair_order_id TEXT, supplier_id TEXT,
      amount_piasters INTEGER, paid_piasters INTEGER, remaining_piasters INTEGER);
    INSERT INTO suppliers (id, name, type, created_at) VALUES
      ('parts-a', 'محل قطع قديم', 'repair_parts', '2026-01-01'),
      ('parts-b', 'محل قطع تاني', 'repair_parts', '2026-02-01'),
      ('ext-a', 'خارجي قديم', 'external_repair', '2026-01-01'),
      ('ext-b', 'خارجي تاني', 'external_repair', '2026-02-01'),
      ('goods-a', 'مورد بضاعة', 'goods', '2026-01-01');
    INSERT INTO repair_direct_costs VALUES
      ('c1', 'r1', 'parts-a', 30000, 0, 30000),
      ('c2', 'r2', 'parts-b', 20000, 5000, 15000),
      ('c3', 'r3', 'ext-a', 80000, 0, 80000),
      ('c4', 'r4', 'ext-b', 10000, 0, 10000);
    INSERT INTO repair_orders VALUES ('r3', 'ext-b');
  `);
  migration7.up(db);
  const fixed = db.prepare(
    'SELECT id, fixed_role FROM suppliers WHERE fixed_role IS NOT NULL ORDER BY fixed_role').all();
  assert.equal(fixed.length, 2, 'exactly one fixed shop per role');
  const owed = db.prepare(`
    SELECT s.fixed_role, SUM(c.remaining_piasters) AS total
    FROM repair_direct_costs c JOIN suppliers s ON s.id = c.supplier_id
    GROUP BY s.fixed_role`).all();
  assert.deepEqual(Object.fromEntries(owed.map((r) => [r.fixed_role, r.total])),
    { parts: 45000, external: 90000 }, 'totals preserved after consolidation');
  const order = db.prepare('SELECT external_supplier_id FROM repair_orders').get();
  assert.equal(order.external_supplier_id,
    fixed.find((f) => f.fixed_role === 'external').id);
  // إعادة تشغيل الترحيل ما تعملش حاجة تانية.
  migration7.up(db);
  assert.equal(db.prepare(
    'SELECT COUNT(*) AS n FROM suppliers WHERE fixed_role IS NOT NULL').get().n, 2);
  db.close();
});

test('v1.7 home/reports/debts/treasury borrowed simplifications', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V17-1', cost: '10000', salePrice: '13000',
    taxStatus: 'unpaid', opening: true,
  });
  app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '13000' }],
    payments: { cash: '13000' },
  });
  const order = app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'iPhone 11', fault: 'شاشة',
    agreedAmount: '900', receivedAt: '2020-01-01',
    correctionReason: 'اختبار متأخر',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'شاشة', amount: '300', kind: 'part',
    incurredAt: '2020-01-02', correctionReason: 'اختبار',
  });
  const dash = app.shop.dashboard();
  assert.equal(dash.repairSettlementDuePiasters, P(300), 'home shows settlement due');
  assert.equal(dash.partsShopDuePiasters, P(300));
  assert.ok(dash.repairsOverdue >= 1, 'home shows overdue repairs');
  const report = app.shop.report({});
  assert.equal(report.repairSettlementDuePiasters, P(300));
  assert.equal(report.topModels[0].model, 'iPhone 12');
  assert.equal(report.topModels[0].profit_piasters, P(3000), 'top models show profit');

  assert.ok(js.includes('تسوية محلات الصيانة المستحقة'), 'home settlement alert');
  assert.ok(!html.includes('id="treasuryLine"'), 'v1.8: treasury deduped, no repeated line');
  assert.ok(html.includes('id="countedPreview"'), 'day close counted vs book');
  assert.ok(js.includes('updateCountedPreview'), 'counted vs book live preview');
  assert.ok(js.includes('رسالة تذكير جاهزة للنسخ'), 'debt reminder copy text');
  assert.ok(js.includes('navigator.clipboard.writeText'), 'copy only, no sending');
  assert.ok(!js.includes('api.whatsapp') && !js.includes('wa.me'), 'never sends WhatsApp');
  assert.ok(html.includes('id="setPartsShopName"'), 'fixed shop names in settings');
  assert.ok(html.includes('id="repairSettlement"'), 'settlement view in repairs');
  assert.ok(!html.includes('repExternalPicker') && !html.includes('rcSupplierPicker'),
    'no choose-shop in intake or cost form');
  assert.ok(html.includes('id="repCustomerName"') && html.includes('id="repCustomerPhone"'),
    'minimal intake: name required, phone optional');
  assert.ok(html.includes('استلمت مع الجهاز إيه؟'), 'accessories chips kept');
  app.close();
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

test('v1.7 ui click-through: stock expand, model picker, money step, repair intake + settlement, cash sale default', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v17-ui-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V17-UI-1', storage: '128 جيجا', batteryPercent: 87,
    taxStatus: 'unpaid', cost: '15000', salePrice: '17000', opening: true,
  });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V17-UI-2', storage: '128 جيجا', batteryPercent: 91,
    taxStatus: 'paid', cost: '15500', salePrice: '17000', opening: true,
  });
  seed.stock.purchaseAccessory({
    name: 'جراب سيليكون', quantity: 10, unitCost: '50', salePrice: '120', opening: true,
  });
  const repair = seed.shop.createRepairOrder({
    customerName: 'عميل تسوية', deviceDescription: 'iPhone 11', fault: 'شاشة',
    repairType: 'simple', agreedAmount: '900',
  });
  seed.shop.addRepairDirectCost({
    repairOrderId: repair.id, description: 'شاشة', amount: '300', kind: 'part',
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

    // المخزن: سطر موديل واحد للجهازين، دوس يفتح الأجهزة، وبيع يحط في البيعة كاش.
    document.querySelector('[data-tab="stock"]').click();
    const groupRow = await waitFor(
      () => document.querySelector('[data-stock-group]'), 'stock group row');
    out.stockLine = document.getElementById('stockLine').textContent;
    out.noStockSearch = !document.getElementById('stockSearch');
    out.noSummaryCards = !document.getElementById('stockSummary');
    if (!groupRow.textContent.includes('iPhone 12')) throw new Error('group model missing');
    if (!groupRow.textContent.includes('المتاح 2')) throw new Error('group count missing');
    groupRow.click();
    const sellBtn = await waitFor(
      () => document.querySelector('[data-stock-sell]'), 'unit sell button after expand');
    const unitText = document.querySelector('.stock-unit').textContent;
    out.unitHasBatteryTaxProfit = unitText.includes('بطارية')
      && unitText.includes('الضريبة') && unitText.includes('ربح متوقع');
    sellBtn.click();
    await waitFor(() => document.getElementById('saleCash').value === '17000',
      'cash prefilled with full price');
    out.saleCashDefault = document.getElementById('saleCash').value;
    out.salePreview = document.getElementById('salePreview').textContent;
    out.debtDetailsClosed = !document.getElementById('saleDebtDetails').open;

    // الشراء: قائمة موديلات مخصصة، فلترة وكتابة، واختيار iPhone 18 Pro Max.
    document.querySelector('[data-tab="purchase"]').click();
    await wait(600);
    out.buyUsedOpen = !document.querySelector('[data-purchase-panel="buyPhone"]')
      .classList.contains('hidden');
    const modelInput = document.getElementById('phModel');
    modelInput.focus();
    modelInput.value = '18 pro max';
    modelInput.dispatchEvent(new Event('input', { bubbles: true }));
    const option = await waitFor(() => [...document.querySelectorAll('[data-model-option]')]
      .find((b) => b.dataset.modelOption === 'iPhone 18 Pro Max'), 'iPhone 18 Pro Max option');
    option.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    out.pickedModel = modelInput.value;

    // أسهم الفلوس 100، والكتابة الدقيقة بتفضل زي ما هي.
    const cost = document.getElementById('phCost');
    out.moneyStep = cost.step;
    cost.value = '1000';
    cost.closest('.num-wrap').querySelectorAll('.num-step')[1].click();
    out.afterStepUp = cost.value;
    cost.value = '12345.67';
    out.exactTyped = cost.value;
    out.formNoValidate = document.getElementById('phoneForm').noValidate;

    // الصيانة: استلام من غير اختيار محل + تسوية جزئية للمحل الثابت.
    document.querySelector('[data-tab="repairs"]').click();
    await waitFor(() => document.querySelector('[data-settle-shop="parts"]'),
      'settlement view');
    out.noShopChoice = !document.getElementById('repExternalPicker')
      && !document.getElementById('rcSupplierPicker');
    out.settlementText = document.getElementById('repairSettlement').textContent;
    const settleAmount = document.querySelector('[data-settle-amount="parts"]');
    settleAmount.value = '100';
    document.querySelector('[data-settle-shop="parts"]').click();
    // v1.8: تأكيد قبل التسوية
    const settleConfirm = await waitFor(
      () => document.querySelector('.dialog-confirm'), 'settle confirm dialog');
    settleConfirm.click();
    await waitFor(() => document.getElementById('toast').textContent.includes('اتسدد'),
      'settlement toast');
    out.settleToast = document.getElementById('toast').textContent;

    document.getElementById('repairIntakeToggle').click();
    await wait(400);
    document.getElementById('repCustomerName').value = 'عميل واجهة';
    const device = document.getElementById('repDevice');
    device.focus();
    device.value = 'iphone 13';
    device.dispatchEvent(new Event('input', { bubbles: true }));
    const deviceOption = await waitFor(() => [...document.querySelectorAll('[data-model-option]')]
      .find((b) => b.dataset.modelOption === 'iPhone 13'), 'repair device option');
    deviceOption.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    document.querySelector('#repFaultChips [data-chip-value="شاشة"]').click();
    document.getElementById('repAgreed').value = '1000';
    document.getElementById('repairForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم استلام الجهاز'),
      'repair intake toast');
    out.intakeToast = document.getElementById('toast').textContent;
    return JSON.stringify(out);
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT,
    timeout: 120000,
    encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '1366',
      PHONE_SHOP_WINDOW_HEIGHT: '900',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-v17.png'),
      PHONE_SHOP_SCREENSHOT_TAB: 'repairs',
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || result.stdout || ''}`);

  const check = new AppService(dbPath).init();
  const orders = check.shop.listRepairOrders({});
  assert.ok(orders.some((o) => o.customer_name === 'عميل واجهة'
    && o.device_description === 'iPhone 13'), 'repair intake recorded from UI');
  const settlement = check.shop.repairSettlement();
  assert.equal(settlement.shops[0].totalRemainingPiasters, P(200),
    'partial settlement from UI: 300 - 100');
  assert.equal(settlement.shops[0].monthSettledPiasters, P(100));
  assert.equal(check.stock.treasuryBalances().cash, P(100000 - 100));
  check.close();
});
