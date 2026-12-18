'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { localDateTimeStr } = require('../services/localTime');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

function newId() {
  return crypto.randomUUID();
}

function openDatabase(dbPath) {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  if (dbPath !== ':memory:') {
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = FULL');
  }
  return db;
}

/** تنفيذ دالة داخل معاملة واحدة: تنجح كلها أو لا يُحفظ منها شيء. */
function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try { db.exec('ROLLBACK'); } catch (_) { /* لا معاملة مفتوحة */ }
    throw err;
  }
}

function loadMigrations() {
  return fs.readdirSync(MIGRATIONS_DIR)
    .filter((f) => /^\d+_.*\.js$/.test(f))
    .sort()
    .map((f) => require(path.join(MIGRATIONS_DIR, f)))
    .sort((a, b) => a.version - b.version);
}

/** تطبيق الترحيلات الناقصة فقط. إعادة التشغيل لا تغيّر شيئًا. */
function runMigrations(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    applied_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  )`);
  const applied = new Set(
    db.prepare('SELECT version FROM schema_migrations').all().map((r) => r.version)
  );
  const doneNow = [];
  for (const migration of loadMigrations()) {
    if (applied.has(migration.version)) continue;
    // إعادة بناء جدول مرتبط بعلاقات تحتاج إيقاف فحص العلاقات مؤقتًا
    // خارج المعاملة، ثم التحقق من سلامة العلاقات بعدها.
    if (migration.disableForeignKeys) db.exec('PRAGMA foreign_keys = OFF');
    try {
      transaction(db, () => {
        migration.up(db);
        db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)')
          .run(migration.version, migration.name, localDateTimeStr());
      });
    } finally {
      if (migration.disableForeignKeys) db.exec('PRAGMA foreign_keys = ON');
    }
    if (migration.disableForeignKeys) {
      const violations = db.prepare('PRAGMA foreign_key_check').all();
      if (violations.length > 0) {
        throw new Error(`ترحيل ${migration.version} ترك علاقات مكسورة`);
      }
    }
    doneNow.push(migration.version);
  }
  return doneNow;
}

function currentSchemaVersion(db) {
  const row = db.prepare('SELECT MAX(version) AS v FROM schema_migrations').get();
  return row && row.v !== null ? row.v : 0;
}

function integrityCheck(db) {
  const integrity = db.prepare('PRAGMA integrity_check').all()
    .map((r) => Object.values(r)[0]);
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all();
  return {
    ok: integrity.length === 1 && integrity[0] === 'ok' && fkViolations.length === 0,
    integrity,
    foreignKeyViolations: fkViolations.length,
  };
}

/**
 * منع تكرار نفس العملية عند الضغط مرتين على حفظ.
 * لو المفتاح موجود من قبل، ترجع النتيجة القديمة من غير تنفيذ جديد.
 */
function runIdempotent(db, key, operationType, fn) {
  if (!key) throw new Error('مفتاح منع التكرار مطلوب');
  return transaction(db, () => {
    const existing = db.prepare('SELECT result_id FROM idempotency_keys WHERE key = ?').get(key);
    if (existing) {
      return { duplicate: true, resultId: existing.result_id };
    }
    const resultId = fn();
    db.prepare('INSERT INTO idempotency_keys (key, operation_type, result_id) VALUES (?, ?, ?)')
      .run(key, operationType, resultId || null);
    return { duplicate: false, resultId };
  });
}

function audit(db, action, entityType, entityId, details) {
  db.prepare('INSERT INTO audit_log (id, action, entity_type, entity_id, details_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(newId(), action, entityType, entityId || null,
      details === undefined ? null : JSON.stringify(details), localDateTimeStr());
}

module.exports = {
  newId,
  openDatabase,
  transaction,
  runMigrations,
  currentSchemaVersion,
  integrityCheck,
  runIdempotent,
  audit,
};
