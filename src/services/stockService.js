'use strict';

const { newId, transaction, runIdempotent, audit } = require('../db/database');
const {
  poundsToPiasters, assertBatteryPercent, assertEnum, assertPositiveInteger,
  PAYMENT_METHODS, TAX_STATUSES, SUPPLIER_TYPES,
} = require('../db/validate');
const { assertTreasuryCanPay } = require('./guards');
const { localDateStr, localDateTimeStr } = require('./localTime');

/**
 * المرحلة الثانية: المخزن والشراء والموردون.
 * كل عملية كتابة مترابطة تتم داخل معاملة واحدة، وتكتب سجل حركات
 * (مخزون/خزنة) وسجل تدقيق. الفلوس كلها قروش صحيحة.
 * لا يوجد مخزون قطع غيار إطلاقًا.
 */
class StockService {
  constructor(db) {
    this.db = db;
  }

  // ---------- مساعدات داخلية (تُستدعى داخل معاملة مفتوحة) ----------


  _assertDateOpen(operationDate, correctionReason) {
    const day = operationDate
      ? String(operationDate).slice(0, 10)
      : localDateStr();
    const closed = this.db.prepare(
      'SELECT business_date FROM day_closings WHERE business_date >= ? AND reopened_at IS NULL ORDER BY business_date LIMIT 1'
    ).get(day);
    if (closed && !(correctionReason && String(correctionReason).trim())) {
      throw new Error(`يوم ${closed.business_date} مقفل. التسجيل بتاريخ قديم يحتاج سبب تصحيح موثق`);
    }
    return day;
  }

  _treasuryOut(method, amountPiasters, purpose, sourceType, sourceId, paymentId, allowNegativeTreasury = false) {
    if (amountPiasters <= 0) return;
    assertTreasuryCanPay(this.db, method, amountPiasters, allowNegativeTreasury);
    this.db.prepare(`INSERT INTO treasury_movements
      (id, method, direction, amount_piasters, purpose, payment_id, source_type, source_id, occurred_at)
      VALUES (?, ?, 'out', ?, ?, ?, ?, ?, ?)`)
      .run(newId(), method, amountPiasters, purpose, paymentId || null, sourceType, sourceId,
        localDateTimeStr());
  }

