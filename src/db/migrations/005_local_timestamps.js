'use strict';

/**
 * التوقيت المحلي: قواعد البيانات اللي اتعملت قبل 1.6.0 كان افتراضي
 * created_at/updated_at فيها وقت UTC، فشغل بعد نص الليل
 * كان بيظهر بتاريخ اليوم اللي قبله. تغيير افتراضي عمود في SQLite
 * محتاج إعادة بناء كل جدول، فبدل كده بنحط trigger صغير لكل جدول فيه
 * created_at/updated_at يثبّت وقت الإدخال بالتوقيت المحلي للجهاز.
 * القواعد الجديدة افتراضياتها محلية أصلًا والـtrigger بيكتب نفس القيمة.
 */
module.exports = {
  version: 5,
  name: 'local_timestamps',
  up(db) {
    const tables = db.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite%'"
    ).all();
    for (const { name } of tables) {
      const cols = db.prepare(`PRAGMA table_info(${name})`).all()
        .map((c) => c.name)
        .filter((c) => c === 'created_at' || c === 'updated_at');
      if (cols.length === 0) continue;
      const assignments = cols
        .map((c) => `${c} = datetime('now', 'localtime')`).join(', ');
      db.exec(`CREATE TRIGGER IF NOT EXISTS trg_localtime_${name}
        AFTER INSERT ON ${name}
        BEGIN
          UPDATE ${name} SET ${assignments} WHERE rowid = NEW.rowid;
        END`);
    }
  },
};
