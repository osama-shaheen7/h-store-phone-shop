'use strict';

// تلميع الواجهة v1.3: اسم افتراضي H store للتثبيت الجديد فقط،
// بائع اختياري تمامًا، ونظام تصميم واحد لكل الشاشات.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p11-'));
  return { dir, app: new AppService(path.join(dir, 'test.db')).init() };
}

test('ui polish: fresh install defaults to H store and demo uses it', () => {
  const { app } = fresh();
  assert.equal(app.getStatus().shopName, 'H store');
  assert.equal(app.shop.getSettings().shop_name, 'H store');
  app.openDemo();
  assert.equal(app.getStatus().shopName, 'H store');
  const phones = app.stock.listStock('').phones;
  assert.ok(phones.filter((p) => /iphone/i.test(p.model)).length >= 5,
    'demo stock is mostly iPhone like the real shop');
  app.close();
});

test('ui polish: an already-set shop name is never overwritten on reopen', () => {
  const { dir, app } = fresh();
  app.shop.updateSettings({ shopName: 'اسم صاحبي', firstScreen: 'sale' });
  app.close();
  const reopened = new AppService(path.join(dir, 'test.db')).init();
  assert.equal(reopened.getStatus().shopName, 'اسم صاحبي');
  assert.equal(reopened.getStatus().firstScreen, 'sale');
  reopened.close();
});

test('ui polish: buying a used phone needs no seller name or national ID', () => {
  const { app } = fresh();
  const bought = app.stock.purchasePhone({
    model: 'iPhone 13', imei1: 'P11-NO-SELLER', storage: '128 جيجا',
    batteryPercent: 90, taxStatus: 'paid', cost: '20000', salePrice: '23000',
    supplierId: null, opening: true,
  });
  assert.ok(bought.id);
  const phone = app.stock.listStock('P11-NO-SELLER').phones[0];
  assert.equal(phone.model, 'iPhone 13');
  assert.ok(!phone.supplier_id, 'no seller/supplier recorded');
  app.close();
});

test('ui polish: renderer keeps one header search and shared design system', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');
  const js = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');
  assert.equal((html.match(/id="topSearch"/g) || []).length, 1, 'single header search');
  assert.ok(!html.includes('id="homeSearch"'), 'no duplicate home search');
  assert.ok(html.includes('<h1 id="shopName">H store</h1>'));
  assert.ok(html.includes('مش لازم تسجل اسم البائع ولا بطاقته'));
  assert.ok(!/seller|national/i.test(html), 'no seller/national-ID fields');
  for (const token of ['--shadow-card', '.empty-state', '.alert-card', '.summary-strip',
    '.form-feedback', 'button.big-submit', '.section-heading']) {
    assert.ok(css.includes(token), `design system token ${token}`);
  }
  for (const token of ['emptyState(', 'toast toast-${inferred}', 'IPHONE_MODELS',
    'data-empty-goto', 'auditDetailsText']) {
    assert.ok(js.includes(token), `renderer helper ${token}`);
  }
  assert.equal((js.match(/function formHandler/g) || []).length, 1);
});
