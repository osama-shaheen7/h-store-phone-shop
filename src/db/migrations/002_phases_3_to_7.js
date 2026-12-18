'use strict';

/**
 * إضافات المراحل ٣ إلى ٧.
 * لا حذف ولا تعديل لجداول المرحلة الأولى؛ أعمدة وجداول جديدة فقط
 * حتى تفضل قواعد البيانات القديمة قابلة للترقية من غير فقد.
 */
const sql = `
ALTER TABLE sales ADD COLUMN credit_used_piasters INTEGER NOT NULL DEFAULT 0
  CHECK (credit_used_piasters >= 0);
ALTER TABLE sales ADD COLUMN returned_piasters INTEGER NOT NULL DEFAULT 0
  CHECK (returned_piasters >= 0);
ALTER TABLE sales ADD COLUMN refunded_piasters INTEGER NOT NULL DEFAULT 0
  CHECK (refunded_piasters >= 0);
ALTER TABLE sales ADD COLUMN profit_reversed_piasters INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales ADD COLUMN operation_date TEXT;
ALTER TABLE sales ADD COLUMN entry_date TEXT;

ALTER TABLE sale_items ADD COLUMN returned_quantity INTEGER NOT NULL DEFAULT 0
  CHECK (returned_quantity >= 0);

ALTER TABLE debts ADD COLUMN initial_amount_piasters INTEGER;
UPDATE debts SET initial_amount_piasters = original_amount_piasters
  WHERE initial_amount_piasters IS NULL;
ALTER TABLE debts ADD COLUMN cancelled_piasters INTEGER NOT NULL DEFAULT 0
  CHECK (cancelled_piasters >= 0);
ALTER TABLE debts ADD COLUMN operation_date TEXT;
ALTER TABLE debts ADD COLUMN entry_date TEXT;

ALTER TABLE customer_credit_balances ADD COLUMN source_type TEXT;
ALTER TABLE customer_credit_balances ADD COLUMN source_id TEXT;

CREATE TABLE customer_credit_movements (
  id TEXT PRIMARY KEY,
  credit_balance_id TEXT NOT NULL REFERENCES customer_credit_balances(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  movement_type TEXT NOT NULL CHECK (movement_type IN ('created','used_in_sale','refunded','cancelled')),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  method TEXT CHECK (method IS NULL OR method IN ('cash','vodafone','instapay')),
  sale_id TEXT REFERENCES sales(id),
  payment_id TEXT REFERENCES payments(id),
  reason TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

ALTER TABLE returns_adjustments ADD COLUMN customer_id TEXT REFERENCES customers(id);
ALTER TABLE returns_adjustments ADD COLUMN supplier_id TEXT REFERENCES suppliers(id);
ALTER TABLE returns_adjustments ADD COLUMN repair_order_id TEXT REFERENCES repair_orders(id);
ALTER TABLE returns_adjustments ADD COLUMN linked_sale_id TEXT REFERENCES sales(id);
ALTER TABLE returns_adjustments ADD COLUMN profit_reversed_piasters INTEGER NOT NULL DEFAULT 0;
ALTER TABLE returns_adjustments ADD COLUMN details_json TEXT
  CHECK (details_json IS NULL OR json_valid(details_json));
ALTER TABLE returns_adjustments ADD COLUMN idempotency_key TEXT;
ALTER TABLE returns_adjustments ADD COLUMN operation_date TEXT;
ALTER TABLE returns_adjustments ADD COLUMN entry_date TEXT;

ALTER TABLE repair_orders ADD COLUMN recognized_revenue_piasters INTEGER NOT NULL DEFAULT 0
  CHECK (recognized_revenue_piasters >= 0);
ALTER TABLE repair_orders ADD COLUMN recognized_profit_piasters INTEGER NOT NULL DEFAULT 0;
ALTER TABLE repair_orders ADD COLUMN external_sent_at TEXT;
ALTER TABLE repair_orders ADD COLUMN external_returned_at TEXT;
ALTER TABLE repair_orders ADD COLUMN closed_reason TEXT;
ALTER TABLE repair_orders ADD COLUMN operation_date TEXT;
ALTER TABLE repair_orders ADD COLUMN entry_date TEXT;

ALTER TABLE repair_direct_costs ADD COLUMN kind TEXT NOT NULL DEFAULT 'part'
  CHECK (kind IN ('part','external'));
ALTER TABLE repair_direct_costs ADD COLUMN adjustment_reason TEXT;
ALTER TABLE repair_direct_costs ADD COLUMN idempotency_key TEXT;

ALTER TABLE expenses ADD COLUMN payment_id TEXT REFERENCES payments(id);
ALTER TABLE expenses ADD COLUMN idempotency_key TEXT;
ALTER TABLE expenses ADD COLUMN operation_date TEXT;
ALTER TABLE expenses ADD COLUMN entry_date TEXT;

ALTER TABLE owner_withdrawals ADD COLUMN payment_id TEXT REFERENCES payments(id);
ALTER TABLE owner_withdrawals ADD COLUMN idempotency_key TEXT;
ALTER TABLE owner_withdrawals ADD COLUMN operation_date TEXT;
ALTER TABLE owner_withdrawals ADD COLUMN entry_date TEXT;

ALTER TABLE purchases ADD COLUMN operation_date TEXT;
ALTER TABLE purchases ADD COLUMN entry_date TEXT;
ALTER TABLE payments ADD COLUMN operation_date TEXT;
ALTER TABLE payments ADD COLUMN entry_date TEXT;

CREATE UNIQUE INDEX idx_returns_idempotency ON returns_adjustments(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX idx_repair_cost_idempotency ON repair_direct_costs(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX idx_expenses_idempotency ON expenses(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE UNIQUE INDEX idx_withdrawals_idempotency ON owner_withdrawals(idempotency_key) WHERE idempotency_key IS NOT NULL;
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
CREATE INDEX idx_debts_created ON debts(created_at);
CREATE INDEX idx_repair_delivered ON repair_orders(delivered_at);
CREATE INDEX idx_returns_sale ON returns_adjustments(sale_id);
CREATE INDEX idx_credit_customer ON customer_credit_balances(customer_id, status);
CREATE INDEX idx_audit_entity ON audit_log(entity_type, entity_id);
`;

module.exports = {
  version: 2,
  name: 'phases_3_to_7',
  up(db) {
    db.exec(sql);
  },
};
