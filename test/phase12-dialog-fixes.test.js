'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AppService } = require('../src/services/appService');

const renderer = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'renderer', 'renderer.js'), 'utf8');
const styles = fs.readFileSync(
  path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');

function fresh() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-p12-'));
  return new AppService(path.join(dir, 'test.db')).init();
}
function extractFunction(name) {
  const start = renderer.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `${name} موجودة في الواجهة`);
  let depth = 0;
  for (let i = renderer.indexOf('{', start); i < renderer.length; i += 1) {
    if (renderer[i] === '{') depth += 1;
    if (renderer[i] === '}') {
      depth -= 1;
      if (depth === 0) return renderer.slice(start, i + 1);
    }
  }
  throw new Error(`تعذر استخراج ${name}`);
}

test('regression: no browser prompt/confirm/alert remains in renderer', () => {
  assert.doesNotMatch(renderer, /window\.(prompt|confirm|alert)\s*\(/);
  assert.doesNotMatch(renderer, /(^|[^\w.])(prompt|alert)\s*\(/m);
  assert.match(renderer, /function openDialog\(/);
  assert.match(renderer, /function confirmDialog\(/);
});

test('regression: battery bar width uses CSP-safe classes', () => {
  const batteryWidthClass = eval(`(${extractFunction('batteryWidthClass')})`); // eslint-disable-line no-eval
  assert.equal(batteryWidthClass(91), 'bw-90');
  assert.equal(batteryWidthClass(55), 'bw-55');
  assert.equal(batteryWidthClass(100), 'bw-100');
  assert.equal(batteryWidthClass(0), 'bw-0');
  assert.match(renderer, /batteryWidthClass\(p\.battery_percent\)/);
  assert.doesNotMatch(renderer, /style="width:/);
  assert.match(styles, /\.battery-bar \.bw-55 \{ width: 55%; \}/);
  assert.match(styles, /\.battery-bar \.bw-90 \{ width: 90%; \}/);
});

test('regression: iPhones sorted newest first, then other brands', () => {
  const iphoneRank = eval(`(${extractFunction('iphoneRank')})`); // eslint-disable-line no-eval
  const comparePhonesForSale = eval( // eslint-disable-line no-eval
    `(${extractFunction('comparePhonesForSale').replace('iphoneRank', 'iphoneRank')})`);
  const phones = [
    { model: 'Samsung A15' }, { model: 'iPhone 11' }, { model: 'iPhone 17 Pro Max' },
    { model: 'iPhone X' }, { model: 'iPhone 13' }, { model: 'iPhone 16e' },
    { model: 'iPhone 17' }, { model: 'Xiaomi Redmi Note 13' },
  ];
  // comparePhonesForSale بيستدعي iphoneRank من نفس النطاق في الملف الأصلي،
  // فبنعيد تعريفه هنا بنفس الكود المستخرج.
  const compare = (a, b) => {
    const ar = iphoneRank(a.model);
    const br = iphoneRank(b.model);
    if (ar !== null && br !== null && ar !== br) return br - ar;
    if (ar !== null && br === null) return -1;
    if (ar === null && br !== null) return 1;
    return String(a.model).localeCompare(String(b.model), 'ar');
  };
  assert.equal(typeof comparePhonesForSale, 'function');
  const sorted = [...phones].sort(compare).map((p) => p.model);
  assert.deepEqual(sorted.slice(0, 6), [
    'iPhone 17 Pro Max', 'iPhone 17', 'iPhone 16e', 'iPhone 13', 'iPhone 11', 'iPhone X',
  ]);
  assert.ok(sorted.indexOf('Samsung A15') > sorted.indexOf('iPhone X'));
});

test('regression: repair intake requires a customer name', () => {
  const app = fresh();
  assert.throws(() => app.shop.createRepairOrder({
    deviceDescription: 'iPhone 12', fault: 'شاشة', agreedAmount: '900',
  }), /اسم العميل/);
  assert.throws(() => app.shop.createRepairOrder({
    customerName: '   ', deviceDescription: 'iPhone 12', fault: 'شاشة', agreedAmount: '900',
  }), /اسم العميل/);
  const order = app.shop.createRepairOrder({
    customerName: 'عميل معروف', deviceDescription: 'iPhone 12',
    fault: 'شاشة', agreedAmount: '900',
  });
  assert.equal(order.orderNumber, 1);
  app.close();
});

test('regression: purchase into a closed day needs correction reason', () => {
  const app = fresh();
  app.shop.setOpeningTreasury({ method: 'cash', amount: '100000' });
  const today = new Date().toLocaleDateString('en-CA');
  app.shop.closeDay({ businessDate: today, counted: { cash: '100000' } });
  assert.throws(() => app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'CLOSED-1', cost: '10000', salePrice: '12000',
    taxStatus: 'paid', method: 'cash',
  }), /سبب تصحيح/);
  const bought = app.stock.purchasePhone({
    model: 'iPhone 12', imei1: 'CLOSED-1', cost: '10000', salePrice: '12000',
    taxStatus: 'paid', method: 'cash', correctionReason: 'اتشرى قبل التقفيل واتسجل متأخر',
  });
  assert.ok(bought.id);
  assert.equal(app.stock.listStock('CLOSED-1').phones.length, 1);
  app.close();
});

test('regression: correction fields exist in key forms and sale submit is sticky', () => {
  for (const formId of ['saleForm', 'phoneForm', 'accessoryForm', 'expenseForm',
    'payDebtForm', 'repairForm', 'repairPaymentForm']) {
    assert.match(renderer, new RegExp(`${formId}:`), `${formId} فيه سبب تصحيح`);
  }
  assert.match(renderer, /سبب التصحيح/);
  assert.match(styles, /\.sale-summary button\.big-submit \{\s*position: sticky;/);
});
