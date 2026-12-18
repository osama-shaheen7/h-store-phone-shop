'use strict';

const { newId, transaction, runIdempotent, audit } = require('../db/database');
const {
  poundsToPiasters, assertEnum, assertPositiveInteger, PAYMENT_METHODS,
} = require('../db/validate');
const { confirmationError, assertTreasuryCanPay } = require('./guards');
const { localDateStr, localDateTimeStr } = require('./localTime');

const METHODS = PAYMENT_METHODS;

function localNow() { return localDateTimeStr(); }
function dateOnly(value) {
  if (!value) return localNow().slice(0, 10);
  const text = String(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(`تاريخ غير صحيح: ${value}`);
  return text;
}
function dateTime(value) {
  if (!value) return localNow();
  const text = String(value).replace('T', ' ');
  return text.length === 10 ? `${text} 12:00:00` : text.slice(0, 19);
}
function toPiasters(value) {
  if (value === null || value === undefined || value === '') return 0;
  return poundsToPiasters(value);
}
function paymentsMap(input = {}) {
  const out = { cash: 0, vodafone: 0, instapay: 0 };
  for (const method of METHODS) out[method] = toPiasters(input[method]);
  return out;
}
function sumMap(map) { return METHODS.reduce((a, m) => a + (map[m] || 0), 0); }

/**
 * v1.9: أعطاف الصيانة قائمة (عطل أو عطلين أو أكتر). «أخرى» لازم تتكتب
 * بنصها وتتخزن بالنص ده بدل كلمة «أخرى». بيرجع قائمة نظيفة من غير تكرار،
 * أو null لو مفيش قائمة مبعوتة (طلبات/نداءات قديمة بالنص بس).
 */
function normalizeFaults(faults, otherFaultText) {
  if (!Array.isArray(faults)) return null;
  const other = String(otherFaultText || '').trim();
  const out = [];
  for (const raw of faults) {
    let label = String(raw || '').trim();
    if (!label) continue;
    if (label === 'أخرى') {
      if (!other) throw new Error('اخترت «أخرى» — اكتب العطل بنفسك في الخانة اللي ظهرت');
      label = other;
    }
    if (!out.includes(label)) out.push(label);
  }
  return out;
}
/** قائمة أعطاف طلب متسجل: faults_json الجديد، أو تحليل نص الطلبات القديمة. */
function repairFaultsList(row) {
  if (row.faults_json) {
    try {
      const list = JSON.parse(row.faults_json);
      if (Array.isArray(list) && list.length) return list.map(String);
    } catch { /* نرجع للنص */ }
  }
  // قديم: «شاشة، استلمت معاه: جراب» — جزء الاستلام مش عطل.
  return String(row.fault || '').split('،').map((x) => x.trim())
    .filter((x) => x && !x.startsWith('استلمت معاه'));
}

/**
 * المراحل ٣ إلى ٦: بيع وديون ومرتجعات وصيانة وخزنة وتقارير.
 * كل كتابة مترابطة داخل معاملة واحدة، وكل حركة مالية لها أثر في الخزنة
 * بوسيلة دفعها، وكل عملية لها سجل تدقيق. الفلوس قروش صحيحة.
 * لا يوجد مخزون قطع غيار إطلاقًا.
 */
class ShopService {
  constructor(db, stock) {
    this.db = db;
    this.stock = stock;
  }

  // ---------- مساعدات داخلية ----------

  _idempotent(key, type, fn, fetchResult) {
    if (!key) return { ...transaction(this.db, fn), duplicate: false };
    const r = runIdempotent(this.db, key, type, () => {
      const result = fn();
      this._lastResult = result;
      return result && result.id ? result.id : null;
    });
    if (r.duplicate) {
      const existing = fetchResult ? fetchResult(r.resultId) : { id: r.resultId };
      return { ...existing, duplicate: true };
    }
    return { ...this._lastResult, duplicate: false };
  }

  _assertDateOpen(operationDate, correctionReason) {
    const day = dateOnly(operationDate);
    const closed = this.db.prepare(
      'SELECT business_date FROM day_closings WHERE business_date >= ? AND reopened_at IS NULL ORDER BY business_date LIMIT 1'
    ).get(day);
    if (closed && !correctionReason) {
      throw new Error(`يوم ${closed.business_date} مقفل. التسجيل بتاريخ قديم يحتاج سبب تصحيح موثق`);
    }
    return day;
  }

  _payment({ direction, purpose, method, amount, customerId = null, supplierId = null,
    saleId = null, debtId = null, purchaseId = null, repairOrderId = null,
    paidAt = null, notes = null, operationDate = null, allowNegativeTreasury = false }) {
    if (amount <= 0) return null;
    assertEnum(method, METHODS, 'وسيلة الدفع');
    if (direction === 'out') {
      assertTreasuryCanPay(this.db, method, amount, allowNegativeTreasury);
    }
    const id = newId();
    const when = dateTime(paidAt || operationDate);
    this.db.prepare(`INSERT INTO payments
      (id, direction, purpose, method, amount_piasters, customer_id, supplier_id,
       sale_id, debt_id, purchase_id, repair_order_id, paid_at, notes, operation_date, entry_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, direction, purpose, method, amount, customerId, supplierId,
        saleId, debtId, purchaseId, repairOrderId, when, notes,
        dateOnly(operationDate || when), localNow().slice(0, 10));
    this.db.prepare(`INSERT INTO treasury_movements
      (id, method, direction, amount_piasters, purpose, payment_id, source_type, source_id, occurred_at, notes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), method, direction, amount, purpose, id,
        saleId ? 'sale' : debtId ? 'debt' : purchaseId ? 'purchase' : repairOrderId ? 'repair' : purpose,
        saleId || debtId || purchaseId || repairOrderId || id, when, notes);
    return id;
  }

  _stockMovement(type, { deviceEntryId = null, accessoryId = null, delta, reason = null, sourceType = null, sourceId = null }) {
    this.db.prepare(`INSERT INTO stock_movements
      (id, movement_type, device_stock_entry_id, accessory_item_id, quantity_delta, reason, source_type, source_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), type, deviceEntryId, accessoryId, delta, reason, sourceType, sourceId);
  }

  _ensureCustomer({ customerId = null, customerName = null, customerPhone = null }) {
    if (customerId) {
      const c = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
      if (!c) throw new Error('العميل غير موجود');
      return c;
    }
    if (customerName && String(customerName).trim()) {
      const name = String(customerName).trim();
      let c = customerPhone
        ? this.db.prepare('SELECT * FROM customers WHERE name = ? AND phone = ?').get(name, customerPhone)
        : this.db.prepare('SELECT * FROM customers WHERE name = ?').get(name);
      if (!c) {
        const id = newId();
        this.db.prepare('INSERT INTO customers (id, name, phone) VALUES (?, ?, ?)')
          .run(id, name, customerPhone || null);
        audit(this.db, 'customer_created', 'customer', id, { name });
        c = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id);
      }
      return c;
    }
    return null;
  }

  _ensureSupplier({ supplierId = null, supplierName = null, supplierPhone = null, supplierType = 'goods' }) {
    if (supplierId) {
      const s = this.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
      if (!s) throw new Error('المورد غير موجود');
      return s;
    }
    if (supplierName && String(supplierName).trim()) {
      const name = String(supplierName).trim();
      let s = this.db.prepare('SELECT * FROM suppliers WHERE name = ? AND type = ?').get(name, supplierType);
      if (!s) {
        const id = newId();
        this.db.prepare('INSERT INTO suppliers (id, name, phone, type) VALUES (?, ?, ?, ?)')
          .run(id, name, supplierPhone || null, supplierType);
        audit(this.db, 'supplier_created', 'supplier', id, { name, type: supplierType });
        s = this.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
      }
      return s;
    }
    return null;
  }

  // ---------- محلا الصيانة الثابتان (v1.7) ----------
  // محل قطع غيار واحد + محل صيانة خارجية واحد، التكاليف بتتجمع
  // على حسابهم وتتسدد شهريًا. الاسم العام بيتعدل من الإعدادات.

  static FIXED_SHOPS = {
    parts: { type: 'repair_parts', defaultName: 'محل قطع الغيار' },
    external: { type: 'external_repair', defaultName: 'محل الصيانة الخارجية' },
  };

  /** المحل الثابت للدور، وبيتنشأ بالاسم العام عند أول استخدام بس. */
  _fixedRepairShop(role) {
    const def = ShopService.FIXED_SHOPS[role];
    if (!def) throw new Error('دور محل صيانة غير معروف');
    let shop = this.db.prepare(
      'SELECT * FROM suppliers WHERE fixed_role = ?').get(role);
    if (!shop) {
      // محل قديم من نفس النوع قبل الترحيل أو اتعمل يدويًا: يبقى هو الثابت.
      shop = this.db.prepare(
        'SELECT * FROM suppliers WHERE type = ? ORDER BY created_at, rowid LIMIT 1')
        .get(def.type);
      if (shop) {
        this.db.prepare('UPDATE suppliers SET fixed_role = ? WHERE id = ?')
          .run(role, shop.id);
        shop = this.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(shop.id);
      }
    }
    if (!shop) {
      const id = newId();
      this.db.prepare(
        'INSERT INTO suppliers (id, name, type, fixed_role) VALUES (?, ?, ?, ?)')
        .run(id, def.defaultName, def.type, role);
      audit(this.db, 'supplier_created', 'supplier', id,
        { name: def.defaultName, type: def.type, fixedRole: role });
      shop = this.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(id);
    }
    return shop;
  }

  /** أسماء المحلين الثابتين من غير إنشاء صفوف لو لسه ما اتستخدموش. */
  fixedRepairShopNames() {
    const out = {};
    for (const [role, def] of Object.entries(ShopService.FIXED_SHOPS)) {
      const row = this.db.prepare(
        'SELECT name FROM suppliers WHERE fixed_role = ?').get(role);
      out[role] = row ? row.name : def.defaultName;
    }
    return out;
  }

  /**
   * تسوية محلات الصيانة: لكل محل ثابت، مستحق الشهر الحالي
   * (تكاليف الشهر اللي لسه ما اتسددتش) وإجمالي المستحق كله،
   * واتسدد منه كام الشهر ده. قراءة بس، الربح مش بيتأثر.
   */
  repairSettlement({ month = null } = {}) {
    const monthKey = month && /^\d{4}-\d{2}$/.test(String(month))
      ? String(month) : localNow().slice(0, 7);
    const shops = [];
    for (const role of ['parts', 'external']) {
      const shop = this._fixedRepairShop(role);
      const totals = this.db.prepare(`
        SELECT
          COALESCE(SUM(CASE WHEN substr(incurred_at, 1, 7) = ?
            THEN remaining_piasters ELSE 0 END), 0) AS month_remaining,
          COALESCE(SUM(CASE WHEN substr(incurred_at, 1, 7) = ?
            THEN amount_piasters ELSE 0 END), 0) AS month_costs,
          COALESCE(SUM(remaining_piasters), 0) AS total_remaining
        FROM repair_direct_costs WHERE supplier_id = ?`)
        .get(monthKey, monthKey, shop.id);
      const settled = this.db.prepare(`
        SELECT COALESCE(SUM(amount_piasters), 0) AS total FROM payments
        WHERE supplier_id = ? AND direction = 'out'
          AND purpose = 'repair_cost_payment'
          AND substr(paid_at, 1, 7) = ?`).get(shop.id, monthKey);
      const openCosts = this.db.prepare(`
        SELECT c.id, c.description, c.amount_piasters, c.paid_piasters,
          c.remaining_piasters, c.incurred_at, r.order_number, r.device_description
        FROM repair_direct_costs c
        JOIN repair_orders r ON r.id = c.repair_order_id
        WHERE c.supplier_id = ? AND c.remaining_piasters > 0
        ORDER BY c.incurred_at, c.rowid`).all(shop.id);
      shops.push({
        role, supplierId: shop.id, name: shop.name, type: shop.type,
        month: monthKey,
        monthCostsPiasters: totals.month_costs,
        monthRemainingPiasters: totals.month_remaining,
        monthSettledPiasters: settled.total,
        totalRemainingPiasters: totals.total_remaining,
        openCosts,
      });
    }
    return {
      month: monthKey, shops,
      totalRemainingPiasters: shops.reduce((a, s) => a + s.totalRemainingPiasters, 0),
    };
  }

  /**
   * سداد مبلغ من حساب محل ثابت (تسوية شهرية أو جزئية):
   * بيتوزع على أقدم التكاليف المفتوحة، وينقص الخزنة والمستحق بس،
   * الربح المعترف به ما بيتغيرش لأن التكلفة اتحسبت على الطلب أصلًا.
   */
  settleRepairShop({ role, amount = null, method = 'cash', paidAt = null,
    correctionReason = null, allowNegativeTreasury = false,
    idempotencyKey = null } = {}) {
    assertEnum(role, ['parts', 'external'], 'محل الصيانة');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'settle_repair_shop', () => {
      const day = this._assertDateOpen(paidAt, correctionReason);
      const shop = this._fixedRepairShop(role);
      const open = this.db.prepare(`
        SELECT * FROM repair_direct_costs
        WHERE supplier_id = ? AND remaining_piasters > 0
        ORDER BY incurred_at, rowid`).all(shop.id);
      const totalRemaining = open.reduce((a, c) => a + c.remaining_piasters, 0);
      const amountPiasters = amount === null || amount === undefined || amount === ''
        ? totalRemaining : toPiasters(amount);
      if (amountPiasters <= 0) throw new Error('مبلغ التسوية يجب أن يكون أكبر من صفر');
      if (amountPiasters > totalRemaining) {
        throw new Error('مبلغ التسوية أكبر من المستحق للمحل');
      }
      let left = amountPiasters;
      const allocations = [];
      for (const cost of open) {
        if (left <= 0) break;
        const pay = Math.min(left, cost.remaining_piasters);
        this._payRepairCostWithin(cost, pay, method, paidAt, day, allowNegativeTreasury);
        allocations.push({ costId: cost.id, amountPiasters: pay });
        left -= pay;
      }
      audit(this.db, 'repair_shop_settled', 'supplier', shop.id, {
        role, amountPiasters, method,
        remainingPiasters: totalRemaining - amountPiasters,
      });
      return {
        id: shop.id, supplierId: shop.id, role, name: shop.name,
        amountPiasters, method, allocations,
        remainingPiasters: totalRemaining - amountPiasters,
      };
    });
  }

  // ---------- العملاء ----------

  createCustomer({ name, phone = null, notes = null, idempotencyKey = null } = {}) {
    if (!name || !String(name).trim()) throw new Error('اسم العميل مطلوب');
    return this._idempotent(idempotencyKey, 'create_customer', () => {
      const c = this._ensureCustomer({ customerName: name, customerPhone: phone });
      if (notes) this.db.prepare('UPDATE customers SET notes = ? WHERE id = ?').run(notes, c.id);
      return { id: c.id, customer: c };
    }, (id) => ({ id, customer: this.db.prepare('SELECT * FROM customers WHERE id = ?').get(id) }));
  }

  /**
   * قائمة العملاء للواجهة. الافتراضي ترتيب أبجدي كما كان،
   * ومع recentFirst يظهر آخر عملاء تعاملوا مع المحل أولًا
   * حتى يختار صاحب المحل بالدوس بدل الكتابة.
   */
  listCustomers(search = '', { recentFirst = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    const lastActivity = `(SELECT MAX(x.at) FROM (
           SELECT s.sold_at AS at FROM sales s WHERE s.customer_id = c.id
           UNION ALL SELECT r.received_at FROM repair_orders r WHERE r.customer_id = c.id
           UNION ALL SELECT d.created_at FROM debts d WHERE d.customer_id = c.id
           UNION ALL SELECT pay.paid_at FROM payments pay WHERE pay.customer_id = c.id
         ) x)`;
    // اللي اتعاملنا معاه فعلًا قبل اللي لسه ما اتعاملناش معاه، ثم الأحدث نشاطًا.
    const order = recentFirst
      ? `${lastActivity} IS NOT NULL DESC, COALESCE(${lastActivity}, c.created_at) DESC, c.name`
      : 'c.name';
    return this.db.prepare(`
      SELECT c.*,
        COALESCE((SELECT SUM(remaining_amount_piasters) FROM debts d
          WHERE d.customer_id = c.id AND d.status = 'open'), 0) AS open_debt_piasters,
        COALESCE((SELECT SUM(remaining_piasters) FROM customer_credit_balances b
          WHERE b.customer_id = c.id AND b.status = 'open'), 0) AS credit_piasters
      FROM customers c
      WHERE (? = '%%' OR c.name LIKE ? OR c.phone LIKE ?)
      ORDER BY ${order}`).all(q, q, q);
  }

  /**
   * بحث شامل واحد من الرئيسية: موبايلات في المخزن، أجهزة اتباعت،
   * عملاء، موردون، وطلبات صيانة. قراءة فقط، نتائج محدودة لكل مجموعة.
   */
  globalSearch(query = '') {
    const text = String(query || '').trim();
    if (!text) {
      return { phones: [], devices: [], customers: [], suppliers: [], repairs: [] };
    }
    const q = `%${text}%`;
    const phones = this.stock.listStock(text).phones.slice(0, 8);
    const devices = this.db.prepare(`
      SELECT d.model, d.imei1, d.imei2,
        (SELECT e.status FROM device_stock_entries e WHERE e.device_id = d.id
         ORDER BY e.acquired_at DESC LIMIT 1) AS last_status
      FROM devices d
      WHERE d.model LIKE ? OR d.imei1 LIKE ? OR d.imei2 LIKE ?
      ORDER BY d.updated_at DESC LIMIT 8`).all(q, q, q);
    const customers = this.listCustomers(text, { recentFirst: true }).slice(0, 8);
    const suppliers = this.stock.listSuppliers({ search: text, recentFirst: true }).slice(0, 8);
    const repairs = this.db.prepare(`
      SELECT r.id, r.order_number, r.customer_name, r.customer_phone,
        r.device_description, r.fault, r.status, r.received_at
      FROM repair_orders r
      WHERE CAST(r.order_number AS TEXT) LIKE ? OR r.customer_name LIKE ?
        OR r.customer_phone LIKE ? OR r.device_description LIKE ?
      ORDER BY r.received_at DESC, r.order_number DESC LIMIT 8`)
      .all(q, q, q, q);
    return { phones, devices, customers, suppliers, repairs };
  }

  customerStatement(customerId) {
    const customer = this.db.prepare('SELECT * FROM customers WHERE id = ?').get(customerId);
    if (!customer) throw new Error('العميل غير موجود');
    const sales = this.db.prepare('SELECT * FROM sales WHERE customer_id = ? ORDER BY sold_at').all(customerId);
    const repairs = this.db.prepare('SELECT * FROM repair_orders WHERE customer_id = ? ORDER BY received_at').all(customerId);
    const debts = this.db.prepare('SELECT * FROM debts WHERE customer_id = ? ORDER BY created_at').all(customerId);
    const credits = this.db.prepare(
      'SELECT * FROM customer_credit_balances WHERE customer_id = ? ORDER BY created_at').all(customerId);
    const payments = this.db.prepare(
      'SELECT * FROM payments WHERE customer_id = ? ORDER BY paid_at').all(customerId);
    return {
      customer, sales, repairs, debts, credits, payments,
      openDebtPiasters: debts.filter((d) => d.status === 'open')
        .reduce((a, d) => a + d.remaining_amount_piasters, 0),
      creditPiasters: credits.filter((c) => c.status === 'open')
        .reduce((a, c) => a + c.remaining_piasters, 0),
    };
  }

  _createCredit(customerId, amount, source, sourceType, sourceId, reason) {
    if (amount <= 0) return null;
    const id = newId();
    this.db.prepare(`INSERT INTO customer_credit_balances
      (id, customer_id, amount_piasters, remaining_piasters, source, source_type, source_id)
      VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(id, customerId, amount, amount, source || null, sourceType || null, sourceId || null);
    this.db.prepare(`INSERT INTO customer_credit_movements
      (id, credit_balance_id, customer_id, movement_type, amount_piasters, reason)
      VALUES (?, ?, ?, 'created', ?, ?)`)
      .run(newId(), id, customerId, amount, reason || source || null);
    audit(this.db, 'customer_credit_created', 'customer', customerId, { amountPiasters: amount, source });
    return id;
  }

  _consumeCredit(customerId, amount, saleId) {
    let left = amount;
    const rows = this.db.prepare(`SELECT * FROM customer_credit_balances
      WHERE customer_id = ? AND status = 'open' AND remaining_piasters > 0 ORDER BY created_at`)
      .all(customerId);
    const available = rows.reduce((a, r) => a + r.remaining_piasters, 0);
    if (amount > available) throw new Error('الرصيد الدائن للعميل أقل من المبلغ المطلوب استخدامه');
    for (const row of rows) {
      if (left <= 0) break;
      const use = Math.min(left, row.remaining_piasters);
      const remaining = row.remaining_piasters - use;
      this.db.prepare(`UPDATE customer_credit_balances SET remaining_piasters = ?,
        status = CASE WHEN ? = 0 THEN 'used' ELSE 'open' END WHERE id = ?`)
        .run(remaining, remaining, row.id);
      this.db.prepare(`INSERT INTO customer_credit_movements
        (id, credit_balance_id, customer_id, movement_type, amount_piasters, sale_id, reason)
        VALUES (?, ?, ?, 'used_in_sale', ?, ?, 'استخدام رصيد دائن في بيع')`)
        .run(newId(), row.id, customerId, use, saleId || null);
      left -= use;
    }
  }

  refundCustomerCredit({ customerId, amount, method = 'cash', reason = 'رد رصيد دائن', allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ الرد يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'refund_customer_credit', () => {
      const customer = this._ensureCustomer({ customerId });
      const rows = this.db.prepare(`SELECT * FROM customer_credit_balances
        WHERE customer_id = ? AND status = 'open' AND remaining_piasters > 0 ORDER BY created_at`)
        .all(customer.id);
      const available = rows.reduce((a, r) => a + r.remaining_piasters, 0);
      if (amountPiasters > available) throw new Error('المبلغ أكبر من الرصيد الدائن المتاح');
      const paymentId = this._payment({
        direction: 'out', purpose: 'refund', method, amount: amountPiasters,
        customerId: customer.id, notes: reason, allowNegativeTreasury,
      });
      let left = amountPiasters;
      for (const row of rows) {
        if (left <= 0) break;
        const use = Math.min(left, row.remaining_piasters);
        const remaining = row.remaining_piasters - use;
        this.db.prepare(`UPDATE customer_credit_balances SET remaining_piasters = ?,
          status = CASE WHEN ? = 0 THEN 'refunded' ELSE 'open' END WHERE id = ?`)
          .run(remaining, remaining, row.id);
        this.db.prepare(`INSERT INTO customer_credit_movements
          (id, credit_balance_id, customer_id, movement_type, amount_piasters, method, payment_id, reason)
          VALUES (?, ?, ?, 'refunded', ?, ?, ?, ?)`)
          .run(newId(), row.id, customer.id, use, method, paymentId, reason);
        left -= use;
      }
      audit(this.db, 'customer_credit_refunded', 'customer', customer.id,
        { amountPiasters, method, reason });
      return { id: paymentId, amountPiasters, method };
    });
  }

  // ---------- البيع والديون (المرحلة الثالثة) ----------

  _resolveSaleItems(items) {
    if (!Array.isArray(items) || items.length === 0) throw new Error('اختر صنفًا واحدًا على الأقل للبيع');
    const resolved = [];
    const seenDeviceEntries = new Set();
    const seenAccessories = new Set();
    for (const item of items) {
      if (item.type === 'device' || item.deviceEntryId) {
        const row = this.db.prepare(`
          SELECT e.*, d.model, d.imei1, d.imei2 FROM device_stock_entries e
          JOIN devices d ON d.id = e.device_id WHERE e.id = ?`).get(item.deviceEntryId);
        if (!row) throw new Error('الموبايل غير موجود');
        if (seenDeviceEntries.has(row.id)) {
          throw new Error('نفس الموبايل متكرر مرتين في عملية البيع دي؛ كل موبايل يتباع مرة واحدة بس');
        }
        seenDeviceEntries.add(row.id);
        if (row.status !== 'in_stock') throw new Error('الموبايل ده مش متاح في المخزون');
        const unitPrice = item.price === null || item.price === undefined
          ? row.sale_price_piasters : toPiasters(item.price);
        resolved.push({
          type: 'device', entry: row, quantity: 1, unitPrice,
          unitCost: row.purchase_cost_piasters,
        });
      } else if (item.type === 'accessory' || item.accessoryId) {
        const row = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?').get(item.accessoryId);
        if (!row) throw new Error('الصنف غير موجود');
        if (seenAccessories.has(row.id)) {
          throw new Error(`الصنف «${row.name}» متكرر في عملية البيع دي؛ اجمع الكمية في سطر واحد`);
        }
        seenAccessories.add(row.id);
        const quantity = assertPositiveInteger(item.quantity || 1, 'الكمية');
        if (quantity > row.quantity) throw new Error('الكمية أكبر من المتاح في المخزون');
        const unitPrice = item.price === null || item.price === undefined
          ? row.sale_price_piasters : toPiasters(item.price);
        resolved.push({
          type: 'accessory', item: row, quantity, unitPrice,
          unitCost: row.avg_cost_piasters,
        });
      } else if (item.type === 'other') {
        // «غيره»: حاجة مرة واحدة باسم مكتوب، لا تدخل المخزون ولا تخرج منه.
        const name = String(item.name || '').trim();
        if (!name) throw new Error('اكتب اسم الحاجة اللي هتتباع في «غيره»');
        if (item.price === null || item.price === undefined || item.price === '') {
          throw new Error(`اكتب سعر بيع «${name}»`);
        }
        const quantity = assertPositiveInteger(item.quantity || 1, 'الكمية');
        const costKnown = !(item.cost === null || item.cost === undefined || item.cost === '');
        resolved.push({
          type: 'other', name, quantity,
          unitPrice: toPiasters(item.price),
          unitCost: costKnown ? toPiasters(item.cost) : 0,
          costKnown,
        });
      } else {
        throw new Error('نوع صنف البيع غير صحيح');
      }
    }
    return { resolved };
  }

  _createSale(input) {
    const {
      items, payments = {}, creditUsed = 0, customerId = null,
      customerName = null, customerPhone = null, soldAt = null,
      correctionReason = null, exchangeOffsetUsed = 0,
    } = input;
    const operationDate = this._assertDateOpen(soldAt, correctionReason);
    const { resolved } = this._resolveSaleItems(items);
    const total = resolved.reduce((a, i) => a + i.unitPrice * i.quantity, 0);
    const profit = resolved.reduce((a, i) => a + (i.unitPrice - i.unitCost) * i.quantity, 0);
    if (!input.allowZeroOrBelowCostSale) {
      const zero = resolved.find((i) => i.unitPrice <= 0);
      if (zero) {
        throw confirmationError(
          'تنبيه: فيه صنف هيتباع بسعر صفر. متأكد إن ده مقصود، زي هدية؟',
          'allowZeroOrBelowCostSale');
      }
      const belowCost = resolved.find((i) => i.unitPrice < i.unitCost);
      if (belowCost) {
        throw confirmationError(
          `تنبيه: سعر البيع أقل من التكلفة، العملية دي هتطلع بخسارة `
          + `${((belowCost.unitCost - belowCost.unitPrice) * belowCost.quantity / 100).toLocaleString('en-US')} جنيه. متأكد إنك تكمل؟`,
          'allowZeroOrBelowCostSale');
      }
      const unknownCost = resolved.find((i) => i.type === 'other' && !i.costKnown);
      if (unknownCost) {
        throw confirmationError(
          `تنبيه: مش كاتب تكلفة «${unknownCost.name}»، فالربح هيتحسب بسعر البيع كله `
          + `(${(unknownCost.unitPrice * unknownCost.quantity / 100).toLocaleString('en-US')} جنيه). `
          + 'لو ليها تكلفة ارجع اكتبها، ولو مقصود كمل.',
          'allowZeroOrBelowCostSale');
      }
    }
    const payMap = paymentsMap(payments);
    const collected = sumMap(payMap);
    const creditPiasters = toPiasters(creditUsed);
    // قيمة الجهاز الراجع في الاستبدال بتتخصم من سعر البديل على طول،
    // من غير ما تبقى رصيد دائن محتاج عميل مسجل.
    const offsetPiasters = toPiasters(exchangeOffsetUsed);
    if (collected + creditPiasters + offsetPiasters > total) {
      throw new Error('مجموع المدفوع أكبر من إجمالي البيع');
    }
    const debtAmount = total - collected - creditPiasters - offsetPiasters;
    let customer = null;
    if (customerId || customerName || debtAmount > 0 || creditPiasters > 0) {
      customer = this._ensureCustomer({ customerId, customerName, customerPhone });
    }
    if (debtAmount > 0 && !customer) throw new Error('اسم العميل مطلوب لو فيه باقي دين');
    if (creditPiasters > 0 && !customer) throw new Error('العميل مطلوب لاستخدام رصيد دائن');

    const saleId = newId();
    const when = dateTime(soldAt);
    this.db.prepare(`INSERT INTO sales
      (id, customer_id, total_piasters, initial_collected_piasters, initial_debt_piasters,
       credit_used_piasters, sold_at, operation_date, entry_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(saleId, customer ? customer.id : null, total,
        collected + creditPiasters + offsetPiasters,
        debtAmount, creditPiasters + offsetPiasters, when, operationDate,
        localNow().slice(0, 10));

    for (const item of resolved) {
      const saleItemId = newId();
      this.db.prepare(`INSERT INTO sale_items
        (id, sale_id, item_type, device_stock_entry_id, accessory_item_id, other_name,
         quantity, unit_price_piasters, unit_cost_frozen_piasters, total_piasters,
         profit_piasters)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(saleItemId, saleId, item.type,
          item.type === 'device' ? item.entry.id : null,
          item.type === 'accessory' ? item.item.id : null,
          item.type === 'other' ? item.name : null,
          item.quantity, item.unitPrice, item.unitCost,
          item.unitPrice * item.quantity,
          (item.unitPrice - item.unitCost) * item.quantity);
      if (item.type === 'device') {
        this.db.prepare(`UPDATE device_stock_entries SET status = 'sold', sold_at = ?,
          updated_at = datetime('now', 'localtime') WHERE id = ?`).run(when, item.entry.id);
        this._stockMovement('sale_out', {
          deviceEntryId: item.entry.id, delta: -1, reason: 'بيع موبايل مستعمل',
          sourceType: 'sale', sourceId: saleId,
        });
      } else if (item.type === 'accessory') {
        this.db.prepare(`UPDATE accessory_items SET quantity = quantity - ?,
          updated_at = datetime('now', 'localtime') WHERE id = ?`).run(item.quantity, item.item.id);
        this._stockMovement('sale_out', {
          accessoryId: item.item.id, delta: -item.quantity, reason: 'بيع إكسسوارات',
          sourceType: 'sale', sourceId: saleId,
        });
      }
      // «غيره» لا حركة مخزون له: لم يدخل المخزون أصلًا.
    }

    const treasuryIncreases = { cash: 0, vodafone: 0, instapay: 0 };
    for (const method of METHODS) {
      if (payMap[method] > 0) {
        this._payment({
          direction: 'in', purpose: 'sale_collection', method, amount: payMap[method],
          customerId: customer ? customer.id : null, saleId, paidAt: when, operationDate,
        });
        treasuryIncreases[method] += payMap[method];
      }
    }
    if (creditPiasters > 0) this._consumeCredit(customer.id, creditPiasters, saleId);

    let debtId = null;
    if (debtAmount > 0) {
      debtId = newId();
      this.db.prepare(`INSERT INTO debts
        (id, customer_id, source_type, sale_id, original_amount_piasters,
         initial_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
         operation_date, entry_date)
        VALUES (?, ?, 'sale', ?, ?, ?, 0, ?, ?, ?)`)
        .run(debtId, customer.id, saleId, debtAmount, debtAmount, debtAmount,
          operationDate, localNow().slice(0, 10));
    }
    audit(this.db, 'sale_created', 'sale', saleId, {
      items: resolved.map((i) => (i.type === 'device' ? i.entry.model
        : i.type === 'accessory' ? i.item.name : i.name)),
      totalPiasters: total, profitPiasters: profit, collectedPiasters: collected,
      creditUsedPiasters: creditPiasters, exchangeOffsetPiasters: offsetPiasters,
      newDebtPiasters: debtAmount,
      customerId: customer ? customer.id : null, correctionReason: correctionReason || null,
    });
    return {
      id: saleId, saleId, customerId: customer ? customer.id : null, debtId,
      salesTotalPiasters: total, profitPiasters: profit,
      collectedPiasters: collected, creditUsedPiasters: creditPiasters,
      exchangeOffsetPiasters: offsetPiasters,
      newDebtPiasters: debtAmount, treasuryIncreases,
    };
  }

  createSale(input = {}) {
    if (input.idempotencyKey) {
      const existing = this.db.prepare(
        'SELECT result_id FROM idempotency_keys WHERE key = ?').get(input.idempotencyKey);
      if (existing && existing.result_id) {
        return { ...this.getSale(existing.result_id), duplicate: true };
      }
    }
    return this._idempotent(input.idempotencyKey, 'create_sale',
      () => this._createSale(input),
      (id) => this.getSale(id));
  }

  /** السعر المتفق عليه الفعلي لبند: الأصلي، أو آخر تصحيح سعر موثق له. */
  _effectiveUnitPrice(saleItemId, originalPiasters) {
    const row = this.db.prepare(`
      SELECT new_unit_price_piasters FROM returns_adjustments
      WHERE type = 'price_correction' AND sale_item_id = ?
      ORDER BY rowid DESC LIMIT 1`).get(saleItemId);
    return row ? row.new_unit_price_piasters : originalPiasters;
  }

  _salePriceCorrections(saleId) {
    return this.db.prepare(`
      SELECT * FROM returns_adjustments
      WHERE type = 'price_correction' AND sale_id = ? ORDER BY rowid`).all(saleId);
  }

  _saleEffectiveTotal(sale) {
    const row = this.db.prepare(`
      SELECT COALESCE(SUM(amount_piasters),0) AS total FROM returns_adjustments
      WHERE type = 'price_correction' AND sale_id = ?`).get(sale.id);
    return sale.total_piasters + row.total;
  }

  getSale(saleId) {
    const sale = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
    if (!sale) throw new Error('عملية البيع غير موجودة');
    const items = this.db.prepare(`
      SELECT si.*, d.model, d.imei1, a.name AS accessory_name,
        COALESCE(d.model, a.name, si.other_name) AS item_name
      FROM sale_items si
      LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
      LEFT JOIN devices d ON d.id = e.device_id
      LEFT JOIN accessory_items a ON a.id = si.accessory_item_id
      WHERE si.sale_id = ?`).all(saleId)
      .map((item) => {
        const effective = this._effectiveUnitPrice(item.id, item.unit_price_piasters);
        return {
          ...item,
          effective_unit_price_piasters: effective,
          price_corrected: effective !== item.unit_price_piasters,
        };
      });
    const payments = this.db.prepare('SELECT * FROM payments WHERE sale_id = ? ORDER BY paid_at').all(saleId);
    const debts = this.db.prepare('SELECT * FROM debts WHERE sale_id = ?').all(saleId);
    const priceCorrections = this._salePriceCorrections(saleId);
    return {
      id: sale.id, sale, items, payments, debts, priceCorrections,
      effectiveTotalPiasters: this._saleEffectiveTotal(sale),
      collectedPiasters: this._saleCollected(saleId),
      exchangeOrigin: this._exchangeOrigin(saleId),
    };
  }

  listSales({ search = '', limit = 100 } = {}) {
    const q = `%${String(search || '').trim()}%`;
    const sales = this.db.prepare(`
      SELECT s.*, c.name AS customer_name,
        (SELECT GROUP_CONCAT(COALESCE(d.model, a.name, si.other_name), '، ')
         FROM sale_items si
         LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
         LEFT JOIN devices d ON d.id = e.device_id
         LEFT JOIN accessory_items a ON a.id = si.accessory_item_id
         WHERE si.sale_id = s.id) AS items_summary,
        COALESCE((SELECT SUM(remaining_amount_piasters) FROM debts
          WHERE sale_id = s.id AND status = 'open'), 0) AS debt_remaining_piasters
      FROM sales s LEFT JOIN customers c ON c.id = s.customer_id
      WHERE (? = '%%' OR c.name LIKE ? OR s.id LIKE ? OR EXISTS (
        SELECT 1 FROM sale_items si
        LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
        LEFT JOIN devices d ON d.id = e.device_id
        WHERE si.sale_id = s.id AND (d.imei1 LIKE ? OR d.model LIKE ? OR si.other_name LIKE ?)))
      ORDER BY s.sold_at DESC, s.created_at DESC LIMIT ?`)
      .all(q, q, q, q, q, q, Number(limit) || 100);
    // السعر المتفق عليه الفعلي لكل بند (بعد أي تصحيح موثق) وإجمالي
    // البيعة الفعلي، عشان «آخر المبيعات» تعرض اللي اتباع بيه فعلًا.
    for (const sale of sales) {
      sale.items = this.db.prepare(`
        SELECT si.id, si.item_type, si.quantity, si.returned_quantity,
          si.unit_price_piasters, si.unit_cost_frozen_piasters,
          COALESCE(d.model, a.name, si.other_name) AS item_name
        FROM sale_items si
        LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
        LEFT JOIN devices d ON d.id = e.device_id
        LEFT JOIN accessory_items a ON a.id = si.accessory_item_id
        WHERE si.sale_id = ?`).all(sale.id)
        .map((item) => {
          const effective = this._effectiveUnitPrice(item.id, item.unit_price_piasters);
          return {
            ...item,
            effective_unit_price_piasters: effective,
            price_corrected: effective !== item.unit_price_piasters,
          };
        });
      sale.effective_total_piasters = this._saleEffectiveTotal(sale);
      sale.price_correction_piasters = sale.effective_total_piasters - sale.total_piasters;
    }
    return sales;
  }

  listDebts({ search = '', onlyOpen = true } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this.db.prepare(`
      SELECT d.*, c.name AS customer_name, c.phone AS customer_phone
      FROM debts d JOIN customers c ON c.id = d.customer_id
      WHERE (? = 0 OR d.status = 'open')
        AND (? = '%%' OR c.name LIKE ? OR c.phone LIKE ?)
      ORDER BY COALESCE(d.operation_date, substr(d.created_at, 1, 10)), d.created_at, d.rowid`).all(onlyOpen ? 1 : 0, q, q, q);
  }

  createManualDebt({ customerId = null, customerName = null, customerPhone = null,
    amount, sourceType = 'manual', reason = null, operationDate = null,
    correctionReason = null, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ الدين يجب أن يكون أكبر من صفر');
    assertEnum(sourceType, ['manual', 'opening'], 'نوع الدين');
    return this._idempotent(idempotencyKey, 'create_manual_debt', () => {
      const day = this._assertDateOpen(operationDate, correctionReason);
      const customer = this._ensureCustomer({ customerId, customerName, customerPhone });
      if (!customer) throw new Error('اسم العميل مطلوب');
      const id = newId();
      this.db.prepare(`INSERT INTO debts
        (id, customer_id, source_type, original_amount_piasters, initial_amount_piasters,
         paid_amount_piasters, remaining_amount_piasters, operation_date, entry_date)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?)`)
        .run(id, customer.id, sourceType, amountPiasters, amountPiasters, amountPiasters,
          day, localNow().slice(0, 10));
      if (sourceType === 'opening') {
        this.db.prepare(`INSERT INTO opening_balances (id, kind, amount_piasters, reference_id, note)
          VALUES (?, 'customer_debt', ?, ?, ?)`)
          .run(newId(), amountPiasters, id, reason || 'دين افتتاحي من الدفتر');
      }
      audit(this.db, 'debt_created', 'debt', id,
        { customerId: customer.id, amountPiasters, sourceType, reason: reason || null });
      return { id, debtId: id, customerId: customer.id, amountPiasters };
    });
  }

  payDebt({ debtId, amount, method = 'cash', paidAt = null, correctionReason = null, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ السداد يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'pay_debt', () => {
      const operationDate = this._assertDateOpen(paidAt, correctionReason);
      const debt = this.db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
      if (!debt) throw new Error('الدين غير موجود');
      if (debt.status !== 'open') throw new Error('الدين ده مقفل');
      if (amountPiasters > debt.remaining_amount_piasters) {
        throw new Error('مبلغ السداد أكبر من المتبقي من الدين');
      }
      const paymentId = this._payment({
        direction: 'in', purpose: 'debt_payment', method, amount: amountPiasters,
        customerId: debt.customer_id, saleId: debt.sale_id, debtId,
        repairOrderId: debt.repair_order_id, paidAt, operationDate,
      });
      this.db.prepare(`INSERT INTO debt_payments (id, debt_id, payment_id, amount_piasters, paid_at)
        VALUES (?, ?, ?, ?, ?)`).run(newId(), debtId, paymentId, amountPiasters, dateTime(paidAt));
      const remaining = debt.remaining_amount_piasters - amountPiasters;
      this.db.prepare(`UPDATE debts SET paid_amount_piasters = paid_amount_piasters + ?,
        remaining_amount_piasters = ?,
        status = CASE WHEN ? = 0 THEN 'settled' ELSE 'open' END WHERE id = ?`)
        .run(amountPiasters, remaining, remaining, debtId);
      audit(this.db, 'debt_paid', 'debt', debtId,
        { amountPiasters, method, remainingPiasters: remaining });
      return { id: paymentId, debtId, amountPiasters, method, remainingPiasters: remaining };
    });
  }

  // ---------- الإلغاء والمرتجعات ورد الأموال والاستبدال (المرحلة الرابعة) ----------

  _saleCollected(saleId) {
    const row = this.db.prepare(`SELECT COALESCE(SUM(amount_piasters),0) AS total
      FROM payments WHERE sale_id = ? AND direction = 'in'
        AND purpose IN ('sale_collection','debt_payment')`).get(saleId);
    return row.total;
  }


  /** لو البيعة دي جت من استبدال، هات بيانات الاستبدال والجهاز القديم. */
  _exchangeOrigin(saleId) {
    const adj = this.db.prepare(`SELECT * FROM returns_adjustments
      WHERE type = 'exchange' AND linked_sale_id = ? ORDER BY rowid DESC LIMIT 1`).get(saleId);
    if (!adj) return null;
    // اتلغى الاستبدال قبل كده؟ ما يتكررش.
    const reversed = this.db.prepare(`SELECT id FROM returns_adjustments
      WHERE type = 'exchange_reversal' AND linked_sale_id = ?`).get(saleId);
    if (reversed) return null;
    let details = {};
    try { details = JSON.parse(adj.details_json || '{}'); } catch { details = {}; }
    let origItems;
    if (Array.isArray(details.items) && details.items.length) {
      origItems = details.items.map(({ saleItemId, quantity }) => {
        const line = this.db.prepare(`SELECT si.*, d.model,
          COALESCE(d.model, a.name, si.other_name) AS item_name
          FROM sale_items si
          LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
          LEFT JOIN devices d ON d.id = e.device_id
          LEFT JOIN accessory_items a ON a.id = si.accessory_item_id
          WHERE si.id = ?`).get(saleItemId);
        return line ? { ...line, exchange_quantity: quantity } : null;
      }).filter(Boolean);
    } else {
      // استبدالات قديمة قبل تسجيل البنود: البنود الراجعة في البيعة الأصلية.
      origItems = this.db.prepare(`SELECT si.*, d.model,
          COALESCE(d.model, a.name, si.other_name) AS item_name,
          si.returned_quantity AS exchange_quantity
        FROM sale_items si
        LEFT JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
        LEFT JOIN devices d ON d.id = e.device_id
        LEFT JOIN accessory_items a ON a.id = si.accessory_item_id
        WHERE si.sale_id = ? AND si.returned_quantity > 0`).all(adj.sale_id);
    }
    const oldDevices = origItems.filter((i) => i.item_type === 'device').map((i) => {
      const entry = this.db.prepare('SELECT * FROM device_stock_entries WHERE id = ?')
        .get(i.device_stock_entry_id);
      return { saleItemId: i.id, entryId: i.device_stock_entry_id,
        model: i.item_name, status: entry ? entry.status : null,
        quantity: i.exchange_quantity };
    });
    return {
      adjustmentId: adj.id, originalSaleId: adj.sale_id,
      returnValuePiasters: adj.amount_piasters,
      profitReversedPiasters: adj.profit_reversed_piasters,
      offsetPiasters: details.offsetPiasters || 0,
      debtCancelledPiasters: details.debtCancelPiasters || 0,
      creditCreatedPiasters: details.creditPiasters || 0,
      refundedPiasters: details.refundMap
        ? METHODS.reduce((a, m) => a + (details.refundMap[m] || 0), 0) : 0,
      items: origItems, oldDevices,
      oldDeviceInStock: oldDevices.length > 0
        && oldDevices.every((d) => d.status === 'in_stock'),
    };
  }

  _returnSale(input) {
    const {
      saleId, items, reason, refundPayments = {}, creditAmount = 0,
      debtCancelled = null, operationDate = null, correctionReason = null,
      type = null, allowNegativeTreasury = false, exchangeOffset = 0,
      customerId = undefined,
    } = input;
    if (!reason || !String(reason).trim()) throw new Error('سبب الإلغاء أو المرتجع مطلوب');
    const day = this._assertDateOpen(operationDate, correctionReason);
    const sale = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
    if (!sale) throw new Error('عملية البيع غير موجودة');
    if (sale.status === 'cancelled' || sale.status === 'returned') {
      throw new Error('العملية دي ملغية أو مرتجعة بالكامل بالفعل');
    }
    if (!Array.isArray(items) || items.length === 0) throw new Error('اختر ما سيتم إرجاعه');

    let returnValue = 0;
    let profitReversed = 0;
    const lines = [];
    for (const req of items) {
      const line = this.db.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?')
        .get(req.saleItemId, saleId);
      if (!line) throw new Error('بند البيع غير موجود في العملية دي');
      const quantity = assertPositiveInteger(req.quantity || line.quantity - line.returned_quantity, 'الكمية');
      if (line.returned_quantity + quantity > line.quantity) {
        throw new Error('كمية المرتجع أكبر من الكمية المباعة');
      }
      const effectivePrice = this._effectiveUnitPrice(line.id, line.unit_price_piasters);
      returnValue += quantity * effectivePrice;
      profitReversed += quantity * (effectivePrice - line.unit_cost_frozen_piasters);
      lines.push({ line, quantity, resellable: req.resellable !== false });
    }


    // مرتجع جهاز جه في استبدال: إلغاء الاستبدال كله — البديل يرجع
    // المخزن، الجهاز القديم يرجع للعميل، ويترد الفرق اللي دفعه بس.
    const origin = this._exchangeOrigin(saleId);
    const fullReturn = lines.every(({ line, quantity }) =>
      line.returned_quantity + quantity === line.quantity)
      && this.db.prepare('SELECT COUNT(*) AS c FROM sale_items WHERE sale_id = ?')
        .get(saleId).c === lines.length;
    if (origin && fullReturn && input.unwindExchange !== false) {
      if (!origin.oldDeviceInStock) {
        throw new Error('الجهاز القديم اللي جه في الاستبدال مش في المخزن دلوقتي '
          + '(اتباع تاني غالبًا)، فمش هينفع يرجع للعميل. الحل: رد قيمة الجهاز '
          + 'البديل كاملة فلوس، أو كلمنا نراجع الحالة.');
      }
      const refundMapU = paymentsMap(refundPayments);
      const refundTotalU = sumMap(refundMapU);
      const creditU = toPiasters(creditAmount);
      const collectMapU = paymentsMap(input.collectPayments || {});
      const collectTotalU = sumMap(collectMapU);
      const collectedIn = this._saleCollected(saleId);
      const refundedOut = this._sum(`SELECT COALESCE(SUM(amount_piasters),0) AS total
        FROM payments WHERE sale_id = ? AND direction = 'out' AND purpose = 'refund'`, [saleId]);
      const netCollected = collectedIn - refundedOut;
      // الفرق الصافي: اللي دفعه في البديل ناقص اللي اترد له وقت الاستبدال.
      const expectedNet = netCollected - origin.refundedPiasters;
      if (refundTotalU + creditU - collectTotalU !== expectedNet) {
        throw new Error(expectedNet >= 0
          ? `إلغاء الاستبدال: رد الفرق اللي دفعه العميل بس (${(expectedNet / 100).toLocaleString('en-US')} جنيه) `
            + 'والجهاز القديم هيرجع له، مش قيمة البديل كاملة.'
          : `إلغاء الاستبدال: العميل كان خد فرق وقت الاستبدال، فهيتلم منه `
            + `${(-expectedNet / 100).toLocaleString('en-US')} جنيه والجهاز القديم هيرجع له.`);
      }
      const debtU = this.db.prepare(
        "SELECT * FROM debts WHERE sale_id = ? AND status = 'open' ORDER BY created_at LIMIT 1"
      ).get(saleId);
      const debtRemainingU = debtU ? debtU.remaining_amount_piasters : 0;
      const debtCancelU = debtCancelled === null || debtCancelled === undefined
        ? debtRemainingU : toPiasters(debtCancelled);
      if (debtCancelU !== debtRemainingU) {
        throw new Error('إلغاء الاستبدال لازم يلغي دين البيعة البديلة كله');
      }
      if (creditU > 0 && !sale.customer_id) {
        throw new Error('الرصيد الدائن يحتاج عميلًا مسجلًا');
      }
      // رصيد دائن اتعمل وقت الاستبدال: يتلغي لو لسه ما اتستخدمش.
      let exchangeCreditRow = null;
      if (origin.creditCreatedPiasters > 0) {
        exchangeCreditRow = this.db.prepare(`SELECT * FROM customer_credit_balances
          WHERE source_id = ? ORDER BY created_at DESC LIMIT 1`).get(origin.adjustmentId);
        if (!exchangeCreditRow
          || exchangeCreditRow.remaining_piasters < origin.creditCreatedPiasters) {
          throw new Error('الرصيد الدائن اللي طلع من الاستبدال اتستخدم خلاص، '
            + 'فإلغاء الاستبدال محتاج مراجعة يدوية للحساب.');
        }
      }
      const adjustmentIdU = newId();
      for (const { line, quantity, resellable } of lines) {
        this.db.prepare('UPDATE sale_items SET returned_quantity = returned_quantity + ? WHERE id = ?')
          .run(quantity, line.id);
        if (line.item_type === 'device') {
          this.db.prepare(`UPDATE device_stock_entries SET status = ?, sold_at = NULL,
            updated_at = datetime('now', 'localtime') WHERE id = ?`)
            .run(resellable ? 'in_stock' : 'damaged', line.device_stock_entry_id);
          this._stockMovement(resellable ? 'return_in' : 'damaged_out', {
            deviceEntryId: line.device_stock_entry_id, delta: resellable ? 1 : 0,
            reason: String(reason).trim(), sourceType: 'return', sourceId: adjustmentIdU,
          });
        } else if (line.item_type === 'accessory') {
          const item = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?')
            .get(line.accessory_item_id);
          const newQty = item.quantity + quantity;
          const newAvg = newQty > 0
            ? Math.round((item.quantity * item.avg_cost_piasters
              + quantity * line.unit_cost_frozen_piasters) / newQty)
            : line.unit_cost_frozen_piasters;
          this.db.prepare(`UPDATE accessory_items SET quantity = ?, avg_cost_piasters = ?,
            updated_at = datetime('now', 'localtime') WHERE id = ?`).run(newQty, newAvg, item.id);
          this._stockMovement('return_in', {
            accessoryId: item.id, delta: quantity, reason: String(reason).trim(),
            sourceType: 'return', sourceId: adjustmentIdU,
          });
        }
      }
      if (debtU && debtCancelU > 0) {
        this.db.prepare(`UPDATE debts SET remaining_amount_piasters = 0,
          cancelled_piasters = cancelled_piasters + ?,
          status = CASE WHEN paid_amount_piasters > 0 THEN 'settled' ELSE 'cancelled' END
          WHERE id = ?`).run(debtCancelU, debtU.id);
      }
      for (const method of METHODS) {
        if (refundMapU[method] > 0) {
          this._payment({ direction: 'out', purpose: 'refund', method,
            amount: refundMapU[method], customerId: sale.customer_id, saleId,
            notes: String(reason).trim(), operationDate: day, allowNegativeTreasury });
        }
        if (collectMapU[method] > 0) {
          this._payment({ direction: 'in', purpose: 'sale_collection', method,
            amount: collectMapU[method], customerId: sale.customer_id,
            saleId: origin.originalSaleId, notes: String(reason).trim(),
            operationDate: day });
        }
      }
      let creditIdU = null;
      if (creditU > 0) {
        creditIdU = this._createCredit(sale.customer_id, creditU,
          'إلغاء استبدال', 'sale_return', adjustmentIdU, String(reason).trim());
      }
      // رصيد دائن كان مستخدم في البيعة البديلة فوق قيمة القديم يرجع لصاحبه.
      const creditUsedBeyondOffset = Math.max(0,
        sale.credit_used_piasters - origin.offsetPiasters);
      if (creditUsedBeyondOffset > 0 && sale.customer_id) {
        this._createCredit(sale.customer_id, creditUsedBeyondOffset,
          'رجوع رصيد دائن بعد إلغاء استبدال', 'sale_return', adjustmentIdU,
          String(reason).trim());
      }
      if (exchangeCreditRow) {
        const remaining = exchangeCreditRow.remaining_piasters - origin.creditCreatedPiasters;
        this.db.prepare(`UPDATE customer_credit_balances SET remaining_piasters = ?,
          status = CASE WHEN ? = 0 THEN 'cancelled' ELSE 'open' END WHERE id = ?`)
          .run(remaining, remaining, exchangeCreditRow.id);
        this.db.prepare(`INSERT INTO customer_credit_movements
          (id, credit_balance_id, customer_id, movement_type, amount_piasters, reason)
          VALUES (?, ?, ?, 'cancelled', ?, ?)`)
          .run(newId(), exchangeCreditRow.id, exchangeCreditRow.customer_id,
            origin.creditCreatedPiasters, 'إلغاء استبدال');
      }
      this.db.prepare(`UPDATE sales SET returned_piasters = returned_piasters + ?,
        refunded_piasters = refunded_piasters + ?,
        profit_reversed_piasters = profit_reversed_piasters + ?,
        status = 'returned' WHERE id = ?`)
        .run(returnValue, refundTotalU, profitReversed, saleId);
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, sale_id, customer_id, amount_piasters, profit_reversed_piasters,
         reason, details_json, operation_date, entry_date)
        VALUES (?, 'return_full', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(adjustmentIdU, saleId, sale.customer_id, returnValue, profitReversed,
          String(reason).trim(),
          JSON.stringify({ refundMap: refundMapU, creditPiasters: creditU,
            debtCancelPiasters: debtCancelU, exchangeUnwind: true }),
          day, localNow().slice(0, 10));
      // رجوع البيعة الأصلية والجهاز القديم للعميل.
      for (const item of origin.items) {
        this.db.prepare(`UPDATE sale_items
          SET returned_quantity = MAX(0, returned_quantity - ?) WHERE id = ?`)
          .run(item.exchange_quantity, item.id);
        if (item.item_type === 'device') {
          this.db.prepare(`UPDATE device_stock_entries SET status = 'sold',
            sold_at = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`)
            .run(dateTime(operationDate), item.device_stock_entry_id);
          this._stockMovement('sale_out', {
            deviceEntryId: item.device_stock_entry_id, delta: -1,
            reason: 'رجوع الجهاز القديم للعميل بعد إلغاء الاستبدال',
            sourceType: 'return', sourceId: adjustmentIdU,
          });
        } else if (item.item_type === 'accessory') {
          this.db.prepare(`UPDATE accessory_items
            SET quantity = MAX(0, quantity - ?),
            updated_at = datetime('now', 'localtime') WHERE id = ?`)
            .run(item.exchange_quantity, item.accessory_item_id);
          this._stockMovement('sale_out', {
            accessoryId: item.accessory_item_id, delta: -item.exchange_quantity,
            reason: 'رجوع الصنف القديم للعميل بعد إلغاء الاستبدال',
            sourceType: 'return', sourceId: adjustmentIdU,
          });
        }
      }
      const origSale = this.db.prepare('SELECT * FROM sales WHERE id = ?')
        .get(origin.originalSaleId);
      const origReturned = Math.max(0, origSale.returned_piasters - origin.returnValuePiasters);
      this.db.prepare(`UPDATE sales SET returned_piasters = ?,
        profit_reversed_piasters = profit_reversed_piasters - ?,
        status = ? WHERE id = ?`)
        .run(origReturned, origin.profitReversedPiasters,
          origReturned === 0 ? 'completed' : 'partially_returned', origin.originalSaleId);
      if (origin.debtCancelledPiasters > 0) {
        const origDebt = this.db.prepare(`SELECT * FROM debts
          WHERE sale_id = ? AND cancelled_piasters >= ? ORDER BY created_at LIMIT 1`)
          .get(origin.originalSaleId, origin.debtCancelledPiasters);
        if (origDebt) {
          this.db.prepare(`UPDATE debts SET
            remaining_amount_piasters = remaining_amount_piasters + ?,
            cancelled_piasters = cancelled_piasters - ?, status = 'open'
            WHERE id = ?`)
            .run(origin.debtCancelledPiasters, origin.debtCancelledPiasters, origDebt.id);
        }
      }
      const reversalId = newId();
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, sale_id, linked_sale_id, customer_id, amount_piasters,
         profit_reversed_piasters, reason, details_json, operation_date, entry_date)
        VALUES (?, 'exchange_reversal', ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(reversalId, origin.originalSaleId, saleId, sale.customer_id,
          -origin.returnValuePiasters, -origin.profitReversedPiasters,
          String(reason).trim(),
          JSON.stringify({ exchangeAdjustmentId: origin.adjustmentId,
            refundMap: refundMapU, collectMap: collectMapU,
            debtCancelledPiasters: debtCancelU }),
          day, localNow().slice(0, 10));
      audit(this.db, 'sale_exchange_reversed', 'sale', saleId, {
        adjustmentId: adjustmentIdU, reversalId,
        originalSaleId: origin.originalSaleId,
        returnValuePiasters: returnValue,
        refundedPiasters: refundTotalU, collectedPiasters: collectTotalU,
        debtCancelledPiasters: debtCancelU, reason: String(reason).trim(),
      });
      return {
        id: adjustmentIdU, adjustmentId: adjustmentIdU, saleId,
        type: 'exchange_reversal', exchangeUnwind: true,
        originalSaleId: origin.originalSaleId,
        returnValuePiasters: returnValue, profitReversedPiasters: profitReversed,
        refundedPiasters: refundTotalU, collectedPiasters: collectTotalU,
        creditPiasters: creditU, creditId: creditIdU,
        debtCancelledPiasters: debtCancelU, offsetPiasters: origin.offsetPiasters,
      };
    }

    const refundMap = paymentsMap(refundPayments);
    const refundTotal = sumMap(refundMap);
    const creditPiasters = toPiasters(creditAmount);
    const offsetPiasters = toPiasters(exchangeOffset);
    const debt = this.db.prepare(
      "SELECT * FROM debts WHERE sale_id = ? AND status = 'open' ORDER BY created_at LIMIT 1"
    ).get(saleId);
    const debtRemaining = debt ? debt.remaining_amount_piasters : 0;
    const debtCancelPiasters = debtCancelled === null || debtCancelled === undefined
      ? Math.min(debtRemaining, returnValue - refundTotal - creditPiasters - offsetPiasters)
      : toPiasters(debtCancelled);
    if (debtCancelPiasters < 0 || debtCancelPiasters > debtRemaining) {
      throw new Error('إلغاء الدين أكبر من المتبقي من الدين');
    }
    if (refundTotal + creditPiasters + debtCancelPiasters + offsetPiasters !== returnValue) {
      throw new Error('تسوية المرتجع غير مكتملة: رد الفلوس + الرصيد الدائن + إلغاء الدين لازم يساوي قيمة المرتجع');
    }
    const creditCustomerId = customerId === undefined ? sale.customer_id : customerId;
    const collected = this._saleCollected(saleId);
    if (refundTotal + creditPiasters > collected + sale.credit_used_piasters) {
      throw new Error('المبلغ المسترد أكبر مما تم تحصيله فعلًا');
    }
    if (creditPiasters > 0 && !creditCustomerId) {
      throw new Error('الرصيد الدائن يحتاج عميلًا مسجلًا');
    }

    const adjustmentId = newId();
    const allReturned = lines.every(({ line, quantity }) => line.returned_quantity + quantity === line.quantity)
      && this.db.prepare('SELECT COUNT(*) AS c FROM sale_items WHERE sale_id = ?').get(saleId).c === lines.length;
    const adjustmentType = type || (allReturned && returnValue === this._saleEffectiveTotal(sale) ? 'cancel_sale'
      : allReturned ? 'return_full' : 'return_partial');

    for (const { line, quantity, resellable } of lines) {
      this.db.prepare('UPDATE sale_items SET returned_quantity = returned_quantity + ? WHERE id = ?')
        .run(quantity, line.id);
      if (line.item_type === 'device') {
        this.db.prepare(`UPDATE device_stock_entries SET status = ?, sold_at = NULL,
          updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(resellable ? 'in_stock' : 'damaged', line.device_stock_entry_id);
        this._stockMovement(resellable ? 'return_in' : 'damaged_out', {
          deviceEntryId: line.device_stock_entry_id, delta: resellable ? 1 : 0,
          reason: String(reason).trim(), sourceType: 'return', sourceId: adjustmentId,
        });
      } else if (line.item_type === 'accessory') {
        const item = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?')
          .get(line.accessory_item_id);
        const newQty = item.quantity + quantity;
        const newAvg = newQty > 0
          ? Math.round((item.quantity * item.avg_cost_piasters
            + quantity * line.unit_cost_frozen_piasters) / newQty)
          : line.unit_cost_frozen_piasters;
        this.db.prepare(`UPDATE accessory_items SET quantity = ?, avg_cost_piasters = ?,
          updated_at = datetime('now', 'localtime') WHERE id = ?`).run(newQty, newAvg, item.id);
        this._stockMovement('return_in', {
          accessoryId: item.id, delta: quantity, reason: String(reason).trim(),
          sourceType: 'return', sourceId: adjustmentId,
        });
      }
      // مرتجع «غيره»: تسوية فلوس وربح بس، مفيش مخزون يرجع له.
    }

    if (debt && debtCancelPiasters > 0) {
      const remaining = debt.remaining_amount_piasters - debtCancelPiasters;
      this.db.prepare(`UPDATE debts SET remaining_amount_piasters = ?,
        cancelled_piasters = cancelled_piasters + ?,
        status = CASE WHEN ? > 0 THEN 'open'
                      WHEN paid_amount_piasters > 0 THEN 'settled'
                      ELSE 'cancelled' END WHERE id = ?`)
        .run(remaining, debtCancelPiasters, remaining, debt.id);
    }
    for (const method of METHODS) {
      if (refundMap[method] > 0) {
        this._payment({
          direction: 'out', purpose: 'refund', method, amount: refundMap[method],
          customerId: creditCustomerId, saleId, notes: String(reason).trim(),
          operationDate: day, allowNegativeTreasury,
        });
      }
    }
    let creditId = null;
    if (creditPiasters > 0) {
      creditId = this._createCredit(creditCustomerId, creditPiasters,
        'مرتجع بيع', 'sale_return', adjustmentId, String(reason).trim());
    }
    this.db.prepare(`UPDATE sales SET returned_piasters = returned_piasters + ?,
      refunded_piasters = refunded_piasters + ?,
      profit_reversed_piasters = profit_reversed_piasters + ?,
      status = ? WHERE id = ?`)
      .run(returnValue, refundTotal, profitReversed,
        adjustmentType === 'cancel_sale' ? 'cancelled'
          : allReturned ? 'returned' : 'partially_returned', saleId);
    this.db.prepare(`INSERT INTO returns_adjustments
      (id, type, sale_id, customer_id, amount_piasters, profit_reversed_piasters,
       reason, details_json, operation_date, entry_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(adjustmentId, adjustmentType, saleId, creditCustomerId, returnValue,
        profitReversed, String(reason).trim(),
        JSON.stringify({ refundMap, creditPiasters, debtCancelPiasters, offsetPiasters,
          items: lines.map(({ line, quantity }) => ({ saleItemId: line.id, quantity })) }),
        day, localNow().slice(0, 10));
    audit(this.db, 'sale_returned', 'sale', saleId, {
      adjustmentId, type: adjustmentType, returnValuePiasters: returnValue,
      profitReversedPiasters: profitReversed, refundMap, creditPiasters,
      debtCancelPiasters, offsetPiasters, reason: String(reason).trim(),
    });
    return {
      id: adjustmentId, adjustmentId, saleId, type: adjustmentType,
      returnValuePiasters: returnValue, profitReversedPiasters: profitReversed,
      refundedPiasters: refundTotal, creditPiasters, creditId,
      debtCancelledPiasters: debtCancelPiasters, offsetPiasters,
    };
  }

  returnSale(input = {}) {
    return this._idempotent(input.idempotencyKey, 'return_sale',
      () => this._returnSale(input));
  }

  refundWithoutReturn({ saleId, amount, method = 'cash', creditAmount = 0,
    reason, operationDate = null, correctionReason = null,
    allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    if (!reason || !String(reason).trim()) throw new Error('سبب رد المبلغ مطلوب');
    const refundPiasters = toPiasters(amount);
    const creditPiasters = toPiasters(creditAmount);
    if (refundPiasters + creditPiasters <= 0) throw new Error('مبلغ الرد يجب أن يكون أكبر من صفر');
    if (refundPiasters > 0) assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'refund_no_return', () => {
      const day = this._assertDateOpen(operationDate, correctionReason);
      const sale = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
      if (!sale) throw new Error('عملية البيع غير موجودة');
      const total = refundPiasters + creditPiasters;
      if (sale.refunded_piasters + total > this._saleEffectiveTotal(sale)) {
        throw new Error('إجمالي المبالغ المردودة أكبر من قيمة البيع');
      }
      if (creditPiasters > 0 && !sale.customer_id) {
        throw new Error('الرصيد الدائن يحتاج عميلًا مسجلًا');
      }
      const adjustmentId = newId();
      if (refundPiasters > 0) {
        this._payment({
          direction: 'out', purpose: 'refund', method, amount: refundPiasters,
          customerId: sale.customer_id, saleId, notes: String(reason).trim(), operationDate: day,
          allowNegativeTreasury,
        });
      }
      let creditId = null;
      if (creditPiasters > 0) {
        creditId = this._createCredit(sale.customer_id, creditPiasters,
          'رد مبلغ من غير مرتجع', 'refund_no_return', adjustmentId, String(reason).trim());
      }
      // رد من غير رجوع منتج: لا تغيير مخزون، ولا عكس تكلفة مرة ثانية.
      this.db.prepare(`UPDATE sales SET refunded_piasters = refunded_piasters + ?,
        profit_reversed_piasters = profit_reversed_piasters + ? WHERE id = ?`)
        .run(total, total, saleId);
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, sale_id, customer_id, amount_piasters, profit_reversed_piasters,
         reason, details_json, operation_date, entry_date)
        VALUES (?, 'refund_no_return', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(adjustmentId, saleId, sale.customer_id, total, total, String(reason).trim(),
          JSON.stringify({ method, refundPiasters, creditPiasters }), day, localNow().slice(0, 10));
      audit(this.db, 'refund_no_return', 'sale', saleId,
        { adjustmentId, amountPiasters: total, method, reason: String(reason).trim() });
      return { id: adjustmentId, adjustmentId, saleId, amountPiasters: total, creditId };
    });
  }

  /**
   * تصحيح سعر بيعة متسجلة غلط (v1.9.1): اتفقوا على 10,500 واتسجلت
   * 11,000 مثلًا. البيعة الأصلية وبندها ما بيتعدلوش ساكت؛ التصحيح
   * تسوية موثقة بسبب إلزامي فيها السعر القديم والجديد، وفرق الفلوس
   * بيتحرك بقيود جديدة بتاريخ التصحيح:
   * - السعر نزل: الفرق يترد فلوس و/أو يتلغي من دين مفتوح و/أو رصيد دائن.
   * - السعر طلع: الفرق يتحصّل فلوس و/أو يتزود دين و/أو من رصيد دائن.
   * الربح بيتصحح بعكس فرق السعر في profit_reversed (التقارير بتطرحه)،
   * والخزنة والدين بيتحركوا بالقيود الجديدة بس.
   * التسوية الافتراضية لو ما اتبعتتش: نزول = إلغاء دين الأول وباقيه رد
   * كاش؛ طلوع = تحصيل كاش الفرق كله.
   */
  correctSalePrice({ saleId, saleItemId, newUnitPrice, reason,
    settlement = null, operationDate = null, correctionReason = null,
    allowZeroOrBelowCostSale = false, allowNegativeTreasury = false,
    idempotencyKey = null } = {}) {
    if (!reason || !String(reason).trim()) {
      throw new Error('سبب تصحيح السعر مطلوب — التصحيح لازم يبقى موثق');
    }
    const newPrice = toPiasters(newUnitPrice);
    if (newUnitPrice === null || newUnitPrice === undefined || newUnitPrice === ''
      || newPrice < 0) {
      throw new Error('اكتب السعر المتفق عليه الصحيح');
    }
    return this._idempotent(idempotencyKey, 'correct_sale_price', () => {
      const day = this._assertDateOpen(operationDate, correctionReason || reason);
      const sale = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
      if (!sale) throw new Error('عملية البيع غير موجودة');
      if (sale.status === 'cancelled' || sale.status === 'returned') {
        throw new Error('البيعة دي ملغية أو مرتجعة بالكامل، مفيش سعر يتصحح');
      }
      const line = this.db.prepare(
        'SELECT * FROM sale_items WHERE id = ? AND sale_id = ?').get(saleItemId, saleId);
      if (!line) throw new Error('بند البيع غير موجود في العملية دي');
      const remainingQty = line.quantity - line.returned_quantity;
      if (remainingQty <= 0) throw new Error('البند ده رجع بالكامل، مفيش سعر يتصحح');
      const oldPrice = this._effectiveUnitPrice(line.id, line.unit_price_piasters);
      if (newPrice === oldPrice) {
        throw new Error('السعر الجديد هو نفسه المتسجل، مفيش حاجة تتصحح');
      }
      if (!allowZeroOrBelowCostSale && newPrice < line.unit_cost_frozen_piasters) {
        throw confirmationError(
          newPrice <= 0
            ? 'تنبيه: السعر الصحيح صفر. متأكد إن ده مقصود؟'
            : `تنبيه: السعر الصحيح أقل من التكلفة، البيعة هتطلع بخسارة `
              + `${((line.unit_cost_frozen_piasters - newPrice) * remainingQty / 100).toLocaleString('en-US')} جنيه. متأكد إنك تكمل؟`,
          'allowZeroOrBelowCostSale');
      }
      const delta = (newPrice - oldPrice) * remainingQty;
      const absDelta = Math.abs(delta);
      const openDebt = this.db.prepare(
        "SELECT * FROM debts WHERE sale_id = ? AND status = 'open' ORDER BY created_at LIMIT 1"
      ).get(saleId);

      let refundMap = { cash: 0, vodafone: 0, instapay: 0 };
      let collectMap = { cash: 0, vodafone: 0, instapay: 0 };
      let creditCreated = 0;
      let creditUsed = 0;
      let debtCancelled = 0;
      let debtAdded = 0;
      if (settlement) {
        refundMap = paymentsMap(settlement.refundPayments || {});
        collectMap = paymentsMap(settlement.collectPayments || {});
        creditCreated = toPiasters(settlement.creditAmount);
        creditUsed = toPiasters(settlement.creditUsed);
        debtCancelled = toPiasters(settlement.debtCancelled);
        debtAdded = toPiasters(settlement.debtAdded);
      } else if (delta < 0) {
        debtCancelled = Math.min(openDebt ? openDebt.remaining_amount_piasters : 0, absDelta);
        refundMap.cash = absDelta - debtCancelled;
      } else {
        collectMap.cash = absDelta;
      }
      const refundTotal = sumMap(refundMap);
      const collectTotal = sumMap(collectMap);
      if (delta < 0) {
        if (collectTotal > 0 || creditUsed > 0 || debtAdded > 0) {
          throw new Error('السعر نزل: التسوية رد أو إلغاء دين أو رصيد دائن بس');
        }
        if (refundTotal + creditCreated + debtCancelled !== absDelta) {
          throw new Error('تسوية فرق السعر غير مكتملة: الرد + الرصيد الدائن + إلغاء الدين لازم يساوي الفرق');
        }
        if (debtCancelled > (openDebt ? openDebt.remaining_amount_piasters : 0)) {
          throw new Error('إلغاء الدين أكبر من المتبقي من الدين');
        }
        if (creditCreated > 0 && !sale.customer_id) {
          throw new Error('الرصيد الدائن يحتاج عميلًا مسجلًا، أو رد الفرق فلوس');
        }
        const collected = this._saleCollected(saleId);
        if (refundTotal + creditCreated
          > collected + sale.credit_used_piasters - sale.refunded_piasters) {
          throw new Error('المبلغ المسترد أكبر مما تم تحصيله فعلًا من البيعة دي');
        }
      } else {
        if (refundTotal > 0 || creditCreated > 0 || debtCancelled > 0) {
          throw new Error('السعر طلع: التسوية تحصيل أو زيادة دين أو رصيد دائن بس');
        }
        if (collectTotal + creditUsed + debtAdded !== absDelta) {
          throw new Error('تسوية فرق السعر غير مكتملة: التحصيل + الرصيد الدائن + الدين لازم يساوي الفرق');
        }
        if ((creditUsed > 0 || debtAdded > 0) && !sale.customer_id) {
          throw new Error('الدين أو الرصيد الدائن يحتاج عميلًا مسجلًا، أو حصّل الفرق فلوس');
        }
      }

      const adjustmentId = newId();
      const reasonText = String(reason).trim();
      for (const method of METHODS) {
        if (refundMap[method] > 0) {
          this._payment({
            direction: 'out', purpose: 'refund', method, amount: refundMap[method],
            customerId: sale.customer_id, saleId,
            notes: `تصحيح سعر بيعة: ${reasonText}`, operationDate: day,
            allowNegativeTreasury,
          });
        }
        if (collectMap[method] > 0) {
          this._payment({
            direction: 'in', purpose: 'sale_collection', method, amount: collectMap[method],
            customerId: sale.customer_id, saleId,
            notes: `تصحيح سعر بيعة: ${reasonText}`, operationDate: day,
          });
        }
      }
      if (debtCancelled > 0 && openDebt) {
        const remaining = openDebt.remaining_amount_piasters - debtCancelled;
        this.db.prepare(`UPDATE debts SET remaining_amount_piasters = ?,
          cancelled_piasters = cancelled_piasters + ?,
          status = CASE WHEN ? > 0 THEN 'open'
                        WHEN paid_amount_piasters > 0 THEN 'settled'
                        ELSE 'cancelled' END WHERE id = ?`)
          .run(remaining, debtCancelled, remaining, openDebt.id);
      }
      let debtId = openDebt ? openDebt.id : null;
      if (debtAdded > 0) {
        if (openDebt) {
          this.db.prepare(`UPDATE debts SET
            original_amount_piasters = original_amount_piasters + ?,
            remaining_amount_piasters = remaining_amount_piasters + ? WHERE id = ?`)
            .run(debtAdded, debtAdded, openDebt.id);
        } else {
          debtId = newId();
          this.db.prepare(`INSERT INTO debts
            (id, customer_id, source_type, sale_id, original_amount_piasters,
             initial_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
             operation_date, entry_date)
            VALUES (?, ?, 'sale', ?, ?, ?, 0, ?, ?, ?)`)
            .run(debtId, sale.customer_id, saleId, debtAdded, debtAdded, debtAdded,
              day, localNow().slice(0, 10));
        }
      }
      let creditId = null;
      if (creditCreated > 0) {
        creditId = this._createCredit(sale.customer_id, creditCreated,
          'تصحيح سعر بيعة', 'sale_price_correction', adjustmentId, reasonText);
      }
      if (creditUsed > 0) this._consumeCredit(sale.customer_id, creditUsed, saleId);

      this.db.prepare(`UPDATE sales SET
        refunded_piasters = refunded_piasters + ?,
        profit_reversed_piasters = profit_reversed_piasters + ? WHERE id = ?`)
        .run(refundTotal + creditCreated, -delta, saleId);
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, sale_id, customer_id, amount_piasters, profit_reversed_piasters,
         reason, details_json, operation_date, entry_date,
         sale_item_id, old_unit_price_piasters, new_unit_price_piasters)
        VALUES (?, 'price_correction', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(adjustmentId, saleId, sale.customer_id, delta, -delta, reasonText,
          JSON.stringify({
            saleItemId: line.id, quantity: remainingQty,
            oldUnitPricePiasters: oldPrice, newUnitPricePiasters: newPrice,
            deltaPiasters: delta, refundMap, collectMap,
            creditCreatedPiasters: creditCreated, creditUsedPiasters: creditUsed,
            debtCancelledPiasters: debtCancelled, debtAddedPiasters: debtAdded,
          }),
          day, localNow().slice(0, 10), line.id, oldPrice, newPrice);
      audit(this.db, 'sale_price_corrected', 'sale', saleId, {
        adjustmentId, saleItemId: line.id, quantity: remainingQty,
        oldUnitPricePiasters: oldPrice, newUnitPricePiasters: newPrice,
        deltaPiasters: delta, refundMap, collectMap,
        creditCreatedPiasters: creditCreated, creditUsedPiasters: creditUsed,
        debtCancelledPiasters: debtCancelled, debtAddedPiasters: debtAdded,
        reason: reasonText,
      });
      return {
        id: adjustmentId, adjustmentId, saleId, saleItemId: line.id,
        oldUnitPricePiasters: oldPrice, newUnitPricePiasters: newPrice,
        deltaPiasters: delta, quantity: remainingQty,
        refundedPiasters: refundTotal, collectedPiasters: collectTotal,
        creditCreatedPiasters: creditCreated, creditUsedPiasters: creditUsed,
        debtCancelledPiasters: debtCancelled, debtAddedPiasters: debtAdded,
        creditId, debtId,
        effectiveTotalPiasters: this._saleEffectiveTotal(sale),
      };
    });
  }

  exchangeSale(input = {}) {
    const { saleId, returnItems, newSale, reason, operationDate = null,
      correctionReason = null, idempotencyKey = null } = input;
    if (!newSale || !Array.isArray(newSale.items)) throw new Error('بيانات البيع الجديد مطلوبة للاستبدال');
    const { resolved } = this._resolveSaleItems(newSale.items);
    const hasSettlement = !!(input.settlement || input.settlementMode);
    return this._idempotent(idempotencyKey, 'exchange_sale', () => {
      const original = this.db.prepare('SELECT * FROM sales WHERE id = ?').get(saleId);
      if (!original) throw new Error('عملية البيع غير موجودة');

      if (!hasSettlement) {
        // الطريقة القديمة: رصيد دائن من المرتجع يتصرف في البيعة الجديدة.
        const returned = this._returnSale({
          saleId, items: returnItems, reason,
          refundPayments: input.refundPayments || {},
          creditAmount: input.creditAmount || 0,
          debtCancelled: input.debtCancelled === undefined ? null : input.debtCancelled,
          operationDate, correctionReason, type: 'exchange',
          allowNegativeTreasury: !!input.allowNegativeTreasury,
        });
        const created = this._createSale({
          ...newSale,
          allowZeroOrBelowCostSale: !!input.allowZeroOrBelowCostSale
            || !!newSale.allowZeroOrBelowCostSale,
          customerId: newSale.customerId || original.customer_id,
          soldAt: newSale.soldAt || operationDate,
          correctionReason,
        });
        this.db.prepare('UPDATE returns_adjustments SET linked_sale_id = ? WHERE id = ?')
          .run(created.saleId, returned.adjustmentId);
        audit(this.db, 'sale_exchanged', 'sale', saleId,
          { adjustmentId: returned.adjustmentId, newSaleId: created.saleId, reason });
        return {
          id: returned.adjustmentId, adjustmentId: returned.adjustmentId,
          returnedSaleId: saleId, newSaleId: created.saleId,
          returnValuePiasters: returned.returnValuePiasters,
          newSale: created,
        };
      }

      // تسوية صافية: قيمة الراجع تتخصم من سعر البديل على طول، والفرق
      // بس هو اللي يتحرك فلوس (يتحصّل أو يترد) بوسيلة دفع، أو يبقى
      // دين/رصيد دائن لو فيه عميل مسجل. بيعة كاش من غير عميل بتشتغل.
      const settlement = input.settlement || {};
      const mode = settlement.mode || input.settlementMode || 'money';
      if (!['money', 'credit'].includes(mode)) throw new Error('طريقة تسوية الاستبدال غير صحيحة');
      const method = settlement.method || input.settlementMethod || 'cash';
      assertEnum(method, METHODS, 'وسيلة الدفع');

      let customer = null;
      const wantsCustomer = input.customerId || input.customerName
        || newSale.customerId || newSale.customerName;
      const customerExplicitNone = Object.prototype.hasOwnProperty.call(input, 'customerId')
        && !input.customerId && !input.customerName;
      if (wantsCustomer) {
        customer = this._ensureCustomer({
          customerId: input.customerId || newSale.customerId || null,
          customerName: input.customerName || newSale.customerName || null,
          customerPhone: input.customerPhone || newSale.customerPhone || null,
        });
      } else if (!customerExplicitNone && original.customer_id) {
        customer = this._ensureCustomer({ customerId: original.customer_id });
      }

      if (!Array.isArray(returnItems) || returnItems.length === 0) {
        throw new Error('اختر ما سيتم إرجاعه');
      }
      let returnValue = 0;
      for (const req of returnItems) {
        const line = this.db.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?')
          .get(req.saleItemId, saleId);
        if (!line) throw new Error('بند البيع غير موجود في العملية دي');
        const quantity = assertPositiveInteger(
          req.quantity || line.quantity - line.returned_quantity, 'الكمية');
        returnValue += quantity
          * this._effectiveUnitPrice(line.id, line.unit_price_piasters);
      }
      const newTotal = resolved.reduce((a, i) => a + i.unitPrice * i.quantity, 0);
      const debtRow = this.db.prepare(
        "SELECT COALESCE(SUM(remaining_amount_piasters),0) AS total FROM debts WHERE sale_id = ? AND status = 'open'"
      ).get(saleId);
      const debtCancelled = Math.min(debtRow.total, returnValue);
      const available = returnValue - debtCancelled;
      const offset = Math.min(available, newTotal);
      const refundRemainder = available - offset;
      const collectRemainder = newTotal - offset;
      const difference = collectRemainder - refundRemainder;

      const amountGiven = settlement.amount !== undefined && settlement.amount !== null
        && settlement.amount !== '' ? toPiasters(settlement.amount)
        : (input.settlementAmount !== undefined && input.settlementAmount !== null
          && input.settlementAmount !== '' ? toPiasters(input.settlementAmount) : null);
      let moneyAmount = 0;
      if (mode === 'money') {
        moneyAmount = amountGiven === null
          ? Math.max(refundRemainder, collectRemainder) : amountGiven;
      } else if (amountGiven) {
        throw new Error('تسوية الرصيد الدائن من غير دفع فلوس دلوقتي');
      }
      if (moneyAmount < 0 || moneyAmount > Math.max(refundRemainder, collectRemainder)) {
        throw new Error('مبلغ تسوية الاستبدال أكبر من الفرق');
      }
      const refundAmount = refundRemainder > 0 ? moneyAmount : 0;
      const collectAmount = collectRemainder > 0 ? moneyAmount : 0;
      const creditAmount = refundRemainder - refundAmount;
      const debtAmount = collectRemainder - collectAmount;
      if ((creditAmount > 0 || debtAmount > 0) && !customer) {
        throw new Error(creditAmount > 0
          ? 'الباقي هيبقى رصيد دائن وده محتاج عميل مسجل، أو رد الفرق كله دلوقتي'
          : 'الباقي هيبقى دين وده محتاج عميل مسجل، أو حصّل الفرق كله دلوقتي');
      }

      const returned = this._returnSale({
        saleId, items: returnItems, reason,
        refundPayments: refundAmount > 0 ? { [method]: (refundAmount / 100).toFixed(2) } : {},
        creditAmount: (creditAmount / 100).toFixed(2),
        exchangeOffset: (offset / 100).toFixed(2),
        debtCancelled: (debtCancelled / 100).toFixed(2),
        customerId: customer ? customer.id : null,
        operationDate, correctionReason, type: 'exchange',
        allowNegativeTreasury: !!input.allowNegativeTreasury,
      });
      const created = this._createSale({
        ...newSale,
        allowZeroOrBelowCostSale: !!input.allowZeroOrBelowCostSale
          || !!newSale.allowZeroOrBelowCostSale,
        customerId: customer ? customer.id : null,
        customerName: null,
        payments: collectAmount > 0 ? { [method]: (collectAmount / 100).toFixed(2) } : {},
        creditUsed: 0,
        exchangeOffsetUsed: (offset / 100).toFixed(2),
        soldAt: newSale.soldAt || operationDate,
        correctionReason,
      });
      this.db.prepare('UPDATE returns_adjustments SET linked_sale_id = ? WHERE id = ?')
        .run(created.saleId, returned.adjustmentId);
      const settlementResult = {
        mode, method, differencePiasters: difference,
        refundedPiasters: refundAmount, collectedPiasters: collectAmount,
        creditPiasters: creditAmount, debtPiasters: debtAmount,
        debtCancelledPiasters: debtCancelled, offsetPiasters: offset,
        customerId: customer ? customer.id : null,
      };
      audit(this.db, 'sale_exchanged', 'sale', saleId, {
        adjustmentId: returned.adjustmentId, newSaleId: created.saleId, reason,
        ...settlementResult,
      });
      return {
        id: returned.adjustmentId, adjustmentId: returned.adjustmentId,
        returnedSaleId: saleId, newSaleId: created.saleId,
        returnValuePiasters: returned.returnValuePiasters,
        settlement: settlementResult,
        newSale: created,
      };
    });
  }

  returnToSupplier(input = {}) {
    const {
      purchaseId, items, reason, refundAmount = 0, refundMethod = 'cash',
      liabilityReduction = null, operationDate = null, correctionReason = null,
      idempotencyKey = null,
    } = input;
    if (!reason || !String(reason).trim()) throw new Error('سبب مرتجع المورد مطلوب');
    return this._idempotent(idempotencyKey, 'supplier_return', () => {
      const day = this._assertDateOpen(operationDate, correctionReason);
      const purchase = this.db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
      if (!purchase) throw new Error('عملية الشراء غير موجودة');
      if (!Array.isArray(items) || items.length === 0) throw new Error('اختر ما سيتم إرجاعه للمورد');
      let returnValue = 0;
      const lines = [];
      for (const req of items) {
        const line = this.db.prepare('SELECT * FROM purchase_items WHERE id = ? AND purchase_id = ?')
          .get(req.purchaseItemId, purchaseId);
        if (!line) throw new Error('بند الشراء غير موجود في العملية دي');
        const quantity = assertPositiveInteger(req.quantity || line.quantity, 'الكمية');
        if (quantity > line.quantity) throw new Error('كمية المرتجع أكبر من الكمية المشتراة');
        if (line.item_type === 'device') {
          const entry = this.db.prepare('SELECT * FROM device_stock_entries WHERE id = ?')
            .get(line.device_stock_entry_id);
          if (!entry || entry.status !== 'in_stock') {
            throw new Error('الموبايل ده مش متاح في المخزون، لا يمكن إرجاعه للمورد');
          }
          lines.push({ line, quantity, entry });
        } else {
          const item = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?')
            .get(line.accessory_item_id);
          if (!item || quantity > item.quantity) {
            throw new Error('الكمية المتاحة في المخزون أقل من كمية المرتجع');
          }
          lines.push({ line, quantity, item });
        }
        returnValue += quantity * line.unit_cost_piasters;
      }
      const refundPiasters = toPiasters(refundAmount);
      const liabilityPiasters = liabilityReduction === null || liabilityReduction === undefined
        ? returnValue - refundPiasters : toPiasters(liabilityReduction);
      if (refundPiasters < 0 || liabilityPiasters < 0
        || refundPiasters + liabilityPiasters !== returnValue) {
        throw new Error('تسوية مرتجع المورد غير مكتملة: المسترد + تخفيض المستحق لازم يساوي قيمة المرتجع');
      }
      if (liabilityPiasters > purchase.remaining_piasters) {
        throw new Error('تخفيض المستحق أكبر من المتبقي للمورد');
      }
      if (refundPiasters > purchase.paid_piasters) {
        throw new Error('المبلغ المسترد أكبر مما تم دفعه للمورد');
      }
      if (refundPiasters > 0) assertEnum(refundMethod, METHODS, 'وسيلة الدفع');

      const adjustmentId = newId();
      for (const { line, quantity, entry, item } of lines) {
        if (line.item_type === 'device') {
          this.db.prepare(`UPDATE device_stock_entries SET status = 'returned_to_supplier',
            updated_at = datetime('now', 'localtime') WHERE id = ?`).run(entry.id);
          this._stockMovement('supplier_return_out', {
            deviceEntryId: entry.id, delta: -1, reason: String(reason).trim(),
            sourceType: 'supplier_return', sourceId: adjustmentId,
          });
        } else {
          const newQty = item.quantity - quantity;
          const newAvg = newQty > 0
            ? Math.max(0, Math.round((item.quantity * item.avg_cost_piasters
              - quantity * line.unit_cost_piasters) / newQty))
            : 0;
          this.db.prepare(`UPDATE accessory_items SET quantity = ?, avg_cost_piasters = ?,
            updated_at = datetime('now', 'localtime') WHERE id = ?`).run(newQty, newAvg, item.id);
          this._stockMovement('supplier_return_out', {
            accessoryId: item.id, delta: -quantity, reason: String(reason).trim(),
            sourceType: 'supplier_return', sourceId: adjustmentId,
          });
        }
      }
      const newTotal = purchase.total_piasters - returnValue;
      this.db.prepare(`UPDATE purchases SET total_piasters = ?,
        paid_piasters = paid_piasters - ?, remaining_piasters = remaining_piasters - ?,
        status = CASE WHEN ? = 0 THEN 'returned' ELSE 'partially_returned' END
        WHERE id = ?`)
        .run(newTotal, refundPiasters, liabilityPiasters, newTotal, purchaseId);
      if (refundPiasters > 0) {
        this._payment({
          direction: 'in', purpose: 'other', method: refundMethod, amount: refundPiasters,
          supplierId: purchase.supplier_id, purchaseId,
          notes: `استرداد مرتجع مورد: ${String(reason).trim()}`, operationDate: day,
        });
      }
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, purchase_id, supplier_id, amount_piasters, reason, details_json,
         operation_date, entry_date)
        VALUES (?, 'supplier_return', ?, ?, ?, ?, ?, ?, ?)`)
        .run(adjustmentId, purchaseId, purchase.supplier_id, returnValue,
          String(reason).trim(),
          JSON.stringify({ refundPiasters, refundMethod, liabilityPiasters }),
          day, localNow().slice(0, 10));
      audit(this.db, 'supplier_return', 'purchase', purchaseId, {
        adjustmentId, returnValuePiasters: returnValue, refundPiasters,
        liabilityPiasters, reason: String(reason).trim(),
      });
      return {
        id: adjustmentId, adjustmentId, purchaseId,
        returnValuePiasters: returnValue, refundedPiasters: refundPiasters,
        liabilityReducedPiasters: liabilityPiasters,
      };
    });
  }

  listPurchases({ limit = 100 } = {}) {
    return this.db.prepare(`
      SELECT p.*, s.name AS supplier_name FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      ORDER BY p.purchased_at DESC, p.created_at DESC LIMIT ?`)
      .all(Number(limit) || 100);
  }

  getPurchase(purchaseId) {
    const purchase = this.db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
    if (!purchase) throw new Error('عملية الشراء غير موجودة');
    const items = this.db.prepare(`
      SELECT pi.*, d.model, d.imei1, a.name AS accessory_name, e.status AS entry_status
      FROM purchase_items pi
      LEFT JOIN device_stock_entries e ON e.id = pi.device_stock_entry_id
      LEFT JOIN devices d ON d.id = e.device_id
      LEFT JOIN accessory_items a ON a.id = pi.accessory_item_id
      WHERE pi.purchase_id = ?`).all(purchaseId);
    return { id: purchase.id, purchase, items };
  }

  // ---------- الصيانة البسيطة والتقيلة (المرحلة الخامسة) ----------

  createRepairOrder(input = {}) {
    const {
      customerId = null, customerName = null, customerPhone = null,
      deviceDescription, fault, faults = null, otherFaultText = null,
      repairType = 'simple', agreedAmount = 0,
      externalSupplierId = null, externalSupplierName = null,
      receivedAt = null, correctionReason = null, idempotencyKey = null,
    } = input;
    if (!customerId && !(customerName && String(customerName).trim())) {
      throw new Error('اكتب اسم العميل الأول، عشان تعرف الجهاز بتاع مين لما يرجع');
    }
    if (!deviceDescription || !String(deviceDescription).trim()) throw new Error('وصف الجهاز مطلوب');
    const faultsList = normalizeFaults(faults, otherFaultText);
    let faultText = String(fault || '').trim();
    if (faultsList && faultsList.length && !faultText) faultText = faultsList.join('، ');
    if (otherFaultText && faultText.includes('أخرى')) {
      faultText = faultText.replace('أخرى', String(otherFaultText).trim());
    }
    if (!faultText) throw new Error('العطل مطلوب');
    assertEnum(repairType, ['simple', 'heavy'], 'نوع الصيانة');
    const agreedPiasters = toPiasters(agreedAmount);
    return this._idempotent(idempotencyKey, 'create_repair', () => {
      const day = this._assertDateOpen(receivedAt, correctionReason);
      const customer = this._ensureCustomer({ customerId, customerName, customerPhone });
      // الصيانة التقيلة بتروح للمحل الخارجي الثابت على طول، من غير اختيار.
      void externalSupplierId; void externalSupplierName;
      const external = repairType === 'heavy' ? this._fixedRepairShop('external') : null;
      const maxRow = this.db.prepare(
        'SELECT COALESCE(MAX(order_number), 0) AS m FROM repair_orders').get();
      const id = newId();
      const orderNumber = maxRow.m + 1;
      this.db.prepare(`INSERT INTO repair_orders
        (id, order_number, customer_id, customer_name, customer_phone, device_description,
         fault, faults_json, repair_type, external_supplier_id, status, agreed_amount_piasters,
         received_at, operation_date, entry_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'in_repair', ?, ?, ?, ?)`)
        .run(id, orderNumber, customer ? customer.id : null,
          customer ? customer.name : (customerName || null),
          customerPhone || (customer ? customer.phone : null),
          String(deviceDescription).trim(), faultText,
          faultsList && faultsList.length ? JSON.stringify(faultsList) : null,
          repairType,
          external ? external.id : null, agreedPiasters, dateTime(receivedAt),
          day, localNow().slice(0, 10));
      audit(this.db, 'repair_created', 'repair_order', id,
        { orderNumber, repairType, agreedPiasters, faults: faultsList || undefined });
      return { id, repairOrderId: id, orderNumber, status: 'in_repair' };
    }, (id) => this.getRepairOrder(id));
  }

  getRepairOrder(repairOrderId) {
    const order = this.db.prepare('SELECT * FROM repair_orders WHERE id = ?').get(repairOrderId);
    if (!order) throw new Error('طلب الصيانة غير موجود');
    const costs = this.db.prepare(
      'SELECT * FROM repair_direct_costs WHERE repair_order_id = ? ORDER BY incurred_at').all(repairOrderId);
    const payments = this.db.prepare(
      'SELECT * FROM payments WHERE repair_order_id = ? ORDER BY paid_at').all(repairOrderId);
    const paidByCustomer = payments
      .filter((p) => p.direction === 'in' && p.purpose === 'repair_payment')
      .reduce((a, p) => a + p.amount_piasters, 0);
    const directCostTotal = costs.reduce((a, c) => a + c.amount_piasters, 0);
    const directCostRemaining = costs.reduce((a, c) => a + c.remaining_piasters, 0);
    return {
      id: order.id, order, costs, payments,
      paidByCustomerPiasters: paidByCustomer,
      directCostTotalPiasters: directCostTotal,
      directCostRemainingPiasters: directCostRemaining,
      expectedProfitPiasters: (order.final_amount_piasters ?? order.agreed_amount_piasters) - directCostTotal,
      lossWarning: directCostTotal > (order.final_amount_piasters ?? order.agreed_amount_piasters),
    };
  }

  listRepairOrders({ search = '', onlyOpen = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this.db.prepare(`
      SELECT r.*, c.name AS customer_record_name,
        COALESCE((SELECT SUM(amount_piasters) FROM repair_direct_costs
          WHERE repair_order_id = r.id), 0) AS direct_cost_piasters,
        COALESCE((SELECT SUM(remaining_piasters) FROM repair_direct_costs
          WHERE repair_order_id = r.id), 0) AS direct_cost_remaining_piasters,
        COALESCE((SELECT SUM(amount_piasters) FROM payments
          WHERE repair_order_id = r.id AND direction = 'in' AND purpose = 'repair_payment'), 0)
          AS paid_by_customer_piasters
      FROM repair_orders r LEFT JOIN customers c ON c.id = r.customer_id
      WHERE (? = 0 OR r.status NOT IN ('delivered','not_repaired','cancelled'))
        AND (? = '%%' OR r.customer_name LIKE ? OR r.customer_phone LIKE ?
          OR r.device_description LIKE ? OR r.fault LIKE ?
          OR CAST(r.order_number AS TEXT) LIKE ?)
      ORDER BY r.received_at DESC, r.order_number DESC`)
      .all(onlyOpen ? 1 : 0, q, q, q, q, q, q);
  }

  addRepairDirectCost(input = {}) {
    const {
      repairOrderId, description, amount, paid = null, method = 'cash',
      supplierId = null, supplierName = null, kind = null,
      incurredAt = null, correctionReason = null,
      allowNegativeTreasury = false, idempotencyKey = null,
    } = input;
    if (!description || !String(description).trim()) throw new Error('وصف التكلفة مطلوب');
    const amountPiasters = toPiasters(amount);
    if (amountPiasters < 0) throw new Error('التكلفة لا يمكن أن تكون سالبة');
    // التكلفة بتتجمع على حساب المحل الثابت وتتسدد في التسوية الشهرية،
    // فالافتراضي إنها لسه ما اتدفعتش إلا لو اتكتب مدفوع صريح.
    const paidPiasters = paid === null || paid === undefined || paid === ''
      ? 0 : toPiasters(paid);
    if (paidPiasters < 0 || paidPiasters > amountPiasters) {
      throw new Error('المدفوع من التكلفة أكبر من التكلفة نفسها');
    }
    if (paidPiasters > 0) assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'repair_direct_cost', () => {
      const day = this._assertDateOpen(incurredAt, correctionReason);
      const order = this.db.prepare('SELECT * FROM repair_orders WHERE id = ?').get(repairOrderId);
      if (!order) throw new Error('طلب الصيانة غير موجود');
      if (['delivered', 'not_repaired', 'cancelled'].includes(order.status)) {
        throw new Error('طلب الصيانة ده مقفل');
      }
      const costKind = kind || (order.repair_type === 'heavy' ? 'external' : 'part');
      assertEnum(costKind, ['part', 'external'], 'نوع التكلفة');
      // الحساب دايمًا على المحل الثابت حسب نوع التكلفة، من غير اختيار محل.
      void supplierId; void supplierName;
      const supplier = this._fixedRepairShop(costKind === 'external' ? 'external' : 'parts');
      const id = newId();
      this.db.prepare(`INSERT INTO repair_direct_costs
        (id, repair_order_id, supplier_id, description, amount_piasters,
         paid_piasters, remaining_piasters, kind, incurred_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, repairOrderId, supplier ? supplier.id : null,
          String(description).trim(), amountPiasters, paidPiasters,
          amountPiasters - paidPiasters, costKind, dateTime(incurredAt));
      if (paidPiasters > 0) {
        this._payment({
          direction: 'out', purpose: 'repair_cost_payment', method, amount: paidPiasters,
          supplierId: supplier ? supplier.id : null, repairOrderId,
          notes: String(description).trim(), operationDate: day, allowNegativeTreasury,
        });
      }
      const detail = this.getRepairOrder(repairOrderId);
      audit(this.db, 'repair_direct_cost_added', 'repair_order', repairOrderId, {
        costId: id, kind: costKind, amountPiasters, paidPiasters,
        remainingPiasters: amountPiasters - paidPiasters, lossWarning: detail.lossWarning,
      });
      return {
        id, costId: id, repairOrderId, amountPiasters, paidPiasters,
        remainingPiasters: amountPiasters - paidPiasters,
        lossWarning: detail.lossWarning,
        expectedProfitPiasters: detail.expectedProfitPiasters,
      };
    });
  }

  adjustRepairDirectCost({ costId, newAmount, reason, idempotencyKey = null } = {}) {
    if (!reason || !String(reason).trim()) throw new Error('سبب تعديل التكلفة مطلوب');
    const newPiasters = toPiasters(newAmount);
    return this._idempotent(idempotencyKey, 'adjust_repair_cost', () => {
      const cost = this.db.prepare('SELECT * FROM repair_direct_costs WHERE id = ?').get(costId);
      if (!cost) throw new Error('التكلفة غير موجودة');
      if (newPiasters < cost.paid_piasters) {
        throw new Error('التكلفة الجديدة أقل مما تم دفعه فعلًا؛ سجل رد المبلغ أولًا');
      }
      this.db.prepare(`UPDATE repair_direct_costs SET amount_piasters = ?,
        remaining_piasters = ?, adjustment_reason = ? WHERE id = ?`)
        .run(newPiasters, newPiasters - cost.paid_piasters, String(reason).trim(), costId);
      const detail = this.getRepairOrder(cost.repair_order_id);
      audit(this.db, 'repair_direct_cost_adjusted', 'repair_order', cost.repair_order_id, {
        costId, beforePiasters: cost.amount_piasters, afterPiasters: newPiasters,
        reason: String(reason).trim(), lossWarning: detail.lossWarning,
      });
      return {
        id: costId, costId, beforePiasters: cost.amount_piasters,
        afterPiasters: newPiasters, lossWarning: detail.lossWarning,
        expectedProfitPiasters: detail.expectedProfitPiasters,
      };
    });
  }

  /** سداد جزء من تكلفة واحدة جوه معاملة مفتوحة أصلًا (للتسوية الشهرية). */
  _payRepairCostWithin(cost, amountPiasters, method, paidAt, day, allowNegativeTreasury) {
    const paymentId = this._payment({
      direction: 'out', purpose: 'repair_cost_payment', method, amount: amountPiasters,
      supplierId: cost.supplier_id, repairOrderId: cost.repair_order_id,
      notes: cost.description, paidAt, operationDate: day, allowNegativeTreasury,
    });
    const remaining = cost.remaining_piasters - amountPiasters;
    this.db.prepare(`UPDATE repair_direct_costs SET paid_piasters = paid_piasters + ?,
      remaining_piasters = ? WHERE id = ?`).run(amountPiasters, remaining, cost.id);
    audit(this.db, 'repair_cost_paid', 'repair_order', cost.repair_order_id,
      { costId: cost.id, amountPiasters, method, remainingPiasters: remaining });
    return { paymentId, remainingPiasters: remaining };
  }

  payRepairCost({ costId, amount, method = 'cash', paidAt = null,
    correctionReason = null, allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ السداد يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'pay_repair_cost', () => {
      const day = this._assertDateOpen(paidAt, correctionReason);
      const cost = this.db.prepare('SELECT * FROM repair_direct_costs WHERE id = ?').get(costId);
      if (!cost) throw new Error('التكلفة غير موجودة');
      if (amountPiasters > cost.remaining_piasters) {
        throw new Error('مبلغ السداد أكبر من المتبقي للمحل');
      }
      const { paymentId, remainingPiasters } = this._payRepairCostWithin(
        cost, amountPiasters, method, paidAt, day, allowNegativeTreasury);
      return { id: paymentId, costId, amountPiasters, method, remainingPiasters };
    });
  }

  listOpenRepairCosts() {
    return this.db.prepare(`
      SELECT c.*, r.order_number, r.device_description, s.name AS supplier_name
      FROM repair_direct_costs c
      JOIN repair_orders r ON r.id = c.repair_order_id
      LEFT JOIN suppliers s ON s.id = c.supplier_id
      WHERE c.remaining_piasters > 0 ORDER BY c.incurred_at`).all();
  }

  addRepairPayment({ repairOrderId, amount, method = 'cash', paidAt = null,
    correctionReason = null, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ الدفعة يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'repair_payment', () => {
      const day = this._assertDateOpen(paidAt, correctionReason);
      const order = this.db.prepare('SELECT * FROM repair_orders WHERE id = ?').get(repairOrderId);
      if (!order) throw new Error('طلب الصيانة غير موجود');
      if (['delivered', 'not_repaired', 'cancelled'].includes(order.status)) {
        throw new Error('طلب الصيانة ده مقفل؛ سدد الدين من قسم الديون');
      }
      const paymentId = this._payment({
        direction: 'in', purpose: 'repair_payment', method, amount: amountPiasters,
        customerId: order.customer_id, repairOrderId, paidAt, operationDate: day,
        notes: 'دفعة صيانة (عربون أو جزئي قبل التسليم)',
      });
      this.db.prepare(`INSERT INTO repair_payments
        (id, repair_order_id, payment_id, amount_piasters, paid_at)
        VALUES (?, ?, ?, ?, ?)`).run(newId(), repairOrderId, paymentId, amountPiasters, dateTime(paidAt));
      audit(this.db, 'repair_payment_added', 'repair_order', repairOrderId,
        { amountPiasters, method });
      const detail = this.getRepairOrder(repairOrderId);
      return {
        id: paymentId, repairOrderId, amountPiasters, method,
        paidByCustomerPiasters: detail.paidByCustomerPiasters,
      };
    });
  }

  setRepairStatus({ repairOrderId, status, at = null, idempotencyKey = null } = {}) {
    assertEnum(status,
      ['in_repair', 'sent_external', 'returned_external', 'ready'],
      'حالة الصيانة');
    return this._idempotent(idempotencyKey, 'repair_status', () => {
      const order = this.db.prepare('SELECT * FROM repair_orders WHERE id = ?').get(repairOrderId);
      if (!order) throw new Error('طلب الصيانة غير موجود');
      if (['delivered', 'not_repaired', 'cancelled'].includes(order.status)) {
        throw new Error('طلب الصيانة ده مقفل');
      }
      if (status === 'sent_external' && order.repair_type !== 'heavy') {
        throw new Error('التحويل لمحل خارجي للصيانة التقيلة بس');
      }
      const when = dateTime(at);
      this.db.prepare(`UPDATE repair_orders SET status = ?,
        external_sent_at = CASE WHEN ? = 'sent_external' THEN ? ELSE external_sent_at END,
        external_returned_at = CASE WHEN ? = 'returned_external' THEN ? ELSE external_returned_at END,
        updated_at = datetime('now', 'localtime') WHERE id = ?`)
        .run(status, status, when, status, when, repairOrderId);
      audit(this.db, 'repair_status_changed', 'repair_order', repairOrderId,
        { before: order.status, after: status });
      return { id: repairOrderId, repairOrderId, status };
    });
  }

  deliverRepair(input = {}) {
    const {
      repairOrderId, finalAmount = null, payments = {}, creditUsed = 0,
      deliveredAt = null, correctionReason = null, idempotencyKey = null,
      keepDirectCostPayable = true,
    } = input;
    return this._idempotent(idempotencyKey, 'deliver_repair', () => {
      const day = this._assertDateOpen(deliveredAt, correctionReason);
      const detail = this.getRepairOrder(repairOrderId);
      const order = detail.order;
      if (['delivered', 'not_repaired', 'cancelled'].includes(order.status)) {
        throw new Error('طلب الصيانة ده مقفل');
      }
      // v1.8: المستحق للمحل الثابت بيبقى مستحق للتسوية الشهرية افتراضيًا،
      // من غير بوابة تأكيد عند التسليم. keepDirectCostPayable للتوافق بس.
      void keepDirectCostPayable;
      const finalPiasters = finalAmount === null || finalAmount === undefined
        ? order.agreed_amount_piasters : toPiasters(finalAmount);
      const payMap = paymentsMap(payments);
      const collectedNow = sumMap(payMap);
      const creditPiasters = toPiasters(creditUsed);
      const alreadyPaid = detail.paidByCustomerPiasters;
      if (alreadyPaid + collectedNow + creditPiasters > finalPiasters) {
        throw new Error('مجموع دفعات العميل أكبر من مبلغ الصيانة النهائي');
      }
      const remainder = finalPiasters - alreadyPaid - collectedNow - creditPiasters;
      let customer = null;
      if (order.customer_id) customer = { id: order.customer_id };
      else if (remainder > 0 || creditPiasters > 0) {
        customer = this._ensureCustomer({
          customerName: order.customer_name, customerPhone: order.customer_phone,
        });
        if (customer) {
          this.db.prepare('UPDATE repair_orders SET customer_id = ? WHERE id = ?')
            .run(customer.id, repairOrderId);
        }
      }
      if (remainder > 0 && !customer) throw new Error('اسم العميل مطلوب لو فيه باقي دين صيانة');
      for (const method of METHODS) {
        if (payMap[method] > 0) {
          const paymentId = this._payment({
            direction: 'in', purpose: 'repair_payment', method, amount: payMap[method],
            customerId: customer ? customer.id : null, repairOrderId,
            paidAt: deliveredAt, operationDate: day, notes: 'دفعة عند تسليم الصيانة',
          });
          this.db.prepare(`INSERT INTO repair_payments
            (id, repair_order_id, payment_id, amount_piasters, paid_at)
            VALUES (?, ?, ?, ?, ?)`)
            .run(newId(), repairOrderId, paymentId, payMap[method], dateTime(deliveredAt));
        }
      }
      if (creditPiasters > 0) this._consumeCredit(customer.id, creditPiasters, null);
      let debtId = null;
      if (remainder > 0) {
        debtId = newId();
        this.db.prepare(`INSERT INTO debts
          (id, customer_id, source_type, repair_order_id, original_amount_piasters,
           initial_amount_piasters, paid_amount_piasters, remaining_amount_piasters,
           operation_date, entry_date)
          VALUES (?, ?, 'repair', ?, ?, ?, 0, ?, ?, ?)`)
          .run(debtId, customer.id, repairOrderId, remainder, remainder, remainder,
            day, localNow().slice(0, 10));
      }
      const profit = finalPiasters - detail.directCostTotalPiasters;
      this.db.prepare(`UPDATE repair_orders SET status = 'delivered',
        final_amount_piasters = ?, recognized_revenue_piasters = ?,
        recognized_profit_piasters = ?, delivered_at = ?,
        updated_at = datetime('now', 'localtime') WHERE id = ?`)
        .run(finalPiasters, finalPiasters, profit, dateTime(deliveredAt), repairOrderId);
      audit(this.db, 'repair_delivered', 'repair_order', repairOrderId, {
        finalPiasters, directCostPiasters: detail.directCostTotalPiasters,
        profitPiasters: profit, collectedNowPiasters: collectedNow,
        newDebtPiasters: remainder, keepDirectCostPayable: true,
      });
      return {
        id: repairOrderId, repairOrderId, orderNumber: order.order_number,
        revenuePiasters: finalPiasters,
        directCostPiasters: detail.directCostTotalPiasters,
        profitPiasters: profit, collectedNowPiasters: collectedNow,
        newDebtPiasters: remainder, debtId,
        directCostRemainingPiasters: detail.directCostRemainingPiasters,
      };
    }, (id) => this.getRepairOrder(id));
  }

  closeRepairNotRepaired(input = {}) {
    const {
      repairOrderId, reason, refundAmount = 0, refundMethod = 'cash',
      inspectionFee = 0, chargeToCustomer = 0, creditAmount = 0,
      keepDirectCostPayable = true, closedAt = null,
      correctionReason = null, allowNegativeTreasury = false,
      idempotencyKey = null, cancelled = false,
    } = input;
    if (!reason || !String(reason).trim()) throw new Error('سبب إغلاق طلب الصيانة مطلوب');
    return this._idempotent(idempotencyKey, 'close_repair_not_repaired', () => {
      const day = this._assertDateOpen(closedAt, correctionReason);
      const detail = this.getRepairOrder(repairOrderId);
      const order = detail.order;
      if (['delivered', 'not_repaired', 'cancelled'].includes(order.status)) {
        throw new Error('طلب الصيانة ده مقفل');
      }
      // المستحق للمحل الثابت يفضل للتسوية الشهرية افتراضيًا (v1.8).
      void keepDirectCostPayable;
      const refundPiasters = toPiasters(refundAmount);
      const creditPiasters = toPiasters(creditAmount);
      const inspectionPiasters = toPiasters(inspectionFee);
      const chargePiasters = toPiasters(chargeToCustomer);
      const deposits = detail.paidByCustomerPiasters;
      if (refundPiasters + creditPiasters + inspectionPiasters + chargePiasters !== deposits
        && deposits > 0) {
        throw new Error('تسوية العربون غير مكتملة: الرد + الرصيد الدائن + مقابل الكشف + المحمل على العميل لازم يساوي ما دفعه العميل');
      }
      if (deposits === 0 && (refundPiasters + creditPiasters) > 0) {
        throw new Error('العميل ما دفعش حاجة عشان يترد له مبلغ');
      }
      if (refundPiasters > 0) assertEnum(refundMethod, METHODS, 'وسيلة الدفع');
      let customer = null;
      if (order.customer_id) customer = { id: order.customer_id };
      else if (creditPiasters > 0) {
        customer = this._ensureCustomer({
          customerName: order.customer_name, customerPhone: order.customer_phone,
        });
      }
      if (creditPiasters > 0 && !customer) throw new Error('الرصيد الدائن يحتاج عميلًا مسجلًا');
      if (refundPiasters > 0) {
        this._payment({
          direction: 'out', purpose: 'refund', method: refundMethod, amount: refundPiasters,
          customerId: customer ? customer.id : null, repairOrderId,
          notes: `رد عربون صيانة: ${String(reason).trim()}`, operationDate: day,
          allowNegativeTreasury,
        });
      }
      let creditId = null;
      if (creditPiasters > 0) {
        creditId = this._createCredit(customer.id, creditPiasters,
          'تسوية عربون صيانة', 'repair_close', repairOrderId, String(reason).trim());
      }
      const recognizedRevenue = inspectionPiasters + chargePiasters;
      const profit = recognizedRevenue - detail.directCostTotalPiasters;
      this.db.prepare(`UPDATE repair_orders SET status = ?,
        final_amount_piasters = ?, recognized_revenue_piasters = ?,
        recognized_profit_piasters = ?, delivered_at = ?, closed_reason = ?,
        updated_at = datetime('now', 'localtime') WHERE id = ?`)
        .run(cancelled ? 'cancelled' : 'not_repaired', recognizedRevenue,
          recognizedRevenue, profit, dateTime(closedAt), String(reason).trim(), repairOrderId);
      audit(this.db, 'repair_closed_not_repaired', 'repair_order', repairOrderId, {
        reason: String(reason).trim(), depositsPiasters: deposits,
        refundPiasters, creditPiasters, inspectionPiasters, chargePiasters,
        directCostPiasters: detail.directCostTotalPiasters, profitPiasters: profit,
        keepDirectCostPayable: true,
      });
      return {
        id: repairOrderId, repairOrderId, status: cancelled ? 'cancelled' : 'not_repaired',
        revenuePiasters: recognizedRevenue,
        directCostPiasters: detail.directCostTotalPiasters,
        profitPiasters: profit, refundedPiasters: refundPiasters, creditId,
      };
    });
  }

  // ---------- المصروفات والمسحوبات والتقارير والتقفيل (المرحلة السادسة) ----------

  addExpense({ amount, method = 'cash', category = null, description = null,
    expenseAt = null, correctionReason = null,
    allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ المصروف يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'add_expense', () => {
      const day = this._assertDateOpen(expenseAt, correctionReason);
      const paymentId = this._payment({
        direction: 'out', purpose: 'expense', method, amount: amountPiasters,
        notes: description || category || 'مصروف محل', paidAt: expenseAt, operationDate: day,
        allowNegativeTreasury,
      });
      const id = newId();
      this.db.prepare(`INSERT INTO expenses
        (id, category, description, amount_piasters, method, expense_at, payment_id,
         operation_date, entry_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, category || null, description || null, amountPiasters, method,
          dateTime(expenseAt), paymentId, day, localNow().slice(0, 10));
      audit(this.db, 'expense_added', 'expense', id,
        { amountPiasters, method, category: category || null });
      return { id, amountPiasters, method };
    });
  }

  addWithdrawal({ amount, method = 'cash', notes = null, withdrawnAt = null,
    correctionReason = null, allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ المسحوب يجب أن يكون أكبر من صفر');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    return this._idempotent(idempotencyKey, 'add_withdrawal', () => {
      const day = this._assertDateOpen(withdrawnAt, correctionReason);
      const paymentId = this._payment({
        direction: 'out', purpose: 'withdrawal', method, amount: amountPiasters,
        notes: notes || 'مسحوب شخصي', paidAt: withdrawnAt, operationDate: day,
        allowNegativeTreasury,
      });
      const id = newId();
      this.db.prepare(`INSERT INTO owner_withdrawals
        (id, amount_piasters, method, withdrawn_at, notes, payment_id, operation_date, entry_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, amountPiasters, method, dateTime(withdrawnAt), notes || null,
          paymentId, day, localNow().slice(0, 10));
      audit(this.db, 'withdrawal_added', 'owner_withdrawal', id, { amountPiasters, method });
      return { id, amountPiasters, method };
    });
  }

  listExpenses({ from = null, to = null } = {}) {
    return this.db.prepare(`SELECT * FROM expenses
      WHERE (? IS NULL OR date(expense_at) >= ?) AND (? IS NULL OR date(expense_at) <= ?)
      ORDER BY expense_at DESC`).all(from, from, to, to);
  }

  listWithdrawals({ from = null, to = null } = {}) {
    return this.db.prepare(`SELECT * FROM owner_withdrawals
      WHERE (? IS NULL OR date(withdrawn_at) >= ?) AND (? IS NULL OR date(withdrawn_at) <= ?)
      ORDER BY withdrawn_at DESC`).all(from, from, to, to);
  }

  treasuryBalancesAsOf(date = null) {
    const balances = { cash: 0, vodafone: 0, instapay: 0 };
    for (const row of this.db.prepare(
      "SELECT method, COALESCE(SUM(amount_piasters),0) AS total FROM opening_balances WHERE kind = 'treasury' GROUP BY method"
    ).all()) {
      if (row.method in balances) balances[row.method] += row.total;
    }
    const rows = date
      ? this.db.prepare(`SELECT method, direction, COALESCE(SUM(amount_piasters),0) AS total
          FROM treasury_movements WHERE date(occurred_at) <= ? GROUP BY method, direction`).all(dateOnly(date))
      : this.db.prepare(`SELECT method, direction, COALESCE(SUM(amount_piasters),0) AS total
          FROM treasury_movements GROUP BY method, direction`).all();
    for (const row of rows) {
      balances[row.method] += row.direction === 'in' ? row.total : -row.total;
    }
    return balances;
  }

  _sum(sql, params = []) {
    const row = this.db.prepare(sql).get(...params);
    return row && row.total !== null ? row.total : 0;
  }

  report({ from = null, to = null } = {}) {
    const fromDay = from ? dateOnly(from) : '0000-01-01';
    const toDay = to ? dateOnly(to) : '9999-12-31';
    const inRange = (col) => `date(${col}) >= ? AND date(${col}) <= ?`;
    const salesGross = this._sum(
      `SELECT COALESCE(SUM(total_piasters),0) AS total FROM sales WHERE ${inRange('sold_at')}`,
      [fromDay, toDay]);
    const salesReturned = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM returns_adjustments
       WHERE type IN ('cancel_sale','return_full','return_partial','exchange','exchange_reversal')
         AND ${inRange('COALESCE(operation_date, created_at)')}`, [fromDay, toDay]);
    const refundNoReturn = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM returns_adjustments
       WHERE type = 'refund_no_return'
         AND ${inRange('COALESCE(operation_date, created_at)')}`, [fromDay, toDay]);
    const priceCorrections = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM returns_adjustments
       WHERE type = 'price_correction'
         AND ${inRange('COALESCE(operation_date, created_at)')}`, [fromDay, toDay]);
    const salesProfitGross = this._sum(
      `SELECT COALESCE(SUM(si.profit_piasters),0) AS total FROM sale_items si
       JOIN sales s ON s.id = si.sale_id WHERE ${inRange('s.sold_at')}`, [fromDay, toDay]);
    const profitReversed = this._sum(
      `SELECT COALESCE(SUM(profit_reversed_piasters),0) AS total FROM returns_adjustments
       WHERE ${inRange('COALESCE(operation_date, created_at)')}`, [fromDay, toDay]);
    const repairProfit = this._sum(
      `SELECT COALESCE(SUM(recognized_profit_piasters),0) AS total FROM repair_orders
       WHERE delivered_at IS NOT NULL AND ${inRange('delivered_at')}`, [fromDay, toDay]);
    const repairRevenue = this._sum(
      `SELECT COALESCE(SUM(recognized_revenue_piasters),0) AS total FROM repair_orders
       WHERE delivered_at IS NOT NULL AND ${inRange('delivered_at')}`, [fromDay, toDay]);
    const expenses = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM expenses WHERE ${inRange('expense_at')}`,
      [fromDay, toDay]);
    const withdrawals = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM owner_withdrawals WHERE ${inRange('withdrawn_at')}`,
      [fromDay, toDay]);
    const collectionsByMethod = { cash: 0, vodafone: 0, instapay: 0 };
    for (const row of this.db.prepare(`
      SELECT method, COALESCE(SUM(amount_piasters),0) AS total FROM treasury_movements
      WHERE direction = 'in' AND ${inRange('occurred_at')} GROUP BY method`).all(fromDay, toDay)) {
      collectionsByMethod[row.method] = row.total;
    }
    const paymentsOutByMethod = { cash: 0, vodafone: 0, instapay: 0 };
    for (const row of this.db.prepare(`
      SELECT method, COALESCE(SUM(amount_piasters),0) AS total FROM treasury_movements
      WHERE direction = 'out' AND ${inRange('occurred_at')} GROUP BY method`).all(fromDay, toDay)) {
      paymentsOutByMethod[row.method] = row.total;
    }
    const salesByMethod = { cash: 0, vodafone: 0, instapay: 0 };
    for (const row of this.db.prepare(`
      SELECT method, COALESCE(SUM(amount_piasters),0) AS total FROM payments
      WHERE direction = 'in' AND purpose = 'sale_collection' AND ${inRange('paid_at')}
      GROUP BY method`).all(fromDay, toDay)) {
      salesByMethod[row.method] = row.total;
    }
    const newDebts = this._sum(
      `SELECT COALESCE(SUM(COALESCE(initial_amount_piasters, original_amount_piasters)),0) AS total
       FROM debts WHERE ${inRange('COALESCE(operation_date, created_at)')}`, [fromDay, toDay]);
    const oldDebtCollections = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM payments
       WHERE direction = 'in' AND purpose = 'debt_payment' AND ${inRange('paid_at')}`,
      [fromDay, toDay]);
    const purchasesTotal = this._sum(
      `SELECT COALESCE(SUM(total_piasters),0) AS total FROM purchases WHERE ${inRange('purchased_at')}`,
      [fromDay, toDay]);
    const purchasesPaid = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM payments
       WHERE direction = 'out' AND purpose = 'purchase_payment' AND ${inRange('paid_at')}`,
      [fromDay, toDay]);
    const supplierPayments = this._sum(
      `SELECT COALESCE(SUM(amount_piasters),0) AS total FROM payments
       WHERE direction = 'out' AND purpose IN ('supplier_payment','repair_cost_payment')
         AND ${inRange('paid_at')}`, [fromDay, toDay]);
    const remainingDebts = this._sum(
      `SELECT COALESCE(SUM(remaining_amount_piasters),0) AS total FROM debts WHERE status = 'open'`);
    const supplierDues = this._sum(
      `SELECT COALESCE(SUM(remaining_piasters),0) AS total FROM purchases`)
      + this._sum(`SELECT COALESCE(SUM(remaining_piasters),0) AS total FROM repair_direct_costs`);
    const stockValue = this._sum(
      `SELECT COALESCE(SUM(purchase_cost_piasters),0) AS total FROM device_stock_entries WHERE status = 'in_stock'`)
      + this._sum(`SELECT COALESCE(SUM(quantity * avg_cost_piasters),0) AS total FROM accessory_items`);
    // أكثر الموديلات مبيعًا بعد خصم المرتجعات والإلغاءات:
    // الجهاز اللي رجع ما يتحسبش بيعة، والجزئي يتحسب بالصافي بس.
    const topModels = this.db.prepare(`
      SELECT d.model,
        SUM(si.quantity - si.returned_quantity) AS sold_count,
        COALESCE(SUM((si.quantity - si.returned_quantity)
          * COALESCE((SELECT ra.new_unit_price_piasters FROM returns_adjustments ra
              WHERE ra.type = 'price_correction' AND ra.sale_item_id = si.id
              ORDER BY ra.rowid DESC LIMIT 1), si.unit_price_piasters)),0) AS sales_piasters,
        COALESCE(SUM((si.quantity - si.returned_quantity)
          * (COALESCE((SELECT ra.new_unit_price_piasters FROM returns_adjustments ra
              WHERE ra.type = 'price_correction' AND ra.sale_item_id = si.id
              ORDER BY ra.rowid DESC LIMIT 1), si.unit_price_piasters)
            - si.unit_cost_frozen_piasters)),0) AS profit_piasters
      FROM sale_items si
      JOIN sales s ON s.id = si.sale_id
      JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
      JOIN devices d ON d.id = e.device_id
      WHERE si.item_type = 'device' AND s.status != 'cancelled'
        AND si.quantity > si.returned_quantity AND ${inRange('s.sold_at')}
      GROUP BY d.model HAVING sold_count > 0
      ORDER BY sold_count DESC, sales_piasters DESC LIMIT 10`)
      .all(fromDay, toDay);
    const longStaying = this.db.prepare(`
      SELECT e.id AS entry_id, d.model, d.imei1, e.acquired_at,
        CAST(julianday('now', 'localtime') - julianday(e.acquired_at) AS INTEGER) AS days_in_stock,
        e.purchase_cost_piasters, e.sale_price_piasters, e.tax_status
      FROM device_stock_entries e JOIN devices d ON d.id = e.device_id
      WHERE e.status = 'in_stock' ORDER BY e.acquired_at ASC LIMIT 20`).all();
    const salesProfit = salesProfitGross - profitReversed;
    return {
      from: fromDay, to: toDay,
      salesGrossPiasters: salesGross,
      salesReturnedPiasters: salesReturned,
      refundNoReturnPiasters: refundNoReturn,
      salesNetPiasters: salesGross - salesReturned - refundNoReturn + priceCorrections,
      priceCorrectionsPiasters: priceCorrections,
      salesProfitPiasters: salesProfit,
      repairRevenuePiasters: repairRevenue,
      repairProfitPiasters: repairProfit,
      expensesPiasters: expenses,
      withdrawalsPiasters: withdrawals,
      netProfitPiasters: salesProfit + repairProfit - expenses,
      collectionsByMethod,
      collectionsTotalPiasters: sumMap(collectionsByMethod),
      paymentsOutByMethod,
      paymentsOutTotalPiasters: sumMap(paymentsOutByMethod),
      salesByMethod,
      newDebtsPiasters: newDebts,
      oldDebtCollectionsPiasters: oldDebtCollections,
      purchasesTotalPiasters: purchasesTotal,
      purchasesPaidPiasters: purchasesPaid,
      supplierPaymentsPiasters: supplierPayments,
      remainingDebtsPiasters: remainingDebts,
      supplierDuesPiasters: supplierDues,
      repairSettlementDuePiasters: this._sum(
        `SELECT COALESCE(SUM(remaining_piasters),0) AS total FROM repair_direct_costs`),
      stockValuePiasters: stockValue,
      topModels, longStaying,
      treasuryBalances: this.treasuryBalancesAsOf(toDay === '9999-12-31' ? null : toDay),
    };
  }

  closeDay({ businessDate, counted = {}, varianceReason = null, notes = null,
    idempotencyKey = null } = {}) {
    const day = dateOnly(businessDate);
    return this._idempotent(idempotencyKey, 'close_day', () => {
      const existing = this.db.prepare(
        'SELECT * FROM day_closings WHERE business_date = ?').get(day);
      if (existing && !existing.reopened_at) throw new Error('اليوم ده مقفل بالفعل');
      const totals = this.report({ from: day, to: day });
      const book = this.treasuryBalancesAsOf(day);
      const countedMap = {
        cash: counted.cash === undefined ? book.cash : toPiasters(counted.cash),
        vodafone: counted.vodafone === undefined ? book.vodafone : toPiasters(counted.vodafone),
        instapay: counted.instapay === undefined ? book.instapay : toPiasters(counted.instapay),
      };
      const variance = {
        cash: countedMap.cash - book.cash,
        vodafone: countedMap.vodafone - book.vodafone,
        instapay: countedMap.instapay - book.instapay,
      };
      const hasVariance = METHODS.some((m) => variance[m] !== 0);
      if (hasVariance && !varianceReason) {
        throw new Error('فيه فرق بين الرصيد الحسابي والفعلي؛ اكتب سبب التسوية');
      }
      const closingId = existing ? existing.id : newId();
      if (existing) {
        this.db.prepare(`UPDATE day_closings SET totals_json = ?, counted_json = ?,
          variance_json = ?, closed_at = datetime('now', 'localtime'), reopened_at = NULL, notes = ?
          WHERE id = ?`)
          .run(JSON.stringify(totals), JSON.stringify(countedMap),
            JSON.stringify(variance), notes || null, closingId);
      } else {
        this.db.prepare(`INSERT INTO day_closings
          (id, business_date, totals_json, counted_json, variance_json, notes)
          VALUES (?, ?, ?, ?, ?, ?)`)
          .run(closingId, day, JSON.stringify(totals), JSON.stringify(countedMap),
            JSON.stringify(variance), notes || null);
      }
      if (hasVariance) {
        for (const method of METHODS) {
          if (variance[method] === 0) continue;
          this.db.prepare(`INSERT INTO treasury_movements
            (id, method, direction, amount_piasters, purpose, source_type, source_id, occurred_at, notes)
            VALUES (?, ?, ?, ?, 'treasury_variance', 'day_closing', ?, ?, ?)`)
            .run(newId(), method, variance[method] > 0 ? 'in' : 'out',
              Math.abs(variance[method]), closingId, `${day} 23:59:00`,
              String(varianceReason).trim());
        }
        this.db.prepare(`INSERT INTO returns_adjustments
          (id, type, amount_piasters, reason, details_json, operation_date, entry_date)
          VALUES (?, 'treasury_variance', ?, ?, ?, ?, ?)`)
          .run(newId(), METHODS.reduce((a, m) => a + variance[m], 0),
            String(varianceReason).trim(),
            JSON.stringify({ businessDate: day, book, counted: countedMap, variance }),
            day, localNow().slice(0, 10));
      }
      audit(this.db, 'day_closed', 'day_closing', closingId,
        { businessDate: day, book, counted: countedMap, variance });
      return {
        id: closingId, businessDate: day, totals,
        bookBalances: book, countedBalances: countedMap, variance,
        endBalances: this.treasuryBalancesAsOf(day),
      };
    });
  }

  reopenDay({ businessDate, reason, idempotencyKey = null } = {}) {
    if (!reason || !String(reason).trim()) throw new Error('سبب إعادة فتح اليوم مطلوب');
    const day = dateOnly(businessDate);
    return this._idempotent(idempotencyKey, 'reopen_day', () => {
      const closing = this.db.prepare(
        'SELECT * FROM day_closings WHERE business_date = ?').get(day);
      if (!closing) throw new Error('اليوم ده مش مقفل');
      this.db.prepare(
        "UPDATE day_closings SET reopened_at = datetime('now', 'localtime') WHERE id = ?").run(closing.id);
      audit(this.db, 'day_reopened', 'day_closing', closing.id,
        { businessDate: day, reason: String(reason).trim() });
      return { id: closing.id, businessDate: day, reopened: true };
    });
  }

  listDayClosings() {
    return this.db.prepare('SELECT * FROM day_closings ORDER BY business_date DESC').all()
      .map((row) => ({
        ...row,
        totals: JSON.parse(row.totals_json || '{}'),
        counted: JSON.parse(row.counted_json || '{}'),
        variance: JSON.parse(row.variance_json || '{}'),
      }));
  }

  dashboard() {
    const today = localNow().slice(0, 10);
    const rep = this.report({ from: today, to: today });
    const repairsInShop = this._sum(`SELECT COUNT(*) AS total FROM repair_orders
      WHERE status IN ('in_repair','sent_external','returned_external','ready')`);
    const repairsExternal = this._sum(`SELECT COUNT(*) AS total FROM repair_orders
      WHERE status = 'sent_external'`);
    const repairsReady = this._sum(`SELECT COUNT(*) AS total FROM repair_orders
      WHERE status = 'ready'`);
    const repairsOverdue = this._sum(`SELECT COUNT(*) AS total FROM repair_orders
      WHERE status IN ('in_repair','sent_external','returned_external')
        AND julianday('now', 'localtime') - julianday(received_at) >= 3`);
    const settlementByRole = { parts: 0, external: 0 };
    for (const row of this.db.prepare(`
      SELECT COALESCE(s.fixed_role, CASE c.kind WHEN 'external' THEN 'external'
        ELSE 'parts' END) AS role,
        COALESCE(SUM(c.remaining_piasters), 0) AS total
      FROM repair_direct_costs c LEFT JOIN suppliers s ON s.id = c.supplier_id
      GROUP BY role`).all()) {
      if (row.role in settlementByRole) settlementByRole[row.role] = row.total;
    }
    const debtsCount = this._sum(`SELECT COUNT(*) AS total FROM debts WHERE status = 'open'`);
    const lowStockCount = this._sum(`SELECT COUNT(*) AS total FROM accessory_items
      WHERE quantity <= low_stock_threshold`);
    const longStayingCount = this._sum(`SELECT COUNT(*) AS total FROM device_stock_entries
      WHERE status = 'in_stock'
        AND julianday('now', 'localtime') - julianday(acquired_at) >= 30`);
    const heldSalesCount = this._sum('SELECT COUNT(*) AS total FROM held_sales');
    const lastBackup = this.db.prepare(
      "SELECT created_at FROM backup_records WHERE status = 'ok' ORDER BY created_at DESC LIMIT 1"
    ).get();
    const lastBackupAt = lastBackup ? lastBackup.created_at : null;
    const backupAgeDays = lastBackupAt
      ? Math.floor((Date.now() - new Date(lastBackupAt.replace(' ', 'T')).getTime()) / 86400000)
      : null;
    return {
      today,
      salesTodayPiasters: rep.salesNetPiasters,
      salesProfitTodayPiasters: rep.salesProfitPiasters,
      collectionsTodayPiasters: rep.collectionsTotalPiasters,
      repairProfitTodayPiasters: rep.repairProfitPiasters,
      repairsInShop, repairsExternal, repairsReady, repairsOverdue,
      repairSettlementDuePiasters: settlementByRole.parts + settlementByRole.external,
      partsShopDuePiasters: settlementByRole.parts,
      externalShopDuePiasters: settlementByRole.external,
      fixedRepairShopNames: this.fixedRepairShopNames(),
      totalCustomerDebtsPiasters: rep.remainingDebtsPiasters,
      supplierDuesPiasters: rep.supplierDuesPiasters,
      stockValuePiasters: rep.stockValuePiasters,
      debtsCount, lowStockCount, longStayingCount, heldSalesCount,
      treasuryBalances: this.treasuryBalancesAsOf(null),
      lastBackupAt,
      backupReminder: !lastBackupAt || backupAgeDays > 7,
    };
  }

  auditLog({ search = '', limit = 200 } = {}) {
    const q = `%${String(search || '').trim()}%`;
    return this.db.prepare(`
      SELECT * FROM audit_log
      WHERE (? = '%%' OR action LIKE ? OR entity_type LIKE ? OR entity_id LIKE ?
        OR details_json LIKE ?)
      ORDER BY created_at DESC, rowid DESC LIMIT ?`)
      .all(q, q, q, q, q, Number(limit) || 200)
      .map((row) => ({
        ...row,
        details: row.details_json ? JSON.parse(row.details_json) : null,
      }));
  }

  deviceHistory(imei) {
    const device = this.db.prepare(
      'SELECT * FROM devices WHERE imei1 = ? OR imei2 = ?').get(String(imei).trim(), String(imei).trim());
    if (!device) throw new Error('الجهاز غير موجود برقم IMEI ده');
    const entries = this.db.prepare(`
      SELECT e.*, s.name AS supplier_name FROM device_stock_entries e
      LEFT JOIN suppliers s ON s.id = e.supplier_id
      WHERE e.device_id = ? ORDER BY e.acquired_at`).all(device.id);
    const sales = this.db.prepare(`
      SELECT s.*, c.name AS customer_name, si.unit_price_piasters, si.unit_cost_frozen_piasters,
        si.returned_quantity,
        COALESCE((SELECT ra.new_unit_price_piasters FROM returns_adjustments ra
          WHERE ra.type = 'price_correction' AND ra.sale_item_id = si.id
          ORDER BY ra.rowid DESC LIMIT 1), si.unit_price_piasters)
          AS effective_unit_price_piasters
      FROM sale_items si JOIN sales s ON s.id = si.sale_id
      LEFT JOIN customers c ON c.id = s.customer_id
      JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
      WHERE e.device_id = ? ORDER BY s.sold_at`).all(device.id);
    const movements = this.db.prepare(`
      SELECT m.* FROM stock_movements m
      JOIN device_stock_entries e ON e.id = m.device_stock_entry_id
      WHERE e.device_id = ? ORDER BY m.created_at`).all(device.id);
    const returns = this.db.prepare(`
      SELECT r.* FROM returns_adjustments r
      WHERE r.sale_id IN (SELECT si.sale_id FROM sale_items si
        JOIN device_stock_entries e ON e.id = si.device_stock_entry_id
        WHERE e.device_id = ?)
      ORDER BY r.created_at`).all(device.id);
    return { device, entries, sales, movements, returns };
  }


  // ---------- v1.8: تذكير دين / بيعة معلّقة / موديلات أخيرة / سعر عطل ----------

  /** علامة «اتبعت النهارده» على دين: تسجيل وقت بس، البرنامج ما بيبعتش حاجة. */
  markDebtReminder({ debtId, idempotencyKey = null } = {}) {
    return this._idempotent(idempotencyKey, 'debt_reminder', () => {
      const debt = this.db.prepare('SELECT * FROM debts WHERE id = ?').get(debtId);
      if (!debt) throw new Error('الدين غير موجود');
      const at = localNow();
      this.db.prepare('UPDATE debts SET last_reminder_at = ? WHERE id = ?').run(at, debtId);
      audit(this.db, 'debt_reminder_marked', 'debt', debtId, { at });
      return { id: debtId, debtId, lastReminderAt: at };
    });
  }

  /**
   * بيعة معلّقة «علّق البيعة»: مسودة واجهة (أصناف ودفع وعميل) بتتخزن
   * عشان ترجع تكملها. ما بتمسش مخزن ولا خزنة ولا ربح ولا دين إطلاقًا،
   * والتسجيل الحقيقي بيعدي على createSale بكل تحققاته.
   */
  holdSale({ label = null, payload = null, idempotencyKey = null } = {}) {
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.lines)
      || payload.lines.length === 0) {
      throw new Error('مفيش بيعة تتعّلق، اختار حاجة الأول');
    }
    const totalPiasters = Math.round((Number(payload.total) || 0) * 100);
    return this._idempotent(idempotencyKey, 'hold_sale', () => {
      const id = newId();
      const text = label && String(label).trim()
        ? String(label).trim()
        : payload.lines.map((l) => l.name).filter(Boolean).slice(0, 3).join('، ');
      this.db.prepare(`INSERT INTO held_sales (id, label, payload_json, total_piasters, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?)`)
        .run(id, text || 'بيعة معلّقة', JSON.stringify(payload), totalPiasters, localNow(), localNow());
      audit(this.db, 'sale_held', 'held_sale', id, { label: text, totalPiasters });
      return { id, heldSaleId: id, label: text, totalPiasters };
    });
  }

  listHeldSales() {
    return this.db.prepare(
      'SELECT * FROM held_sales ORDER BY created_at, rowid').all()
      .map((row) => ({
        id: row.id, label: row.label, totalPiasters: row.total_piasters,
        createdAt: row.created_at,
        payload: JSON.parse(row.payload_json),
      }));
  }

  deleteHeldSale({ heldSaleId, idempotencyKey = null } = {}) {
    return this._idempotent(idempotencyKey, 'delete_held_sale', () => {
      const row = this.db.prepare('SELECT id FROM held_sales WHERE id = ?').get(heldSaleId);
      if (!row) throw new Error('البيعة المعلّقة مش موجودة');
      this.db.prepare('DELETE FROM held_sales WHERE id = ?').run(heldSaleId);
      audit(this.db, 'sale_held_deleted', 'held_sale', heldSaleId, {});
      return { id: heldSaleId, heldSaleId, deleted: true };
    });
  }

  /** آخر موديلات اتعامل معاها المحل (شراء أو صيانة) لاختيارات جاهزة بالدوس. */
  recentModels(limit = 6) {
    const rows = this.db.prepare(`
      SELECT model, MAX(at) AS last_at FROM (
        SELECT d.model AS model, e.acquired_at AS at
        FROM device_stock_entries e JOIN devices d ON d.id = e.device_id
        UNION ALL
        SELECT device_description AS model, received_at AS at FROM repair_orders
      ) WHERE model IS NOT NULL AND TRIM(model) <> ''
      GROUP BY model ORDER BY last_at DESC LIMIT ?`)
      .all(Math.max(1, Math.min(20, Number(limit) || 6)));
    return rows.map((r) => r.model);
  }

  /**
   * آخر سعر متفق عليه لعطل واحد على نفس الموديل (أو أي موديل لو مفيش).
   * بيتحسب من طلبات العطل الواحد بس: طلب العطلين إجماليه مش سعر عطل
   * واحد، فلو اتحسب لعطل واحد السعر المقترح هيتضخم. قراءة بس.
   */
  repairPriceHint({ fault = '', device = '' } = {}) {
    const faultText = String(fault || '').trim();
    const deviceText = String(device || '').trim();
    if (!faultText || faultText === 'أخرى') return { agreedPiasters: null, times: 0 };
    const rows = this.db.prepare(`
      SELECT fault, faults_json, device_description, agreed_amount_piasters, received_at
      FROM repair_orders
      WHERE agreed_amount_piasters > 0
      ORDER BY received_at DESC, order_number DESC`).all();
    let exact = null;
    let anyModel = null;
    let times = 0;
    for (const row of rows) {
      const list = repairFaultsList(row);
      if (list.length !== 1 || list[0] !== faultText) continue;
      times += 1;
      if (!exact && deviceText && row.device_description === deviceText) exact = row;
      if (!anyModel) anyModel = row;
    }
    const hit = exact || anyModel;
    if (!hit) return { agreedPiasters: null, times: 0 };
    return {
      agreedPiasters: hit.agreed_amount_piasters,
      exactModel: !!exact, times, lastAt: hit.received_at,
    };
  }

  /**
   * v1.9: عطلين مع بعض — السعر المقترح مجموع آخر سعر لكل عطل على نفس
   * الموديل. عطل مالوش سعر سابق (زي «أخرى» بنصها) بيبقى بره المجموع
   * وبيتقال صراحة في missing عشان صاحب المحل يزوّده بنفسه.
   */
  repairPriceHints({ faults = [], device = '' } = {}) {
    const list = [...new Set((Array.isArray(faults) ? faults : [])
      .map((f) => String(f || '').trim()).filter(Boolean))];
    const parts = list.map((fault) => ({
      fault, ...this.repairPriceHint({ fault, device }),
    }));
    const known = parts.filter((part) => part.agreedPiasters);
    return {
      parts,
      totalPiasters: known.length
        ? known.reduce((a, part) => a + part.agreedPiasters, 0) : null,
      missing: parts.filter((part) => !part.agreedPiasters).map((part) => part.fault),
      exactModel: known.length > 0 && known.every((part) => part.exactModel),
    };
  }

  /**
   * صيانة سريعة بسيطة والعميل واقف: استلام + تكلفة قطعة (اختيارية على
   * حساب محل قطع الغيار) + تسليم وتحصيل كامل، كله في معاملة واحدة.
   * لو أي خطوة فشلت ما بيتسجلش حاجة. الربح بيتعرف عند التسليم زي العادي.
   */
  quickRepair(input = {}) {
    const {
      customerName = null, customerPhone = null, deviceDescription, fault,
      faults = null, otherFaultText = null,
      agreedAmount, costAmount = 0, costDescription = null,
      method = 'cash', receivedAt = null, correctionReason = null,
      idempotencyKey = null,
    } = input;
    if (!(customerName && String(customerName).trim())) {
      throw new Error('اكتب اسم العميل الأول، عشان تعرف الجهاز بتاع مين');
    }
    if (!deviceDescription || !String(deviceDescription).trim()) throw new Error('وصف الجهاز مطلوب');
    const faultsList = normalizeFaults(faults, otherFaultText);
    let faultText = String(fault || '').trim();
    if (faultsList && faultsList.length && !faultText) faultText = faultsList.join('، ');
    if (otherFaultText && faultText.includes('أخرى')) {
      faultText = faultText.replace('أخرى', String(otherFaultText).trim());
    }
    if (!faultText) throw new Error('العطل مطلوب');
    assertEnum(method, METHODS, 'وسيلة الدفع');
    const agreedPiasters = toPiasters(agreedAmount);
    if (agreedPiasters <= 0) throw new Error('المتفق عليه لازم يكون أكبر من صفر');
    const costPiasters = toPiasters(costAmount);
    if (costPiasters < 0) throw new Error('التكلفة لا يمكن أن تكون سالبة');
    return this._idempotent(idempotencyKey, 'quick_repair', () => {
      const day = this._assertDateOpen(receivedAt, correctionReason);
      const customer = this._ensureCustomer({ customerName, customerPhone });
      const maxRow = this.db.prepare(
        'SELECT COALESCE(MAX(order_number), 0) AS m FROM repair_orders').get();
      const id = newId();
      const orderNumber = maxRow.m + 1;
      this.db.prepare(`INSERT INTO repair_orders
        (id, order_number, customer_id, customer_name, customer_phone, device_description,
         fault, faults_json, repair_type, status, agreed_amount_piasters, final_amount_piasters,
         recognized_revenue_piasters, recognized_profit_piasters,
         received_at, delivered_at, operation_date, entry_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'simple', 'delivered', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, orderNumber, customer ? customer.id : null,
          customer ? customer.name : String(customerName).trim(),
          customerPhone || (customer ? customer.phone : null),
          String(deviceDescription).trim(), faultText,
          faultsList && faultsList.length ? JSON.stringify(faultsList) : null,
          agreedPiasters, agreedPiasters, agreedPiasters,
          agreedPiasters - costPiasters, dateTime(receivedAt), dateTime(receivedAt),
          day, localNow().slice(0, 10));
      audit(this.db, 'repair_created', 'repair_order', id,
        { orderNumber, repairType: 'simple', agreedPiasters, quick: true });
      if (costPiasters > 0) {
        const shop = this._fixedRepairShop('parts');
        const costId = newId();
        this.db.prepare(`INSERT INTO repair_direct_costs
          (id, repair_order_id, supplier_id, description, amount_piasters,
           paid_piasters, remaining_piasters, kind, incurred_at)
          VALUES (?, ?, ?, ?, ?, 0, ?, 'part', ?)`)
          .run(costId, id, shop.id,
            String(costDescription || faultText).trim(), costPiasters, costPiasters,
            dateTime(receivedAt));
        audit(this.db, 'repair_direct_cost_added', 'repair_order', id, {
          costId, kind: 'part', amountPiasters: costPiasters, paidPiasters: 0,
          remainingPiasters: costPiasters,
          lossWarning: costPiasters > agreedPiasters,
        });
      }
      const paymentId = this._payment({
        direction: 'in', purpose: 'repair_payment', method, amount: agreedPiasters,
        customerId: customer ? customer.id : null, repairOrderId: id,
        paidAt: receivedAt, operationDate: day, notes: 'صيانة سريعة والعميل واقف',
      });
      this.db.prepare(`INSERT INTO repair_payments
        (id, repair_order_id, payment_id, amount_piasters, paid_at)
        VALUES (?, ?, ?, ?, ?)`)
        .run(newId(), id, paymentId, agreedPiasters, dateTime(receivedAt));
      audit(this.db, 'repair_delivered', 'repair_order', id, {
        finalPiasters: agreedPiasters, directCostPiasters: costPiasters,
        profitPiasters: agreedPiasters - costPiasters,
        collectedNowPiasters: agreedPiasters, newDebtPiasters: 0,
        keepDirectCostPayable: true, quick: true,
      });
      return {
        id, repairOrderId: id, orderNumber, status: 'delivered',
        revenuePiasters: agreedPiasters, directCostPiasters: costPiasters,
        profitPiasters: agreedPiasters - costPiasters,
        collectedNowPiasters: agreedPiasters, newDebtPiasters: 0,
        directCostRemainingPiasters: costPiasters,
      };
    }, (id) => this.getRepairOrder(id));
  }

  // ---------- الإعدادات والأرصدة الافتتاحية ----------

  getSettings() {
    const rows = this.db.prepare('SELECT key, value FROM settings').all();
    const out = { shop_name: 'H store', first_screen: 'home' };
    for (const row of rows) out[row.key] = row.value;
    const names = this.fixedRepairShopNames();
    out.parts_shop_name = names.parts;
    out.external_shop_name = names.external;
    return out;
  }

  updateSettings({ shopName = null, firstScreen = null,
    partsShopName = null, externalShopName = null, idempotencyKey = null } = {}) {
    return this._idempotent(idempotencyKey, 'update_settings', () => {
      const upsert = this.db.prepare(`INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')`);
      if (shopName !== null && String(shopName).trim()) upsert.run('shop_name', String(shopName).trim());
      if (firstScreen !== null && String(firstScreen).trim()) upsert.run('first_screen', String(firstScreen).trim());
      // أسماء محلي الصيانة الثابتين بتتعدل على حساب المحل نفسه.
      for (const [role, name] of [['parts', partsShopName], ['external', externalShopName]]) {
        if (name !== null && String(name).trim()) {
          const shop = this._fixedRepairShop(role);
          this.db.prepare(
            "UPDATE suppliers SET name = ?, updated_at = datetime('now', 'localtime') WHERE id = ?")
            .run(String(name).trim(), shop.id);
        }
      }
      audit(this.db, 'settings_updated', 'settings', null,
        { shopName, firstScreen, partsShopName, externalShopName });
      return { id: 'settings', settings: this.getSettings() };
    });
  }

  setOpeningTreasury({ method, amount, reason = 'رصيد افتتاحي من الدفتر', idempotencyKey = null } = {}) {
    assertEnum(method, METHODS, 'وسيلة الدفع');
    const amountPiasters = toPiasters(amount);
    return this._idempotent(idempotencyKey, 'opening_treasury', () => {
      const existing = this._sum(`SELECT COALESCE(SUM(amount_piasters),0) AS total
        FROM opening_balances WHERE kind = 'treasury' AND method = ?`, [method]);
      const delta = amountPiasters - existing;
      if (delta !== 0) {
        this.db.prepare(`INSERT INTO opening_balances (id, kind, method, amount_piasters, note)
          VALUES (?, 'treasury', ?, ?, ?)`)
          .run(newId(), method, Math.max(0, delta), reason);
        if (delta < 0) {
          // تخفيض رصيد افتتاحي سابق يكون حركة خزنة موثقة، لا تعديل صامت.
          this.db.prepare(`INSERT INTO treasury_movements
            (id, method, direction, amount_piasters, purpose, source_type, occurred_at, notes)
            VALUES (?, ?, 'out', ?, 'opening_adjustment', 'opening', ?, ?)`)
            .run(newId(), method, Math.abs(delta), localNow(), reason);
        }
      }
      audit(this.db, 'opening_treasury_set', 'treasury', method,
        { beforePiasters: existing, afterPiasters: amountPiasters, reason });
      return { id: method, method, amountPiasters, balances: this.treasuryBalancesAsOf(null) };
    });
  }

  createOpeningSupplierDue({ supplierId = null, supplierName = null, supplierPhone = null,
    amount, reason = 'مستحق مورد افتتاحي من الدفتر', idempotencyKey = null } = {}) {
    const amountPiasters = toPiasters(amount);
    if (amountPiasters <= 0) throw new Error('المبلغ يجب أن يكون أكبر من صفر');
    return this._idempotent(idempotencyKey, 'opening_supplier_due', () => {
      const supplier = this._ensureSupplier({ supplierId, supplierName, supplierPhone, supplierType: 'goods' });
      if (!supplier) throw new Error('اسم المورد مطلوب');
      const purchaseId = newId();
      this.db.prepare(`INSERT INTO purchases
        (id, supplier_id, total_piasters, paid_piasters, remaining_piasters,
         operation_date, entry_date)
        VALUES (?, ?, ?, 0, ?, ?, ?)`)
        .run(purchaseId, supplier.id, amountPiasters, amountPiasters,
          localNow().slice(0, 10), localNow().slice(0, 10));
      this.db.prepare(`INSERT INTO opening_balances (id, kind, amount_piasters, reference_id, note)
        VALUES (?, 'supplier_due', ?, ?, ?)`)
        .run(newId(), amountPiasters, purchaseId, reason);
      this.db.prepare(`INSERT INTO returns_adjustments
        (id, type, purchase_id, supplier_id, amount_piasters, reason, operation_date, entry_date)
        VALUES (?, 'opening_balance', ?, ?, ?, ?, ?, ?)`)
        .run(newId(), purchaseId, supplier.id, amountPiasters, reason,
          localNow().slice(0, 10), localNow().slice(0, 10));
      audit(this.db, 'opening_supplier_due_created', 'purchase', purchaseId,
        { supplierId: supplier.id, amountPiasters, reason });
      return { id: purchaseId, purchaseId, supplierId: supplier.id, amountPiasters };
    });
  }
}

module.exports = { ShopService, localNow, dateOnly };
