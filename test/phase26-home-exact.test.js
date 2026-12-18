'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const js = fs.readFileSync(path.join(root, 'src/renderer/renderer.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('v1.10.4: home exactly like Osama screenshot', () => {
  assert.equal(pkg.version, '1.11.1');
  assert.match(html, /Mobile Store System/);
  assert.doesNotMatch(html, /side-foot/);
  assert.match(html, /id="screenTitleIcon"/);
  assert.match(html, /أنت في وضع التجربة بيانات مثال فقط/);
  assert.match(js, /فواتير عليك للموردين والمحلات/);
  assert.match(js, /عند حد محل خارجي/);
  assert.match(css, /#tab-home \.big-action\.sale \{ background: var\(--primary\); color: #fff/);
  assert.match(css, /background: #fbe3e8; color: #c2183f; border-radius: 999px/);
  assert.match(css, /#tab-home \.greet \{ display: none; \}/);
});