  _stockMovement(type, { deviceEntryId = null, accessoryId = null, delta, reason = null, sourceType = null, sourceId = null }) {
    this.db.prepare(`INSERT INTO stock_movements
      (id, movement_type, device_stock_entry_id, accessory_item_id, quantity_delta, reason, source_type, source_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(newId(), type, deviceEntryId, accessoryId, delta, reason, sourceType, sourceId);
  }

  _validatePayment(totalPiasters, paidPiasters, method) {
    if (!Number.isInteger(paidPiasters) || paidPiasters < 0) {
      throw new Error('المبلغ المدفوع غير صحيح');
    }
    if (paidPiasters > totalPiasters) {
      throw new Error('المبلغ المدفوع أكبر من إجمالي الشراء');
    }
    if (paidPiasters > 0) assertEnum(method, PAYMENT_METHODS, 'وسيلة الدفع');
  }

  _createPurchase({ supplierId, totalPiasters, paidPiasters, method, purchasedAt, allowNegativeTreasury = false }) {
    // باقي من غير مورد = دين مالوش صاحب، مش هيعرف يسدده لمين.
    if (totalPiasters - paidPiasters > 0 && !supplierId) {
      throw new Error('فيه باقي ما اتدفعش — اختار المورد الأول عشان الباقي يبقى على حسابه، أو ادفع الكل');
    }
    // فحص الخزنة قبل أي كتابة، عشان الرفض ما يسيبش أثر جزئي.
    if (paidPiasters > 0) assertTreasuryCanPay(this.db, method, paidPiasters, allowNegativeTreasury);
    const purchaseId = newId();
    const remaining = totalPiasters - paidPiasters;
    this.db.prepare(`INSERT INTO purchases
      (id, supplier_id, total_piasters, paid_piasters, remaining_piasters, purchased_at)
      VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')))`)
      .run(purchaseId, supplierId || null, totalPiasters, paidPiasters, remaining, purchasedAt || null);
    let paymentId = null;
    if (paidPiasters > 0) {
      paymentId = newId();
      this.db.prepare(`INSERT INTO payments
        (id, direction, purpose, method, amount_piasters, supplier_id, purchase_id, paid_at)
        VALUES (?, 'out', 'purchase_payment', ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')))`)
        .run(paymentId, method, paidPiasters, supplierId || null, purchaseId, purchasedAt || null);
      this._treasuryOut(method, paidPiasters, 'purchase_payment', 'purchase', purchaseId, paymentId, allowNegativeTreasury);
    }
    return purchaseId;
  }

  // ---------- الموردون ----------

  createSupplier({ name, phone = null, type = 'goods', notes = null, idempotencyKey = null } = {}) {
    if (!name || !String(name).trim()) throw new Error('اسم المورد مطلوب');
    assertEnum(type, SUPPLIER_TYPES, 'نوع المورد');
    // محلا الصيانة ثابتان: أول محل من النوع يبقى هو الثابت،
    // وأي إضافة بعد كده ترجع نفس الحساب بدل ما تعمل حساب تاني.
    const fixedRole = type === 'repair_parts' ? 'parts'
      : type === 'external_repair' ? 'external' : null;
    if (fixedRole) {
      const existing = this.db.prepare(
        'SELECT id FROM suppliers WHERE fixed_role = ?').get(fixedRole);
      if (existing) return { id: existing.id, duplicate: true };
    }
    const create = () => {
      const id = newId();
      this.db.prepare(
        'INSERT INTO suppliers (id, name, phone, type, notes, fixed_role) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, String(name).trim(), phone || null, type, notes || null, fixedRole);
      audit(this.db, 'supplier_created', 'supplier', id, { name: String(name).trim(), type });
      return id;
    };
    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'create_supplier', create);
      return { id: r.resultId, duplicate: r.duplicate };
    }
    return { id: transaction(this.db, create), duplicate: false };
  }

  /**
   * قائمة الموردين للواجهة. الافتراضي ترتيب أبجدي كما كان،
   * ومع recentFirst يظهر آخر من تعامل معهم المحل أولًا حتى يختار
   * صاحب المحل بالدوس بدل الكتابة. بحث ونوع اختياريان.
   */
  listSuppliers({ search = '', type = null, recentFirst = false } = {}) {
    const q = `%${String(search || '').trim()}%`;
    const lastActivity = `(SELECT MAX(x.at) FROM (
           SELECT p.purchased_at AS at FROM purchases p WHERE p.supplier_id = s.id
           UNION ALL SELECT r.incurred_at FROM repair_direct_costs r WHERE r.supplier_id = s.id
           UNION ALL SELECT pay.paid_at FROM payments pay WHERE pay.supplier_id = s.id
         ) x)`;
    // اللي اتعاملنا معاه فعلًا قبل اللي لسه ما اتعاملناش معاه، ثم الأحدث نشاطًا.
    const order = recentFirst
      ? `${lastActivity} IS NOT NULL DESC, COALESCE(${lastActivity}, s.created_at) DESC, s.name`
      : 's.name';
    return this.db.prepare(`
      SELECT s.*,
        COALESCE((SELECT SUM(p.remaining_piasters) FROM purchases p WHERE p.supplier_id = s.id), 0)
        + COALESCE((SELECT SUM(r.remaining_piasters) FROM repair_direct_costs r WHERE r.supplier_id = s.id), 0)
          AS balance_owed_piasters
      FROM suppliers s
      WHERE (? = '%%' OR s.name LIKE ? OR s.phone LIKE ?)
        AND (? IS NULL OR s.type = ?)
      ORDER BY ${order}`).all(q, q, q, type || null, type || null);
  }

  /** موديلات اتسجلت قبل كده، الأحدث أولًا، للإكمال التلقائي عند الشراء. */
  knownModels(limit = 100) {
    return this.db.prepare(`
      SELECT model, COUNT(*) AS times, MAX(updated_at) AS last_at
      FROM devices GROUP BY model
      ORDER BY last_at DESC, model LIMIT ?`).all(Number(limit) || 100)
      .map((r) => r.model);
  }

