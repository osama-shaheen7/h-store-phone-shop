'use strict';

/**
 * v1.7: محل قطع غيار واحد ثابت + محل صيانة خارجية واحد ثابت.
 * التكاليف بتتجمع على حساب المحل الثابت وتتسدد شهريًا، فمفيش اختيار
 * محل في كل طلب صيانة. الترحيل بيعلّم المحلات الموجودة أصلًا من كل نوع
 * كمحل ثابت (الأكبر مستحقًا، وبعده الأقدم) وبيجمّع مستحقات باقي محلات
 * نفس النوع عليه، عشان الإجمالي المستحق ما يتغيرش ولا يضيع مليم.
 * لو مفيش محل من النوع ده أصلًا، المحل الثابت بيتنشأ عند أول استخدام
 * بالاسم العام، فالقاعدة الجديدة تفضل فاضية من موردين وهميين.
 */
module.exports = {
  version: 7,
  name: 'fixed_repair_shops',
  up(db) {
    const cols = db.prepare('PRAGMA table_info(suppliers)').all().map((c) => c.name);
    if (!cols.includes('fixed_role')) {
      db.exec(`ALTER TABLE suppliers ADD COLUMN fixed_role TEXT
        CHECK (fixed_role IN ('parts', 'external'))`);
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_suppliers_fixed_role
      ON suppliers(fixed_role) WHERE fixed_role IS NOT NULL`);

    const roles = [
      { role: 'parts', type: 'repair_parts' },
      { role: 'external', type: 'external_repair' },
    ];
    for (const { role, type } of roles) {
      const already = db.prepare(
        'SELECT id FROM suppliers WHERE fixed_role = ?').get(role);
      if (already) continue;
      const candidate = db.prepare(`
        SELECT s.id,
          COALESCE((SELECT SUM(remaining_piasters) FROM repair_direct_costs c
            WHERE c.supplier_id = s.id), 0) AS owed
        FROM suppliers s WHERE s.type = ?
        ORDER BY owed DESC, s.created_at ASC, s.rowid ASC LIMIT 1`).get(type);
      if (!candidate) continue;
      db.prepare('UPDATE suppliers SET fixed_role = ? WHERE id = ?')
        .run(role, candidate.id);
      // تجميع مستحقات محلات نفس النوع القديمة على المحل الثابت:
      // الإجمالي ثابت، بس الحساب بقى واحد للتسوية الشهرية.
      db.prepare(`UPDATE repair_direct_costs SET supplier_id = ?
        WHERE supplier_id IN (SELECT id FROM suppliers WHERE type = ? AND id != ?)`)
        .run(candidate.id, type, candidate.id);
      if (role === 'external') {
        db.prepare(`UPDATE repair_orders SET external_supplier_id = ?
          WHERE external_supplier_id IN
            (SELECT id FROM suppliers WHERE type = ? AND id != ?)`)
          .run(candidate.id, type, candidate.id);
      }
    }
  },
};
