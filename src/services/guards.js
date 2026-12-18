'use strict';

/**
 * حراس تأكيد صريح: عمليات مسموحة لكن لازم صاحب المحل يؤكدها بنفسه
 * (بيع بصفر أو تحت التكلفة، أو دفع يخلي رصيد وسيلة دفع بالسالب).
 * الخطأ له كود واسم علم التأكيد، والواجهة تسأل confirm ثم تعيد
 * نفس الطلب بنفس مفتاح منع التكرار مع العلم مفعّلًا.
 */
const METHOD_LABEL = { cash: 'كاش', vodafone: 'فودافون كاش', instapay: 'إنستاباي' };

function confirmationError(message, confirmFlag) {
  const err = new Error(message);
  err.code = 'NEEDS_CONFIRMATION';
  err.confirmFlag = confirmFlag;
  return err;
}

function treasuryBalancePiasters(db, method) {
  const opening = db.prepare(
    "SELECT COALESCE(SUM(amount_piasters),0) AS total FROM opening_balances WHERE kind = 'treasury' AND method = ?"
  ).get(method).total;
  const moved = db.prepare(
    `SELECT COALESCE(SUM(CASE WHEN direction = 'in' THEN amount_piasters ELSE -amount_piasters END),0) AS total
     FROM treasury_movements WHERE method = ?`
  ).get(method).total;
  return opening + moved;
}

function egp(piasters) {
  return `${(piasters / 100).toLocaleString('en-US')} جنيه`;
}

/** يرفض لو الدفع هيخلي رصيد وسيلة الدفع سالبًا، إلا بتأكيد صريح. */
function assertTreasuryCanPay(db, method, amountPiasters, allowNegativeTreasury) {
  if (amountPiasters <= 0 || allowNegativeTreasury) return;
  const balance = treasuryBalancePiasters(db, method);
  if (balance - amountPiasters < 0) {
    throw confirmationError(
      `تنبيه: رصيد ${METHOD_LABEL[method] || method} الحالي ${egp(balance)}، `
      + `والدفع ${egp(amountPiasters)} هيخليه بالسالب ${egp(amountPiasters - balance)}. `
      + 'متأكد إنك تكمل العملية؟',
      'allowNegativeTreasury',
    );
  }
}

module.exports = { confirmationError, treasuryBalancePiasters, assertTreasuryCanPay, METHOD_LABEL };
