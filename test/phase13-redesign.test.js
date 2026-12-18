'use strict';

// إعادة تصميم v1.5 المعتمدة من النماذج البصرية: قائمة جانبية يمين،
// مقاسات موحدة، قائمة وتفاصيل، ورسالة نجاح صغيرة في الركن.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src', 'renderer', 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src', 'renderer', 'styles.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src', 'renderer', 'renderer.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('redesign: version is 1.10.0', () => {
  assert.equal(pkg.version, '1.11.1');
});

test('redesign: right sidebar with daily sections, rare screens under المزيد', () => {
  const sideStart = html.indexOf('<aside class="side">');
  const sideEnd = html.indexOf('</aside>');
  assert.ok(sideStart >= 0 && sideEnd > sideStart, 'sidebar exists');
  const side = html.slice(sideStart, sideEnd);
  for (const tab of ['home', 'sale', 'purchase', 'stock', 'repairs', 'debts', 'treasury']) {
    assert.ok(side.includes(`data-tab="${tab}"`), `sidebar has ${tab}`);
  }
  assert.ok(side.includes('id="moreNavBtn"'), 'المزيد button in sidebar');
  const more = side.slice(side.indexOf('id="moreNav"'));
  for (const tab of ['reports', 'audit', 'settings']) {
    assert.ok(more.includes(`data-tab="${tab}"`), `المزيد has ${tab}`);
  }
  assert.ok(!html.includes('<nav id="mainNav">\n    <button'), 'no old top tab bar markup');
  assert.ok(html.includes('<h1 id="shopName">H store</h1>'), 'H store in sidebar logo');
  assert.equal((html.match(/id="topSearch"/g) || []).length, 1, 'single global search');
  assert.ok(html.includes('id="screenTitle"'), 'top bar screen title');
});

test('redesign: design tokens from the mockups', () => {
  for (const token of ['--bg: #f6f2ea', '--primary: #2f7d5b', '--r: 12px',
    '--fs-title: 28px', '--fs-body: 17px', '--fs-big: 36px',
    'font-variant-numeric: tabular-nums', '.side {', '.split-layout {',
    '.details-panel {', '.toast {']) {
    assert.ok(css.includes(token), `token ${token}`);
  }
});

test('redesign: toast replaces the big message banner', () => {
  assert.ok(html.includes('id="toast"'), 'toast element');
  assert.ok(!html.includes('id="message"'), 'no message banner');
  assert.ok(js.includes("const toastEl = $('toast')"));
  assert.ok(!js.includes("message-${inferred}"), 'no banner classes');
});

test('redesign: list+details panels for debts, repairs, suppliers; stock is grouped rows', () => {
  for (const id of ['debtDetails', 'repairDetails', 'supplierDetails']) {
    assert.ok(html.includes(`id="${id}"`), `${id} panel`);
  }
  for (const fn of ['renderDebtDetails',
    'renderRepairDetails', 'renderSupplierDetails']) {
    assert.ok(js.includes(`function ${fn}(`), fn);
  }
  // v1.7: المخزن سطور موديلات مضغوطة بتتفتح على الأجهزة، من غير لوحة تفاصيل جانبية.
  assert.ok(html.includes('id="stockPhones"'), 'stock grouped rows');
  assert.ok(!html.includes('id="stockDetails"'), 'no stock details panel');
  assert.ok(js.includes('الخطوة الجاية'), 'repair next step in details');
  assert.ok(!js.includes('repair-board'), 'old repair board gone');
});

test('redesign: labels above fields and inline field errors', () => {
  for (const label of ['دوّر في الديون', 'دوّر في العملاء',
    'دوّر في اللي هيتباع', 'اسم جديد', 'رقم الهاتف (اختياري)']) {
    assert.ok(html.includes(label) || js.includes(label), `label ${label}`);
  }
  assert.ok(js.includes("err.className = 'field-error'"), 'inline error under field');
  assert.ok(css.includes('.field-error'), 'field error style');
});

test('redesign: sale summary wording and sticky submit kept', () => {
  assert.ok(html.includes('<h2>ملخص البيعة</h2>'));
  assert.ok(html.includes('>سجّل البيعة</button>'));
  assert.match(css, /\.sale-summary button\.big-submit \{\s*position: sticky;/);
  assert.ok(html.includes('id="homeGreeting"'), 'home greeting');
  assert.doesNotMatch(js, /window\.(prompt|confirm|alert)\s*\(/);
});
