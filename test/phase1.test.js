'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  openDatabase, runMigrations, currentSchemaVersion, integrityCheck,
  transaction, runIdempotent, newId,
} = require('../src/db/database');
const { poundsToPiasters, piastersToPoundsText, assertBatteryPercent } = require('../src/db/validate');
const { AppService } = require('../src/services/appService');

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'phone-shop-test-'));
}

function freshDb() {
  const dir = tempDir();
  const dbPath = path.join(dir, 'test.db');
  const db = openDatabase(dbPath);
  runMigrations(db);
  return { dir, dbPath, db };
}

test('migrations apply once and are idempotent on re-run', () => {
  const { db } = freshDb();
  assert.ok(currentSchemaVersion(db) >= 1);
  const again = runMigrations(db);
  assert.deepEqual(again, []);
  assert.ok(currentSchemaVersion(db) >= 1);
  const tables = db.prepare(
    "SELECT name FROM sqlite_master WHERE type='table'"
  ).all().map((r) => r.name);
  for (const t of ['settings', 'devices', 'device_stock_entries', 'accessory_items',
    'purchases', 'sales', 'sale_items', 'payments', 'debts', 'repair_orders',
    'repair_direct_costs', 'stock_movements', 'treasury_movements', 'expenses',
    'owner_withdrawals', 'returns_adjustments', 'day_closings', 'audit_log',
    'backup_records', 'idempotency_keys', 'customer_credit_balances', 'opening_balances']) {
    assert.ok(tables.includes(t), `missing table ${t}`);
  }
  // لا يوجد أي جدول لمخزون قطع الغيار.
  assert.ok(!tables.some((t) => /spare/i.test(t)), 'spare-parts stock table must not exist');
  assert.equal(integrityCheck(db).ok, true);
  db.close();
});

test('foreign keys are enforced', () => {
  const { db } = freshDb();
  assert.throws(() => {
    db.prepare(`INSERT INTO sale_items
      (id, sale_id, item_type, accessory_item_id, quantity, unit_price_piasters,
       unit_cost_frozen_piasters, total_piasters, profit_piasters)
      VALUES (?, 'no-such-sale', 'accessory', 'no-such-item', 1, 100, 50, 100, 50)`)
      .run(newId());
  }, /FOREIGN KEY/);
  db.close();
});

test('transaction rollback leaves no partial writes', () => {
  const { db } = freshDb();
  assert.throws(() => {
    transaction(db, () => {
      db.prepare("INSERT INTO customers (id, name) VALUES (?, 'عميل اختبار')").run(newId());
      throw new Error('فشل مقصود في النص');
    });
  }, /فشل مقصود/);
  const count = db.prepare('SELECT COUNT(*) AS c FROM customers').get().c;
  assert.equal(count, 0);
  db.close();
});

test('integer piaster conversion has no float errors', () => {
  assert.equal(poundsToPiasters('15000'), 1500000);
  assert.equal(poundsToPiasters('15000.5'), 1500050);
  assert.equal(poundsToPiasters('19.99'), 1999);
  assert.equal(poundsToPiasters(0.1) + poundsToPiasters(0.2), 30);
  assert.equal(poundsToPiasters('1,234.56'), 123456);
  assert.throws(() => poundsToPiasters('1.234'), /مكتوب غلط/);
  assert.throws(() => poundsToPiasters('-5'), /سالب/);
  assert.equal(piastersToPoundsText(1500050), '15,000.50');
});

test('battery percent validation is 0 to 100', () => {
  assert.equal(assertBatteryPercent(87), 87);
  assert.equal(assertBatteryPercent(''), null);
  assert.throws(() => assertBatteryPercent(101), /0 إلى 100/);
  assert.throws(() => assertBatteryPercent(-1), /0 إلى 100/);
});

test('idempotency key prevents duplicate operation', () => {
  const { db } = freshDb();
  let runs = 0;
  const op = () => {
    runs += 1;
    const id = newId();
    db.prepare("INSERT INTO customers (id, name) VALUES (?, 'عميل')").run(id);
    return id;
  };
  const first = runIdempotent(db, 'key-1', 'create_customer', op);
  const second = runIdempotent(db, 'key-1', 'create_customer', op);
  assert.equal(first.duplicate, false);
  assert.equal(second.duplicate, true);
  assert.equal(second.resultId, first.resultId);
  assert.equal(runs, 1);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM customers').get().c, 1);
  db.close();
});

