'use strict';

/**
 * v1.8 deep pass: احتكاك أقل وأفكار مقتبسة (أفكار بس) من أنظمة محلات:
 * تسليم من غير بوابة مستحق، تذكير دين «اتبعت النهارده» والأقدم الأول،
 * بيعة معلّقة من غير أثر محاسبي، صيانة سريعة والعميل واقف، سعر عطل
 * متذكّر، موديلات أخيرة، آخر مورد/سعر للإكسسوار قرب يخلص، واجهة أنحف.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');
const { openDatabase, runMigrations } = require('../src/db/database');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/renderer.js'), 'utf8');
const P = (egp) => Math.round(egp * 100);

function fresh() {
  const app = new AppService(':memory:').init();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  return app;
}

test('v1.8 migration 008: old database upgrades, data intact, additive only', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v18-mig-'));
  const dbPath = path.join(dir, 'old.db');
  const db = openDatabase(dbPath);
  // طبّق ١-٧ بس زي قاعدة v1.7، وحط بيانات حقيقية.
  const migDir = path.join(ROOT, 'src/db/migrations');
  db.exec(`CREATE TABLE schema_migrations (
    version INTEGER PRIMARY KEY, name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')))`);
  for (const file of fs.readdirSync(migDir).sort()) {
    const mig = require(path.join(migDir, file));
    if (mig.version > 7) continue;
    if (mig.disableForeignKeys) db.exec('PRAGMA foreign_keys = OFF');
    mig.up(db);
    if (mig.disableForeignKeys) db.exec('PRAGMA foreign_keys = ON');
    db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)')
      .run(mig.version, mig.name);
  }
  db.prepare("INSERT INTO settings (key, value) VALUES ('shop_name', 'H store')").run();
  db.prepare(`INSERT INTO customers (id, name, phone) VALUES ('c1', 'عميل قديم', '0100')`).run();
  db.prepare(`INSERT INTO debts (id, customer_id, source_type, original_amount_piasters,
    initial_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
    operation_date, entry_date)
    VALUES ('d1', 'c1', 'manual', 50000, 50000, 0, 50000, '2026-12-01', '2026-12-01')`).run();
  db.close();

  const app = new AppService(dbPath).init();
  assert.equal(app.getStatus().schemaVersion, 11);
  const debts = app.shop.listDebts({});
  assert.equal(debts.length, 1, 'old debt survived upgrade');
  assert.equal(debts[0].remaining_amount_piasters, P(500));
  assert.equal(debts[0].last_reminder_at, null);
  assert.deepEqual(app.shop.listHeldSales(), []);
  app.close();
});

test('v1.8 delivery: no keep-payable gate, cost stays monthly payable', () => {
  const app = fresh();
  const order = app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'iPhone 12', fault: 'شاشة',
    agreedAmount: '1000',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order.id, description: 'شاشة', amount: '400', kind: 'part',
  });
  // من غير keepDirectCostPayable خالص: التسليم يمشي والمستحق يفضل.
  const delivered = app.shop.deliverRepair({
    repairOrderId: order.id, payments: { cash: '1000' },
  });
  assert.equal(delivered.profitPiasters, P(600));
  assert.equal(delivered.directCostRemainingPiasters, P(400));
  assert.equal(app.shop.repairSettlement().totalRemainingPiasters, P(400),
    'payable remains for monthly settlement');

  const order2 = app.shop.createRepairOrder({
    customerName: 'عميل تاني', deviceDescription: 'iPhone 11', fault: 'بطارية',
    agreedAmount: '500',
  });
  app.shop.addRepairDirectCost({
    repairOrderId: order2.id, description: 'بطارية', amount: '200', kind: 'part',
  });
  const closed = app.shop.closeRepairNotRepaired({
    repairOrderId: order2.id, reason: 'رفض العميل',
  });
  assert.equal(closed.profitPiasters, P(-200));
  assert.equal(app.shop.repairSettlement().totalRemainingPiasters, P(600));
  app.close();
});

test('v1.8 debts: oldest first, reminder mark is copy-only bookkeeping', () => {
  const app = fresh();
  const newer = app.shop.createManualDebt({
    customerName: 'جديد', amount: '300', operationDate: '2026-12-10',
    correctionReason: 'اختبار',
  });
  const older = app.shop.createManualDebt({
    customerName: 'قديم', amount: '900', operationDate: '2026-11-01',
    correctionReason: 'اختبار',
  });
  const debts = app.shop.listDebts({});
  assert.equal(debts[0].id, older.id, 'oldest debt first');
  assert.equal(debts[1].id, newer.id);
  const treasuryBefore = app.stock.treasuryBalances().cash;
  const marked = app.shop.markDebtReminder({ debtId: older.id });
  assert.ok(marked.lastReminderAt);
  const after = app.shop.listDebts({});
  assert.equal(after[0].last_reminder_at, marked.lastReminderAt);
  assert.equal(after[0].remaining_amount_piasters, P(900), 'amount untouched');
  assert.equal(app.stock.treasuryBalances().cash, treasuryBefore, 'no money moved');
  app.close();
});

test('v1.8 held sale: draft only, zero accounting effect until real sale', () => {
  const app = fresh();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'V18-HELD-1', cost: '15000', salePrice: '17000',
    taxStatus: 'unpaid', opening: true,
  });
  const treasuryBefore = app.stock.treasuryBalances().cash;
  const held = app.shop.holdSale({
    payload: {
      lines: [{
        key: `device:${phone.id}`, type: 'device', id: phone.id,
        name: 'iPhone 13', price: 17000, cost: 15000, qty: 1, maxQty: 1,
      }],
      total: 17000, payments: { cash: 17000, vodafone: 0, instapay: 0 },
      payActive: ['cash'], debtMode: false, customerId: null,
    },
  });
  assert.equal(app.shop.listHeldSales().length, 1);
  assert.equal(app.shop.dashboard().heldSalesCount, 1);
  assert.equal(app.stock.listStock('').phones.length, 1, 'device still in stock');
  assert.equal(app.stock.treasuryBalances().cash, treasuryBefore);
  assert.equal(app.shop.listSales({}).length, 0, 'no sale recorded');
  assert.equal(app.shop.listDebts({}).length, 0, 'no debt recorded');
  assert.throws(() => app.shop.holdSale({ payload: { lines: [] } }),
    /مفيش بيعة/);
  app.shop.deleteHeldSale({ heldSaleId: held.id });
  assert.equal(app.shop.listHeldSales().length, 0);
  app.close();
});

test('v1.8 quick repair: one step, atomic, profit at delivery, cost payable', () => {
  const app = fresh();
  const cashBefore = app.stock.treasuryBalances().cash;
  const quick = app.shop.quickRepair({
    customerName: 'واقف', customerPhone: '01012345678',
    deviceDescription: 'iPhone 12', fault: 'شاشة',
    agreedAmount: '1000', costAmount: '400', method: 'cash',
  });
  assert.equal(quick.status, 'delivered');
  assert.equal(quick.profitPiasters, P(600));
  assert.equal(app.stock.treasuryBalances().cash, cashBefore + P(1000));
  assert.equal(app.shop.repairSettlement().totalRemainingPiasters, P(400),
    'part cost on fixed parts shop for monthly settlement');
  assert.equal(app.shop.listRepairOrders({ onlyOpen: true }).length, 0);
  // فشل التحقق ما يسيبش طلب نص متسجل.
  assert.throws(() => app.shop.quickRepair({
    customerName: 'واقف', deviceDescription: 'iPhone 12', fault: 'شاشة',
    agreedAmount: '0',
  }), /أكبر من صفر/);
  assert.equal(app.shop.listRepairOrders({}).length, 1, 'no partial order');
  app.close();
});

test('v1.8 fault price memory + recent models', () => {
  const app = fresh();
  app.stock.purchasePhone({
    model: 'iPhone 14', imei1: 'V18-RM-1', cost: '20000', salePrice: '23000',
    taxStatus: 'paid', opening: true,
  });
  app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'iPhone 12', fault: 'شاشة، استلمت معاه: جراب',
    agreedAmount: '1100',
  });
  app.shop.createRepairOrder({
    customerName: 'عميل', deviceDescription: 'iPhone 13', fault: 'شاشة',
    agreedAmount: '1300',
  });
  const exact = app.shop.repairPriceHint({ fault: 'شاشة', device: 'iPhone 12' });
  assert.equal(exact.agreedPiasters, P(1100), 'same fault+model price remembered');
  assert.equal(exact.exactModel, true);
  const any = app.shop.repairPriceHint({ fault: 'بطارية', device: 'iPhone 12' });
  assert.equal(any.agreedPiasters, null);
  const recent = app.shop.recentModels(6);
  assert.ok(recent.includes('iPhone 14') && recent.includes('iPhone 12'));
  app.close();
});

test('v1.8 low stock: last supplier and last price on accessory rows', () => {
  const app = fresh();
  const supplier = app.stock.createSupplier({ name: 'مورد الإكسسوار', type: 'goods' });
  app.stock.purchaseAccessory({
    name: 'شاحن سريع', quantity: 2, unitCost: '150', salePrice: '250',
    supplierId: supplier.id, paid: '300', method: 'cash',
  });
  const acc = app.stock.listStock('').accessories[0];
  assert.equal(acc.low_stock, 1);
  assert.equal(acc.last_supplier_name, 'مورد الإكسسوار');
  assert.equal(acc.last_unit_cost_piasters, P(150));
  assert.equal(app.shop.dashboard().lowStockCount, 1);
  app.close();
});

test('v1.8 ui static: friction fixes present, specs unchanged', () => {
  // مورد اختياري مطوي في نموذجي الشراء
  assert.ok(html.includes('id="phSupplierDetails"') && html.includes('id="acSupplierDetails"'));
  assert.ok(!/<details[^>]*id="phSupplierDetails"[^>]*open/.test(html), 'supplier collapsed');
  // صيانة: قائمة الأول وتسوية مطوية تحتها
  assert.ok(html.indexOf('id="repairsBoard"') < html.indexOf('id="settlementDetails"'),
    'repairs list before settlement');
  assert.ok(html.includes('id="settlementSummaryText"'));
  // تسليم من غير checkbox بوابة
  assert.ok(!js.includes("name: 'keepPayable'"), 'no keep-payable checkbox');
  assert.ok(js.includes('هيبقى مستحق للتسوية الشهرية لوحده'), 'payable info line');
  // ديون: تحصيل قبل التفاصيل، من غير قائمة مكررة، تذكير مطوي + تعليم
  assert.ok(html.indexOf('id="payDebtForm"') < html.indexOf('id="debtDetails"'),
    'collect form first');
  assert.ok(html.includes('<input type="hidden" id="payDebtSelect">'), 'no duplicate select');
  assert.ok(js.includes('reminder-details') && js.includes('اتبعت النهارده'));
  // بيع: ملخص مضغوط + حالة دفع + منع Enter + تعليق
  assert.ok(html.includes('id="salePayState"') && html.includes('id="holdSaleBtn"'));
  assert.ok(js.includes('علّق البيعة') || html.includes('علّق البيعة'));
  assert.ok(js.includes('lineProfitText'), 'cost/profit per line');
  assert.ok(js.includes("event.key === 'Enter'"), 'enter guard');
  assert.ok(css.includes('.device-row') && css.includes('overflow-x: hidden'),
    'compact rows, no h-scrollbar');
  // خزنة: تقفيل فوق مصروف، عد زي الدفاتر، سبب فرق مشروط
  assert.ok(html.indexOf('id="closeDayForm"') < html.indexOf('id="expenseForm"'),
    'day close above expense');
  assert.ok(html.includes('العد زي الدفاتر') && html.includes('id="varianceReasonWrap"'));
  assert.ok(js.includes("reasonWrap.classList.toggle('hidden', totalVariance === 0)"));
  // رئيسية أنحف: استرجاع في الإعدادات بس، من غير مصطلحات
  const home = html.slice(html.indexOf('id="tab-home"'), html.indexOf('id="tab-sale"'));
  assert.ok(!home.includes('restoreBtn'), 'restore only in settings');
  assert.ok(html.includes('id="restoreBtn2"'), 'restore kept in settings');
  assert.ok(!js.includes('إصدار المخطط'), 'no schema jargon on home');
  assert.ok(js.includes('data-empty-goto="treasury"'), 'treasury numbers clickable');
  // بطارية صادقة + ماركة تانية + صندوق تصحيح مشروط
  assert.ok(html.includes('placeholder="فاضية"') && html.includes('مش مقاسة — سيبها فاضية') && html.includes('id="phBatteryClear"'));
  assert.ok(js.includes('ماركة تانية'), 'brand expander');
  assert.ok(js.includes("box.classList.toggle('hidden', closedDayDates.length === 0)"),
    'correction box only with closed day');
  // تأكيد تسوية + موديلات أخيرة + سعر عطل + صيانة سريعة + قرب يخلص
  assert.ok(js.includes("confirmDialog('تسوية محل صيانة'"), 'confirm settle-shop');
  assert.ok(html.includes('id="phRecentModels"') && html.includes('id="repRecentModels"'));
  assert.ok(js.includes('repairPriceHint') && js.includes('آخر مرة'));
  assert.ok(html.includes('هيخلص وهو واقف') && js.includes('quickRepair'));
  assert.ok(html.includes('id="lowStockPanel"') && js.includes('انسخ نص الطلب'));
  assert.ok(js.includes('ageBadge') && js.includes('قاعد من زمان'), 'age highlight');
  // مواصفات ثابتة: ضريبة حالتين من غير تحذير، صفر حوارات متصفح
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

test('v1.8 ui click-through: held sale, quick repair, delivery no gate, collect, day close', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v18-ui-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V18-UI-1', storage: '128 جيجا', batteryPercent: 87,
    taxStatus: 'unpaid', cost: '15000', salePrice: '17000', opening: true,
  });
  seed.shop.createManualDebt({ customerName: 'عميل دين', amount: '2000' });
  const ready = seed.shop.createRepairOrder({
    customerName: 'عميل تسليم', deviceDescription: 'iPhone 11', fault: 'شاشة',
    agreedAmount: '900',
  });
  seed.shop.addRepairDirectCost({
    repairOrderId: ready.id, description: 'شاشة', amount: '300', kind: 'part',
  });
  seed.shop.setRepairStatus({ repairOrderId: ready.id, status: 'ready' });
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

    // بيع: سطر مضغوط، اختار، علّق، كمّل، سجّل كاش.
    document.querySelector('[data-tab="sale"]').click();
    const row = await waitFor(() => document.querySelector('[data-sale-phone]'), 'sale row');
    out.rowHasProfit = row.textContent.includes('ربح');
    row.click();
    await waitFor(() => document.getElementById('saleCash').value === '17000', 'cash default');
    out.payState = document.getElementById('salePayState').textContent;
    out.lineProfit = document.querySelector('[data-line-profit]').textContent;
    document.getElementById('holdSaleBtn').click();
    const resume = await waitFor(
      () => document.querySelector('[data-resume-held]'), 'held resume chip');
    out.heldChip = resume.textContent.trim();
    resume.click();
    await waitFor(() => document.getElementById('saleCash').value === '17000',
      'resumed cash');
    document.getElementById('saleForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم البيع'),
      'sale toast');
    out.saleToast = document.getElementById('toast').textContent;
    await wait(600);
    out.heldGone = !document.querySelector('[data-resume-held]');

    // صيانة: تسليم الجاهز من غير checkbox، وبعدين صيانة سريعة.
    document.querySelector('[data-tab="repairs"]').click();
    const deliverBtn = await waitFor(
      () => document.querySelector('[data-next-deliver="1"]'), 'deliver next');
    deliverBtn.click();
    await waitFor(() => document.querySelector('.dialog-confirm'), 'deliver dialog');
    out.noKeepCheckbox = !document.querySelector('.dialog-check');
    out.payableInfo = document.querySelector('.dialog-card').textContent
      .includes('للتسوية الشهرية');
    document.querySelector('.dialog-confirm').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم التسليم'),
      'delivery toast');

    document.getElementById('repairIntakeToggle').click();
    await wait(400);
    document.getElementById('repCustomerName').value = 'عميل سريع';
    document.getElementById('repDevice').value = 'iPhone 12';
    document.querySelector('#repFaultChips [data-chip-value="شاشة"]').click();
    await wait(600);
    out.faultHint = document.getElementById('repFaultPriceHint').textContent;
    out.agreedPrefilled = document.getElementById('repAgreed').value;
    document.querySelector('[data-rep-quick="yes"]').click();
    document.getElementById('repQuickCost').value = '300';
    document.getElementById('repairForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم استلام الجهاز'),
      'quick repair toast');
    out.quickToast = document.getElementById('toast').textContent;

    // ديون: تحصيل الكل من الفورم الأول + تعليم تذكير.
    document.querySelector('[data-tab="debts"]').click();
    await waitFor(() => document.getElementById('payDebtAmount').value === '2000',
      'collect prefilled');
    out.payDebtWho = document.getElementById('payDebtWho').textContent;
    const reminder = await waitFor(
      () => document.querySelector('.reminder-details'), 'reminder details');
    out.reminderCollapsed = !reminder.open;
    reminder.open = true;
    document.getElementById('markDebtReminder').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('اتبعت النهارده'),
      'reminder marked toast');
    document.getElementById('payDebtForm').requestSubmit();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم السداد'),
      'collect toast');

    // خزنة: العد زي الدفاتر وبعدين تقفيل بتأكيد.
    document.querySelector('[data-tab="treasury"]').click();
    await wait(800);
    document.getElementById('countedLikeBooks').click();
    await wait(300);
    out.countedCash = document.getElementById('countedCash').value;
    out.varianceHidden = document.getElementById('varianceReasonWrap')
      .classList.contains('hidden');
    document.getElementById('closeDayForm').requestSubmit();
    const closeConfirm = await waitFor(
      () => document.querySelector('.dialog-confirm'), 'close confirm');
    closeConfirm.click();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم تقفيل'),
      'close toast');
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
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-v18.png'),
      PHONE_SHOP_SCREENSHOT_TAB: 'home',
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || result.stdout || ''}`);

  const check = new AppService(dbPath).init();
  assert.equal(check.shop.listHeldSales().length, 0, 'held consumed by sale');
  assert.equal(check.shop.listSales({}).length, 1);
  const orders = check.shop.listRepairOrders({});
  assert.equal(orders.filter((o) => o.status === 'delivered').length, 2,
    'normal delivery + quick repair delivered');
  assert.equal(check.shop.repairSettlement().totalRemainingPiasters, P(600),
    'both part costs payable monthly');
  assert.equal(check.shop.listDebts({}).length, 0, 'debt collected');
  assert.ok(check.shop.listDayClosings().length >= 1, 'day closed');
  check.close();
});