  /** أسماء إكسسوارات اتسجلت قبل كده، للإكمال التلقائي عند الشراء. */
  knownAccessoryNames(limit = 100) {
    return this.db.prepare(`
      SELECT name FROM accessory_items ORDER BY updated_at DESC, name LIMIT ?`)
      .all(Number(limit) || 100).map((r) => r.name);
  }

  supplierStatement(supplierId) {
    const supplier = this.db.prepare('SELECT * FROM suppliers WHERE id = ?').get(supplierId);
    if (!supplier) throw new Error('المورد غير موجود');
    const purchases = this.db.prepare(
      'SELECT * FROM purchases WHERE supplier_id = ? ORDER BY purchased_at, created_at'
    ).all(supplierId);
    const payments = this.db.prepare(
      `SELECT * FROM payments WHERE supplier_id = ? AND direction = 'out'
       ORDER BY paid_at, created_at`
    ).all(supplierId);
    const repairCosts = this.db.prepare(
      'SELECT * FROM repair_direct_costs WHERE supplier_id = ? ORDER BY incurred_at'
    ).all(supplierId);
    const balance = purchases.reduce((a, p) => a + p.remaining_piasters, 0)
      + repairCosts.reduce((a, c) => a + c.remaining_piasters, 0);
    return { supplier, purchases, payments, repairCosts, balanceOwedPiasters: balance };
  }

  listOpenPurchases() {
    return this.db.prepare(`
      SELECT p.*, s.name AS supplier_name FROM purchases p
      LEFT JOIN suppliers s ON s.id = p.supplier_id
      WHERE p.remaining_piasters > 0 ORDER BY p.purchased_at, p.created_at`).all();
  }

