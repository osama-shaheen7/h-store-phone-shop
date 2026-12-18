const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');

test('v1.10.0: design credit footer at bottom of pages', () => {
  assert.match(html, /Designed by<\/span> <span class="credit-name">Osama Shaheen/);
  // inside <main>, after the last section, so it shows under every screen
  assert.ok(html.indexOf('design-credit') < html.indexOf('</main>'));
  assert.ok(html.indexOf('design-credit') > html.lastIndexOf('</section>'));
  // small and muted, in normal flow (not fixed) so it never covers bars
  const rule = css.match(/\.design-credit \{([^}]*)\}/)[1];
  assert.match(rule, /font-size: 13px/);
  assert.match(rule, /color: var\(--muted\)/);
  assert.doesNotMatch(rule, /position:\s*(fixed|absolute|sticky)/);
});
