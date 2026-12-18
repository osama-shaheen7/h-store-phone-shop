const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('v1.10.0: navy sidebar, teal accent, light blue-grey bg', () => {
  assert.equal(pkg.version, '1.11.1');
  assert.match(css, /--bg: #eef3f6/);
  assert.match(css, /--navy: #12263a/);
  assert.match(css, /--primary: #0f7d86/);
  assert.match(css, /\.nav button\.active \{\s*background: var\(--primary\)/);
});

test('v1.10.0: home = KPI row, quick actions outlined, tasks list', () => {
  const home = html.slice(html.indexOf('id="tab-home"'), html.indexOf('id="tab-sale"'));
  assert.ok(home.indexOf('id="dashboard"') < home.indexOf('quick-actions-card'));
  assert.match(home, /إجراءات سريعة/);
  assert.match(js, /المهام والتنبيهات/);
  assert.match(js, /مبيعات النهارده/);
  assert.match(css, /#tab-home \.big-action \{[^}]*background: #fff/);
  assert.match(html, /Designed by<\/span> <span class="credit-name">Osama Shaheen/);
});
