'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

// قاعدة التوقيع في بلوك v1.10.4 آخر الملف هي اللي بتكسب في الكاسكيد
// (بعدها بس تعديل الشاشات الصغيرة جوه media query).
function lastCreditRule() {
  const block = css.slice(css.indexOf('v1.10.4: الرئيسية زي لقطة'));
  const rule = block.match(/\.design-credit \{([^}]*)\}/);
  assert.ok(rule, 'v1.10.4 design-credit rule exists');
  return rule[1];
}

test('v1.10.4: simple small footer, teal name', () => {
  assert.equal(pkg.version, '1.11.1');
  // النص زي ما هو، وتحت كل الشاشات (داخل main بعد آخر section)
  assert.match(html, /<footer class="design-credit" dir="ltr"><span class="credit-by">Designed by<\/span> <span class="credit-name">Osama Shaheen<\/span><\/footer>/);
  assert.ok(html.indexOf('design-credit') > html.lastIndexOf('</section>'));
  assert.ok(html.indexOf('design-credit') < html.indexOf('</main>'));

  const rule = lastCreditRule();
  // v1.10.4: فوتر بسيط صغير، الاسم تركوازي، من غير خط توقيع ولا ميل
  assert.match(rule, /font-family: inherit/);
  assert.match(rule, /font-size: 13px/);
  assert.match(rule, /transform: none/);
  assert.match(css, /\.design-credit \.credit-name \{ color: var\(--primary\)/);
  // في تدفق الصفحة، مش ثابت، فما يغطيش أي شريط
  assert.doesNotMatch(rule, /position:\s*(fixed|absolute|sticky)/);

  // من غير خطين جانبيين، ونازل لتحت شوية
  assert.doesNotMatch(css.slice(css.indexOf('v1.10.4: الرئيسية زي لقطة')), /\.design-credit::(before|after)/);
  assert.match(rule, /margin-top: 18px/);

  // أوفلاين: مفيش أي خط خارجي بيتحمل
  assert.doesNotMatch(css, /@font-face|@import|https?:\/\//);
});
