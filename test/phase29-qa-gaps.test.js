'use strict';

/**
 * إغلاق فجوات تقرير Instinct على v1.10.6:
 * سداد مورد ومرتجع لمورد بالدوس في الواجهة، نسخة احتياطية واسترجاع
 * في قاعدة معزولة، وقتل عملية الكتابة وسط معاملة مفتوحة.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { AppService } = require('../src/services/appService');
const { integrityCheck } = require('../src/db/database');

const ROOT = path.join(__dirname, '..');
const P = (egp) => egp * 100;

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

test('ui: supplier payment then supplier return by clicking, money reconciles', (t) => {
  const electron = electronCommand();
  if (!electron) { t.skip('Electron/xvfb غير متاح في البيئة دي'); return; }
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-qa-gaps-'));
  const dbPath = path.join(userData, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  const supplier = seed.stock.createSupplier({ name: 'مورد الفجوات', type: 'goods' });
  // شراء موبايل 20,000 اتدفع 12,000 وباقي 8,000 للمورد.
  seed.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'QA-GAP-001', cost: '20000', paid: '12000',
    method: 'cash', supplierId: supplier.id, salePrice: '23000', taxStatus: 'unpaid',
  });
  // شراء 10 اسكرينة × 100 اتدفع 600 وباقي 400.
  seed.stock.purchaseAccessory({
    name: 'اسكرينة', quantity: 10, unitCost: '100', salePrice: '150',
    supplierId: supplier.id, paid: '600', method: 'cash',
  });
  assert.equal(seed.stock.supplierStatement(supplier.id).balanceOwedPiasters, P(8400));
  assert.equal(seed.stock.treasuryBalances().cash, P(50000 - 12600));
  seed.close();

  const script = `(async () => {
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    const waitFor = async (fn, label) => {
      for (let i = 0; i < 80; i += 1) {
        const value = fn();
        if (value) return value;
        await wait(200);
      }
      throw new Error('timeout waiting for ' + label + ' toast=' +
        (document.getElementById('toast')?.textContent || ''));
    };
    const setVal = (id, value) => {
      const el = document.getElementById(id);
      el.value = value;
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    };
    document.querySelector('[data-tab="purchase"]').click();
    document.querySelector('#purchaseSubTabs [data-panel="suppliers"]').click();
    // سداد 5,000 من عملية الموبايل (المتبقي 8,000).
    const paySelect = await waitFor(() => {
      const el = document.getElementById('payPurchase');
      return el && [...el.options].some((o) => o.dataset.remaining === '800000') ? el : null;
    }, 'open phone purchase');
    paySelect.value = [...paySelect.options].find((o) => o.dataset.remaining === '800000').value;
    paySelect.dispatchEvent(new Event('change', { bubbles: true }));
    setVal('payAmount', '5000');
    document.getElementById('paySupplierForm').requestSubmit();
    await waitFor(() => document.getElementById('toast')?.textContent.includes('اتسجل سداد مورد'),
      'supplier payment toast');
    // مرتجع 4 اسكرينة للمورد: قيمة 400 تقلل المستحق (المتبقي على العملية 400).
    const details = document.getElementById('supplierReturnForm').closest('details');
    details.open = true;
    const srSelect = await waitFor(() => {
      const el = document.getElementById('srPurchase');
      return el && [...el.options].some((o) => o.textContent.includes('1,000')) ? el : null;
    }, 'accessory purchase in return list');
    srSelect.value = [...srSelect.options].find((o) => o.textContent.includes('1,000')).value;
    srSelect.dispatchEvent(new Event('change', { bubbles: true }));
    await waitFor(() => document.getElementById('srItem').selectedOptions[0]?.textContent.includes('اسكرينة'),
      'accessory return item');
    setVal('srQty', '4');
    setVal('srReason', 'عيب تصنيع من اختبار الواجهة');
    setVal('srRefund', '0');
    document.getElementById('supplierReturnForm').requestSubmit();
    await waitFor(() => document.getElementById('toast')?.textContent.includes('اتسجل مرتجع المورد'),
      'supplier return toast');
    return document.getElementById('toast').textContent;
  })()`;

  const result = spawnSync(electron.cmd, electron.args, {
    cwd: ROOT, timeout: 90000, encoding: 'utf8',
    env: {
      ...process.env,
      PHONE_SHOP_USER_DATA: userData,
      PHONE_SHOP_WINDOW_WIDTH: '1366', PHONE_SHOP_WINDOW_HEIGHT: '768',
      PHONE_SHOP_SCREENSHOT: path.join(userData, 'qa-gaps.png'),
      PHONE_SHOP_SCREENSHOT_TAB: 'purchase',
      PHONE_SHOP_SCREENSHOT_SCRIPT: script,
    },
  });
  assert.equal(result.status, 0,
    `electron failed: ${result.error ? result.error.message : ''} ${result.stderr || result.stdout || ''}`);

  const check = new AppService(dbPath).init();
  assert.equal(check.stock.listStock('اسكرينة').accessories[0].quantity, 6, 'returned qty left stock');
  // المستحق: 8,400 - سداد 5,000 - مرتجع 400 = 3,000.
  assert.equal(check.stock.supplierStatement(supplier.id).balanceOwedPiasters, P(3000));
  // الخزنة: 37,400 - سداد 5,000 = 32,400، والمرتجع من غير مسترد ما حركش كاش.
  assert.equal(check.stock.treasuryBalances().cash, P(32400));
  assert.equal(check.stock.listStock('اسكرينة').accessories[0].quantity, 6);
  assert.equal(check.stock.listStock('QA-GAP-001').phones.length, 1);
  assert.equal(integrityCheck(check.db).ok, true);
  check.close();
});

test('backup/restore in isolated DB: restore replaces, pre-restore kept, corrupt rejected', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-qa-backup-'));
  const dbPath = path.join(dir, 'phone-shop.db');
  const app = new AppService(dbPath).init();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'QA-BKP-001', cost: '15000', salePrice: '17000',
    taxStatus: 'paid', opening: true,
  });
  const backupPath = path.join(dir, 'backups', 'qa-backup.db');
  const meta = app.createBackup(backupPath);
  assert.ok(meta.backupUid && fs.existsSync(backupPath) && fs.existsSync(`${backupPath}.json`));
  // تغيير بعد النسخة: بيع الجهاز، وبعدين الاسترجاع لازم يرجعه المخزن.
  const entry = app.stock.listStock('QA-BKP-001').phones[0];
  app.shop.createSale({
    items: [{ type: 'device', deviceEntryId: entry.entry_id, price: '17000' }],
    payments: { cash: '17000' },
  });
  assert.equal(app.stock.listStock('QA-BKP-001').phones.length, 0);
  assert.equal(app.stock.treasuryBalances().cash, P(67000));
  const restored = app.restore(backupPath, path.join(dir, 'backups'));
  assert.ok(fs.existsSync(restored.preRestorePath), 'pre-restore backup must exist');
  assert.equal(app.stock.listStock('QA-BKP-001').phones.length, 1, 'device back after restore');
  assert.equal(app.stock.treasuryBalances().cash, P(50000));
  assert.equal(integrityCheck(app.db).ok, true);
  // ملف تالف يترفض والبيانات الحالية ما تتلمسش.
  const corruptPath = path.join(dir, 'corrupt.db');
  fs.writeFileSync(corruptPath, 'not a database at all');
  assert.throws(() => app.restore(corruptPath, path.join(dir, 'backups')), /غير صالح|تالف/);
  assert.equal(app.stock.listStock('QA-BKP-001').phones.length, 1);
  assert.equal(app.stock.treasuryBalances().cash, P(50000));
  app.close();
});

test('kill during an open write transaction: no partial row, DB healthy, work continues', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-qa-kill-'));
  const dbPath = path.join(dir, 'phone-shop.db');
  const seed = new AppService(dbPath).init();
  seed.shop.setOpeningTreasury({ method: 'cash', amount: '50000' });
  seed.close();

  // عملية كتابة تبدأ معاملة وتكتب حركة خزنة جزئية وتفضل مفتوحة،
  // وبعدين تتقتل فجأة قبل ما تكمل أو تعمل commit.
  const childScript = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(${JSON.stringify(dbPath)});
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('BEGIN IMMEDIATE');
    db.prepare("INSERT INTO treasury_movements (id, method, direction, purpose, amount_piasters) VALUES ('qa-kill-partial', 'cash', 'in', 'sale_collection', 999900)").run();
    console.log('PARTIAL_WRITTEN');
    setInterval(() => {}, 1000);
  `;
  const child = spawn(process.execPath, ['-e', childScript], { stdio: ['ignore', 'pipe', 'pipe'] });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('child never wrote partial row')), 15000);
    child.stdout.on('data', (chunk) => {
      if (String(chunk).includes('PARTIAL_WRITTEN')) { clearTimeout(timer); resolve(); }
    });
    child.on('error', reject);
  });
  child.kill('SIGKILL');
  await new Promise((resolve) => child.on('exit', resolve));

  const check = new AppService(dbPath).init();
  assert.equal(integrityCheck(check.db).ok, true);
  const partial = check.db.prepare(
    "SELECT COUNT(*) AS c FROM treasury_movements WHERE id = 'qa-kill-partial'").get();
  assert.equal(partial.c, 0, 'partial uncommitted row must be rolled back');
  assert.equal(check.stock.treasuryBalances().cash, P(50000));
  // الشغل بيكمل عادي بعد القتل.
  check.stock.purchasePhone({
    model: 'iPhone 11', imei1: 'QA-KILL-001', cost: '9000', salePrice: '10500',
    taxStatus: 'unpaid',
  });
  assert.equal(check.stock.treasuryBalances().cash, P(41000));
  assert.equal(check.stock.listStock('QA-KILL-001').phones.length, 1);
  check.close();
});
