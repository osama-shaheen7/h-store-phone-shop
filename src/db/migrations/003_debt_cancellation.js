'use strict';

/**
 * إلغاء جزء من دين أو كله عند مرتجع: المبلغ الأصلي يفضل زي ما هو،
 * والملغي يتسجل لوحده، والمعادلة تبقى:
 * المدفوع + المتبقي + الملغي = الأصلي.
 */
const sql = `
CREATE TABLE debts_new (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  source_type TEXT NOT NULL CHECK (source_type IN ('sale','repair','manual','opening')),
  sale_id TEXT REFERENCES sales(id),
  repair_order_id TEXT REFERENCES repair_orders(id),
  original_amount_piasters INTEGER NOT NULL CHECK (original_amount_piasters > 0),
  paid_amount_piasters INTEGER NOT NULL DEFAULT 0 CHECK (paid_amount_piasters >= 0),
  remaining_amount_piasters INTEGER NOT NULL CHECK (remaining_amount_piasters >= 0),
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','settled','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  initial_amount_piasters INTEGER,
  cancelled_piasters INTEGER NOT NULL DEFAULT 0 CHECK (cancelled_piasters >= 0),
  operation_date TEXT,
  entry_date TEXT,
  CHECK (paid_amount_piasters + remaining_amount_piasters + cancelled_piasters
    = original_amount_piasters)
);
INSERT INTO debts_new (id, customer_id, source_type, sale_id, repair_order_id,
  original_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
  status, created_at, initial_amount_piasters, cancelled_piasters,
  operation_date, entry_date)
SELECT id, customer_id, source_type, sale_id, repair_order_id,
  original_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
  status, created_at, initial_amount_piasters, cancelled_piasters,
  operation_date, entry_date
FROM debts;
DROP TABLE debts;
ALTER TABLE debts_new RENAME TO debts;
CREATE INDEX idx_debts_customer ON debts(customer_id, status);
CREATE INDEX idx_debts_created ON debts(created_at);
`;

module.exports = {
  version: 3,
  name: 'debt_cancellation',
  disableForeignKeys: true,
  up(db) {
    db.exec(sql);
  },
};
