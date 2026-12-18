'use strict';

/**
 * بيع «غيره»: حاجة بتتباع مرة واحدة من غير ما تكون صنف مخزون
 * (مثال: وصلة، خدمة تركيب، أي حاجة صاحب المحل يكتب اسمها).
 * بند البيع نفسه يحمل الاسم والتكلفة المثبتة، فلا يتلوث المخزون
 * بصنف وهمي دائم، والربح والمرتجع يتحسبا من البند زي أي بند.
 */
const sql = `
CREATE TABLE sale_items_new (
  id TEXT PRIMARY KEY,
  sale_id TEXT NOT NULL REFERENCES sales(id),
  item_type TEXT NOT NULL CHECK (item_type IN ('device','accessory','other')),
  device_stock_entry_id TEXT REFERENCES device_stock_entries(id),
  accessory_item_id TEXT REFERENCES accessory_items(id),
  other_name TEXT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_piasters INTEGER NOT NULL CHECK (unit_price_piasters >= 0),
  unit_cost_frozen_piasters INTEGER NOT NULL CHECK (unit_cost_frozen_piasters >= 0),
  total_piasters INTEGER NOT NULL CHECK (total_piasters >= 0),
  profit_piasters INTEGER NOT NULL,
  returned_quantity INTEGER NOT NULL DEFAULT 0
    CHECK (returned_quantity >= 0),
  CHECK (
    (item_type = 'device' AND device_stock_entry_id IS NOT NULL
      AND accessory_item_id IS NULL AND other_name IS NULL)
    OR (item_type = 'accessory' AND accessory_item_id IS NOT NULL
      AND device_stock_entry_id IS NULL AND other_name IS NULL)
    OR (item_type = 'other' AND other_name IS NOT NULL
      AND length(trim(other_name)) > 0
      AND device_stock_entry_id IS NULL AND accessory_item_id IS NULL)
  )
);
INSERT INTO sale_items_new
  (id, sale_id, item_type, device_stock_entry_id, accessory_item_id, other_name,
   quantity, unit_price_piasters, unit_cost_frozen_piasters, total_piasters,
   profit_piasters, returned_quantity)
SELECT id, sale_id, item_type, device_stock_entry_id, accessory_item_id, NULL,
  quantity, unit_price_piasters, unit_cost_frozen_piasters, total_piasters,
  profit_piasters, returned_quantity
FROM sale_items;
DROP TABLE sale_items;
ALTER TABLE sale_items_new RENAME TO sale_items;
CREATE INDEX idx_sale_items_sale ON sale_items(sale_id);
`;

module.exports = {
  version: 4,
  name: 'other_sale_items',
  disableForeignKeys: true,
  up(db) {
    db.exec(sql);
  },
};
