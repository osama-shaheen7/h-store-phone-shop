'use strict';

/**
 * v1.9.1: تصحيح سعر بيعة متسجلة غلط (اتفقوا على 10,500 واتسجلت 11,000
 * مثلًا) من غير تعديل ساكت: البيعة الأصلية وبندها يفضلوا زي ما هما،
 * والتصحيح تسوية موثقة جديدة في returns_adjustments نوعها
 * 'price_correction' فيها السعر القديم والجديد والسبب، وحركات الفلوس
 * (رد/تحصيل/إلغاء أو زيادة دين/رصيد دائن) قيود جديدة بتاريخ التصحيح.
 * السعر الفعلي = سعر البند الأصلي + مجموع تصحيحاته.
 * إعادة بناء الجدول عشان نوع التسوية الجديد يدخل في قيد CHECK،
 * مع أعمدة البند والسعرين، وإرجاع الفهارس ومشغّل التوقيت المحلي.
 */
const sql = `
CREATE TABLE returns_adjustments_new (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN (
    'cancel_sale','return_full','return_partial','refund_no_return','exchange',
    'supplier_return','treasury_variance','opening_balance','price_correction','other')),
  sale_id TEXT REFERENCES sales(id),
  purchase_id TEXT REFERENCES purchases(id),
  amount_piasters INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  customer_id TEXT REFERENCES customers(id),
  supplier_id TEXT REFERENCES suppliers(id),
  repair_order_id TEXT REFERENCES repair_orders(id),
  linked_sale_id TEXT REFERENCES sales(id),
  profit_reversed_piasters INTEGER NOT NULL DEFAULT 0,
  details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
  idempotency_key TEXT,
  operation_date TEXT,
  entry_date TEXT,
  sale_item_id TEXT REFERENCES sale_items(id),
  old_unit_price_piasters INTEGER,
  new_unit_price_piasters INTEGER
);
INSERT INTO returns_adjustments_new
  (id, type, sale_id, purchase_id, amount_piasters, reason, created_at,
   customer_id, supplier_id, repair_order_id, linked_sale_id,
   profit_reversed_piasters, details_json, idempotency_key,
   operation_date, entry_date)
SELECT id, type, sale_id, purchase_id, amount_piasters, reason, created_at,
  customer_id, supplier_id, repair_order_id, linked_sale_id,
  profit_reversed_piasters, details_json, idempotency_key,
  operation_date, entry_date
FROM returns_adjustments;
DROP TABLE returns_adjustments;
ALTER TABLE returns_adjustments_new RENAME TO returns_adjustments;
CREATE UNIQUE INDEX idx_returns_idempotency
  ON returns_adjustments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_returns_sale ON returns_adjustments(sale_id);
CREATE TRIGGER trg_localtime_returns_adjustments
  AFTER INSERT ON returns_adjustments
  BEGIN
    UPDATE returns_adjustments SET created_at = datetime('now', 'localtime')
    WHERE rowid = NEW.rowid;
  END;
`;

module.exports = {
  version: 10,
  name: 'sale_price_correction',
  disableForeignKeys: true,
  up(db) {
    const cols = db.prepare('PRAGMA table_info(returns_adjustments)').all()
      .map((c) => c.name);
    if (cols.includes('sale_item_id')) return;
    db.exec(sql);
  },
};