  /** سداد لاحق للمورد مرتبط بعملية الشراء الأصلية. لا يؤثر على الربح. */
  paySupplier({ purchaseId, amount, method, paidAt = null, correctionReason = null,
    allowNegativeTreasury = false, idempotencyKey = null } = {}) {
    const amountPiasters = poundsToPiasters(amount);
    if (amountPiasters <= 0) throw new Error('مبلغ السداد يجب أن يكون أكبر من صفر');
    assertEnum(method, PAYMENT_METHODS, 'وسيلة الدفع');
    const pay = () => {
      this._assertDateOpen(paidAt, correctionReason);
      const purchase = this.db.prepare('SELECT * FROM purchases WHERE id = ?').get(purchaseId);
      if (!purchase) throw new Error('عملية الشراء غير موجودة');
      if (amountPiasters > purchase.remaining_piasters) {
        throw new Error('مبلغ السداد أكبر من المتبقي للمورد');
      }
      const paymentId = newId();
      this.db.prepare(`INSERT INTO payments
        (id, direction, purpose, method, amount_piasters, supplier_id, purchase_id, paid_at)
        VALUES (?, 'out', 'supplier_payment', ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')))`)
        .run(paymentId, method, amountPiasters, purchase.supplier_id, purchaseId, paidAt || null);
      this.db.prepare(`UPDATE purchases
        SET paid_piasters = paid_piasters + ?, remaining_piasters = remaining_piasters - ?
        WHERE id = ?`).run(amountPiasters, amountPiasters, purchaseId);
      this._treasuryOut(method, amountPiasters, 'supplier_payment', 'purchase', purchaseId, paymentId, allowNegativeTreasury);
      audit(this.db, 'supplier_paid', 'purchase', purchaseId,
        { amountPiasters, method, supplierId: purchase.supplier_id });
      return paymentId;
    };
    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'pay_supplier', pay);
      return { id: r.resultId, duplicate: r.duplicate };
    }
    return { id: transaction(this.db, pay), duplicate: false };
  }

  // ---------- شراء موبايل مستعمل ----------

  purchasePhone(input = {}) {
    const {
      model, imei1, imei2 = null, storage = null, batteryPercent = null,
      condition = null, notes = null, taxStatus: taxStatusInput = 'unpaid',
      cost, salePrice = 0, supplierId = null, paid = null, method = 'cash',
      purchasedAt = null, opening = false, correctionReason = null,
      allowNegativeTreasury = false, idempotencyKey = null,
    } = input;
    if (!model || !String(model).trim()) throw new Error('موديل الموبايل مطلوب');
    if (!imei1 || !String(imei1).trim()) throw new Error('رقم IMEI مطلوب');
    const battery = assertBatteryPercent(batteryPercent);
    // الضريبة حالتين بس: مدفوعة أو مش مدفوعة. أي قيمة قديمة تالتة
    // بتتحسب مش مدفوعة، والافتراضي مش مدفوعة عشان التنبيه يظهر.
    const taxStatus = taxStatusInput === 'unknown' ? 'unpaid' : taxStatusInput;
    assertEnum(taxStatus, TAX_STATUSES, 'حالة الضريبة');
    const costPiasters = poundsToPiasters(cost);
    const salePricePiasters = poundsToPiasters(salePrice ?? 0);
    // الافتراضي: مدفوع بالكامل، إلا لو اتحدد مبلغ مدفوع أو دي بضاعة افتتاحية.
    const paidPiasters = opening ? 0 : (paid === null || paid === undefined ? costPiasters : poundsToPiasters(paid));
    if (!opening) this._validatePayment(costPiasters, paidPiasters, method);
    const imei1Text = String(imei1).trim();
    const imei2Text = imei2 ? String(imei2).trim() : null;

    const doPurchase = () => {
      if (!opening) this._assertDateOpen(purchasedAt, correctionReason);
      let device = this.db.prepare('SELECT * FROM devices WHERE imei1 = ?').get(imei1Text);
      if (device) {
        const inStock = this.db.prepare(
          "SELECT id FROM device_stock_entries WHERE device_id = ? AND status = 'in_stock'"
        ).get(device.id);
        if (inStock) throw new Error('الموبايل ده موجود في المخزن بالفعل بنفس رقم IMEI');
        this.db.prepare(`UPDATE devices SET model = ?, imei2 = COALESCE(?, imei2),
          updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(String(model).trim(), imei2Text, device.id);
      } else {
        const deviceId = newId();
        this.db.prepare('INSERT INTO devices (id, model, imei1, imei2) VALUES (?, ?, ?, ?)')
          .run(deviceId, String(model).trim(), imei1Text, imei2Text);
        device = { id: deviceId };
      }

      let purchaseId = null;
      if (!opening) {
        purchaseId = this._createPurchase({
          supplierId, totalPiasters: costPiasters, paidPiasters, method, purchasedAt, allowNegativeTreasury,
        });
      }
      const entryId = newId();
      this.db.prepare(`INSERT INTO device_stock_entries
        (id, device_id, purchase_id, supplier_id, purchase_cost_piasters, sale_price_piasters,
         storage, battery_percent, condition, notes, tax_status, acquired_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, datetime('now', 'localtime')))`)
        .run(entryId, device.id, purchaseId, opening ? null : (supplierId || null),
          costPiasters, salePricePiasters, storage || null, battery,
          condition || null, notes || null, taxStatus, purchasedAt || null);
      if (purchaseId) {
        this.db.prepare(`INSERT INTO purchase_items
          (id, purchase_id, item_type, device_stock_entry_id, quantity, unit_cost_piasters, total_piasters)
          VALUES (?, ?, 'device', ?, 1, ?, ?)`)
          .run(newId(), purchaseId, entryId, costPiasters, costPiasters);
      } else {
        this.db.prepare(`INSERT INTO opening_balances (id, kind, amount_piasters, reference_id, note)
          VALUES (?, 'stock_value', ?, ?, 'موبايل افتتاحي من الدفتر')`)
          .run(newId(), costPiasters, entryId);
      }
      this._stockMovement(opening ? 'opening_in' : 'purchase_in', {
        deviceEntryId: entryId, delta: 1,
        reason: opening ? 'بضاعة افتتاحية من الدفتر' : 'شراء موبايل مستعمل',
        sourceType: opening ? 'opening' : 'purchase', sourceId: purchaseId || entryId,
      });
      audit(this.db, opening ? 'opening_phone_added' : 'phone_purchased', 'device_stock_entry', entryId,
        { imei1: imei1Text, costPiasters, paidPiasters, taxStatus, opening: !!opening });
      return entryId;
    };

    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'purchase_phone', doPurchase);
      return { id: r.resultId, duplicate: r.duplicate };
    }
    return { id: transaction(this.db, doPurchase), duplicate: false };
  }

  // ---------- شراء إكسسوارات ----------

  purchaseAccessory(input = {}) {
    const {
      name, quantity, unitCost, salePrice = null, lowStockThreshold = null,
      supplierId = null, paid = null, method = 'cash',
      purchasedAt = null, opening = false, correctionReason = null,
      allowNegativeTreasury = false, idempotencyKey = null,
    } = input;
    if (!name || !String(name).trim()) throw new Error('اسم الصنف مطلوب');
    const qty = assertPositiveInteger(quantity, 'الكمية');
    const unitCostPiasters = poundsToPiasters(unitCost);
    const totalPiasters = qty * unitCostPiasters;
    const paidPiasters = opening ? 0 : (paid === null || paid === undefined ? totalPiasters : poundsToPiasters(paid));
    if (!opening) this._validatePayment(totalPiasters, paidPiasters, method);
    const nameText = String(name).trim();

    const doPurchase = () => {
      if (!opening) this._assertDateOpen(purchasedAt, correctionReason);
      let item = this.db.prepare('SELECT * FROM accessory_items WHERE name = ?').get(nameText);
      if (!item) {
        const id = newId();
        this.db.prepare(`INSERT INTO accessory_items
          (id, name, quantity, avg_cost_piasters, sale_price_piasters, low_stock_threshold)
          VALUES (?, ?, 0, 0, ?, ?)`)
          .run(id, nameText,
            salePrice === null || salePrice === undefined ? 0 : poundsToPiasters(salePrice),
            lowStockThreshold === null || lowStockThreshold === undefined ? 2 : Number(lowStockThreshold));
        item = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?').get(id);
      }
      // متوسط مرجح بالكميات، بالقروش مع تقريب لأقرب قرش.
      const newQty = item.quantity + qty;
      const newAvg = Math.round((item.quantity * item.avg_cost_piasters + totalPiasters) / newQty);
      this.db.prepare(`UPDATE accessory_items SET quantity = ?, avg_cost_piasters = ?,
        sale_price_piasters = CASE WHEN ? IS NULL THEN sale_price_piasters ELSE ? END,
        low_stock_threshold = CASE WHEN ? IS NULL THEN low_stock_threshold ELSE ? END,
        updated_at = datetime('now', 'localtime') WHERE id = ?`)
        .run(newQty, newAvg,
          salePrice === null || salePrice === undefined ? null : poundsToPiasters(salePrice),
          salePrice === null || salePrice === undefined ? null : poundsToPiasters(salePrice),
          lowStockThreshold === null || lowStockThreshold === undefined ? null : Number(lowStockThreshold),
          lowStockThreshold === null || lowStockThreshold === undefined ? null : Number(lowStockThreshold),
          item.id);

      let purchaseId = null;
      if (!opening) {
        purchaseId = this._createPurchase({
          supplierId, totalPiasters, paidPiasters, method, purchasedAt, allowNegativeTreasury,
        });
        this.db.prepare(`INSERT INTO purchase_items
          (id, purchase_id, item_type, accessory_item_id, quantity, unit_cost_piasters, total_piasters)
          VALUES (?, ?, 'accessory', ?, ?, ?, ?)`)
          .run(newId(), purchaseId, item.id, qty, unitCostPiasters, totalPiasters);
      } else {
        this.db.prepare(`INSERT INTO opening_balances (id, kind, amount_piasters, reference_id, note)
          VALUES (?, 'stock_value', ?, ?, 'إكسسوارات افتتاحية من الدفتر')`)
          .run(newId(), totalPiasters, item.id);
      }
      this._stockMovement(opening ? 'opening_in' : 'purchase_in', {
        accessoryId: item.id, delta: qty,
        reason: opening ? 'بضاعة افتتاحية من الدفتر' : 'شراء إكسسوارات',
        sourceType: opening ? 'opening' : 'purchase', sourceId: purchaseId || item.id,
      });
      audit(this.db, opening ? 'opening_accessory_added' : 'accessory_purchased', 'accessory_item', item.id,
        { name: nameText, quantity: qty, unitCostPiasters, newAvgCostPiasters: newAvg, opening: !!opening });
      return item.id;
    };

    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'purchase_accessory', doPurchase);
      return { id: r.resultId, duplicate: r.duplicate };
    }
    return { id: transaction(this.db, doPurchase), duplicate: false };
  }

  // ---------- تعديل كمية يدوي ----------

  adjustAccessoryQuantity({ accessoryId, delta, reason, idempotencyKey = null } = {}) {
    if (!reason || !String(reason).trim()) throw new Error('سبب تعديل الكمية مطلوب');
    const deltaInt = Number(delta);
    if (!Number.isInteger(deltaInt) || deltaInt === 0) {
      throw new Error('التعديل يجب أن يكون رقمًا صحيحًا غير صفر');
    }
    const adjust = () => {
      const item = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?').get(accessoryId);
      if (!item) throw new Error('الصنف غير موجود');
      const newQty = item.quantity + deltaInt;
      if (newQty < 0) throw new Error('الكمية لا يمكن أن تبقى سالبة');
      this.db.prepare(`UPDATE accessory_items SET quantity = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`)
        .run(newQty, accessoryId);
      this._stockMovement('manual_adjustment', {
        accessoryId, delta: deltaInt, reason: String(reason).trim(),
        sourceType: 'manual_adjustment', sourceId: accessoryId,
      });
      audit(this.db, 'accessory_quantity_adjusted', 'accessory_item', accessoryId,
        { delta: deltaInt, before: item.quantity, after: newQty, reason: String(reason).trim() });
      return accessoryId;
    };
    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'adjust_accessory', adjust);
      return { id: r.resultId, duplicate: r.duplicate };
    }
    return { id: transaction(this.db, adjust), duplicate: false };
  }

  /**
   * v1.9: تعديل سعر بداية البيع من المخزن (سعر الفصال اللي بيبدأ بيه).
   * ما بيغيّرش تكلفة ولا بيعة اتسجلت ولا ربح — السعر المتفق عليه وقت
   * البيع هو اللي بيتحسب، وده بس الرقم اللي البيعة هتبدأ منه.
   */
  updateStartingPrice({ deviceEntryId = null, accessoryId = null, price,
    idempotencyKey = null } = {}) {
    const pricePiasters = poundsToPiasters(price);
    if (pricePiasters < 0) throw new Error('سعر بداية البيع لا يمكن أن يكون سالبًا');
    const update = () => {
      if (deviceEntryId) {
        const row = this.db.prepare(`SELECT e.*, d.model FROM device_stock_entries e
          JOIN devices d ON d.id = e.device_id WHERE e.id = ?`).get(deviceEntryId);
        if (!row) throw new Error('الموبايل غير موجود');
        if (row.status !== 'in_stock') throw new Error('الموبايل ده مش في المخزون دلوقتي');
        this.db.prepare(`UPDATE device_stock_entries SET sale_price_piasters = ?,
          updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(pricePiasters, deviceEntryId);
        audit(this.db, 'starting_price_updated', 'device_stock_entry', deviceEntryId,
          { model: row.model, beforePiasters: row.sale_price_piasters,
            afterPiasters: pricePiasters });
        return { id: deviceEntryId, deviceEntryId, pricePiasters,
          beforePiasters: row.sale_price_piasters };
      }
      if (accessoryId) {
        const row = this.db.prepare('SELECT * FROM accessory_items WHERE id = ?')
          .get(accessoryId);
        if (!row) throw new Error('الصنف غير موجود');
        this.db.prepare(`UPDATE accessory_items SET sale_price_piasters = ?,
          updated_at = datetime('now', 'localtime') WHERE id = ?`)
          .run(pricePiasters, accessoryId);
        audit(this.db, 'starting_price_updated', 'accessory_item', accessoryId,
          { name: row.name, beforePiasters: row.sale_price_piasters,
            afterPiasters: pricePiasters });
        return { id: accessoryId, accessoryId, pricePiasters,
          beforePiasters: row.sale_price_piasters };
      }
      throw new Error('اختار الموبايل أو الصنف اللي هتعدّل سعر بدايته');
    };
    if (idempotencyKey) {
      const r = runIdempotent(this.db, idempotencyKey, 'starting_price', update);
      return { id: r.resultId, pricePiasters, duplicate: r.duplicate };
    }
    return { ...transaction(this.db, update), duplicate: false };
  }

  // ---------- عرض المخزون والخزنة ----------

  listStock(search = '') {
    const q = `%${String(search || '').trim()}%`;
    const phones = this.db.prepare(`
      SELECT e.id AS entry_id, d.id AS device_id, d.model, d.imei1, d.imei2,
        e.storage, e.battery_percent, e.condition, e.notes, e.tax_status,
        e.purchase_cost_piasters, e.sale_price_piasters,
        (e.sale_price_piasters - e.purchase_cost_piasters) AS expected_profit_piasters,
        e.acquired_at,
        CAST(julianday('now', 'localtime') - julianday(e.acquired_at) AS INTEGER) AS days_in_stock,
        s.name AS supplier_name
      FROM device_stock_entries e
      JOIN devices d ON d.id = e.device_id
      LEFT JOIN suppliers s ON s.id = e.supplier_id
      WHERE e.status = 'in_stock'
        AND (? = '%%' OR d.model LIKE ? OR d.imei1 LIKE ? OR d.imei2 LIKE ?)
      ORDER BY e.acquired_at`).all(q, q, q, q);
    const accessories = this.db.prepare(`
      SELECT a.*, (a.sale_price_piasters - a.avg_cost_piasters) AS expected_profit_piasters,
        CASE WHEN a.quantity <= a.low_stock_threshold THEN 1 ELSE 0 END AS low_stock,
        (SELECT s.name FROM purchase_items pi
           JOIN purchases pu ON pu.id = pi.purchase_id
           LEFT JOIN suppliers s ON s.id = pu.supplier_id
          WHERE pi.accessory_item_id = a.id
          ORDER BY pu.purchased_at DESC, pu.rowid DESC LIMIT 1) AS last_supplier_name,
        (SELECT pu.supplier_id FROM purchase_items pi
           JOIN purchases pu ON pu.id = pi.purchase_id
          WHERE pi.accessory_item_id = a.id
          ORDER BY pu.purchased_at DESC, pu.rowid DESC LIMIT 1) AS last_supplier_id,
        (SELECT pi.unit_cost_piasters FROM purchase_items pi
           JOIN purchases pu ON pu.id = pi.purchase_id
          WHERE pi.accessory_item_id = a.id
          ORDER BY pu.purchased_at DESC, pu.rowid DESC LIMIT 1) AS last_unit_cost_piasters,
        (SELECT pu.purchased_at FROM purchase_items pi
           JOIN purchases pu ON pu.id = pi.purchase_id
          WHERE pi.accessory_item_id = a.id
          ORDER BY pu.purchased_at DESC, pu.rowid DESC LIMIT 1) AS last_purchase_at
      FROM accessory_items a
      WHERE (? = '%%' OR a.name LIKE ?)
      ORDER BY a.name`).all(q, q);
    return { phones, accessories };
  }

  treasuryBalances() {
    const balances = { cash: 0, vodafone: 0, instapay: 0 };
    for (const row of this.db.prepare(
      "SELECT method, COALESCE(SUM(amount_piasters),0) AS total FROM opening_balances WHERE kind = 'treasury' GROUP BY method"
    ).all()) {
      if (row.method in balances) balances[row.method] += row.total;
    }
    for (const row of this.db.prepare(`
      SELECT method, direction, COALESCE(SUM(amount_piasters),0) AS total
      FROM treasury_movements GROUP BY method, direction`).all()) {
      balances[row.method] += row.direction === 'in' ? row.total : -row.total;
    }
    return balances;
  }
}

module.exports = { StockService };