test('duplicate IMEI1 rejected, same device can re-enter stock after sale', () => {
  const { db } = freshDb();
  const deviceId = newId();
  db.prepare('INSERT INTO devices (id, model, imei1) VALUES (?, ?, ?)')
    .run(deviceId, 'iPhone 12', '350000000000001');
  assert.throws(() => {
    db.prepare('INSERT INTO devices (id, model, imei1) VALUES (?, ?, ?)')
      .run(newId(), 'iPhone 12', '350000000000001');
  }, /UNIQUE/);

  const entry1 = newId();
  db.prepare(`INSERT INTO device_stock_entries
    (id, device_id, purchase_cost_piasters, sale_price_piasters, storage, battery_percent, tax_status)
    VALUES (?, ?, 1300000, 1500000, '128', 87, 'unpaid')`).run(entry1, deviceId);

  // نفس الجهاز لا يكون متاحًا مرتين في نفس الوقت.
  assert.throws(() => {
    db.prepare(`INSERT INTO device_stock_entries
      (id, device_id, purchase_cost_piasters) VALUES (?, ?, 1)`).run(newId(), deviceId);
  }, /UNIQUE/);

  // بعد البيع يمكن شراؤه من جديد كسجل مخزون ثانٍ لنفس الهوية.
  db.prepare("UPDATE device_stock_entries SET status = 'sold', sold_at = datetime('now') WHERE id = ?")
    .run(entry1);
  const entry2 = newId();
  db.prepare(`INSERT INTO device_stock_entries
    (id, device_id, purchase_cost_piasters, sale_price_piasters, storage, battery_percent, tax_status)
    VALUES (?, ?, 1100000, 1350000, '128', 84, 'paid')`).run(entry2, deviceId);
  assert.equal(
    db.prepare('SELECT COUNT(*) AS c FROM device_stock_entries WHERE device_id = ?').get(deviceId).c,
    2
  );
  db.close();
});

test('backup export then restore into a fresh location preserves data', () => {
  const dir = tempDir();
  const service = new AppService(path.join(dir, 'shop.db')).init();
  const customerId = newId();
  service.db.prepare('INSERT INTO customers (id, name, phone) VALUES (?, ?, ?)')
    .run(customerId, 'عميل النسخة الاحتياطية', '01000000000');
  const backupPath = path.join(dir, 'backups', 'backup.db');
  const meta = service.createBackup(backupPath);
  assert.ok(fs.existsSync(backupPath));
  assert.ok(fs.existsSync(`${backupPath}.json`));
  assert.equal(meta.version, 1);
  service.close();

  // قاعدة جديدة في مكان آخر بها بيانات مختلفة، ثم استرجاع النسخة فوقها.
  const other = new AppService(path.join(dir, 'other', 'shop.db')).init();
  other.db.prepare("INSERT INTO customers (id, name) VALUES (?, 'عميل آخر')").run(newId());
  const result = other.restore(backupPath, path.join(dir, 'other', 'backups'));
  assert.ok(fs.existsSync(result.preRestorePath), 'pre-restore backup must exist');
  const names = other.db.prepare('SELECT name FROM customers').all().map((r) => r.name);
  assert.deepEqual(names, ['عميل النسخة الاحتياطية']);
  assert.equal(other.getStatus().integrity.ok, true);
  assert.equal(other.getStatus().shopName, 'H store');
  other.close();
});

test('restoring a corrupt file is rejected without touching current data', () => {
  const dir = tempDir();
  const service = new AppService(path.join(dir, 'shop.db')).init();
  service.db.prepare("INSERT INTO customers (id, name) VALUES (?, 'عميل حقيقي')").run(newId());

  const corruptPath = path.join(dir, 'corrupt.db');
  fs.writeFileSync(corruptPath, 'ده مش ملف قاعدة بيانات أصلًا', 'utf8');

  assert.throws(
    () => service.restore(corruptPath, path.join(dir, 'backups')),
    /غير صالح|تالف|ناقص/
  );
  const names = service.db.prepare('SELECT name FROM customers').all().map((r) => r.name);
  assert.deepEqual(names, ['عميل حقيقي']);
  assert.equal(service.getStatus().integrity.ok, true);
  service.close();
});
