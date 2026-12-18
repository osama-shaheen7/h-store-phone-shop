'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { integrityCheck, currentSchemaVersion, newId } = require('../db/database');
const { localDateTimeStr } = require('./localTime');

const BACKUP_VERSION = 1;

function sqlStringLiteral(value) {
  return `'${String(value).replace(/'/g, "''")}'`;
}

/**
 * تصدير نسخة متسقة بأداة SQLite نفسها (VACUUM INTO)،
 * وليس نسخ ملف قاعدة البيانات أثناء عمل WAL.
 */
function exportBackup(db, destPath, { kind = 'export' } = {}) {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  if (fs.existsSync(destPath)) fs.unlinkSync(destPath);
  db.exec(`VACUUM INTO ${sqlStringLiteral(destPath)}`);

  const metadata = {
    backupUid: crypto.randomUUID(),
    version: BACKUP_VERSION,
    schemaVersion: currentSchemaVersion(db),
    kind,
    createdAt: localDateTimeStr(),
    filePath: destPath,
  };
  fs.writeFileSync(`${destPath}.json`, JSON.stringify(metadata, null, 2), 'utf8');
  try {
    db.prepare(`INSERT INTO backup_records (id, backup_uid, version, kind, file_path, status)
                VALUES (?, ?, ?, ?, ?, 'ok')`)
      .run(newId(), metadata.backupUid, metadata.version, kind, destPath);
  } catch (_) {
    // تسجيل النسخة في القاعدة الحالية أفضل جهد؛ الملف الجانبي يحمل البيانات الوصفية.
  }
  return metadata;
}

/** فحص ملف مرشح للاسترجاع من غير لمس البيانات الحالية. */
function validateBackupCandidate(candidatePath) {
  if (!candidatePath || !fs.existsSync(candidatePath)) {
    throw new Error('ملف النسخة الاحتياطية غير موجود');
  }
  let candidate;
  try {
    candidate = new DatabaseSync(candidatePath, { readOnly: true });
  } catch (err) {
    throw new Error(`ملف النسخة الاحتياطية غير صالح: ${err.message}`);
  }
  try {
    const check = integrityCheck(candidate);
    if (!check.ok) {
      throw new Error('ملف النسخة الاحتياطية تالف أو به علاقات مكسورة');
    }
    const tables = new Set(
      candidate.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map((r) => r.name)
    );
    for (const required of ['schema_migrations', 'settings', 'devices', 'sales', 'treasury_movements']) {
      if (!tables.has(required)) {
        throw new Error(`ملف النسخة الاحتياطية ناقص: لا يوجد جدول ${required}`);
      }
    }
    return { schemaVersion: currentSchemaVersion(candidate) };
  } catch (err) {
    if (/تالف|ناقص/.test(err.message)) throw err;
    throw new Error(`ملف النسخة الاحتياطية غير صالح: ${err.message}`);
  } finally {
    candidate.close();
  }
}

/**
 * استرجاع بالاستبدال الكامل.
 * يشترط ألا تكون هناك وصلة مفتوحة على قاعدة البيانات الحالية أثناء الاستبدال.
 * أي فشل قبل الاستبدال يترك البيانات الحالية كما هي.
 */
function restoreBackup({ currentDbPath, candidatePath, preRestoreDir }) {
  // 1) التحقق من المرشح أولًا، قبل لمس أي شيء.
  const candidateInfo = validateBackupCandidate(candidatePath);

  // 2) نسخة احتياطية من البيانات الحالية، وإيقاف الاسترجاع لو فشلت.
  fs.mkdirSync(preRestoreDir, { recursive: true });
  const stamp = localDateTimeStr().replace(/[: ]/g, '-');
  const preRestorePath = path.join(preRestoreDir, `pre-restore-${stamp}.db`);
  const current = new DatabaseSync(currentDbPath);
  let preRestoreMeta;
  try {
    current.exec('PRAGMA foreign_keys = ON');
    preRestoreMeta = exportBackup(current, preRestorePath, { kind: 'pre_restore' });
  } catch (err) {
    throw new Error(`تعذر إنشاء نسخة احتياطية قبل الاسترجاع، فتم إيقاف الاسترجاع: ${err.message}`);
  } finally {
    current.close();
  }

  // 3) الاستبدال الكامل عبر ملف مؤقت في نفس المجلد ثم إعادة تسمية.
  const tmpPath = `${currentDbPath}.restore-tmp`;
  fs.copyFileSync(candidatePath, tmpPath);
  for (const suffix of ['-wal', '-shm']) {
    const side = `${currentDbPath}${suffix}`;
    if (fs.existsSync(side)) fs.unlinkSync(side);
  }
  fs.renameSync(tmpPath, currentDbPath);

  // 4) إعادة التحقق بعد الاستبدال، والرجوع لنسخة ما قبل الاسترجاع عند أي مشكلة.
  const restored = new DatabaseSync(currentDbPath);
  try {
    restored.exec('PRAGMA foreign_keys = ON');
    const check = integrityCheck(restored);
    if (!check.ok) throw new Error('البيانات المسترجعة لم تجتز فحص السلامة');
  } catch (err) {
    restored.close();
    fs.copyFileSync(preRestorePath, currentDbPath);
    throw new Error(`فشل الاسترجاع وتم الرجوع للبيانات السابقة: ${err.message}`);
  }
  restored.close();

  return { candidateInfo, preRestorePath, preRestoreMeta };
}

module.exports = { BACKUP_VERSION, exportBackup, validateBackupCandidate, restoreBackup };
