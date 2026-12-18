'use strict';

/**
 * الضريبة حالتين بس بقرار صاحب المحل: مدفوعة أو مش مدفوعة.
 * أي جهاز متسجل بالحالة القديمة التالتة بيتحول لمش مدفوعة،
 * وtrigger بيمنع رجوع الحالة التالتة في قواعد البيانات القديمة
 * اللي قيد الجدول فيها كان بيسمح بيها.
 */
module.exports = {
  version: 6,
  name: 'tax_two_states',
  up(db) {
    db.exec(`UPDATE device_stock_entries
      SET tax_status = 'unpaid' WHERE tax_status NOT IN ('paid', 'unpaid')`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_tax_two_states_insert
      AFTER INSERT ON device_stock_entries
      WHEN NEW.tax_status NOT IN ('paid', 'unpaid')
      BEGIN
        UPDATE device_stock_entries SET tax_status = 'unpaid'
        WHERE rowid = NEW.rowid;
      END`);
    db.exec(`CREATE TRIGGER IF NOT EXISTS trg_tax_two_states_update
      AFTER UPDATE OF tax_status ON device_stock_entries
      WHEN NEW.tax_status NOT IN ('paid', 'unpaid')
      BEGIN
        UPDATE device_stock_entries SET tax_status = 'unpaid'
        WHERE rowid = NEW.rowid;
      END`);
  },
};
