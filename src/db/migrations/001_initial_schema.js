'use strict';

/**
 * المخطط الأساسي (المرحلة الأولى).
 * كل المبالغ أعداد صحيحة بالقروش. لا يوجد أي جدول لمخزون قطع الغيار:
 * قطعة الصيانة البسيطة تكلفة مباشرة على طلب الصيانة فقط.
 */
const sql = `
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE customers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE suppliers (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT,
  type TEXT NOT NULL CHECK (type IN ('goods','repair_parts','external_repair')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- هوية الجهاز الفيزيائي ثابتة، حتى لو اتباع ورجع اتشرى تاني.
CREATE TABLE devices (
  id TEXT PRIMARY KEY,
  model TEXT NOT NULL,
  imei1 TEXT NOT NULL UNIQUE,
  imei2 TEXT UNIQUE,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE purchases (
  id TEXT PRIMARY KEY,
  supplier_id TEXT REFERENCES suppliers(id),
  total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
  paid_piasters INTEGER NOT NULL DEFAULT 0 CHECK (paid_piasters >= 0),
  remaining_piasters INTEGER NOT NULL DEFAULT 0 CHECK (remaining_piasters >= 0),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed','partially_returned','returned','cancelled')),
  purchased_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  idempotency_key TEXT UNIQUE,
  CHECK (paid_piasters + remaining_piasters = total_piasters)
);

-- كل دخول لجهاز إلى المخزون سجل مستقل بسعر شرائه الفعلي.
CREATE TABLE device_stock_entries (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL REFERENCES devices(id),
  purchase_id TEXT REFERENCES purchases(id),
  supplier_id TEXT REFERENCES suppliers(id),
  purchase_cost_piasters INTEGER NOT NULL CHECK (purchase_cost_piasters >= 0),
  sale_price_piasters INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_piasters >= 0),
  storage TEXT,
  battery_percent INTEGER CHECK (battery_percent IS NULL OR (battery_percent >= 0 AND battery_percent <= 100)),
  condition TEXT,
  notes TEXT,
  tax_status TEXT NOT NULL DEFAULT 'unpaid' CHECK (tax_status IN ('paid','unpaid')),
  status TEXT NOT NULL DEFAULT 'in_stock'
    CHECK (status IN ('in_stock','sold','returned_to_supplier','damaged','removed')),
  acquired_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  sold_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);
-- الجهاز الواحد لا يمكن أن يكون متاحًا في المخزون مرتين في نفس الوقت،
-- لكن يمكن أن يدخل من جديد بعد بيعه (شراء مرة ثانية).
CREATE UNIQUE INDEX idx_device_one_in_stock
  ON device_stock_entries(device_id) WHERE status = 'in_stock';

CREATE TABLE accessory_items (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  avg_cost_piasters INTEGER NOT NULL DEFAULT 0 CHECK (avg_cost_piasters >= 0),
  sale_price_piasters INTEGER NOT NULL DEFAULT 0 CHECK (sale_price_piasters >= 0),
  low_stock_threshold INTEGER NOT NULL DEFAULT 2 CHECK (low_stock_threshold >= 0),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE purchase_items (
  id TEXT PRIMARY KEY,
  purchase_id TEXT NOT NULL REFERENCES purchases(id),
  item_type TEXT NOT NULL CHECK (item_type IN ('device','accessory')),
  device_stock_entry_id TEXT REFERENCES device_stock_entries(id),
  accessory_item_id TEXT REFERENCES accessory_items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_cost_piasters INTEGER NOT NULL CHECK (unit_cost_piasters >= 0),
  total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
  CHECK (
    (item_type = 'device' AND device_stock_entry_id IS NOT NULL AND accessory_item_id IS NULL)
    OR (item_type = 'accessory' AND accessory_item_id IS NOT NULL AND device_stock_entry_id IS NULL)
  )
);

CREATE TABLE sales (
  id TEXT PRIMARY KEY,
  customer_id TEXT REFERENCES customers(id),
  total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
  initial_collected_piasters INTEGER NOT NULL DEFAULT 0 CHECK (initial_collected_piasters >= 0),
  initial_debt_piasters INTEGER NOT NULL DEFAULT 0 CHECK (initial_debt_piasters >= 0),
  status TEXT NOT NULL DEFAULT 'completed'
    CHECK (status IN ('completed','cancelled','partially_returned','returned')),
  sold_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  idempotency_key TEXT UNIQUE,
  CHECK (initial_collected_piasters + initial_debt_piasters = total_piasters)
);

CREATE TABLE sale_items (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  item_type TEXT NOT NULL CHECK (item_type IN ('device','accessory')),
  device_stock_entry_id TEXT REFERENCES device_stock_entries(id),
  accessory_item_id TEXT REFERENCES accessory_items(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_piasters INTEGER NOT NULL CHECK (unit_price_piasters >= 0),
  -- تكلفة مثبتة وقت البيع، لا تتغير بتغير متوسط التكلفة لاحقًا.
  unit_cost_frozen_piasters INTEGER NOT NULL CHECK (unit_cost_frozen_piasters >= 0),
  total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
  profit_piasters INTEGER NOT NULL,
  CHECK (
    (item_type = 'device' AND device_stock_entry_id IS NOT NULL AND accessory_item_id IS NULL)
    OR (item_type = 'accessory' AND accessory_item_id IS NOT NULL AND device_stock_entry_id IS NULL)
  )
);

CREATE TABLE repair_orders (
  id TEXT PRIMARY KEY,
  order_number INTEGER NOT NULL UNIQUE,
  customer_id TEXT REFERENCES customers(id),
  customer_name TEXT,
  customer_phone TEXT,
  device_description TEXT NOT NULL,
  fault TEXT NOT NULL,
  repair_type TEXT NOT NULL CHECK (repair_type IN ('simple','heavy')),
  external_supplier_id TEXT REFERENCES suppliers(id),
  status TEXT NOT NULL DEFAULT 'in_repair'
    CHECK (status IN ('in_repair','sent_external','returned_external','ready','delivered','not_repaired','cancelled')),
  agreed_amount_piasters INTEGER NOT NULL DEFAULT 0 CHECK (agreed_amount_piasters >= 0),
  final_amount_piasters INTEGER CHECK (final_amount_piasters IS NULL OR final_amount_piasters >= 0),
  received_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  delivered_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  idempotency_key TEXT UNIQUE
);

-- تكلفة مباشرة على طلب الصيانة: قطعة مشتراة أو حساب محل خارجي. لا تدخل المخزن أبدًا.
CREATE TABLE repair_direct_costs (
  id TEXT PRIMARY KEY,
  repair_order_id TEXT NOT NULL REFERENCES repair_orders(id),
  supplier_id TEXT REFERENCES suppliers(id),
  description TEXT NOT NULL,
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters >= 0),
  paid_piasters INTEGER NOT NULL DEFAULT 0 CHECK (paid_piasters >= 0),
  remaining_piasters INTEGER NOT NULL DEFAULT 0 CHECK (remaining_piasters >= 0),
  incurred_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (paid_piasters + remaining_piasters = amount_piasters)
);

CREATE TABLE debts (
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
  CHECK (paid_amount_piasters + remaining_amount_piasters = original_amount_piasters)
);

CREATE TABLE payments (
  id TEXT PRIMARY KEY,
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  purpose TEXT NOT NULL CHECK (purpose IN (
    'sale_collection','debt_payment','repair_payment','purchase_payment',
    'supplier_payment','repair_cost_payment','refund','expense','withdrawal','other')),
  method TEXT NOT NULL CHECK (method IN ('cash','vodafone','instapay')),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  customer_id TEXT REFERENCES customers(id),
  supplier_id TEXT REFERENCES suppliers(id),
  sale_id TEXT REFERENCES sales(id),
  debt_id TEXT REFERENCES debts(id),
  purchase_id TEXT REFERENCES purchases(id),
  repair_order_id TEXT REFERENCES repair_orders(id),
  paid_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  idempotency_key TEXT UNIQUE,
  notes TEXT
);

CREATE TABLE debt_payments (
  id TEXT PRIMARY KEY,
  debt_id TEXT NOT NULL REFERENCES debts(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  paid_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE repair_payments (
  id TEXT PRIMARY KEY,
  repair_order_id TEXT NOT NULL REFERENCES repair_orders(id),
  payment_id TEXT NOT NULL REFERENCES payments(id),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  paid_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE customer_credit_balances (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  remaining_piasters INTEGER NOT NULL CHECK (remaining_piasters >= 0),
  source TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','used','refunded','cancelled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  CHECK (remaining_piasters <= amount_piasters)
);

CREATE TABLE stock_movements (
  id TEXT PRIMARY KEY,
  movement_type TEXT NOT NULL CHECK (movement_type IN (
    'purchase_in','sale_out','return_in','supplier_return_out','manual_adjustment','damaged_out','opening_in')),
  device_stock_entry_id TEXT REFERENCES device_stock_entries(id),
  accessory_item_id TEXT REFERENCES accessory_items(id),
  quantity_delta INTEGER NOT NULL,
  reason TEXT,
  source_type TEXT,
  source_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE treasury_movements (
  id TEXT PRIMARY KEY,
  method TEXT NOT NULL CHECK (method IN ('cash','vodafone','instapay')),
  direction TEXT NOT NULL CHECK (direction IN ('in','out')),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  purpose TEXT NOT NULL,
  payment_id TEXT REFERENCES payments(id),
  source_type TEXT,
  source_id TEXT,
  occurred_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  notes TEXT
);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  category TEXT,
  description TEXT,
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','vodafone','instapay')),
  expense_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE owner_withdrawals (
  id TEXT PRIMARY KEY,
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters > 0),
  method TEXT NOT NULL CHECK (method IN ('cash','vodafone','instapay')),
  withdrawn_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE returns_adjustments (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL CHECK (type IN (
    'cancel_sale','return_full','return_partial','refund_no_return','exchange',
    'supplier_return','treasury_variance','opening_balance','other')),
  sale_id TEXT REFERENCES sales(id),
  purchase_id TEXT REFERENCES purchases(id),
  amount_piasters INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE day_closings (
  id TEXT PRIMARY KEY,
  business_date TEXT NOT NULL UNIQUE,
  totals_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(totals_json)),
  counted_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(counted_json)),
  variance_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(variance_json)),
  closed_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
  reopened_at TEXT,
  notes TEXT
);

-- أرصدة افتتاحية عند بدء التشغيل من الدفتر: خزنة وديون ومستحقات ومخزون،
-- من غير ما تأثر على ربح وهمي.
CREATE TABLE opening_balances (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('treasury','customer_debt','supplier_due','stock_value')),
  method TEXT CHECK (method IS NULL OR method IN ('cash','vodafone','instapay')),
  amount_piasters INTEGER NOT NULL CHECK (amount_piasters >= 0),
  reference_id TEXT,
  note TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE audit_log (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details_json TEXT CHECK (details_json IS NULL OR json_valid(details_json)),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE backup_records (
  id TEXT PRIMARY KEY,
  backup_uid TEXT NOT NULL UNIQUE,
  version INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('export','pre_restore','restore_source')),
  file_path TEXT,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY,
  operation_type TEXT NOT NULL,
  result_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX idx_stock_entries_status ON device_stock_entries(status);
CREATE INDEX idx_sales_sold_at ON sales(sold_at);
CREATE INDEX idx_payments_paid_at ON payments(paid_at);
CREATE INDEX idx_debts_customer ON debts(customer_id, status);
CREATE INDEX idx_treasury_occurred ON treasury_movements(occurred_at, method);
CREATE INDEX idx_stock_movements_created ON stock_movements(created_at);
CREATE INDEX idx_audit_created ON audit_log(created_at);
CREATE INDEX idx_repair_status ON repair_orders(status);
`;

module.exports = {
  version: 1,
  name: 'initial_schema',
  up(db) {
    db.exec(sql);
  },
};
