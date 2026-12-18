const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');
test('narrow: no horizontal overflow, sidebar collapses to top nav', () => {
  assert.match(css, /html, body \{ overflow-x: hidden/);
  assert.match(css, /@media \(max-width: 760px\) \{[\s\S]*\.app \{ flex-direction: column; \}/);
  assert.match(css, /\.side \{\s*width: 100%; flex: 0 0 auto; height: auto; position: static;/);
});
