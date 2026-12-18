'use strict';

/**
 * v1.9.2: خانة «السعر النهائي المتفق عليه» في شريط ثابت تحت على عرض
 * الموبايل، من غير ربح في الشريط عشان ما يزحمش الشاشة. قبلها كانت في
 * ملخص البيعة تحت الأصناف وبتتغطى/تختفي. دلوقتي بتتفتح تحت الجهاز أو
 * الصنف المختار، وشريط فصال ثابت تحت الشاشة فيه آخر سطر (وباختيارات
 * تبديل لو أكتر من سطر) بسعره القابل للتعديل ±100 أو كتابة وربحه
 * لحظيًا والإجمالي وزر التسجيل — باين فور الاختيار من غير تمرير.
 */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');

const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const js = fs.readFileSync(path.join(ROOT, 'src/renderer/renderer.js'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const P = (egp) => Math.round(egp * 100);

test('v1.9.2 static: haggle bar markup, sync helpers, fixed-bottom css', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  assert.equal(pkg.version, '1.11.1');
  assert.ok(html.includes('id="saleHaggleBar"'), 'haggle bar exists');
  assert.ok(html.includes('id="saleHagglePrice" type="number" min="0" step="100"'),
    'bar price input steps by 100');
  assert.ok(html.includes('id="saleHaggleDown"') && html.includes('id="saleHaggleUp"'),
    'bar +/-100 buttons');
  assert.ok(html.includes('class="haggle-bar-submit"'), 'register from the bar');
  assert.ok(html.includes('<label class="haggle-bar-price">السعر النهائي المتفق عليه'),
    'bar label is exactly the final agreed price');
  assert.ok(!html.includes('بعد الفصال') && !js.includes('بعد الفصال'),
    'no haggle wording anywhere in sale flow');
  assert.ok(!html.includes('saleHaggleProfit') && !js.includes('saleHaggleProfit'),
    'no profit element in sticky bar');
  assert.ok(!js.includes('ربح البيعة'), 'no sale profit in sticky bar total');
  assert.ok(js.includes("'16 جيجا', '32 جيجا', '64 جيجا', '128 جيجا', '256 جيجا', '512 جيجا', '1 تيرا', '2 تيرا'"), 'full storage chips incl 1TB/2TB');
  assert.ok(js.includes('linePriceEditorHtml'), 'editor under selected item + summary');
  assert.ok(js.includes('selected-line-editor'), 'selected card expands with price field');
  assert.ok(js.includes('renderSaleHaggleBar') && js.includes('activeSaleLineKey'),
    'bar follows last/selected line');
  assert.ok(js.includes('data-haggle-line'), 'multi-line switch chips in bar');
  assert.ok(js.includes('setLinePrice'), 'all price fields stay in sync');
  assert.match(css, /\.sale-haggle-bar\s*\{[^}]*position:\s*fixed;[^}]*bottom:\s*0;/s,
    'bar is fixed to the bottom on narrow screens');
  assert.ok(css.includes('#tab-sale.has-haggle-bar'),
    'page gets bottom padding so the bar covers nothing');
  assert.doesNotMatch(js, /window\.(prompt|confirm|alert)\s*\(/);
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

test('v1.9.1 ui 390x844: agreed price visible in sticky bar, haggle, register, DB', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v191-ui-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V191-UI-1', storage: '128 جيجا',
    batteryPercent: 90, taxStatus: 'unpaid', cost: '15000',
    salePrice: '17000', opening: true,
  });
  seed.stock.purchaseAccessory({
    name: 'شاحن سريع', quantity: 5, unitCost: '150', salePrice: '250',
    opening: true,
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
    const out = { innerWidth: window.innerWidth, innerHeight: window.innerHeight };
    const rectOf = (el) => {
      const r = el.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, left: r.left, right: r.right,
        width: r.width, height: r.height };
    };
    const tappable = (el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit);
    };

    document.querySelector('[data-tab="sale"]').click();
    const row = await waitFor(() => document.querySelector('[data-sale-phone]'), 'sale row');
    row.click();
    const bar = await waitFor(() => {
      const b = document.getElementById('saleHaggleBar');
      return b && !b.classList.contains('hidden') ? b : null;
    }, 'haggle bar visible right after selecting device');
    await wait(300);
    const price = document.getElementById('saleHagglePrice');
    out.barPosition = getComputedStyle(bar).position;
    out.barRect = rectOf(bar);
    out.priceRect = rectOf(price);
    out.priceTappable = tappable(price);
    out.priceStep = price.step;
    out.startValue = price.value;
    out.barName = document.getElementById('saleHaggleName').textContent;
    out.barLabel = document.querySelector('.haggle-bar-price').childNodes[0].textContent.trim();
    out.barTextStart = bar.textContent.replace(/\s+/g, ' ').trim();
    out.inlineValue = document.querySelector('#salePhones [data-line-price]')?.value;
    out.summaryValue = document.querySelector('#saleLines [data-line-price]')?.value;

    // فصال بالكتابة: 17000 -> 16200، الربح والإجمالي والكاش يتحدثوا لحظيًا.
    price.value = '16200';
    price.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(300);
    out.barText = bar.textContent.replace(/\s+/g, ' ').trim();
    out.barTotal = document.getElementById('saleHaggleTotal').textContent;
    out.inlineSynced = document.querySelector('#salePhones [data-line-price]').value;
    out.summarySynced = document.querySelector('#saleLines [data-line-price]').value;
    out.saleCash = document.getElementById('saleCash').value;

    // أزرار ±100 في الشريط.
    document.getElementById('saleHaggleUp').click();
    await wait(200);
    out.afterUp = price.value;
    document.getElementById('saleHaggleDown').click();
    await wait(200);
    out.afterDown = price.value;

    // سطر تاني (إكسسوار): الشريط يروح لآخر سطر وباختيارات تبديل.
    document.querySelector('[data-sale-category="charger"]').click();
    const accBtn = await waitFor(
      () => document.querySelector('[data-acc-step$=":1"]'), 'accessory stepper');
    accBtn.click();
    await waitFor(() => document.getElementById('saleHaggleName')
      .textContent.includes('شاحن'), 'bar switched to accessory line');
    out.accBarValue = price.value;
    out.chipCount = document.querySelectorAll('[data-haggle-line]').length;
    out.accInlineValue = document.querySelector('#saleAccessories [data-line-price]')?.value;
    price.value = '200';
    price.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(300);
    out.accBarText = bar.textContent.replace(/\s+/g, ' ').trim();
    out.multiTotal = document.getElementById('saleHaggleTotal').textContent;
    // التبديل لشريحة الموبايل يرجّع سعره المتفق عليه.
    document.querySelectorAll('[data-haggle-line]')[0].click();
    await wait(200);
    out.chipBackName = document.getElementById('saleHaggleName').textContent;
    out.chipBackValue = price.value;
    document.querySelectorAll('[data-haggle-line]')[1].click();
    await wait(200);
    out.chipAccValue = price.value;
    out.submitTappable = tappable(bar.querySelector('.haggle-bar-submit'));
    out.priceStillTappable = tappable(price);
    out.priceRectAfter = rectOf(price);

    // التسجيل من زر الشريط نفسه.
    bar.querySelector('.haggle-bar-submit').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم البيع'),
      'sale toast');
    out.saleToast = document.getElementById('toast').textContent;
    await wait(400);
    out.barHiddenAfterSale = bar.classList.contains('hidden');
    return JSON.stringify(out);
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT,
    timeout: 180000,
    encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '390',
      PHONE_SHOP_WINDOW_HEIGHT: '844',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-v191.png'),
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || ''}`);
  const line = (result.stdout || '').split('\n')
    .find((l) => l.startsWith('SCREENSHOT_SCRIPT_RESULT'));
  assert.ok(line, `script result missing: ${result.stdout} ${result.stderr}`);
  const out = JSON.parse(line.slice('SCREENSHOT_SCRIPT_RESULT '.length));

  assert.equal(out.innerWidth, 390, 'phone width');
  // نافذة 390x844: ارتفاع المحتوى أقل بحوالي إطار النافذة حسب النظام.
  assert.ok(out.innerHeight >= 800 && out.innerHeight <= 844,
    `phone height content: ${out.innerHeight}`);
  assert.equal(out.barPosition, 'fixed', 'sticky bar fixed to bottom');
  assert.ok(out.barRect.bottom <= out.innerHeight && out.barRect.top >= 0,
    `bar inside viewport: ${JSON.stringify(out.barRect)}`);
  assert.ok(out.priceRect.top >= 0 && out.priceRect.bottom <= out.innerHeight
    && out.priceRect.left >= 0 && out.priceRect.right <= out.innerWidth,
  `agreed-price field fully visible: ${JSON.stringify(out.priceRect)}`);
  assert.equal(out.priceTappable, true, 'field not covered by anything');
  assert.equal(out.priceStillTappable, true, 'field still tappable with two lines');
  assert.equal(out.submitTappable, true, 'register button tappable');
  assert.equal(out.priceStep, '100');
  assert.equal(out.startValue, '17000', 'starts at starting price');
  assert.ok(out.barName.includes('iPhone 12'), out.barName);
  assert.equal(out.barLabel, 'السعر النهائي المتفق عليه', 'exact bar label');
  assert.ok(!out.barTextStart.includes('ربح'), out.barTextStart);
  assert.ok(!out.barTextStart.includes('بعد الفصال'), out.barTextStart);
  assert.equal(out.inlineValue, '17000', 'editor opened under selected device');
  assert.equal(out.summaryValue, '17000', 'summary line field present');
  assert.ok(!out.barText.includes('ربح'), out.barText);
  assert.ok(out.barTotal.includes('16,200'), out.barTotal);
  assert.equal(out.inlineSynced, '16200', 'inline field synced');
  assert.equal(out.summarySynced, '16200', 'summary field synced');
  assert.equal(out.saleCash, '16200', 'cash follows agreed price');
  assert.equal(out.afterUp, '16300', '+100 button');
  assert.equal(out.afterDown, '16200', '-100 button');
  assert.equal(out.accBarValue, '250', 'bar switched to accessory at its start price');
  assert.equal(out.chipCount, 2, 'line switch chips for multi-line sale');
  assert.equal(out.accInlineValue, '250', 'editor under selected accessory');
  assert.ok(!out.accBarText.includes('ربح'), out.accBarText);
  assert.ok(out.multiTotal.includes('16,400'), out.multiTotal);
  assert.ok(!out.multiTotal.includes('ربح'), out.multiTotal);
  assert.ok(out.chipBackName.includes('iPhone 12'), out.chipBackName);
  assert.equal(out.chipBackValue, '16200', 'chip switch back to device price');
  assert.equal(out.chipAccValue, '200', 'chip switch to accessory agreed price');
  assert.ok(out.saleToast.includes('تم البيع'), out.saleToast);
  assert.equal(out.barHiddenAfterSale, true, 'bar hides after sale registered');

  const check = new AppService(dbPath).init();
  const sales = check.shop.listSales({});
  assert.equal(sales.length, 1, 'one sale recorded');
  assert.equal(sales[0].total_piasters, P(16400), 'DB total = agreed prices');
  const detail = check.shop.getSale(sales[0].id);
  const deviceLine = detail.items.find((i) => i.item_type === 'device');
  const accLine = detail.items.find((i) => i.item_type === 'accessory');
  assert.equal(deviceLine.unit_price_piasters, P(16200), 'DB device agreed price');
  assert.equal(deviceLine.profit_piasters, P(1200), 'DB device profit from agreed price');
  assert.equal(accLine.unit_price_piasters, P(200), 'DB accessory agreed price');
  assert.equal(accLine.profit_piasters, P(50), 'DB accessory profit');
  check.close();
});

function freshApp() {
  const app = new AppService(':memory:').init();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  return app;
}

test('v1.9.1 price correction down (cash): 11,000 recorded, 10,500 agreed', () => {
  const app = freshApp();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'V191-C-1', cost: '9000',
    salePrice: '11000', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '11000' }],
    payments: { cash: '11000' },
  });
  const item = app.shop.getSale(sale.saleId).items[0];
  // سبب التصحيح إلزامي، ونفس السعر مش تصحيح.
  assert.throws(() => app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10500', reason: '  ',
  }), /سبب تصحيح السعر مطلوب/);
  assert.throws(() => app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '11000', reason: 'غلط',
  }), /نفسه المتسجل/);

  const corr = app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10500',
    reason: 'السعر النهائي المتفق عليه 10,500 واتسجلت 11,000 بالغلط',
  });
  assert.equal(corr.deltaPiasters, P(-500));
  assert.equal(corr.refundedPiasters, P(500), 'difference refunded in cash');
  assert.equal(corr.effectiveTotalPiasters, P(10500));
  // الأصل ما اتعدلش ساكت: سعر البند الأصلي زي ما هو والفعلي من التسوية.
  const detail = app.shop.getSale(sale.saleId);
  assert.equal(detail.items[0].unit_price_piasters, P(11000), 'original preserved');
  assert.equal(detail.items[0].effective_unit_price_piasters, P(10500));
  assert.equal(detail.priceCorrections.length, 1);
  assert.equal(detail.priceCorrections[0].reason.includes('10,500'), true);
  const listed = app.shop.listSales({})[0];
  assert.equal(listed.effective_total_piasters, P(10500), 'recent sales effective total');
  assert.equal(listed.items[0].effective_unit_price_piasters, P(10500));
  assert.equal(listed.items[0].price_corrected, true);
  // الخزنة والربح اتصححوا بقيود جديدة.
  assert.equal(app.stock.treasuryBalances().cash, P(100000 + 10500));
  const report = app.shop.report({});
  assert.equal(report.salesNetPiasters, P(10500));
  assert.equal(report.salesProfitPiasters, P(1500), 'profit 10,500 - 9,000');
  assert.equal(report.priceCorrectionsPiasters, P(-500));
  const auditRow = app.db.prepare(
    "SELECT details_json FROM audit_log WHERE action = 'sale_price_corrected'").get();
  assert.ok(auditRow, 'audit log entry');
  assert.equal(JSON.parse(auditRow.details_json).oldUnitPricePiasters, P(11000));
  app.close();
});

test('v1.9.1 price correction down with debt: debt shrinks, treasury untouched', () => {
  const app = freshApp();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'V191-C-2', cost: '9000',
    salePrice: '11000', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '11000' }],
    payments: { cash: '6000' }, customerName: 'عميل دين',
  });
  const item = app.shop.getSale(sale.saleId).items[0];
  const treasuryBefore = app.stock.treasuryBalances().cash;
  const corr = app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10500',
    reason: 'السعر المتفق عليه 10,500 مش 11,000',
  });
  assert.equal(corr.debtCancelledPiasters, P(500), 'auto: cancel debt first');
  assert.equal(corr.refundedPiasters, 0);
  assert.equal(app.stock.treasuryBalances().cash, treasuryBefore);
  const debts = app.shop.listDebts({});
  assert.equal(debts.length, 1);
  assert.equal(debts[0].remaining_amount_piasters, P(4500), '5,000 - 500');
  assert.equal(app.shop.report({}).salesProfitPiasters, P(1500));
  app.close();
});

test('v1.9.1 price correction up: collect part, rest becomes debt; credit paths', () => {
  const app = freshApp();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V191-C-3', cost: '8000',
    salePrice: '10000', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '10000' }],
    payments: { cash: '10000' }, customerName: 'عميل تصحيح',
  });
  const item = app.shop.getSale(sale.saleId).items[0];
  const corr = app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10800',
    reason: 'اتفقنا على 10,800 واتسجلت 10,000',
    settlement: { collectPayments: { cash: '300' }, debtAdded: '500' },
  });
  assert.equal(corr.deltaPiasters, P(800));
  assert.equal(corr.collectedPiasters, P(300));
  assert.equal(corr.debtAddedPiasters, P(500));
  assert.equal(app.stock.treasuryBalances().cash, P(100000 + 10300));
  assert.equal(app.shop.listDebts({})[0].remaining_amount_piasters, P(500));
  assert.equal(app.shop.report({}).salesProfitPiasters, P(2800));
  assert.equal(app.shop.listSales({})[0].effective_total_piasters, P(10800));

  // نزول برصيد دائن بدل رد فلوس.
  const corr2 = app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10600',
    reason: 'راجعنا الاتفاق: 10,600',
    settlement: { creditAmount: '200' },
  });
  assert.equal(corr2.creditCreatedPiasters, P(200));
  const customer = app.db.prepare('SELECT id FROM customers').get();
  assert.equal(app.shop.customerStatement(customer.id).creditPiasters, P(200));
  assert.equal(app.shop.getSale(sale.saleId).items[0].effective_unit_price_piasters,
    P(10600), 'second correction stacks on effective price');
  app.close();
});

test('v1.9.1 price correction below cost needs confirmation, settlement must balance', () => {
  const app = freshApp();
  const phone = app.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'V191-C-4', cost: '9000',
    salePrice: '11000', opening: true,
  });
  const sale = app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: phone.id, price: '11000' }],
    payments: { cash: '11000' },
  });
  const item = app.shop.getSale(sale.saleId).items[0];
  assert.throws(() => app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '8500',
    reason: 'بيع بخسارة متفق عليه',
  }), (err) => err.code === 'NEEDS_CONFIRMATION'
    && err.confirmFlag === 'allowZeroOrBelowCostSale');
  assert.throws(() => app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '10500',
    reason: 'تسوية ناقصة', settlement: { refundPayments: { cash: '100' } },
  }), /غير مكتملة/);
  const corr = app.shop.correctSalePrice({
    saleId: sale.saleId, saleItemId: item.id, newUnitPrice: '8500',
    reason: 'بيع بخسارة متفق عليه', allowZeroOrBelowCostSale: true,
  });
  assert.equal(corr.refundedPiasters, P(2500));
  assert.equal(app.shop.report({}).salesProfitPiasters, P(-500), 'honest loss');
  app.close();
});

test('v1.9.1 ui 390x844 exact example: start 11,000 -> agreed 10,500 -> recorded, then correct another sale', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-v191-ex-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  seed.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'V191-EX-1', storage: '64 جيجا',
    batteryPercent: 86, taxStatus: 'unpaid', cost: '9000',
    salePrice: '11000', opening: true,
  });
  seed.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'V191-EX-2', storage: '128 جيجا',
    batteryPercent: 90, taxStatus: 'unpaid', cost: '15000',
    salePrice: '17000', opening: true,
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
    const out = { innerWidth: window.innerWidth };
    const tappable = (el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return hit === el || el.contains(hit);
    };
    document.querySelector('[data-tab="sale"]').click();
    const row11 = await waitFor(() => [...document.querySelectorAll('[data-sale-phone]')]
      .find((b) => b.textContent.includes('iPhone 11')), 'iPhone 11 row');
    row11.click();
    const price = await waitFor(() => {
      const bar = document.getElementById('saleHaggleBar');
      return bar && !bar.classList.contains('hidden')
        ? document.getElementById('saleHagglePrice') : null;
    }, 'haggle bar');
    await wait(300);
    out.startValue = price.value;
    out.priceTappable = tappable(price);
    price.value = '10500';
    price.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(300);
    out.barLabel = document.querySelector('.haggle-bar-price').childNodes[0].textContent.trim();
    out.barText = document.getElementById('saleHaggleBar').textContent.replace(/\s+/g, ' ').trim();
    out.agreedTotal = document.getElementById('saleHaggleTotal').textContent;
    document.querySelector('.haggle-bar-submit').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('تم البيع'),
      'sale toast');
    out.saleToast = document.getElementById('toast').textContent;
    await wait(500);

    // آخر المبيعات تعرض السعر المتفق عليه 10,500 وزر تصحيح السعر.
    document.getElementById('salesTable').closest('details').open = true;
    const card11 = await waitFor(() => [...document.querySelectorAll('[data-recent-sale]')]
      .find((c) => c.textContent.includes('iPhone 11')), 'recent iPhone 11 card');
    out.recent11 = card11.textContent.replace(/\\s+/g, ' ').trim();
    out.correctBtn11 = !!card11.querySelector('[data-correct-price-sale]');

    // بيعة تانية اتسجلت بسعر البداية 17,000 والمتفق عليه 16,200: تصحيح من الواجهة.
    document.documentElement.style.scrollBehavior = 'auto';
    window.scrollTo(0, 0);
    await wait(300);
    const row12 = await waitFor(() => [...document.querySelectorAll('[data-sale-phone]')]
      .find((b) => b.textContent.includes('iPhone 12')), 'iPhone 12 row');
    row12.click();
    await wait(400);
    document.querySelector('.haggle-bar-submit').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('17,000'),
      'second sale toast');
    await wait(600);
    document.getElementById('salesTable').closest('details').open = true;
    const card12 = await waitFor(() => [...document.querySelectorAll('[data-recent-sale]')]
      .find((c) => c.textContent.includes('iPhone 12')), 'recent iPhone 12 card');
    card12.querySelector('[data-correct-price-sale]').click();
    const newPrice = await waitFor(
      () => document.querySelector('.dialog-card input[name="newPrice"]'),
      'correction dialog');
    out.dialogCurrent = newPrice.value;
    newPrice.value = '16200';
    document.querySelector('.dialog-card textarea[name="reason"]').value =
      'السعر النهائي المتفق عليه 16,200 واتسجلت 17,000 بالغلط';
    document.querySelector('.dialog-confirm').click();
    await waitFor(() => document.getElementById('toast').textContent.includes('اتصحح السعر'),
      'correction toast');
    out.correctionToast = document.getElementById('toast').textContent;
    await wait(600);
    document.getElementById('salesTable').closest('details').open = true;
    const fixed12 = [...document.querySelectorAll('[data-recent-sale]')]
      .find((c) => c.textContent.includes('iPhone 12'));
    out.recent12After = fixed12.textContent.replace(/\\s+/g, ' ').trim();
    fixed12.scrollIntoView({ block: 'center' });
    await wait(400);
    return JSON.stringify(out);
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT,
    timeout: 180000,
    encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '390',
      PHONE_SHOP_WINDOW_HEIGHT: '844',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-v191-exact.png'),
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || ''}`);
  const line = (result.stdout || '').split('\n')
    .find((l) => l.startsWith('SCREENSHOT_SCRIPT_RESULT'));
  assert.ok(line, `script result missing: ${result.stdout} ${result.stderr}`);
  const out = JSON.parse(line.slice('SCREENSHOT_SCRIPT_RESULT '.length));
  assert.equal(out.innerWidth, 390);
  assert.equal(out.startValue, '11000', 'starting price 11,000');
  assert.equal(out.priceTappable, true);
  assert.equal(out.barLabel, 'السعر النهائي المتفق عليه', 'exact label 11,000 example');
  assert.ok(!out.barText.includes('ربح'), out.barText);
  assert.ok(!out.barText.includes('بعد الفصال'), out.barText);
  assert.ok(out.agreedTotal.includes('10,500'), out.agreedTotal);
  assert.ok(out.saleToast.includes('10,500'), out.saleToast);
  assert.ok(out.recent11.includes('السعر المتفق عليه 10,500'), out.recent11);
  assert.equal(out.correctBtn11, true, 'correction path on recent sale');
  assert.equal(out.dialogCurrent, '17000');
  assert.ok(out.correctionToast.includes('16,200'), out.correctionToast);
  assert.ok(out.recent12After.includes('السعر المتفق عليه 16,200'), out.recent12After);
  assert.ok(out.recent12After.includes('اتصحح من 17,000'), out.recent12After);

  const check = new AppService(dbPath).init();
  const sales = check.shop.listSales({});
  assert.equal(sales.length, 2);
  const s11 = sales.find((s) => s.items[0].item_name === 'iPhone 11');
  const s12 = sales.find((s) => s.items[0].item_name === 'iPhone 12');
  assert.equal(s11.effective_total_piasters, P(10500), 'recorded at agreed 10,500');
  assert.equal(s11.items[0].effective_unit_price_piasters, P(10500));
  assert.equal(s12.effective_total_piasters, P(16200), 'corrected effective total');
  assert.equal(s12.items[0].unit_price_piasters, P(17000), 'original preserved');
  assert.equal(check.stock.treasuryBalances().cash, P(100000 + 10500 + 16200));
  assert.equal(check.shop.report({}).salesProfitPiasters, P(1500 + 1200));
  const auditRow = check.db.prepare(
    "SELECT COUNT(*) AS c FROM audit_log WHERE action = 'sale_price_corrected'").get();
  assert.equal(auditRow.c, 1);
  check.close();
});

test('v1.9.2 storage: 1 تيرا saves and displays in stock', () => {
  const app = freshApp();
  app.stock.purchasePhone({
    model: 'iPhone 15 Pro Max', imei1: 'V192-1TB', storage: '1 تيرا',
    batteryPercent: 95, taxStatus: 'paid', cost: '60000', salePrice: '70000',
  });
  app.stock.purchasePhone({
    model: 'iPhone 15 Pro Max', imei1: 'V192-1TB-OPEN', storage: '1 تيرا',
    batteryPercent: 93, taxStatus: 'unpaid', cost: '58000', salePrice: '68000',
    opening: true,
  });
  const phones = app.stock.listStock('').phones;
  assert.equal(phones.filter((x) => x.storage === '1 تيرا').length, 2);
  app.close();
});
