'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.join(__dirname, '..');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('v1.10.6: sidebar reaches bottom of viewport on all screens', () => {
  assert.equal(pkg.version, '1.11.1');
  const tail = css.slice(css.lastIndexOf('v1.10.6'));
  assert.match(tail, /\.app \{ height: 100dvh;/);
  assert.match(tail, /\.side \{\s+height: 100dvh; max-height: none; align-self: stretch;/);
  assert.match(tail, /\.side \.nav \{ flex: 1; justify-content: space-evenly;/);
  assert.match(tail, /\.sale-haggle-bar \{ inset-inline-start: 232px; \}/);
});
