'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ROOT = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(ROOT, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(ROOT, 'src/renderer/styles.css'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));

test('v1.10.0: home fits one screen, backup only in settings', () => {
  assert.equal(pkg.version, '1.11.1');
  const home = html.slice(html.indexOf('id="tab-home"'), html.indexOf('id="tab-sale"'));
  assert.ok(!home.includes('backupBtn'), 'no backup button on home');
  assert.ok(!home.includes('نسخة احتياطية'), 'no backup card on home');
  assert.ok(!home.includes('id="treasury"'), 'no treasury card on home');
  const settings = html.slice(html.indexOf('id="tab-settings"'));
  assert.ok(settings.includes('id="backupBtn2"'), 'backup in settings');
  assert.ok(settings.includes('id="restoreBtn2"'), 'restore in settings');
  assert.ok(settings.includes('id="clearDemoBtn"'), 'demo reset in settings');
  assert.ok(home.includes('big-actions') && home.includes('id="dashboard"')
    && home.includes('id="homeWarnings"'), 'buttons, numbers, alerts stay');
  assert.ok(css.includes('#tab-home .alert-list'), 'compact alerts');
  assert.ok(html.includes('Osama Shaheen'), 'footer stays');
});
