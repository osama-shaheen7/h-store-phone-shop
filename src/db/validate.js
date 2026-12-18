'use strict';

/**
 * تحويل مبلغ بالجنيه إلى قروش صحيحة من غير أخطاء كسور عشرية.
 * يقبل رقمًا أو نصًا مثل "15000" أو "15000.5" أو "15000.50".
 * يرفض أكثر من خانتين عشريتين حتى لا تضيع قروش بصمت.
 */
// أرقام عربي (٠١٢٣) ومشرقية (۰۱۲۳) وفواصل آلاف وعلامة عشرية عربية
// بتتحول لأرقام إنجليزية قبل أي حساب، عشان صاحب المحل يكتب براحته.
function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.').replace(/[٬,\s]/g, '');
}
function poundsToPiasters(value, { allowNegative = false } = {}) {
  if (value === null || value === undefined || value === '') {
    throw new Error('المبلغ مطلوب');
  }
  const text = normalizeDigits(value).trim();
  const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) {
    throw new Error(`المبلغ مكتوب غلط: «${value}» — اكتبه أرقام بس، زي 22000 أو ٢٢٠٠٠`);
  }
  const [, sign, pounds, fraction = ''] = match;
  if (sign === '-' && !allowNegative) {
    throw new Error('المبلغ لا يمكن أن يكون سالبًا');
  }
  const piasters = Number(pounds) * 100 + Number(fraction.padEnd(2, '0') || 0);
  if (!Number.isSafeInteger(piasters)) {
    throw new Error('المبلغ أكبر من الحد الآمن');
  }
  return sign === '-' ? -piasters : piasters;
}

function piastersToPoundsText(piasters) {
  if (!Number.isInteger(piasters)) throw new Error('القروش يجب أن تكون رقمًا صحيحًا');
  const sign = piasters < 0 ? '-' : '';
  const abs = Math.abs(piasters);
  const pounds = Math.floor(abs / 100);
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}${pounds.toLocaleString('en-US')}.${rest}`;
}

function assertBatteryPercent(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(normalizeDigits(value));
  if (!Number.isInteger(n) || n < 0 || n > 100) {
    throw new Error('صحة البطارية يجب أن تكون رقمًا صحيحًا من 0 إلى 100');
  }
  return n;
}

function requireFields(obj, fields) {
  for (const field of fields) {
    if (obj[field] === null || obj[field] === undefined || String(obj[field]).trim() === '') {
      throw new Error(`الحقل مطلوب: ${field}`);
    }
  }
}

function assertEnum(value, allowed, fieldName) {
  if (!allowed.includes(value)) {
    throw new Error(`${fieldName} غير صحيح: ${value}`);
  }
  return value;
}

function assertPositiveInteger(value, fieldName) {
  const n = Number(normalizeDigits(value));
  if (!Number.isInteger(n) || n <= 0) {
    throw new Error(`${fieldName} يجب أن يكون رقمًا صحيحًا أكبر من صفر`);
  }
  return n;
}

const PAYMENT_METHODS = ['cash', 'vodafone', 'instapay'];
const TAX_STATUSES = ['paid', 'unpaid'];
const SUPPLIER_TYPES = ['goods', 'repair_parts', 'external_repair'];
const REPAIR_TYPES = ['simple', 'heavy'];

module.exports = {
  normalizeDigits,
  poundsToPiasters,
  piastersToPoundsText,
  assertBatteryPercent,
  requireFields,
  assertEnum,
  assertPositiveInteger,
  PAYMENT_METHODS,
  TAX_STATUSES,
  SUPPLIER_TYPES,
  REPAIR_TYPES,
};
