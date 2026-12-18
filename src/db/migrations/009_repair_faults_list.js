'use strict';

/**
 * v1.9: الصيانة ممكن يكون فيها عطلين (أو أكتر) و«أخرى» بتتكتب بنصها.
 * - faults_json: قائمة الأعطاف منظمة (JSON) عشان السعر المقترح يتحسب
 *   لكل عطل لوحده من طلبات العطل الواحد، و«أخرى» تتخزن بنصها المكتوب
 *   بدل كلمة «أخرى» نفسها.
 * - عمود fault النصي زي ما هو للعرض والبحث والطلبات القديمة؛ الطلبات
 *   القديمة faults_json بتاعها فاضي وبتتعرض من fault زي قبل كده بالظبط.
 * ترحيل إضافي آمن: عمود اختياري واحد، مفيش بيانات بتتلمس.
 */
module.exports = {
  version: 9,
  name: 'repair_faults_list',
  up(db) {
    const cols = db.prepare('PRAGMA table_info(repair_orders)').all().map((c) => c.name);
    if (!cols.includes('faults_json')) {
      db.exec('ALTER TABLE repair_orders ADD COLUMN faults_json TEXT');
    }
  },
};
