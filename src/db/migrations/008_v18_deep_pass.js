'use strict';

/**
 * v1.8: تحسينات احتكاك من غير أي تغيير في الحسابات.
 * - debts.last_reminder_at: علامة «اتبعت النهارده» لتذكير الدين (نسخ بس).
 * - held_sales: بيعة معلّقة «علّق البيعة» — مسودة واجهة بس، ما بتمسش
 *   المخزن ولا الخزنة ولا الربح لحد ما تتسجل بيعة حقيقية.
 * ترحيل إضافي آمن: عمود اختياري وجدول جديد، البيانات القديمة زي ما هي.
 */
module.exports = {
  version: 8,
  name: 'v18_deep_pass',
  up(db) {
    const debtCols = db.prepare('PRAGMA table_info(debts)').all().map((c) => c.name);
    if (!debtCols.includes('last_reminder_at')) {
      db.exec('ALTER TABLE debts ADD COLUMN last_reminder_at TEXT');
    }
    db.exec(`CREATE TABLE IF NOT EXISTS held_sales (
      id TEXT PRIMARY KEY,
      label TEXT,
      payload_json TEXT NOT NULL,
      total_piasters INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    )`);
  },
};
