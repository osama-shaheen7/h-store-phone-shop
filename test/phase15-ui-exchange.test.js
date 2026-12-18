'use strict';

/**
 * اختبار واجهة حقيقي: بيفتح البرنامج في Electron، يدوس على الاستبدال
 * من آخر المبيعات، يفتح الحوار، يكتب السبب، ويدوس تأكيد، وبعدين
 * يتأكد من قاعدة البيانات إن الاستبدال اتسجل فعلًا.
 * بيعة كاش من غير عميل مسجل — دي كانت المشكلة القاتلة في 1.5.0.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');

const ROOT = path.join(__dirname, '..');

function electronCommand() {
  // On Windows spawn the real electron.exe: spawnSync cannot launch the
  // .cmd shim in node_modules/.bin without a shell (status comes back null).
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

test('ui: exchange dialog opens and submits for cash sale with no customer', (t) => {
  const electron = electronCommand();
  if (!electron) {
    t.skip('Electron/xvfb غير متاح في البيئة دي');
    return;
  }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-ui-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const sold = seed.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'UI-IMEI-001', cost: '10000', salePrice: '11500',
    taxStatus: 'paid', opening: true,
  });
  seed.stock.purchasePhone({
    model: 'iPhone 15', imei1: 'UI-IMEI-002', cost: '40000', salePrice: '46000',
    taxStatus: 'paid', opening: true,
  });
  const sale = seed.shop.createSale({
    items: [{ type: 'device', deviceEntryId: sold.id, price: '11500' }],
    payments: { cash: '11500' },
  });
  assert.equal(sale.customerId, null);
  seed.close();

  const script = `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, label) => {
      for (let i = 0; i < 60; i += 1) {
        const value = fn();
        if (value) return value;
        await wait(200);
      }
      throw new Error('timeout waiting for ' + label);
    };
    document.querySelector('[data-tab="sale"]').click();
    const exchangeBtn = await waitFor(
      () => document.querySelector('[data-exchange-sale]'), 'exchange button');
    exchangeBtn.closest('details').open = true;
    exchangeBtn.click();
    const dialog = await waitFor(
      () => document.querySelector('.dialog-card'), 'exchange dialog');
    const preview = await waitFor(() => {
      const el = dialog.querySelector('[data-dialog-preview="preview"]');
      return el && el.textContent.includes('34,500') ? el : null;
    }, 'difference preview');
    if (!preview.textContent.includes('11,500')) throw new Error('preview missing return value');
    const reason = dialog.querySelector('textarea[name="reason"]');
    reason.value = 'استبدال من اختبار الواجهة';
    reason.dispatchEvent(new Event('input', { bubbles: true }));
    dialog.querySelector('.dialog-confirm').click();
    await waitFor(() => {
      const toast = document.getElementById('toast');
      return toast && toast.textContent.includes('تم الاستبدال') ? toast : null;
    }, 'exchange success toast');
    return document.getElementById('toast').textContent;
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT,
    timeout: 90000,
    encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '1366',
      PHONE_SHOP_WINDOW_HEIGHT: '768',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'ui-exchange.png'),
      PHONE_SHOP_SCREENSHOT_TAB: 'sale',
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || result.stdout || ''}`);

  const check = new AppService(dbPath).init();
  const adjustment = check.db.prepare(
    "SELECT * FROM returns_adjustments WHERE type = 'exchange'").get();
  assert.ok(adjustment, 'exchange adjustment was not recorded');
  assert.equal(adjustment.customer_id, null);
  assert.equal(check.stock.listStock('UI-IMEI-001').phones.length, 1, 'returned phone back in stock');
  assert.equal(check.stock.listStock('UI-IMEI-002').phones.length, 0, 'replacement sold');
  assert.equal(check.stock.treasuryBalances().cash, (50000 + 11500 + 34500) * 100);
  assert.equal(check.shop.listDebts().length, 0);
  check.close();
});
