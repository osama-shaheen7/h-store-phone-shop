'use strict';

/* واجهة مبسطة: اختيارات جاهزة وبطاقات تداس بدل الكتابة على قد ما نقدر.
   الحسابات وقاعدة البيانات زي ما هي في طبقة الخدمات، دي واجهة بس. */

const $ = (id) => document.getElementById(id);
// أسهم خانات الفلوس بتزود 100 جنيه، بس الكتابة اليدوية بأي مبلغ دقيق
// لازم تتسجل، فبنلغي تحقق المتصفح الشكلي ونعتمد على تحقق النماذج نفسه.
document.querySelectorAll('form').forEach((form) => { form.noValidate = true; });
const toastEl = $('toast');
let toastTimer = null;

/* رسالة نجاح صغيرة في الركن بدل شريط كبير يزحم الشاشة؛
   الأخطاء كمان بتظهر هنا صغيرة، والتفاصيل بتفضل جوه النموذج أو الحوار. */
function showMessage(text, type = null) {
  const value = String(text || '');
  if (!value) { toastEl.classList.add('hidden'); return; }
  const inferred = type || (value.includes('✓') ? 'success'
    : /^(ما |فشل|تعذر|اكتب|اختار|تنبيه|فيه باقي|مجموع|الرصيد|التكلفة لا|اتلغى التقفيل|اتلغت)/.test(value)
    ? 'error'
    : /(✓|^(تم|اتسجل|اتضاف|اتضافت|اتعدل|اتفتح|اتقفل|اتمسح|رجعت|أنت دلوقتي))/.test(value)
      ? 'success' : 'info');
  toastEl.textContent = value;
  toastEl.className = `toast toast-${inferred}`;
  toastEl.setAttribute('role', inferred === 'error' ? 'alert' : 'status');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.add('hidden'),
    inferred === 'error' ? 9000 : 5000);
}
/* حالة فارغة ودودة بزر واحد يودي للخطوة الصح. */
function emptyState(title, hint = '', actionLabel = '', goto = '', compact = false) {
  return `<div class="empty-state${compact ? ' compact' : ''}">
    <div class="empty-title">${esc(title)}</div>
    ${hint ? `<div class="empty-hint">${esc(hint)}</div>` : ''}
    ${actionLabel && goto ? `<button type="button" data-empty-goto="${esc(goto)}">${esc(actionLabel)}</button>` : ''}
  </div>`;
}
document.addEventListener('click', (event) => {
  const btn = event.target.closest('[data-empty-goto]');
  if (!btn) return;
  const target = btn.dataset.emptyGoto;
  if (target.startsWith('purchase:')) {
    gotoTab('purchase');
    showPurchasePanel(target.slice('purchase:'.length));
  } else {
    gotoTab(target);
  }
});
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function normalizeDigits(value) {
  return String(value ?? '')
    .replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d)))
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    .replace(/٫/g, '.').replace(/[٬,]/g, '');
}
function parseNum(value) {
  const text = normalizeDigits(value).trim();
  if (text === '' || text === '-') return 0;
  const n = Number(text);
  return Number.isFinite(n) ? n : NaN;
}
function money(piasters) {
  const abs = Math.abs(piasters || 0);
  const pounds = Math.floor(abs / 100);
  const rest = abs % 100;
  const text = rest === 0
    ? `${pounds.toLocaleString('en-US')} ج`
    : `${pounds.toLocaleString('en-US')}.${String(rest).padStart(2, '0')} ج`;
  // السالب بين قوسين عشان ما يتلخبطش مكانه في العربي: (91,700) ج
  return piasters < 0 ? `(${text})` : text;
}
function egp(n) {
  const v = parseNum(n) || 0;
  const text = `${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 2 })} ج`;
  return v < 0 ? `(${text})` : text;
}

// خانات الأرقام: نوعها نص عشان المتصفح ما يفضّيش الأرقام العربي،
// وبتتحول لحظيًا لأرقام إنجليزية، مع زرارين +/− بخطوة الخانة (100 للفلوس).
function enhanceNumberInputs(root = document) {
  root.querySelectorAll('input[type="number"]').forEach((input) => {
    const step = parseNum(input.step) || 1;
    input.type = 'text';
    input.inputMode = 'decimal';
    input.dataset.numeric = '1';
    input.dataset.step = step;
    input.autocomplete = 'off';
    if (input.closest('.haggle-stepper') || input.closest('.num-wrap')) return;
    const wrap = document.createElement('span');
    wrap.className = 'num-wrap';
    input.parentNode.insertBefore(wrap, input);
    const minus = document.createElement('button');
    minus.type = 'button'; minus.className = 'num-step'; minus.textContent = '−';
    minus.setAttribute('aria-label', `قلل ${step}`);
    const plus = document.createElement('button');
    plus.type = 'button'; plus.className = 'num-step'; plus.textContent = '+';
    plus.setAttribute('aria-label', `زود ${step}`);
    const bump = (dir) => {
      const cur = parseNum(input.value);
      const next = (Number.isFinite(cur) ? cur : 0) + dir * step;
      const min = input.min === '' ? null : parseNum(input.min);
      const max = input.max === '' ? null : parseNum(input.max);
      let v = next;
      if (min !== null && v < min) v = min;
      if (max !== null && v > max) v = max;
      input.value = String(Math.round(v * 100) / 100);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    };
    minus.addEventListener('click', () => bump(-1));
    plus.addEventListener('click', () => bump(1));
    wrap.append(minus, input, plus);
  });
}
document.addEventListener('input', (event) => {
  const input = event.target;
  if (!input.dataset || input.dataset.numeric !== '1') return;
  const normalized = normalizeDigits(input.value);
  if (normalized !== input.value) {
    const pos = input.selectionStart;
    input.value = normalized;
    try { input.setSelectionRange(pos, pos); } catch { /* ignore */ }
  }
  const bad = input.value.trim() !== '' && Number.isNaN(parseNum(input.value));
  input.classList.toggle('field-invalid', bad);
  input.title = bad ? 'اكتب الرقم أرقام بس، زي 22000 أو ٢٢٠٠٠' : '';
}, true);

// خانات التاريخ: المتصفح بيعرضها أمريكي (12/16/2026) حسب لغة الجهاز،
// فبنعرضها مصري يوم/شهر/سنة، والقيمة اللي الكود بيقراها تفضل ISO.
function enhanceDateInputs(root = document) {
  root.querySelectorAll('input[type="date"]').forEach((input) => {
    let iso = input.value || '';
    input.type = 'text';
    input.dataset.dateInput = '1';
    input.placeholder = 'يوم/شهر/سنة — مثال 16/12/2026';
    input.autocomplete = 'off';
    const raw = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype, 'value');
    const show = () => {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
      raw.set.call(input, m ? `${m[3]}/${m[2]}/${m[1]}` : '');
    };
    Object.defineProperty(input, 'value', {
      configurable: true,
      get() { return iso; },
      set(v) {
        const text = normalizeDigits(v).trim();
        let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
        if (m) iso = `${m[1]}-${m[2]}-${m[3]}`;
        else {
          m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text);
          iso = m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : '';
        }
        show();
      },
    });
    input.addEventListener('change', () => { input.value = raw.get.call(input); });
    input.addEventListener('blur', () => {
      const text = normalizeDigits(raw.get.call(input)).trim();
      if (text && !iso) {
        input.classList.add('field-invalid');
        input.title = 'اكتب التاريخ يوم/شهر/سنة، زي 16/12/2026';
      } else { input.classList.remove('field-invalid'); input.title = ''; }
    });
    // الكتابة اليدوية: حدّث iso من غير ما نمسح اللي بيكتبه
    input.addEventListener('input', () => {
      const text = normalizeDigits(raw.get.call(input)).trim();
      const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text)
        || /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
      if (m) {
        iso = m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}`
          : `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
      } else if (!text) iso = '';
    });
    show();
  });
}
new MutationObserver(() => { enhanceNumberInputs(); enhanceDateInputs(); }).observe(
  document.documentElement, { childList: true, subtree: true });
const TAX_LABEL = { paid: 'الضريبة مدفوعة', unpaid: 'الضريبة مش مدفوعة' };
const TAX_BADGE = { paid: 'green', unpaid: 'gray' }; // الضريبة معلومة بس، من غير لون تحذير
const SUPPLIER_TYPE_LABEL = { goods: 'بضاعة', repair_parts: 'قطع صيانة', external_repair: 'صيانة خارجي' };
const METHOD_LABEL = { cash: 'كاش', vodafone: 'فودافون كاش', instapay: 'إنستاباي' };
const SALE_STATUS_LABEL = {
  completed: 'تمت', cancelled: 'ملغية',
  partially_returned: 'مرتجع جزئي', returned: 'مرتجعة',
};
const REPAIR_STATUS_LABEL = {
  in_repair: 'في الصيانة', sent_external: 'عند محل خارجي',
  returned_external: 'رجع من المحل الخارجي', ready: 'جاهز للتسليم',
  delivered: 'تم التسليم', not_repaired: 'لم يتم الإصلاح', cancelled: 'ملغي',
};


/* ---------- حوارات جوه البرنامج (Electron ما بيدعمش حوارات المتصفح) ---------- */
function batteryWidthClass(percent) {
  const n = Math.max(0, Math.min(100, Number(percent) || 0));
  return `bw-${Math.round(n / 5) * 5}`;
}
function iphoneRank(model) {
  const m = String(model || '').toLowerCase();
  if (!/iphone|آيفون|ايفون/.test(m)) return null;
  let generation = 0;
  const num = m.match(/iphone\s*(\d{1,2})/) || m.match(/(?:آيفون|ايفون)\s*(\d{1,2})/);
  if (num) generation = Number(num[1]);
  else if (/se/.test(m)) generation = /2022|\(3|الجيل التالت/.test(m) ? 13 : 11;
  else if (/x[rs]?/.test(m)) generation = 10;
  else if (/iphone\s*8|آيفون\s*8/.test(m)) generation = 8;
  let variant = 0;
  if (/pro\s*max|برو\s*ماكس/.test(m)) variant = 4;
  else if (/pro|برو/.test(m)) variant = 3;
  else if (/plus|بلس|\+/.test(m)) variant = 2;
  else if (/air/.test(m)) variant = 1;
  else if (/mini|ميني/.test(m)) variant = -1;
  else if (/\be\b|16e/.test(m)) variant = -1;
  return generation * 10 + variant;
}
function comparePhonesForSale(a, b) {
  const ar = iphoneRank(a.model);
  const br = iphoneRank(b.model);
  if (ar !== null && br !== null && ar !== br) return br - ar;
  if (ar !== null && br === null) return -1;
  if (ar === null && br !== null) return 1;
  return String(a.model || '').localeCompare(String(b.model || ''), 'ar');
}
function dialogFieldHtml(field) {
  const req = field.required ? ' required' : '';
  const help = field.help ? `<span class="muted">${esc(field.help)}</span>` : '';
  if (field.type === 'custom') {
    return `<div class="dialog-field"><span class="field-title">${esc(field.label)}</span>
      <div data-dialog-custom="${esc(field.name)}">${field.html || ''}</div>${help}</div>`;
  }
  if (field.type === 'preview') {
    return `<p class="preview preview-paid exchange-preview" data-dialog-preview="${esc(field.name)}"
      aria-live="polite">${esc(field.value || '')}</p>`;
  }
  if (field.type === 'radio' || field.type === 'method' || field.type === 'picker') {
    const options = field.type === 'method'
      ? [{ value: 'cash', label: 'كاش' }, { value: 'vodafone', label: 'فودافون كاش' },
        { value: 'instapay', label: 'إنستاباي' }]
      : field.options || [];
    return `<div class="dialog-field"><span class="field-title">${esc(field.label)}</span>
      <div class="${field.type === 'picker' ? 'dialog-picker' : 'dialog-choices'}"
        data-dialog-choices="${esc(field.name)}">
        ${options.map((o) => `<button type="button"
          class="dialog-choice${String(o.value) === String(field.value ?? options[0]?.value) ? ' active' : ''}"
          data-dialog-value="${esc(o.value)}" aria-pressed="${String(o.value) === String(field.value ?? options[0]?.value)}">
          <strong>${esc(o.label)}</strong>${o.sub ? `<span>${esc(o.sub)}</span>` : ''}
        </button>`).join('')}
      </div>${help}</div>`;
  }
  if (field.type === 'checkbox') {
    return `<label class="dialog-check"><input type="checkbox" name="${esc(field.name)}"
      ${field.value ? 'checked' : ''}> ${esc(field.label)}</label>${help}`;
  }
  if (field.type === 'textarea') {
    return `<label>${esc(field.label)}<textarea name="${esc(field.name)}" rows="3"${req}
      placeholder="${esc(field.placeholder || '')}">${esc(field.value || '')}</textarea>${help}</label>`;
  }
  if (field.type === 'select') {
    return `<label>${esc(field.label)}<select name="${esc(field.name)}"${req}>
      ${(field.options || []).map((o) => `<option value="${esc(o.value)}"
        ${String(o.value) === String(field.value) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}
      </select>${help}</label>`;
  }
  return `<label>${esc(field.label)}<input name="${esc(field.name)}"
    type="${field.type || 'text'}" value="${esc(field.value ?? '')}"${req}
    ${field.min !== undefined ? `min="${field.min}"` : ''}
    ${field.max !== undefined ? `max="${field.max}"` : ''}
    ${field.step !== undefined ? `step="${field.step}"` : ''}
    placeholder="${esc(field.placeholder || '')}">${help}</label>`;
}
function openDialog({ title, intro = '', fields = [], confirmLabel = 'تمام، سجّل',
  cancelLabel = 'إلغاء', danger = false, onOpen = null } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'dialog-overlay';
    overlay.innerHTML = `<div class="dialog-card" role="dialog" aria-modal="true" aria-label="${esc(title)}">
      <h2>${esc(title)}</h2>
      ${intro ? `<p class="dialog-intro">${esc(intro)}</p>` : ''}
      <form class="dialog-form" novalidate>
        ${fields.map(dialogFieldHtml).join('')}
        <p class="form-feedback dialog-error hidden" role="alert"></p>
        <div class="dialog-actions">
          <button type="button" class="secondary dialog-cancel">${esc(cancelLabel)}</button>
          <button type="submit" class="big-submit dialog-confirm${danger ? ' danger' : ''}">${esc(confirmLabel)}</button>
        </div>
      </form>
    </div>`;
    document.body.appendChild(overlay);
    const form = overlay.querySelector('form');
    const choices = {};
    overlay.querySelectorAll('[data-dialog-choices]').forEach((group) => {
      const name = group.dataset.dialogChoices;
      const active = group.querySelector('.dialog-choice.active');
      choices[name] = active ? active.dataset.dialogValue : null;
      group.querySelectorAll('.dialog-choice').forEach((btn) => {
        btn.addEventListener('click', () => {
          choices[name] = btn.dataset.dialogValue;
          group.querySelectorAll('.dialog-choice').forEach((b) => {
            const on = b === btn;
            b.classList.toggle('active', on);
            b.setAttribute('aria-pressed', on ? 'true' : 'false');
          });
          group.dispatchEvent(new CustomEvent('dialog-choice', { bubbles: true, detail: choices[name] }));
        });
      });
    });
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      resolve(value);
    };
    const onKey = (event) => { if (event.key === 'Escape') finish(null); };
    document.addEventListener('keydown', onKey);
    overlay.addEventListener('click', (event) => { if (event.target === overlay) finish(null); });
    overlay.querySelector('.dialog-cancel').addEventListener('click', () => finish(null));
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      const values = { ...choices };
      const errorEl = overlay.querySelector('.dialog-error');
      for (const field of fields) {
        if (field.type === 'custom' || field.type === 'preview') continue;
        if (field.type === 'radio' || field.type === 'method' || field.type === 'picker') {
          if (field.required && !values[field.name]) {
            errorEl.textContent = `اختار ${field.label} الأول.`;
            errorEl.classList.remove('hidden');
            return;
          }
          continue;
        }
        const input = form.elements[field.name];
        if (!input) continue;
        if (field.type === 'checkbox') { values[field.name] = input.checked; continue; }
        const value = String(input.value || '').trim();
        if (field.required && value === '') {
          input.classList.add('field-invalid');
          errorEl.textContent = `اكتب ${field.label} الأول.`;
          errorEl.classList.remove('hidden');
          input.focus();
          return;
        }
        if (field.type === 'number' && value !== '') {
          const n = parseNum(value);
          if (Number.isNaN(n) || (field.min !== undefined && n < field.min)
            || (field.max !== undefined && n > field.max)) {
            input.classList.add('field-invalid');
            errorEl.textContent = `«${value}» مش رقم مظبوط في ${field.label} — اكتبه أرقام بس، زي 22000 أو ٢٢٠٠٠. اللي كتبته لسه موجود، صلحه وكمل.`;
            errorEl.classList.remove('hidden');
            input.focus();
            return;
          }
        }
        values[field.name] = value;
      }
      finish(values);
    });
    if (onOpen) onOpen(overlay, form);
    const first = overlay.querySelector('input, textarea, select, .dialog-choice.active, .dialog-confirm');
    if (first) first.focus();
  });
}
async function confirmDialog(title, message, confirmLabel = 'أيوه، كمّل') {
  const result = await openDialog({
    title, intro: message, fields: [], confirmLabel, cancelLabel: 'لا، إلغاء',
  });
  return result !== null;
}

/* ---------- سبب التصحيح لليوم المقفل ---------- */
let closedDayDates = [];
const CORRECTION_FORMS = {
  saleForm: 'sale', phoneForm: 'ph', accessoryForm: 'ac', paySupplierForm: 'paySup',
  expenseForm: 'exp', payDebtForm: 'payDebt', repairForm: 'rep',
  repairPaymentForm: 'rp', repairCostForm: 'rc',
};
function todayIso() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
function correctionNeededFor(dateValue) {
  const day = dateValue || todayIso();
  return closedDayDates.some((closed) => closed >= day);
}
function updateCorrectionVisibility() {
  document.querySelectorAll('.correction-box').forEach((box) => {
    // مفيش يوم مقفل أصلًا؟ الصندوق كله يختفي عشان ما يزحمش النموذج.
    box.classList.toggle('hidden', closedDayDates.length === 0);
    const dateInput = box.querySelector('.correction-date');
    const reasonWrap = box.querySelector('.correction-reason-wrap');
    const warning = box.querySelector('.correction-warning');
    const needed = correctionNeededFor(dateInput.value);
    reasonWrap.classList.toggle('hidden', !needed);
    warning.classList.toggle('hidden', !needed);
    if (needed) box.open = true;
  });
}
function injectCorrectionFields() {
  for (const [formId, prefix] of Object.entries(CORRECTION_FORMS)) {
    const form = $(formId);
    if (!form || form.querySelector('.correction-box')) continue;
    const box = document.createElement('details');
    box.className = 'more correction-box';
    box.innerHTML = `<summary>تاريخ العملية وسبب التصحيح</summary>
      <label>تاريخ العملية (سيبه فاضي لو النهاردة)
        <input id="${prefix}OpDate" class="correction-date" type="date"></label>
      <p class="preview preview-debt correction-warning hidden">
        اليوم ده مقفل، فالتسجيل محتاج سبب تصحيح مكتوب عشان يتوثق.</p>
      <label class="correction-reason-wrap hidden">سبب التصحيح
        <input id="${prefix}CorrectionReason" class="correction-reason"
          placeholder="مثال: اتسجلت متأخر بعد تقفيل اليوم"></label>`;
    const submit = form.querySelector('button[type=submit]');
    const scrollHost = form.querySelector('.summary-scroll');
    if (scrollHost) scrollHost.appendChild(box);
    else if (submit) form.insertBefore(box, submit);
    else form.appendChild(box);
    box.querySelector('.correction-date').addEventListener('input', updateCorrectionVisibility);
  }
  updateCorrectionVisibility();
}
function correctionArgs(prefix) {
  const dateEl = $(`${prefix}OpDate`);
  const reasonEl = $(`${prefix}CorrectionReason`);
  return {
    date: dateEl && dateEl.value ? dateEl.value : null,
    correctionReason: reasonEl && reasonEl.value.trim() ? reasonEl.value.trim() : null,
  };
}
async function refreshClosedDays() {
  try {
    const closings = await call(window.shopApi.listDayClosings);
    closedDayDates = closings.filter((c) => !c.reopened_at).map((c) => c.business_date);
  } catch { closedDayDates = []; }
  updateCorrectionVisibility();
}
injectCorrectionFields();

async function call(fn, ...args) {
  let current = args;
  // عمليات تحتاج تأكيدًا صريحًا (بيع بصفر/تحت التكلفة، خزنة بالسالب):
  // نسأل صاحب المحل، ولو وافق نعيد نفس الطلب بنفس مفتاح منع التكرار
  // مع علم التأكيد مفعّلًا. الرفض من الخدمة لا يسجل أي شيء.
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const result = await fn(...current);
    if (!result || result.ok !== false) return result ? result.data : result;
    const canConfirm = result.code === 'NEEDS_CONFIRMATION' && result.confirmFlag
      && current[0] && typeof current[0] === 'object';
    if (!canConfirm) {
      const closedDay = /مقفل.*سبب تصحيح|سبب تصحيح موثق/.test(result.error || '')
        && current[0] && typeof current[0] === 'object'
        && !current[0].correctionReason;
      if (!closedDay) throw new Error(result.error);
      const answer = await openDialog({
        title: 'اليوم مقفل',
        intro: `${result.error} اكتب سبب التصحيح وهنسجل العملية موثقة بيه.`,
        fields: [{ name: 'correctionReason', label: 'سبب التصحيح', type: 'textarea', required: true,
          placeholder: 'مثال: العملية حصلت قبل التقفيل واتسجلت متأخر' }],
        confirmLabel: 'سجّل بسبب التصحيح',
      });
      if (!answer) throw new Error('اتلغت العملية قبل التسجيل');
      current = [{ ...current[0], correctionReason: answer.correctionReason }];
      continue;
    }
    if (!await confirmDialog('محتاج تأكيدك', result.error, 'أيوه، كمّل')) {
      throw new Error('اتلغت العملية قبل التسجيل');
    }
    current = [{ ...current[0], [result.confirmFlag]: true }];
  }
  throw new Error('تعذر إتمام العملية بعد التأكيد');
}
function newKey() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
const val = (id) => $(id).value.trim();
const orNull = (id) => (val(id) === '' ? null : val(id));
function num(id) { const n = parseNum($(id).value); return Number.isFinite(n) ? n : 0; }

// معالج نماذج واحد لكل الشاشات: ينتظر نتيجة الحفظ فعليًا، يعرض رسالة
// نجاح عربية أو رسالة الخطأ الحقيقية، لا يمسح البيانات المدخلة إلا بعد
// نجاح الحفظ، ويمنع الإرسال مرتين أثناء ما الحفظ شغال.
function formHandler(id, fn, successText) {
  const form = $(id);
  const feedback = document.createElement('p');
  feedback.className = 'form-feedback hidden';
  feedback.setAttribute('role', 'alert');
  const submitBtn = form.querySelector('button[type=submit]');
  if (submitBtn) form.insertBefore(feedback, submitBtn); else form.appendChild(feedback);
  form.addEventListener('input', (event) => {
    event.target.classList?.remove('field-invalid');
    event.target.closest('label')?.querySelector('.field-error')?.remove();
    feedback.classList.add('hidden');
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (form.dataset.submitting === '1') return;
    feedback.classList.add('hidden');
    const badNumber = [...form.querySelectorAll('input[data-numeric="1"]')]
      .find((field) => field.value.trim() !== '' && Number.isNaN(parseNum(field.value)));
    if (badNumber) {
      badNumber.classList.add('field-invalid');
      feedback.textContent = `«${badNumber.value}» مش رقم مظبوط — اكتبه أرقام بس، زي 22000 أو ٢٢٠٠٠. اللي كتبته لسه موجود، صلحه وكمل.`;
      feedback.classList.remove('hidden');
      badNumber.focus();
      badNumber.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    const invalid = [...form.querySelectorAll('[required]')]
      .find((field) => !field.disabled && String(field.value || '').trim() === '');
    if (invalid) {
      invalid.classList.add('field-invalid');
      const label = invalid.closest('label');
      if (label && !label.querySelector('.field-error')) {
        const err = document.createElement('span');
        err.className = 'field-error';
        err.textContent = 'الخانة دي مطلوبة، كمّلها الأول.';
        label.appendChild(err);
      }
      feedback.textContent = 'فيه خانة مطلوبة فاضية، كمّلها الأول.';
      feedback.classList.remove('hidden');
      invalid.focus();
      invalid.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    form.dataset.submitting = '1';
    const btn = form.querySelector('button[type=submit]');
    const oldLabel = btn ? btn.textContent : '';
    if (btn) { btn.disabled = true; btn.textContent = 'بيتسجل…'; }
    try {
      const result = await fn();
      if (successText) {
        showMessage(typeof successText === 'function' ? successText(result) : successText, 'success');
      }
      form.reset();
    } catch (err) {
      feedback.textContent = `ما اتسجلش: ${err.message}`;
      feedback.classList.remove('hidden');
      feedback.scrollIntoView({ behavior: 'smooth', block: 'center' });
      showMessage(`ما اتسجلش: ${err.message}`, 'error');
    } finally {
      delete form.dataset.submitting;
      if (btn) { btn.disabled = false; btn.textContent = oldLabel; }
    }
  });
}

/* ---------- وسائل دفع بأزرار بدل قائمة منسدلة ---------- */
const payMethod = {};
const savedPayMethods = (() => {
  try { return JSON.parse(window.localStorage.getItem('phoneShopPayMethods') || '{}'); }
  catch { return {}; }
})();
document.querySelectorAll('[data-pay-group]').forEach((group) => {
  const name = group.dataset.payGroup;
  payMethod[name] = ['cash', 'vodafone', 'instapay'].includes(savedPayMethods[name])
    ? savedPayMethods[name] : 'cash';
  group.querySelectorAll('.pay-btn').forEach((btn) => {
    const active = btn.dataset.method === payMethod[name];
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    btn.addEventListener('click', () => {
      payMethod[name] = btn.dataset.method;
      savedPayMethods[name] = payMethod[name];
      try { window.localStorage.setItem('phoneShopPayMethods', JSON.stringify(savedPayMethods)); } catch { /* تفضيل واجهة بس */ }
      group.querySelectorAll('.pay-btn').forEach((b) => {
        const on = b === btn;
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    });
  });
});

/* ---------- اختيارات جاهزة (chips) ---------- */
function chipGroup(containerId, items, { multi = false, initial = [], onChange = null } = {}) {
  const box = $(containerId);
  const selected = new Set(initial);
  box.innerHTML = items.map((item) => {
    const value = typeof item === 'string' ? item : item.value;
    const label = typeof item === 'string' ? item : item.label;
    return `<button type="button" class="chip${selected.has(value) ? ' active' : ''}"
      data-chip-value="${esc(value)}" aria-pressed="${selected.has(value)}">${esc(label)}</button>`;
  }).join('');
  box.querySelectorAll('[data-chip-value]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const value = btn.dataset.chipValue;
      if (multi) {
        if (selected.has(value)) selected.delete(value); else selected.add(value);
      } else {
        // اختيار واحد إجباري: الدوس على المختار تاني ما يلغيهوش،
        // عشان المساحة/الحالة/الدفع ما يبقوش من غير اختيار من غير ما ياخد باله.
        selected.clear();
        selected.add(value);
      }
      box.querySelectorAll('[data-chip-value]').forEach((b) => {
        const on = selected.has(b.dataset.chipValue);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
      if (onChange) onChange([...selected], value);
    });
  });
  return {
    values: () => [...selected],
    value: () => ([...selected][0] || null),
    set(values) {
      selected.clear();
      (values || []).forEach((v) => selected.add(v));
      box.querySelectorAll('[data-chip-value]').forEach((b) => {
        const on = selected.has(b.dataset.chipValue);
        b.classList.toggle('active', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
      });
    },
    clear() { this.set([]); },
  };
}

/* ---------- منتقي عميل / مورد: آخر ناس أولًا + إضافة سريعة ---------- */
function personPicker(containerId, {
  kind, supplierType = null, allowNone = true, noneLabel = 'من غير اسم',
  searchPlaceholder = 'دوّر بالاسم أو الرقم…',
} = {}) {
  const box = $(containerId);
  let selected = null;
  let people = [];
  box.innerHTML = `
    <div class="picker">
      <label>دوّر واختار
        <input type="search" class="picker-search" placeholder="${esc(searchPlaceholder)}">
      </label>
      <div class="picker-list"></div>
      <div class="quick-add">
        <label>اسم جديد<input type="text" class="qa-name" placeholder="الاسم"></label>
        <label>رقم الهاتف (اختياري)<input type="tel" class="qa-phone" placeholder="01xxxxxxxxx"></label>
        <button type="button" class="secondary qa-add">إضافة واختيار</button>
      </div>
    </div>`;
  const searchInput = box.querySelector('.picker-search');
  const listEl = box.querySelector('.picker-list');

  function balanceHtml(p) {
    if (kind === 'customer') {
      const parts = [];
      if (p.open_debt_piasters > 0) parts.push(`<span class="balance-red">عليه ${money(p.open_debt_piasters)}</span>`);
      if (p.credit_piasters > 0) parts.push(`<span class="balance-green">له رصيد ${money(p.credit_piasters)}</span>`);
      return parts.join(' ');
    }
    return p.balance_owed_piasters > 0
      ? `<span class="balance-red">له ${money(p.balance_owed_piasters)}</span>` : '';
  }
  function render() {
    const noneRow = allowNone
      ? `<button type="button" class="picker-row${selected === null ? ' selected' : ''}" data-pick-none="1">
           <span>${esc(noneLabel)}</span></button>` : '';
    const rows = people.map((p) => `
      <button type="button" class="picker-row${selected && selected.id === p.id ? ' selected' : ''}"
        data-pick-id="${esc(p.id)}">
        <span>${esc(p.name)}${p.phone ? `<br><span class="p-sub">${esc(p.phone)}</span>` : ''}
        ${kind === 'supplier' ? `<span class="badge gray">${SUPPLIER_TYPE_LABEL[p.type] || ''}</span>` : ''}</span>
        <span>${balanceHtml(p)}</span>
      </button>`).join('');
    listEl.innerHTML = noneRow + rows
      || emptyState('مفيش حد لسه', 'ضيف الاسم ورقم الهاتف من تحت ودوس إضافة واختيار.', '', '', true);
    listEl.querySelectorAll('[data-pick-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        selected = people.find((p) => p.id === btn.dataset.pickId) || null;
        render();
      });
    });
    const noneBtn = listEl.querySelector('[data-pick-none]');
    if (noneBtn) noneBtn.addEventListener('click', () => { selected = null; render(); });
  }
  async function reload() {
    try {
      people = kind === 'customer'
        ? await call(window.shopApi.listCustomers, searchInput.value, { recentFirst: true })
        : await call(window.shopApi.listSuppliers,
          { search: searchInput.value, type: supplierType, recentFirst: true });
      if (selected) selected = people.find((p) => p.id === selected.id) || selected;
      render();
    } catch (err) { showMessage(err.message); }
  }
  let timer = null;
  searchInput.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(reload, 200);
  });
  box.querySelector('.qa-add').addEventListener('click', async () => {
    const name = box.querySelector('.qa-name').value.trim();
    const phone = box.querySelector('.qa-phone').value.trim() || null;
    if (!name) { showMessage('اكتب الاسم الأول وبعدين دوس إضافة واختيار'); return; }
    try {
      const created = kind === 'customer'
        ? await call(window.shopApi.createCustomer, { name, phone, idempotencyKey: newKey() })
        : await call(window.shopApi.createSupplier,
          { name, phone, type: supplierType || 'goods', idempotencyKey: newKey() });
      box.querySelector('.qa-name').value = '';
      box.querySelector('.qa-phone').value = '';
      searchInput.value = '';
      await reload();
      selected = people.find((p) => p.id === created.id) || { id: created.id, name, phone };
      render();
      showMessage(`اتضاف ${name} واتختار ✓`);
    } catch (err) { showMessage(err.message); }
  });
  render();
  return {
    reload,
    getSelected: () => selected,
    clear() { selected = null; searchInput.value = ''; render(); },
    selectById(id) {
      selected = people.find((p) => p.id === id) || null;
      render();
    },
  };
}

/* أزرار مبلغ سريع: الكل / النص، من المتبقي في القائمة اللي في نفس النموذج */
document.querySelectorAll('[data-quick-amount]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const [inputId, ratio] = btn.dataset.quickAmount.split(':');
    const form = btn.closest('form');
    const select = form ? form.querySelector('select') : null;
    const option = select ? select.selectedOptions[0] : null;
    let remaining = option ? Number(option.dataset.remaining || 0) : 0;
    if (!remaining && inputId === 'payDebtAmount'
      && typeof debtsCache !== 'undefined') {
      const debt = debtsCache.find((d) => d.id === debtSelectedId);
      remaining = debt ? debt.remaining_amount_piasters : 0;
    }
    if (remaining > 0) $(inputId).value = String(Math.round(remaining * Number(ratio)) / 100);
  });
});

function taxBadge(taxStatus) {
  return `<span class="badge ${TAX_BADGE[taxStatus] || 'red'}">${TAX_LABEL[taxStatus] || TAX_LABEL.unpaid}</span>`;
}
const BRAND_PATTERNS = [
  [/iphone|آيفون|ايفون/i, 'آيفون'], [/samsung|سامسونج|galaxy/i, 'سامسونج'],
  [/xiaomi|redmi|poco|شاومي/i, 'شاومي'], [/oppo|أوبو|اوبو/i, 'أوبو'],
  [/realme|ريلمي/i, 'ريلمي'], [/vivo|فيفو/i, 'فيفو'],
  [/honor|هونر/i, 'هونر'], [/infinix|إنفينكس|انفينكس/i, 'إنفينكس'],
  [/tecno|تكنو/i, 'تكنو'], [/nokia|نوكيا/i, 'نوكيا'], [/huawei|هواوي/i, 'هواوي'],
];
function brandOf(model) {
  for (const [pattern, label] of BRAND_PATTERNS) {
    if (pattern.test(String(model || ''))) return label;
  }
  return String(model || '').trim().split(/\s+/)[0] || 'أخرى';
}
function ageBadge(days) {
  const d = Number(days) || 0;
  if (d >= 60) return `<span class="badge red">قاعد من زمان ${d} يوم</span>`;
  if (d >= 30) return `<span class="badge amber">في المخزن ${d} يوم</span>`;
  if (d >= 7) return `<span class="badge gray">في المخزن ${d} يوم</span>`;
  return '';
}
/* سطر جهاز مضغوط للبيع: ٦-٨ أجهزة باينة من غير سكرول،
   والموديل والبطارية والضريبة والسعر والربح في سطر واحد. */
function phoneCardHtml(p, { selected = false, showProfit = true } = {}) {
  return `
    <span class="d-main">
      <span class="d-model">${esc(p.model)}</span>
      <span class="d-meta">${esc(p.storage || 'مساحة غير مسجلة')}
        ${p.battery_percent === null || p.battery_percent === undefined ? '• بطارية مش مقاسة' : `• بطارية ${p.battery_percent}%`}
        ${p.condition ? `• ${esc(p.condition)}` : ''} • IMEI: ${esc(p.imei1)}</span>
      ${p.battery_percent === null || p.battery_percent === undefined ? '' : `<span class="battery-bar mini ${p.battery_percent < 75 ? 'low' : p.battery_percent < 85 ? 'mid' : ''}"><span class="${batteryWidthClass(p.battery_percent)}"></span></span>`}
      <span class="d-badges">${taxBadge(p.tax_status)} ${ageBadge(p.days_in_stock)}
        ${selected ? '<span class="badge green">اتختار ✓</span>' : ''}</span>
    </span>
    <span class="d-side">
      <span class="d-price">${money(p.sale_price_piasters)}</span>
      ${showProfit ? `<span class="d-profit">شراء ${money(p.purchase_cost_piasters)} •
        ربح ${money(p.expected_profit_piasters)}</span>` : ''}
    </span>`;
}

/* ---------- التنقل ---------- */
const TABS = ['home', 'sale', 'purchase', 'stock', 'repairs', 'debts',
  'treasury', 'reports', 'audit', 'settings'];
let currentTab = 'home';
const SCREEN_TITLES = {
  home: 'الرئيسية', sale: 'بيع — هتبيع إيه؟', purchase: 'شراء',
  stock: 'المخزن', repairs: 'الصيانة', debts: 'الديون', treasury: 'الخزنة',
  reports: 'التقارير', audit: 'حصل إيه؟', settings: 'الإعدادات والنسخة الاحتياطية',
};
function gotoTab(tab) {
  if (['reports', 'audit', 'settings'].includes(tab)) {
    $('moreNav').classList.remove('hidden');
    $('moreNavBtn').setAttribute('aria-expanded', 'true');
  }
  $('screenTitle').textContent = SCREEN_TITLES[tab] || tab;
  const titleIcons = { home: 'i-home', sale: 'i-cart', purchase: 'i-phone', stock: 'i-box', repairs: 'i-wrench', debts: 'i-money', treasury: 'i-bank', reports: 'i-chart', audit: 'i-list', settings: 'i-gear' };
  $('screenTitleIcon').setAttribute('href', `#${titleIcons[tab] || 'i-home'}`);
  document.querySelectorAll('#mainNav [data-tab]').forEach((b) => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    if (active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  });
  for (const t of TABS) $(`tab-${t}`).classList.toggle('hidden', t !== tab);
  currentTab = tab;
  // «شراء» بتفتح على شراء المستعمل على طول، والإكسسوارات والموردين تبويبات صغيرة.
  if (tab === 'purchase') showPurchasePanel('buyPhone');
  $('topSearch').placeholder = tab === 'stock'
    ? 'دوّر في المخزن بـIMEI أو الموديل…'
    : 'دوّر برقم IMEI أو اسم عميل أو موديل…';
  const refresh = {
    home: refreshStatus, stock: refreshStock, purchase: refreshPurchaseSection,
    sale: refreshSaleSection, debts: refreshDebtsSection, repairs: refreshRepairsSection,
    treasury: refreshTreasurySection, reports: refreshReports, audit: refreshAudit,
    settings: refreshSettings,
  }[tab];
  if (refresh) refresh();
  window.scrollTo({ top: 0 });
}
document.querySelectorAll('#mainNav [data-tab]').forEach((btn) => {
  btn.addEventListener('click', () => gotoTab(btn.dataset.tab));
});
$('moreNavBtn').addEventListener('click', () => {
  const open = $('moreNav').classList.toggle('hidden') === false;
  $('moreNavBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
});
document.querySelectorAll('[data-goto]').forEach((btn) => {
  btn.addEventListener('click', () => gotoTab(btn.dataset.goto));
});

/* ---------- الرئيسية والبحث الشامل ---------- */
function treasuryCellsHtml(balances) {
  return ['cash', 'vodafone', 'instapay'].map((method) => `
    <button type="button" class="treasury-cell${balances[method] < 0 ? ' negative' : ''}"
      data-empty-goto="treasury" aria-label="افتح الخزنة — ${METHOD_LABEL[method]}">
      <span class="t-label">${METHOD_LABEL[method]}</span>
      <span class="t-value">${money(balances[method])}</span>
      <span class="t-go">افتح الخزنة ←</span>
    </button>`).join('');
}
async function refreshStatus() {
  try {
    const status = await window.shopApi.getStatus();
    refreshClosedDays();
    $('shopName').textContent = status.shopName;
    document.title = status.shopName;
    const now = new Date();
    const hour = now.getHours();
    const dayText = now.toLocaleDateString('ar-EG',
      { weekday: 'long', day: 'numeric', month: 'long' });
    $('homeGreeting').textContent = '';
    $('demoBanner').classList.toggle('hidden', !status.isDemo);
    const d = status.dashboard;
    if (d) {
      // أرقام قليلة وكلها بتتداس وتودي لشاشتها على طول.
      const kpis = [
        ['مبيعات النهارده', money(d.salesTodayPiasters),
          `ربحها ${money(d.salesProfitTodayPiasters)} - تحصيل ${money(d.collectionsTodayPiasters)}`, 'sale'],
        ['ديون العملاء', money(d.totalCustomerDebtsPiasters),
          d.debtsCount ? `${d.debtsCount} دين مفتوح، القادم الأول` : 'مفيش ديون مفتوحة', 'debts'],
        ['صيانة في المحل', `${d.repairsInShop} جهاز`,
          d.repairsExternal ? 'عند حد محل خارجي' : (d.repairsReady ? `${d.repairsReady} جاهز للتسليم` : 'كلها في المحل'),
          'repairs'],
        ['قيمة المخزون', money(d.stockValuePiasters),
          d.longStayingCount ? `${d.longStayingCount} جهاز قاعد 30 يوم+` : 'بسعر الشراء، وبيتحرك كويس', 'stock'],
      ];
      const kpiIcons = ['i-cart', 'i-money', 'i-wrench', 'i-box'];
      $('dashboard').innerHTML = kpis.map(([label, value, sub, goto], i) => `
        <button type="button" class="kpi" data-empty-goto="${goto}">
          <svg class="kpi-icon" aria-hidden="true"><use href="#${kpiIcons[i]}"></use></svg>
          <span class="kpi-label">${label}</span>
          <span class="kpi-value" >${value}</span>
          <span class="kpi-sub" >${sub}</span>
          <span class="kpi-go" >افتح ←</span>
        </button>`).join('');
      const alerts = [];
      if (d.repairSettlementDuePiasters > 0) {
        const names = d.fixedRepairShopNames || {};
        alerts.push({
          text: `تسوية محلات الصيانة المستحقة ${money(d.repairSettlementDuePiasters)}`
            + ` (${names.parts || 'محل قطع الغيار'} ${money(d.partsShopDuePiasters || 0)}`
            + ` • ${names.external || 'محل الصيانة الخارجية'} ${money(d.externalShopDuePiasters || 0)})`,
          goto: 'repairs', cls: '',
        });
      }
      try {
        const orders = await call(window.shopApi.listRepairs, {});
        const overdue = orders.filter((r) =>
          !['delivered', 'not_repaired', 'cancelled', 'ready'].includes(r.status)
          && repairAgeDays(r.received_at) >= 3);
        const ready = orders.filter((r) => r.status === 'ready');
        if (overdue.length) alerts.unshift({ text: `تنبيه: ${overdue.length} طلب صيانة قاعد 3 أيام أو أكتر`, goto: 'repairs', cls: 'alert-danger' });
        if (ready.length) alerts.push({ text: `✓ ${ready.length} جهاز صيانة جاهز للتسليم`, goto: 'repairs', cls: '' });
      } catch { /* التنبيهات الإضافية لا توقف الرئيسية */ }
      if (d.supplierDuesPiasters > 0) {
        alerts.push({
          text: `فواتير عليك للموردين والمحلات ${money(d.supplierDuesPiasters)}`,
          goto: 'purchase:suppliers', cls: '',
        });
      }
      if (d.lowStockCount > 0) {
        alerts.push({
          text: `${d.lowStockCount} صنف إكسسوار قرب يخلص — شوف آخر مورد وسعر وانسخ طلب`,
          goto: 'stock', cls: 'alert-danger',
        });
      }
      if (d.backupReminder) {
        alerts.push({ text: 'محتاج تعمل نسخة احتياطية وتحطها على فلاشة بره اللابتوب', goto: 'settings', cls: 'alert-danger' });
      }
      $('homeWarnings').innerHTML = alerts.length
        ? `<div class="card tasks-card"><h3 class="tasks-title"><svg class="head-icon" aria-hidden="true"><use href="#i-bell"></use></svg>المهام والتنبيهات</h3><div class="alert-list">${alerts.map((a) => `
            <button type="button" class="alert-card ${a.cls}" data-empty-goto="${a.goto}">
              <span class="alert-text"><svg class="alert-info" aria-hidden="true"><use href="#i-info"></use></svg><span>${esc(a.text)}</span></span><span class="alert-go">افتح</span>
            </button>`).join('')}</div></div>` : '';
    }
    if (!status.integrity.ok) {
      showMessage('تنبيه: فيه مشكلة في حفظ البيانات، اعمل نسخة احتياطية من الإعدادات وكلّم اللي عمل البرنامج.');
    }
    refreshHeldSales();
  } catch (err) {
    showMessage(String(err.message || err));
  }
}

async function runGlobalSearch(query) {
  const text = String(query || '').trim();
  const box = $('homeSearchResults');
  if (!text) { box.innerHTML = ''; return; }
  try {
    const r = await call(window.shopApi.globalSearch, text);
    const groups = [];
    if (r.phones.length) {
      groups.push(`<div class="search-group"><h4>موبايلات في المخزن — دوس يحطه في البيعة على طول</h4>
        ${r.phones.map((p) => `<button type="button" class="result-row" data-search-sale="${esc(p.entry_id)}">
          <span>${esc(p.model)} • ${esc(p.storage || '')} • بطارية ${p.battery_percent ?? '—'}%</span>
          <span>${taxBadge(p.tax_status)} <strong>${money(p.sale_price_piasters)}</strong></span>
        </button>`).join('')}</div>`);
    }
    if (r.devices.length) {
      groups.push(`<div class="search-group"><h4>أجهزة — دوس لتاريخ الجهاز</h4>
        ${r.devices.map((d) => `<button type="button" class="result-row" data-search-device="${esc(d.imei1)}">
          <span>${esc(d.model)}</span><span class="muted">IMEI: ${esc(d.imei1)}</span>
        </button>`).join('')}</div>`);
    }
    if (r.customers.length) {
      groups.push(`<div class="search-group"><h4>عملاء — دوس يفتح دينه للتحصيل</h4>
        ${r.customers.map((c) => `<button type="button" class="result-row" data-search-customer="${esc(c.id)}">
          <span>${esc(c.name)}${c.phone ? ` • ${esc(c.phone)}` : ''}</span>
          ${c.open_debt_piasters > 0 ? `<span class="balance-red">عليه ${money(c.open_debt_piasters)}</span>` : '<span class="muted">مفيش دين</span>'}
        </button>`).join('')}</div>`);
    }
    if (r.suppliers.length) {
      groups.push(`<div class="search-group"><h4>موردون ومحلات صيانة — دوس للفتح</h4>
        ${r.suppliers.map((s) => `<button type="button" class="result-row" data-search-supplier="${esc(s.id)}" data-search-fixed="${s.fixed_role ? '1' : ''}">
          <span>${esc(s.name)} <span class="badge gray">${SUPPLIER_TYPE_LABEL[s.type] || ''}</span></span>
          ${s.balance_owed_piasters > 0 ? `<span class="balance-red">له ${money(s.balance_owed_piasters)}</span>` : '<span class="muted">مفيش مستحق</span>'}
        </button>`).join('')}</div>`);
    }
    if (r.repairs.length) {
      groups.push(`<div class="search-group"><h4>طلبات صيانة — دوس يفتح الطلب نفسه</h4>
        ${r.repairs.map((o) => `<button type="button" class="result-row" data-search-repair="${esc(o.id)}">
          <span>طلب ${o.order_number} — ${esc(o.customer_name || '')} — ${esc(o.device_description)}</span>
          <span class="badge blue">${REPAIR_STATUS_LABEL[o.status] || esc(o.status)}</span>
        </button>`).join('')}</div>`);
    }
    box.innerHTML = groups.join('') || emptyState('مفيش نتائج مطابقة', 'جرّب رقم IMEI كامل أو جزء من الاسم أو الموديل.', 'بيع', 'sale');
    box.querySelectorAll('[data-search-sale]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phone = r.phones.find((x) => x.entry_id === btn.dataset.searchSale);
        if (phone) sellPhoneFromStock(phone);
      });
    });
    box.querySelectorAll('[data-search-customer]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        gotoTab('debts');
        await refreshDebtsSection();
        const debt = debtsCache.find((d) => d.customer_id === btn.dataset.searchCustomer);
        if (debt) { selectDebt(debt.id, true); showMessage(`دين ${debt.customer_name} جاهز للتحصيل ✓`); }
        else showMessage('العميل ده مفيش عليه دين مفتوح.');
      });
    });
    box.querySelectorAll('[data-search-supplier]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (btn.dataset.searchFixed) {
          gotoTab('repairs');
          $('settlementDetails').open = true;
          return;
        }
        gotoTab('purchase');
        showPurchasePanel('suppliers');
        await refreshPurchaseSection();
        supplierSelectedId = btn.dataset.searchSupplier;
        renderSupplierDetails();
        document.querySelectorAll('[data-select-supplier]').forEach((b) => {
          const on = b.dataset.selectSupplier === supplierSelectedId;
          b.classList.toggle('selected', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
      });
    });
    box.querySelectorAll('[data-search-repair]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        gotoTab('repairs');
        repairSelectedId = btn.dataset.searchRepair;
        await refreshRepairsSection();
        repairSelectedId = btn.dataset.searchRepair;
        renderRepairDetails();
      });
    });
    box.querySelectorAll('[data-search-device]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('historyImei').value = btn.dataset.searchDevice;
        gotoTab('audit');
        $('deviceHistoryForm').requestSubmit();
      });
    });
    box.querySelectorAll('[data-search-goto]').forEach((btn) => {
      btn.addEventListener('click', () => gotoTab(btn.dataset.searchGoto));
    });
  } catch (err) { showMessage(err.message); }
}
function topSearchGo() {
  if (currentTab === 'stock') { refreshStock(); return; }
  gotoTab('home');
  runGlobalSearch($('topSearch').value);
}
$('topSearchBtn').addEventListener('click', topSearchGo);
$('topSearch').addEventListener('keydown', (e) => { if (e.key === 'Enter') topSearchGo(); });
let topSearchTimer = null;
$('topSearch').addEventListener('input', () => {
  if (currentTab !== 'stock') return;
  clearTimeout(topSearchTimer);
  topSearchTimer = setTimeout(refreshStock, 200);
});

async function backupFlow() {
  try {
    const result = await window.shopApi.createBackup();
    if (result.canceled) return;
    showMessage(`تم حفظ النسخة الاحتياطية في: ${result.filePath} — انقلها لفلاشة أو مكان خارج الجهاز.`);
    await refreshStatus();
  } catch (err) {
    showMessage(`فشل حفظ النسخة الاحتياطية: ${err.message}`);
  }
}
async function restoreFlow() {
  try {
    const result = await window.shopApi.restoreBackup();
    if (result.canceled) return;
    showMessage('تم استرجاع النسخة الاحتياطية بنجاح.');
    await refreshStatus();
  } catch (err) {
    showMessage(`فشل الاسترجاع، والبيانات الحالية كما هي: ${err.message}`);
    await refreshStatus();
  }
}
$('backupBtn2').addEventListener('click', backupFlow);
$('restoreBtn2').addEventListener('click', restoreFlow);

/* ---------- المخزن: سطور موديلات مضغوطة، دوس يفتح الأجهزة ----------
   من غير كروت ملخص ولا بحث مكرر: بحث الشاشة اللي فوق بيفلتر هنا،
   وسطر واحد فوق بيقول العدد والقيمة. */
let stockFilter = 'all';
const stockFilterChips = chipGroup('stockFilters', [
  { value: 'all', label: 'الكل' },
  { value: 'paid', label: 'ضريبة مدفوعة' },
  { value: 'unpaid', label: 'ضريبة مش مدفوعة' },
], {
  initial: ['all'],
  onChange: (values) => { stockFilter = values[0] || 'all'; refreshStock(); },
});
let stockCache = { phones: [], accessories: [] };
const stockExpanded = new Set();
const stockCollapsed = new Set();
$('stockAddBtn').addEventListener('click', async () => {
  const result = await openDialog({
    title: 'هتضيف إيه للمخزون؟',
    fields: [{ name: 'kind', label: 'نوع الإضافة', type: 'radio', required: true,
      value: 'accessory',
      options: [
        { value: 'accessory', label: 'إكسسوار', sub: 'سماعة / شاحن / اسكرينة / جراب بالكمية' },
        { value: 'phone', label: 'موبايل مستعمل', sub: 'جهاز واحد ببطاريته وضريبته' },
      ] }],
    confirmLabel: 'كمّل',
  });
  if (!result) return;
  gotoTab('purchase');
  showPurchasePanel(result.kind === 'accessory' ? 'buyAccessory' : 'buyPhone');
  setTimeout(() => $(result.kind === 'accessory' ? 'acName' : 'phModel')?.focus(), 50);
});

function stockGroupKey(phone) {
  return `${phone.model}||${phone.storage || ''}`;
}
function sellPhoneFromStock(phone) {
  const key = `device:${phone.entry_id}`;
  if (!saleCart.has(key)) {
    saleCart.set(key, {
      type: 'device', id: phone.entry_id, name: phone.model,
      meta: `${phone.storage || ''} • بطارية ${phone.battery_percent ?? 'مش مقاسة'}${phone.battery_percent == null ? '' : '%'} • IMEI ${phone.imei1}`,
      taxStatus: phone.tax_status, price: phone.sale_price_piasters / 100,
      startPrice: phone.sale_price_piasters / 100,
      cost: phone.purchase_cost_piasters / 100, qty: 1, maxQty: 1,
    });
  }
  activeSaleLineKey = key;
  salePayTouched = false;
  $('saleSearch').value = '';
  setSaleCategory('phone');
  gotoTab('sale');
  renderSaleSummary();
  showMessage(`اتحط ${phone.model} في البيعة ✓ عدّل السعر النهائي المتفق عليه من الشريط اللي تحت أو تحت الجهاز، ودوس «سجّل البيعة»`);
}
function sellAccessoryFromStock(accessory) {
  const key = `accessory:${accessory.id}`;
  const line = saleCart.get(key) || {
    type: 'accessory', id: accessory.id, name: accessory.name, meta: 'إكسسوار',
    price: accessory.sale_price_piasters / 100,
    startPrice: accessory.sale_price_piasters / 100,
    cost: accessory.avg_cost_piasters / 100, qty: 0, maxQty: accessory.quantity,
  };
  line.qty = Math.min(accessory.quantity, line.qty + 1);
  saleCart.set(key, line);
  activeSaleLineKey = key;
  salePayTouched = false;
  const category = ['headset', 'charger', 'screen', 'case']
    .find((cat) => accessoryMatchesCategory(accessory, cat)) || 'other';
  $('saleSearch').value = '';
  setSaleCategory(category);
  gotoTab('sale');
  renderSaleSummary();
  showMessage(`اتحطت واحدة «${accessory.name}» في البيعة ✓ عدّل السعر النهائي المتفق عليه من الشريط اللي تحت`);
}

/* قرب يخلص: آخر مورد وآخر سعر، ونص طلب جاهز للنسخ لكل مورد. */
function renderLowStock(accessories) {
  const box = $('lowStockList');
  if (!box) return;
  const low = (accessories || []).filter((a) => a.low_stock);
  const summary = document.querySelector('#lowStockPanel > summary strong');
  if (summary) {
    summary.textContent = low.length
      ? `قرب يخلص — اطلب من المورد (${low.length} صنف)` : 'قرب يخلص — اطلب من المورد';
  }
  if (!low.length) {
    box.innerHTML = emptyState('مفيش إكسسوار قرب يخلص', 'كل الكميات فوق حد التنبيه.', '', '', true);
    return;
  }
  const groups = new Map();
  for (const a of low) {
    const key = a.last_supplier_name || 'من غير مورد مسجل';
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(a);
  }
  box.innerHTML = [...groups.entries()].map(([supplier, items]) => `
    <div class="low-stock-group">
      <div class="low-stock-head">
        <strong>${esc(supplier)}</strong>
        <button type="button" class="secondary" data-copy-order="${esc(supplier)}">انسخ نص الطلب</button>
      </div>
      ${items.map((a) => `<div class="stock-row stock-accessory-row">
        <span class="stock-row-main"><strong>${esc(a.name)}</strong>
          <span class="muted">آخر سعر شراء ${a.last_unit_cost_piasters == null
            ? 'مش مسجل' : money(a.last_unit_cost_piasters)} للواحدة</span></span>
        <span class="badge amber">المتاح ${a.quantity} — قرب يخلص</span>
        <button type="button" class="secondary" data-low-buy="${esc(a.id)}">اشتري</button>
      </div>`).join('')}
    </div>`).join('');
  box.querySelectorAll('[data-copy-order]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const items = groups.get(btn.dataset.copyOrder) || [];
      const lines = items.map((a) => `- ${a.name}: عايز كمية جديدة`
        + `${a.last_unit_cost_piasters == null ? '' : ` (آخر سعر كان ${money(a.last_unit_cost_piasters)} للواحدة)`}`
        + ` — المتاح عندي ${a.quantity}`);
      const text = `أهلًا ${btn.dataset.copyOrder}، عايز أطلب:\n${lines.join('\n')}\nشكرًا.`;
      try {
        await navigator.clipboard.writeText(text);
        showMessage('اتنسخ نص الطلب ✓ الصقه للمورد بنفسك');
      } catch {
        showMessage('ما اتنسخش تلقائيًا، انسخ من الشاشة يدويًا.');
      }
    });
  });
  box.querySelectorAll('[data-low-buy]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const a = low.find((x) => x.id === btn.dataset.lowBuy);
      if (!a) return;
      gotoTab('purchase');
      showPurchasePanel('buyAccessory');
      await refreshPurchaseSection();
      $('acName').value = a.name;
      if (a.last_unit_cost_piasters != null) $('acUnitCost').value = String(a.last_unit_cost_piasters / 100);
      if (a.sale_price_piasters) $('acSalePrice').value = String(a.sale_price_piasters / 100);
      if (a.last_supplier_id) {
        $('acSupplierDetails').open = true;
        acSupplierPicker.selectById(a.last_supplier_id);
      }
      updateAccessoryPreview();
      $('acQty').focus();
      showMessage(`جاهز تشتري «${a.name}» بآخر سعر ومورد ✓ اكتب الكمية بس`);
    });
  });
}

async function editStartingPriceFlow({ phone = null, accessory = null } = {}) {
  const name = phone ? phone.model : accessory.name;
  const current = (phone ? phone.sale_price_piasters : accessory.sale_price_piasters) / 100;
  const cost = (phone ? phone.purchase_cost_piasters : accessory.avg_cost_piasters) / 100;
  const answer = await openDialog({
    title: `سعر بداية بيع «${name}»`,
    intro: 'ده سعر بداية البيع، والسعر النهائي المتفق عليه وقت البيع هو اللي هيتحسب.',
    fields: [{ name: 'price', label: 'سعر بداية البيع (جنيه)', type: 'number',
      min: 0, step: 100, value: current, required: true,
      help: `التكلفة ${egp(cost)} — الربح المتوقع بسعر البداية ${egp(current - cost)}.` }],
    confirmLabel: 'احفظ سعر البداية',
  });
  if (!answer) return;
  try {
    await call(window.shopApi.updateStartingPrice, {
      deviceEntryId: phone ? phone.entry_id : null,
      accessoryId: accessory ? accessory.id : null,
      price: answer.price, idempotencyKey: newKey(),
    });
    showMessage(`اتعدّل سعر بداية «${name}» لـ${egp(parseNum(answer.price))} ✓`);
    await refreshStock();
  } catch (err) { showMessage(`ما اتعدّلش السعر: ${err.message}`); }
}
async function refreshStock() {
  try {
    const query = $('topSearch').value.trim();
    const [filtered, all] = await Promise.all([
      call(window.shopApi.listStock, query),
      query ? call(window.shopApi.listStock, '') : Promise.resolve(null),
    ]);
    const totals = all || filtered;
    stockCache = filtered;
    const { phones, accessories } = filtered;
    const shown = (stockFilter === 'all' ? [...phones]
      : phones.filter((x) => x.tax_status === stockFilter)).sort(comparePhonesForSale);
    const stockValue = totals.phones.reduce((a, x) => a + x.purchase_cost_piasters, 0)
      + totals.accessories.reduce((a, x) => a + x.quantity * x.avg_cost_piasters, 0);
    $('stockLine').textContent =
      `${totals.phones.length} موبايل • ${totals.accessories.length} صنف إكسسوار`
      + ` • قيمة المخزون بسعر الشراء ${money(stockValue)}`
      + (query ? ` • نتائج البحث: ${shown.length} موبايل و${accessories.length} صنف` : '');

    // تجميع بالموديل والمساحة: سطر واحد لكل مجموعة، والعدد والسعر باينين.
    const groups = new Map();
    for (const phone of shown) {
      const key = stockGroupKey(phone);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(phone);
    }
    const searching = query !== '' || stockFilter !== 'all';
    $('stockPhones').innerHTML = groups.size
      ? [...groups.entries()].map(([key, units]) => {
        const first = units[0];
        const prices = units.map((u) => u.sale_price_piasters);
        const minPrice = Math.min(...prices);
        const maxPrice = Math.max(...prices);
        const priceText = minPrice === maxPrice
          ? money(minPrice) : `${money(minPrice)} – ${money(maxPrice)}`;
        const open = stockExpanded.has(key) || (searching && !stockCollapsed.has(key));
        return `<div class="stock-group">
          <button type="button" class="stock-row" data-stock-group="${esc(key)}"
            aria-expanded="${open}">
            <span class="stock-row-main"><strong>${esc(first.model)}</strong>
              ${first.storage ? `<span class="muted">${esc(first.storage)}</span>` : ''}</span>
            <span class="badge gray">المتاح ${units.length}</span>
            ${ageBadge(Math.max(...units.map((u) => u.days_in_stock || 0)))}
            <span class="stock-row-price">${priceText}</span>
            <span class="stock-row-arrow" aria-hidden="true">${open ? '▾' : '▸'}</span>
          </button>
          ${open ? `<div class="stock-units">${units.map((u) => `
            <div class="stock-unit${(u.days_in_stock || 0) >= 30 ? ' long-staying' : ''}">
              <div class="stock-unit-main">
                <strong>بطارية ${u.battery_percent ?? '—'}%</strong>
                ${u.condition ? `<span class="muted">${esc(u.condition)}</span>` : ''}
                ${taxBadge(u.tax_status)} ${ageBadge(u.days_in_stock)}
                <span class="muted">IMEI: ${esc(u.imei1)}</span>
                <span class="muted">شراء ${money(u.purchase_cost_piasters)}
                  • بداية بيع ${money(u.sale_price_piasters)}
                  • ربح متوقع ${money(u.expected_profit_piasters)}</span>
              </div>
              <button type="button" class="secondary stock-price-btn"
                data-stock-price-phone="${esc(u.entry_id)}">عدّل سعر البداية</button>
              <button type="button" class="stock-sell-btn"
                data-stock-sell="${esc(u.entry_id)}">بيع</button>
            </div>`).join('')}</div>` : ''}
        </div>`;
      }).join('')
      : totals.phones.length === 0
        ? emptyState('المخزن فاضي لسه', 'اشتري موبايل مستعمل أو ضيف اللي عندك من الدفتر كبضاعة افتتاحية.',
          'شراء مستعمل / إضافة من الدفتر', 'purchase:buyPhone')
        : emptyState('مفيش موبايلات مطابقة', 'امسح بحث الشاشة اللي فوق أو غيّر فلتر الضريبة.',
          'شراء مستعمل', 'purchase:buyPhone');
    $('stockPhones').querySelectorAll('[data-stock-group]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.stockGroup;
        const isOpen = btn.getAttribute('aria-expanded') === 'true';
        if (isOpen) { stockExpanded.delete(key); stockCollapsed.add(key); }
        else { stockExpanded.add(key); stockCollapsed.delete(key); }
        refreshStock();
      });
    });
    $('stockPhones').querySelectorAll('[data-stock-sell]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phone = stockCache.phones.find((x) => x.entry_id === btn.dataset.stockSell);
        if (phone) sellPhoneFromStock(phone);
      });
    });

    $('stockAccessories').innerHTML = accessories.length
      ? accessories.map((a) => `<div class="stock-row stock-accessory-row">
          <span class="stock-row-main"><strong>${esc(a.name)}</strong>
            <span class="muted">متوسط شراء ${money(a.avg_cost_piasters)}
              • ربح الواحدة ${money(a.expected_profit_piasters)}${a.last_supplier_name
                ? ` • آخر مورد ${esc(a.last_supplier_name)} بـ${money(a.last_unit_cost_piasters)}` : ''}</span></span>
          <span class="badge ${a.low_stock ? 'amber' : 'gray'}">المتاح ${a.quantity}${a.low_stock ? ' — قرب يخلص' : ''}</span>
          <span class="stock-row-price">${money(a.sale_price_piasters)}</span>
          <button type="button" class="secondary stock-price-btn"
            data-stock-price-acc="${esc(a.id)}">عدّل سعر البداية</button>
          <button type="button" class="stock-sell-btn" data-stock-acc-sell="${esc(a.id)}"
            ${a.quantity > 0 ? '' : 'disabled'}>بيع</button>
        </div>`).join('')
      : emptyState('مفيش إكسسوارات مطابقة', 'اشتري إكسسوارات وهتظهر هنا وفي شاشة البيع.',
        'شراء إكسسوارات', 'purchase:buyAccessory');
    $('stockAccessories').querySelectorAll('[data-stock-acc-sell]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const accessory = stockCache.accessories.find((x) => x.id === btn.dataset.stockAccSell);
        if (accessory) sellAccessoryFromStock(accessory);
      });
    });
    $('stockPhones').querySelectorAll('[data-stock-price-phone]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const phone = stockCache.phones.find((x) => x.entry_id === btn.dataset.stockPricePhone);
        if (phone) editStartingPriceFlow({ phone });
      });
    });
    $('stockAccessories').querySelectorAll('[data-stock-price-acc]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const accessory = stockCache.accessories.find((x) => x.id === btn.dataset.stockPriceAcc);
        if (accessory) editStartingPriceFlow({ accessory });
      });
    });
    $('adjustItem').innerHTML = totals.accessories
      .map((a) => `<option value="${a.id}">${esc(a.name)} (متاح ${a.quantity})</option>`).join('');
    renderLowStock(totals.accessories);
  } catch (err) {
    showMessage(`تعذر تحميل المخزن: ${err.message}`);
  }
}
formHandler('adjustForm', async () => {
  if (!await confirmDialog('تعديل الكمية يدويًا',
    'متأكد من تعديل الكمية يدويًا؟ التعديل هيتسجل بسببه في سجل الحركات.', 'أيوه، عدّل')) {
    throw new Error('اتلغى التعديل قبل التسجيل');
  }
  const result = await call(window.shopApi.adjustAccessory, {
    accessoryId: $('adjustItem').value,
    delta: parseNum(val('adjustDelta')),
    reason: val('adjustReason'),
    idempotencyKey: newKey(),
  });
  await refreshStock();
  return result;
}, () => `اتعدلت الكمية ✓ التعديل ${val('adjustDelta')} بسبب: ${val('adjustReason')}`);

/* ---------- البيع: هتبيع إيه؟ اختيارات كبيرة بدل الكتابة ---------- */
let saleStockCache = { phones: [], accessories: [] };
const saleCart = new Map(); // key: device:<entryId> أو accessory:<id> أو other:<n>
let activeSaleLineKey = null; // آخر سطر اتختار/اتعدّل: هو اللي في الشريط الثابت
let saleCategory = 'phone';
let saleFilter = 'all';
let salePayActive = new Set(['cash']);
let saleDebtMode = false;
let salePayTouched = false;
let otherLineCounter = 0;
const saleCustomerPicker = personPicker('saleCustomerPicker', {
  kind: 'customer', allowNone: true, noneLabel: 'عميل نقدي (من غير اسم)',
  searchPlaceholder: 'دوّر على عميل بالاسم أو الرقم…',
});

const SALE_CATEGORIES = {
  phone: { label: 'موبايل' },
  headset: {
    label: 'سماعة', plural: 'سماعات',
    keywords: ['سماعه', 'سماعات', 'ايربودز', 'airpods', 'earbuds', 'headset', 'هيدفون', 'headphone'],
  },
  charger: {
    label: 'شاحن', plural: 'شواحن',
    keywords: ['شاحن', 'شواحن', 'charger', 'ادابتور', 'adapter', 'كابل', 'وصله', 'وصلة', 'cable', 'باور بانك', 'powerbank', 'power bank'],
  },
  screen: {
    label: 'اسكرينة', plural: 'اسكرينات',
    keywords: ['اسكرينه', 'سكرينه', 'اسكرينا', 'سكرينا', 'زجاج حمايه', 'حمايه شاشه', 'screen protector'],
  },
  case: {
    label: 'جراب', plural: 'جرابات',
    keywords: ['جراب', 'جرابات', 'كفر', 'cover', 'case'],
  },
  other: { label: 'غيره' },
};
function normalizeName(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[ً-ٰٟ]/g, '')
    .replace(/ـ/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim();
}
function accessoryMatchesCategory(accessory, category) {
  const def = SALE_CATEGORIES[category];
  if (!def || !def.keywords) return false;
  const name = normalizeName(accessory.name);
  return def.keywords.some((k) => name.includes(normalizeName(k)));
}

function saleTotal() {
  let total = 0;
  for (const line of saleCart.values()) total += line.price * line.qty;
  return total;
}
function lineProfitAmount(line) {
  const cost = line.cost === null || line.cost === undefined ? 0 : line.cost;
  return (line.price - cost) * line.qty;
}
/* خانة السعر النهائي المتفق عليه بتظهر في ٣ أماكن متزامنة: تحت الجهاز/
   الصنف المختار نفسه، وفي ملخص البيعة لكل سطر، وفي الشريط الثابت
   تحت على الشاشات الضيقة (آخر سطر، وباختيارات تبديل لو أكتر من سطر).
   أي تعديل في مكان يحدّث الباقي والربح والإجمالي والدفع لحظيًا. */
function linePriceEditorHtml(key, line, extraClass = '') {
  return `<div class="line-price-editor ${extraClass}">
    <label>السعر النهائي المتفق عليه
      <span class="haggle-stepper">
        <button type="button" data-line-price-step="${esc(key)}:-100"
          aria-label="نقّص السعر النهائي المتفق عليه 100">−100</button>
        <input type="number" min="0" step="100" inputmode="numeric"
          value="${line.price}" data-line-price="${esc(key)}">
        <button type="button" data-line-price-step="${esc(key)}:100"
          aria-label="زوّد السعر النهائي المتفق عليه 100">+100</button>
      </span>
    </label>
    <span class="line-cost-profit" data-line-profit="${esc(key)}">${lineProfitText(line)}</span>
  </div>`;
}
function setLinePrice(key, value, sourceEl) {
  const line = saleCart.get(key);
  if (!line) return;
  activeSaleLineKey = key;
  line.price = Number(value || 0);
  document.querySelectorAll(`[data-line-price="${CSS.escape(key)}"]`).forEach((input) => {
    if (input !== sourceEl) input.value = String(line.price);
  });
  document.querySelectorAll(`[data-line-profit="${CSS.escape(key)}"]`).forEach((el) => {
    el.textContent = lineProfitText(line);
  });
  salePayTouched = false;
  updateSalePreview();
}
function bindLinePriceEditors(root) {
  root.querySelectorAll('[data-line-price]').forEach((input) => {
    input.addEventListener('input', () => {
      setLinePrice(input.dataset.linePrice, input.value, input);
    });
    input.addEventListener('focus', () => {
      activeSaleLineKey = input.dataset.linePrice;
      renderSaleHaggleBar();
    });
    // Enter في خانة السعر ما يسجّلش البيعة بالغلط.
    input.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); input.blur(); }
    });
  });
  root.querySelectorAll('[data-line-price-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const match = btn.dataset.linePriceStep.match(/^(.*):(-?\d+)$/);
      if (!match) return;
      const line = saleCart.get(match[1]);
      if (!line) return;
      setLinePrice(match[1], Math.max(0, line.price + Number(match[2])), null);
    });
  });
}
function renderSaleHaggleBar() {
  const bar = $('saleHaggleBar');
  if (!bar) return;
  if (!saleCart.has(activeSaleLineKey)) {
    activeSaleLineKey = [...saleCart.keys()].pop() || null;
  }
  const line = activeSaleLineKey ? saleCart.get(activeSaleLineKey) : null;
  bar.classList.toggle('hidden', !line);
  $('tab-sale').classList.toggle('has-haggle-bar', !!line);
  if (!line) return;
  const lines = [...saleCart.entries()];
  const linesBox = $('saleHaggleLines');
  linesBox.classList.toggle('hidden', lines.length < 2);
  linesBox.innerHTML = lines.length < 2 ? '' : lines.map(([key, l]) =>
    `<button type="button" class="haggle-line-chip${key === activeSaleLineKey ? ' active' : ''}"
      data-haggle-line="${esc(key)}">${esc(l.name)}${l.qty > 1 ? ` × ${l.qty}` : ''}</button>`).join('');
  linesBox.querySelectorAll('[data-haggle-line]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeSaleLineKey = btn.dataset.haggleLine;
      renderSaleHaggleBar();
    });
  });
  $('saleHaggleName').textContent =
    `✓ ${line.name}${line.qty > 1 ? ` × ${line.qty}` : ''}`;
  const priceInput = $('saleHagglePrice');
  if (document.activeElement !== priceInput) priceInput.value = String(line.price);
  $('saleHaggleTotal').innerHTML =
    `الإجمالي <strong>${egp(saleTotal())}</strong>`;
}

/* تبديل النوع لا يمس البيعة الحالية: اللي اتختار يفضل زي ما هو. */
function setSaleCategory(category) {
  saleCategory = category;
  document.querySelectorAll('#saleCategories .sale-cat').forEach((btn) => {
    const active = btn.dataset.saleCategory === category;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  $('salePhonePanel').classList.toggle('hidden', category !== 'phone');
  $('saleAccessoryPanel').classList.toggle('hidden',
    !['headset', 'charger', 'screen', 'case'].includes(category));
  $('saleOtherPanel').classList.toggle('hidden', category !== 'other');
  $('saleSearch').placeholder = category === 'phone'
    ? 'دوّر برقم IMEI أو الموديل…'
    : 'دوّر باسم الصنف…';
  if (SALE_CATEGORIES[category] && SALE_CATEGORIES[category].plural) {
    $('saleAccessoryTitle').textContent = SALE_CATEGORIES[category].plural;
    $('quickAddTitle').textContent = `إضافة ${SALE_CATEGORIES[category].label} للمخزن`;
    if (!$('qaName').value.trim()) $('qaName').value = `${SALE_CATEGORIES[category].label} `;
  }
  renderSaleItems();
}
document.querySelectorAll('#saleCategories .sale-cat').forEach((btn) => {
  btn.addEventListener('click', () => setSaleCategory(btn.dataset.saleCategory));
});

function renderSaleFilters() {
  const brands = [...new Set(saleStockCache.phones.map((p) => brandOf(p.model)))];
  // الآيفون أولًا لأنه أغلب الشغل، وبعده باقي الماركات.
  brands.sort((a, b) => (a === 'آيفون' ? -1 : b === 'آيفون' ? 1 : a.localeCompare(b, 'ar')));
  const items = [
    { value: 'all', label: 'الكل — آيفون الأول' },
    ...brands.map((b) => ({ value: `brand:${b}`, label: b })),
    { value: 'taxpaid', label: 'ضريبة مدفوعة' },
  ];
  $('saleFilters').innerHTML = items.map((i) =>
    `<button type="button" class="chip${saleFilter === i.value ? ' active' : ''}"
      data-sale-filter="${esc(i.value)}">${esc(i.label)}</button>`).join('');
  $('saleFilters').querySelectorAll('[data-sale-filter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      saleFilter = btn.dataset.saleFilter;
      renderSaleItems();
    });
  });
}

function renderSalePhones() {
  let phones = [...saleStockCache.phones];
  if (saleFilter === 'taxpaid') phones = phones.filter((p) => p.tax_status === 'paid');
  if (saleFilter.startsWith('brand:')) {
    phones = phones.filter((p) => brandOf(p.model) === saleFilter.slice(6));
  }
  // ٩٠٪ من الشغل آيفون: الآيفون الأول والأحدث موديلًا قبل الأقدم.
  phones.sort(comparePhonesForSale);
  $('salePhones').innerHTML = phones.length
    ? phones.map((p) => {
      const key = `device:${p.entry_id}`;
      const line = saleCart.get(key);
      const selected = !!line;
      return `<div class="device-wrap">
        <button type="button" class="device-row${selected ? ' selected' : ''}${(p.days_in_stock || 0) >= 30 ? ' long-staying' : ''}"
          data-sale-phone="${esc(p.entry_id)}" aria-pressed="${selected}">${phoneCardHtml(p, { selected })}</button>
        ${selected ? linePriceEditorHtml(key, line, 'selected-line-editor') : ''}
      </div>`;
    }).join('')
    : saleStockCache.phones.length === 0
      ? emptyState('المخزن فاضي لسه — مفيش موبايلات للبيع',
        'اشتري موبايل مستعمل أو ضيف المخزون اللي عندك من الدفتر كبضاعة افتتاحية، وهيظهر هنا على طول.',
        'شراء مستعمل / إضافة من الدفتر', 'purchase:buyPhone')
      : emptyState('مفيش موبايلات مطابقة للفلتر أو البحث',
        'جرّب «الكل — آيفون الأول» أو امسح البحث.', 'شراء مستعمل', 'purchase:buyPhone');
  $('salePhones').querySelectorAll('[data-sale-phone]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = saleStockCache.phones.find((x) => x.entry_id === btn.dataset.salePhone);
      const key = `device:${p.entry_id}`;
      if (saleCart.has(key)) {
        saleCart.delete(key);
        if (activeSaleLineKey === key) activeSaleLineKey = null;
      } else {
        saleCart.set(key, {
          type: 'device', id: p.entry_id, name: p.model,
          meta: `${p.storage || ''} • بطارية ${p.battery_percent ?? 'مش مقاسة'}${p.battery_percent == null ? '' : '%'} • IMEI ${p.imei1}`,
          taxStatus: p.tax_status, price: p.sale_price_piasters / 100,
          startPrice: p.sale_price_piasters / 100,
          cost: p.purchase_cost_piasters / 100, qty: 1, maxQty: 1,
        });
        activeSaleLineKey = key;
      }
      salePayTouched = false;
      renderSaleItems();
      renderSaleSummary();
    });
  });
  bindLinePriceEditors($('salePhones'));
}

function renderSaleAccessories() {
  const def = SALE_CATEGORIES[saleCategory];
  if (!def || !def.keywords) return;
  const searching = $('saleSearch').value.trim() !== '';
  // وقت البحث نظهر نتيجة البحث نفسها حتى لو الاسم مش مطابق لكلمات النوع.
  const matched = saleStockCache.accessories.filter((a) =>
    searching || accessoryMatchesCategory(a, saleCategory));
  const available = matched.filter((a) => a.quantity > 0);
  $('saleAccessories').innerHTML = available.map((a) => {
    const line = saleCart.get(`accessory:${a.id}`);
    const qty = line ? line.qty : 0;
    return `<div class="device-row acc-row${qty ? ' selected' : ''}">
      <span class="d-main">
        <span class="d-model">${esc(a.name)} ${qty ? '<span class="badge green">في البيعة ✓</span>' : ''}</span>
        <span class="d-meta"><span class="badge ${a.low_stock ? 'amber' : 'gray'}">متاح ${a.quantity}${a.low_stock ? ' — قرب يخلص' : ''}</span>
          شراء ${money(a.avg_cost_piasters)} • ربح الواحدة ${money(a.expected_profit_piasters)}</span>
      </span>
      <span class="d-side"><span class="d-price">${money(a.sale_price_piasters)}</span></span>
      <span class="qty-stepper">
        <button type="button" data-acc-step="${esc(a.id)}:-1" aria-label="نقص">−</button>
        <span class="qty-value">${qty}</span>
        <button type="button" data-acc-step="${esc(a.id)}:1" aria-label="زوّد">+</button>
      </span>
      ${qty ? linePriceEditorHtml(`accessory:${a.id}`, line, 'selected-line-editor acc-line-editor') : ''}
    </div>`;
  }).join('');
  const empty = available.length === 0;
  $('saleAccessoryEmpty').classList.toggle('hidden', !empty);
  if (empty) {
    const outOfStock = matched.length > 0;
    $('saleAccessoryEmpty').innerHTML = outOfStock
      ? `<strong>${esc(def.plural)} اللي في المخزن خلصت.</strong>
         زوّد كمية من الإضافة السريعة تحت وبيع على طول.`
      : `<strong>مفيش ${esc(def.plural)} في المخزن لسه.</strong>
         ضيفها مرة واحدة من تحت، وبعد كده هتظهر هنا بالدوس.`;
    $('quickAddBox').classList.remove('hidden');
    if (!$('qaName').value.trim()) $('qaName').value = `${def.label} `;
  }
  $('saleAccessories').querySelectorAll('[data-acc-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [id, stepText] = btn.dataset.accStep.split(':');
      const a = saleStockCache.accessories.find((x) => x.id === id);
      const key = `accessory:${id}`;
      const line = saleCart.get(key) || {
        type: 'accessory', id, name: a.name, meta: def.label,
        price: a.sale_price_piasters / 100, startPrice: a.sale_price_piasters / 100,
        cost: a.avg_cost_piasters / 100, qty: 0, maxQty: a.quantity,
      };
      line.qty = Math.max(0, Math.min(a.quantity, line.qty + Number(stepText)));
      if (line.qty === 0) {
        saleCart.delete(key);
        if (activeSaleLineKey === key) activeSaleLineKey = null;
      } else {
        saleCart.set(key, line);
        activeSaleLineKey = key;
      }
      salePayTouched = false;
      renderSaleItems();
      renderSaleSummary();
    });
  });
  bindLinePriceEditors($('saleAccessories'));
}

function renderSaleItems() {
  renderSaleFilters();
  renderSalePhones();
  renderSaleAccessories();
}

/* إضافة سريعة: الصنف يدخل المخزن كبضاعة موجودة (افتتاحية) من غير دفع
   ولا دين وهمي، وواحدة منه تدخل البيعة الحالية على طول. */
$('quickAddToggle').addEventListener('click', () => {
  $('quickAddBox').classList.toggle('hidden');
  if (!$('quickAddBox').classList.contains('hidden')) $('qaName').focus();
});
$('quickAddBtn').addEventListener('click', async () => {
  const def = SALE_CATEGORIES[saleCategory];
  const name = val('qaName');
  const price = val('qaPrice');
  const cost = val('qaCost');
  const qty = Math.max(1, Math.floor(num('qaQty') || 1));
  if (!name) { showMessage('اكتب اسم الصنف الأول'); $('qaName').focus(); return; }
  if (price === '' || Number(price) < 0) { showMessage('اكتب سعر البيع'); $('qaPrice').focus(); return; }
  if (cost === '' || Number(cost) < 0) {
    showMessage('اكتب تكلفة الواحدة عشان الربح يطلع صح'); $('qaCost').focus(); return;
  }
  const btn = $('quickAddBtn');
  btn.disabled = true;
  try {
    const created = await call(window.shopApi.purchaseAccessory, {
      name, quantity: qty, unitCost: cost, salePrice: price,
      opening: true, idempotencyKey: newKey(),
    });
    saleStockCache = await call(window.shopApi.listStock, $('saleSearch').value);
    const item = saleStockCache.accessories.find((a) => a.id === created.id)
      || saleStockCache.accessories.find((a) => a.name === name);
    if (item && item.quantity > 0) {
      const key = `accessory:${item.id}`;
      const line = saleCart.get(key) || {
        type: 'accessory', id: item.id, name: item.name,
        meta: def ? def.label : 'إكسسوار',
        price: item.sale_price_piasters / 100, startPrice: item.sale_price_piasters / 100,
        cost: item.avg_cost_piasters / 100, qty: 0, maxQty: item.quantity,
      };
      line.qty = Math.min(item.quantity, line.qty + 1);
      saleCart.set(key, line);
      activeSaleLineKey = key;
      salePayTouched = false;
    }
    $('qaName').value = def ? `${def.label} ` : '';
    $('qaPrice').value = '';
    $('qaCost').value = '';
    $('qaQty').value = '1';
    $('quickAddBox').classList.add('hidden');
    renderSaleItems();
    renderSaleSummary();
    showMessage(`اتضافت «${name}» للمخزن وواحدة منها في البيعة ✓`);
  } catch (err) {
    showMessage(`ما اتضافتش: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});

/* «غيره»: اسم وسعر وتكلفة اختيارية، وتدخل نفس البيعة والدفع. */
function addOtherToSale() {
  const name = val('otherName');
  const priceText = val('otherPrice');
  const costText = val('otherCost');
  if (!name) { showMessage('اكتب اسم الحاجة اللي هتتباع'); $('otherName').focus(); return; }
  if (priceText === '' || Number(priceText) < 0) {
    showMessage('اكتب سعر البيع'); $('otherPrice').focus(); return;
  }
  if (costText !== '' && Number(costText) < 0) {
    showMessage('التكلفة لا يمكن أن تكون سالبة'); $('otherCost').focus(); return;
  }
  otherLineCounter += 1;
  saleCart.set(`other:${otherLineCounter}`, {
    type: 'other', id: `other:${otherLineCounter}`, name,
    meta: costText === '' ? 'غيره — من غير تكلفة مكتوبة' : 'غيره',
    price: Number(priceText), startPrice: Number(priceText),
    cost: costText === '' ? null : Number(costText),
    qty: 1, maxQty: 999,
  });
  activeSaleLineKey = `other:${otherLineCounter}`;
  salePayTouched = false;
  $('otherName').value = '';
  $('otherPrice').value = '';
  $('otherCost').value = '';
  renderSaleSummary();
  showMessage(`اتضافت «${name}» للبيعة ✓ السعر النهائي المتفق عليه في الشريط اللي تحت، وكمّل الدفع من الملخص`);
}
$('otherAddBtn').addEventListener('click', addOtherToSale);
['otherName', 'otherPrice', 'otherCost'].forEach((id) => {
  $(id).addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); addOtherToSale(); }
  });
});

function lineProfitText(line) {
  const start = line.startPrice ?? line.price;
  const diff = (line.price - start) * line.qty;
  const haggle = diff === 0 ? `سعر بداية البيع ${egp(start)}`
    : `بداية البيع ${egp(start)} • الفرق ${diff < 0 ? 'نزّل' : 'زوّد'} ${egp(Math.abs(diff))}`;
  if (line.cost === null || line.cost === undefined) {
    return `${haggle} • التكلفة مش مكتوبة — الربح هيتحسب بسعر البيع كله`;
  }
  const profit = (line.price - line.cost) * line.qty;
  return `${haggle} • تكلفة ${egp(line.cost * line.qty)} • ربح ${egp(profit)}`;
}
function renderSaleSummary() {
  const lines = [...saleCart.entries()];
  $('saleLines').innerHTML = lines.length
    ? lines.map(([key, line]) => `
      <div class="sale-line">
        <div class="line-head">
          <span class="line-name">✓ ${esc(line.name)}${line.qty > 1 ? ` × ${line.qty}` : ''}</span>
          <button type="button" class="line-remove" data-line-remove="${esc(key)}">شيل</button>
        </div>
        ${linePriceEditorHtml(key, line)}
        <span class="muted">${esc(line.meta || '')}</span>
        ${line.taxStatus ? ` ${taxBadge(line.taxStatus)}` : ''}
        ${line.type !== 'device' ? `<span class="qty-stepper line-qty">
          <button type="button" data-line-qty="${esc(key)}:-1" aria-label="نقص الكمية">−</button>
          <span class="qty-value">${line.qty}</span>
          <button type="button" data-line-qty="${esc(key)}:1" aria-label="زوّد الكمية">+</button>
          <span class="muted">الكمية</span>
        </span>` : ''}
        ${line.type === 'other' ? `<label>التكلفة (جنيه، اختيارية)
          <input type="number" min="0" step="100"
            value="${line.cost === null || line.cost === undefined ? '' : line.cost}"
            placeholder="سيبها فاضية لو مش عارف" data-line-cost="${esc(key)}">
        </label>` : ''}
      </div>`).join('')
    : emptyState('لسه ما اخترتش حاجة', 'اختر نوع اللي هيتباع من فوق ودوس عليه، والإجمالي هيتحسب لوحده.', '', '', true);
  $('saleLines').querySelectorAll('[data-line-remove]').forEach((btn) => {
    btn.addEventListener('click', () => {
      saleCart.delete(btn.dataset.lineRemove);
      if (activeSaleLineKey === btn.dataset.lineRemove) activeSaleLineKey = null;
      salePayTouched = false;
      renderSaleItems();
      renderSaleSummary();
    });
  });
  bindLinePriceEditors($('saleLines'));
  $('saleLines').querySelectorAll('[data-line-qty]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [key, stepText] = btn.dataset.lineQty.split(/:(?=-?\d+$)/);
      const line = saleCart.get(key);
      if (!line) return;
      line.qty = Math.max(0, Math.min(line.maxQty || 999, line.qty + Number(stepText)));
      if (line.qty === 0) {
        saleCart.delete(key);
        if (activeSaleLineKey === key) activeSaleLineKey = null;
      } else {
        activeSaleLineKey = key;
      }
      salePayTouched = false;
      renderSaleItems();
      renderSaleSummary();
    });
  });
  $('saleLines').querySelectorAll('[data-line-cost]').forEach((input) => {
    input.addEventListener('input', () => {
      const line = saleCart.get(input.dataset.lineCost);
      if (line) {
        line.cost = input.value.trim() === '' ? null : parseNum(input.value);
        line.meta = line.cost === null ? 'غيره — من غير تكلفة مكتوبة' : 'غيره';
        document.querySelectorAll(
          `[data-line-profit="${CSS.escape(input.dataset.lineCost)}"]`,
        ).forEach((el) => { el.textContent = lineProfitText(line); });
        renderSaleHaggleBar();
      }
    });
  });
  updateSalePreview();
}
function salePaidTotal() {
  return num('saleCash') + num('saleVodafone') + num('saleInstapay') + num('saleCredit');
}
function syncSalePayButtons() {
  document.querySelectorAll('#salePayMethods .pay-btn').forEach((b) => {
    const m = b.dataset.method;
    const active = m === 'debt' ? saleDebtMode : salePayActive.has(m);
    b.classList.toggle('active', active);
    b.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  document.querySelectorAll('#salePayFields .pay-field').forEach((field) => {
    field.classList.toggle('hidden', !salePayActive.has(field.dataset.field));
  });
}
function updateSalePreview() {
  const total = saleTotal();
  $('saleTotal').textContent = egp(total);
  // الافتراضي من غير كتابة: وسيلة دفع واحدة شغالة تاخد الإجمالي كله،
  // ووضع الدين يصفّر المدفوع. أول ما صاحب المحل يعدّل بإيده نسيبه.
  if (!salePayTouched) {
    const fields = { cash: 'saleCash', vodafone: 'saleVodafone', instapay: 'saleInstapay' };
    for (const [method, id] of Object.entries(fields)) {
      $(id).value = (!saleDebtMode && salePayActive.size === 1 && salePayActive.has(method))
        ? String(total) : '0';
    }
  }
  const paid = salePaidTotal();
  const remaining = total - paid;
  const payState = $('salePayState');
  if (payState) {
    const methods = [...salePayActive].map((m) => METHOD_LABEL[m]).join(' + ');
    payState.textContent = total <= 0 ? 'لسه مفيش بيعة'
      : saleDebtMode ? `الدفع: كله دين ${egp(total)}`
        : remaining > 0 ? `الدفع: ${methods || '—'} ${egp(paid)} • باقي دين ${egp(remaining)}`
          : `الدفع: ${methods || '—'} بالكامل ${egp(paid)} ✓`;
    payState.className = `sale-pay-state${remaining > 0 && total > 0 ? ' is-debt' : ' is-paid'}`;
  }
  renderSaleHaggleBar();
  const preview = $('salePreview');
  if (total <= 0) { preview.textContent = ''; preview.className = 'preview'; return; }
  if (remaining > 0) {
    preview.textContent = `المدفوع ${egp(paid)} — الباقي ${egp(remaining)} هيبقى دين على العميل.`;
    preview.className = 'preview preview-debt';
  } else if (remaining < 0) {
    preview.textContent = `المدفوع أكبر من الإجمالي بـ${egp(-remaining)}، قلله قبل التسجيل.`;
    preview.className = 'preview preview-error';
  } else {
    preview.textContent = `✓ مدفوع بالكامل ${egp(paid)}، مفيش دين.`;
    preview.className = 'preview preview-paid';
  }
}
/* الشريط الثابت: كتابة أو ±100، وبيزامن باقي خانات نفس السطر. */
$('saleHagglePrice').addEventListener('input', (event) => {
  if (activeSaleLineKey) setLinePrice(activeSaleLineKey, event.target.value, event.target);
});
$('saleHagglePrice').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') { event.preventDefault(); event.target.blur(); }
});
for (const [id, step] of [['saleHaggleDown', -100], ['saleHaggleUp', 100]]) {
  $(id).addEventListener('click', () => {
    const line = activeSaleLineKey ? saleCart.get(activeSaleLineKey) : null;
    if (line) setLinePrice(activeSaleLineKey, Math.max(0, line.price + step), null);
  });
}
document.querySelectorAll('#salePayMethods .pay-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const method = btn.dataset.method;
    if (method === 'debt') {
      saleDebtMode = !saleDebtMode;
      if (saleDebtMode) salePayActive.clear();
      else if (salePayActive.size === 0) salePayActive.add('cash');
    } else {
      saleDebtMode = false;
      if (salePayActive.has(method) && salePayActive.size > 1) {
        salePayActive.delete(method);
        const field = { cash: 'saleCash', vodafone: 'saleVodafone', instapay: 'saleInstapay' }[method];
        $(field).value = '0';
        salePayTouched = true;
      } else if (!salePayActive.has(method)) {
        salePayActive.add(method);
        if (salePayActive.size > 1) {
          // وسيلة جديدة تاخد الباقي على طول من غير حساب
          const remaining = Math.max(0, saleTotal() - salePaidTotal());
          const field = { cash: 'saleCash', vodafone: 'saleVodafone', instapay: 'saleInstapay' }[method];
          $(field).value = String(remaining);
          salePayTouched = true;
        }
      }
    }
    syncSalePayButtons();
    if (salePayActive.size <= 1 && !saleDebtMode) salePayTouched = false;
    if (saleDebtMode) salePayTouched = false;
    updateSalePreview();
  });
});
['saleCash', 'saleVodafone', 'saleInstapay', 'saleCredit'].forEach((id) => {
  $(id).addEventListener('input', () => { salePayTouched = true; updateSalePreview(); });
});
/* مبالغ سريعة: الكل / النص / كله دين، من غير حساب ولا كتابة. */
document.querySelectorAll('#saleQuickPay [data-quick-pay]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.quickPay;
    const total = saleTotal();
    if (mode === 'debt') {
      saleDebtMode = true;
      salePayActive.clear();
      salePayTouched = false;
    } else {
      saleDebtMode = false;
      if (salePayActive.size === 0) salePayActive.add('cash');
      if (mode === 'full' && salePayActive.size === 1) {
        salePayTouched = false;
      } else {
        const method = [...salePayActive][0] || 'cash';
        salePayActive = new Set([method]);
        const fields = { cash: 'saleCash', vodafone: 'saleVodafone', instapay: 'saleInstapay' };
        for (const [m, id] of Object.entries(fields)) {
          $(id).value = m === method
            ? String(mode === 'half' ? Math.round(total * 50) / 100 : total) : '0';
        }
        salePayTouched = true;
      }
    }
    syncSalePayButtons();
    updateSalePreview();
  });
});

async function refreshSaleSection() {
  try {
    saleStockCache = await call(window.shopApi.listStock, $('saleSearch').value);
    renderSaleItems();
    renderSaleSummary();
    await saleCustomerPicker.reload();
    const sales = await call(window.shopApi.listSales, {});
    $('salesTable').innerHTML = sales.length ? sales.map((s) => `
      <div class="recent-sale" data-recent-sale="${esc(s.id)}">
        <div class="recent-sale-head">
          <strong>${esc(formatDateAr(s.sold_at))}</strong>
          <span class="muted">${SALE_STATUS_LABEL[s.status] || esc(s.status)}</span>
        </div>
        <div class="recent-sale-items">
          ${(s.items || []).map((i) => `<div>✓ ${esc(i.item_name || '')}${i.quantity > 1 ? ` × ${i.quantity}` : ''}
            — السعر المتفق عليه <strong>${money(i.effective_unit_price_piasters)}</strong>${i.quantity > 1 ? ' للواحدة' : ''}
            ${i.price_corrected ? `<span class="badge amber">اتصحح من ${money(i.unit_price_piasters)}</span>` : ''}
            ${i.returned_quantity ? `<span class="muted">(رجع ${i.returned_quantity})</span>` : ''}
          </div>`).join('')}
        </div>
        <div class="recent-sale-meta">
          الإجمالي الفعلي <strong>${money(s.effective_total_piasters)}</strong>
          ${s.price_correction_piasters ? `<span class="muted">(كان ${money(s.total_piasters)} قبل تصحيح السعر)</span>` : ''}
          • العميل ${esc(s.customer_name || 'نقدي من غير اسم')}
          ${s.debt_remaining_piasters ? `• دين متبقي <strong>${money(s.debt_remaining_piasters)}</strong>` : ''}
        </div>
        ${['completed', 'partially_returned'].includes(s.status) ? `
        <div class="recent-sale-actions">
          <button type="button" data-correct-price-sale="${s.id}">تصحيح السعر</button>
          <button type="button" class="secondary" data-return-sale="${s.id}">مرتجع / إلغاء</button>
          <button type="button" class="secondary" data-refund-sale="${s.id}">رد مبلغ</button>
          <button type="button" class="secondary" data-exchange-sale="${s.id}">استبدال</button>
        </div>` : ''}
      </div>`).join('')
      : emptyState('لسه مفيش مبيعات', 'أول بيعة هتظهر هنا بسعرها المتفق عليه وتقدر تصحح سعرها أو تعمل مرتجع أو استبدال.', '', '', true);
    document.querySelectorAll('[data-correct-price-sale]').forEach((btn) => {
      btn.addEventListener('click', () => correctSalePriceFlow(btn.dataset.correctPriceSale));
    });
    document.querySelectorAll('[data-return-sale]').forEach((btn) => {
      btn.addEventListener('click', () => returnSaleFlow(btn.dataset.returnSale));
    });
    document.querySelectorAll('[data-refund-sale]').forEach((btn) => {
      btn.addEventListener('click', () => refundSaleFlow(btn.dataset.refundSale));
    });
    document.querySelectorAll('[data-exchange-sale]').forEach((btn) => {
      btn.addEventListener('click', () => exchangeSaleFlow(btn.dataset.exchangeSale));
    });
  } catch (err) { showMessage(err.message); }
}
let saleSearchTimer = null;
$('saleSearch').addEventListener('input', () => {
  clearTimeout(saleSearchTimer);
  saleSearchTimer = setTimeout(refreshSaleSection, 250);
});

$('saleForm').addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && event.target.tagName !== 'TEXTAREA') {
    event.preventDefault();
  }
});
formHandler('saleForm', async () => {
  if (saleCart.size === 0) throw new Error('اختار اللي هيتباع الأول من أزرار «هتبيع إيه؟» فوق');
  for (const line of saleCart.values()) {
    if (!Number.isFinite(line.price) || line.price < 0) {
      throw new Error(`اكتب السعر النهائي المتفق عليه لـ«${line.name}»`);
    }
    if (line.cost !== null && line.cost !== undefined
      && (!Number.isFinite(line.cost) || line.cost < 0)) {
      throw new Error(`تكلفة «${line.name}» مش مظبوطة`);
    }
  }
  const total = saleTotal();
  const paid = salePaidTotal();
  if (paid > total) throw new Error('مجموع المدفوع أكبر من إجمالي البيع');
  const customer = saleCustomerPicker.getSelected();
  if (total - paid > 0 && !customer) {
    $('saleDebtDetails').open = true;
    throw new Error('فيه باقي هيبقى دين، اختر العميل أو ضيفه من «عميل بالاسم / دفع جزئي أو دين»');
  }
  if (num('saleCredit') > 0 && !customer) {
    throw new Error('الرصيد الدائن يحتاج عميل مختار');
  }
  const args = {
    items: [...saleCart.values()].map((line) => (line.type === 'device'
      ? { type: 'device', deviceEntryId: line.id, price: String(line.price) }
      : line.type === 'other'
        ? {
          type: 'other', name: line.name, quantity: line.qty,
          price: String(line.price),
          cost: line.cost === null || line.cost === undefined ? null : String(line.cost),
        }
        : { type: 'accessory', accessoryId: line.id, quantity: line.qty, price: String(line.price) })),
    payments: {
      cash: val('saleCash') || '0',
      vodafone: val('saleVodafone') || '0',
      instapay: val('saleInstapay') || '0',
    },
    creditUsed: val('saleCredit') || '0',
    customerId: customer ? customer.id : null,
    customerName: null,
    customerPhone: null,
    soldAt: correctionArgs('sale').date,
    correctionReason: correctionArgs('sale').correctionReason,
    idempotencyKey: newKey(),
  };
  const result = await call(window.shopApi.createSale, args);
  if (resumedHeldSaleId) {
    try { await call(window.shopApi.deleteHeldSale, { heldSaleId: resumedHeldSaleId }); } catch { /* اتسجلت البيعة خلاص */ }
    resumedHeldSaleId = null;
  }
  saleCart.clear();
  activeSaleLineKey = null;
  saleCustomerPicker.clear();
  salePayActive = new Set(['cash']);
  saleDebtMode = false;
  salePayTouched = false;
  $('saleDebtDetails').open = false;
  syncSalePayButtons();
  setSaleCategory('phone');
  await Promise.all([refreshSaleSection(), refreshStatus()]);
  return result;
}, (r) => `تم البيع ✓ الإجمالي ${money(r.salesTotalPiasters)}، الربح ${money(r.profitPiasters)}، `
  + `التحصيل ${money(r.collectedPiasters)}، الدين الجديد ${money(r.newDebtPiasters)}.`);


/* ---------- بيعة معلّقة: علّق وارجع كمّل، من غير أي أثر محاسبي ---------- */
let resumedHeldSaleId = null;
let heldSalesCache = [];
function heldSalesHtml(held) {
  if (!held.length) return '';
  return `<div class="held-bar">
    <strong>بيعات معلّقة (${held.length})</strong>
    ${held.map((h) => `<span class="held-item">
      <button type="button" class="chip" data-resume-held="${esc(h.id)}">
        كمّل: ${esc(h.label || 'بيعة')} — ${money(h.totalPiasters)}</button>
      <button type="button" class="held-discard" data-discard-held="${esc(h.id)}"
        aria-label="امسح البيعة المعلّقة">✕</button>
    </span>`).join('')}
  </div>`;
}
async function refreshHeldSales() {
  try {
    heldSalesCache = await call(window.shopApi.listHeldSales);
  } catch { heldSalesCache = []; }
  for (const id of ['heldSalesBar', 'heldSalesHome']) {
    const box = $(id);
    if (!box) continue;
    box.innerHTML = heldSalesHtml(heldSalesCache);
    box.querySelectorAll('[data-resume-held]').forEach((btn) => {
      btn.addEventListener('click', () => resumeHeldSale(btn.dataset.resumeHeld));
    });
    box.querySelectorAll('[data-discard-held]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        if (!await confirmDialog('مسح بيعة معلّقة',
          'تمسح المسودة المعلّقة دي؟ مفيش حاجة اتسجلت منها أصلًا.', 'أيوه، امسحها')) return;
        try {
          await call(window.shopApi.deleteHeldSale, { heldSaleId: btn.dataset.discardHeld });
          if (resumedHeldSaleId === btn.dataset.discardHeld) resumedHeldSaleId = null;
          showMessage('اتمسحت البيعة المعلّقة.');
          await refreshHeldSales();
        } catch (err) { showMessage(err.message); }
      });
    });
  }
}
async function resumeHeldSale(heldId) {
  const held = heldSalesCache.find((h) => h.id === heldId);
  if (!held) return;
  if (saleCart.size > 0
    && !await confirmDialog('فيه بيعة شغالة',
      'فيه أصناف في البيعة الحالية. تكمل المعلّقة مكانها؟', 'أيوه، كمّل المعلّقة')) return;
  const payload = held.payload || {};
  saleCart.clear();
  for (const line of payload.lines || []) {
    saleCart.set(line.key, { ...line });
  }
  activeSaleLineKey = [...saleCart.keys()].pop() || null;
  otherLineCounter = Math.max(otherLineCounter,
    ...[...saleCart.keys()].map((k) => Number(String(k).split(':')[1]) || 0), 0);
  salePayActive = new Set(payload.payActive && payload.payActive.length
    ? payload.payActive : ['cash']);
  saleDebtMode = !!payload.debtMode;
  salePayTouched = true;
  resumedHeldSaleId = held.id;
  gotoTab('sale');
  await refreshSaleSection();
  // الدفع والعميل بعد تحديث الشاشة عشان ما يتكتبوش فوقهم.
  const fields = { cash: 'saleCash', vodafone: 'saleVodafone', instapay: 'saleInstapay' };
  for (const [method, id] of Object.entries(fields)) {
    $(id).value = String((payload.payments || {})[method] ?? 0);
  }
  $('saleCredit').value = String(payload.credit || 0);
  if (payload.customerId) {
    $('saleDebtDetails').open = true;
    await saleCustomerPicker.reload();
    saleCustomerPicker.selectById(payload.customerId);
  }
  syncSalePayButtons();
  renderSaleItems();
  renderSaleSummary();
  showMessage(`رجعت للبيعة المعلّقة «${held.label || ''}» ✓ راجع وسجّل`);
}
$('holdSaleBtn').addEventListener('click', async () => {
  if (saleCart.size === 0) {
    showMessage('اختار اللي هيتباع الأول وبعدين علّق البيعة.');
    return;
  }
  const customer = saleCustomerPicker.getSelected();
  const payload = {
    lines: [...saleCart.entries()].map(([key, line]) => ({ key, ...line })),
    total: saleTotal(),
    payments: {
      cash: num('saleCash'), vodafone: num('saleVodafone'), instapay: num('saleInstapay'),
    },
    credit: num('saleCredit'),
    payActive: [...salePayActive], debtMode: saleDebtMode,
    customerId: customer ? customer.id : null,
    customerName: customer ? customer.name : null,
  };
  try {
    await call(window.shopApi.holdSale, { payload, idempotencyKey: newKey() });
    saleCart.clear();
    activeSaleLineKey = null;
    resumedHeldSaleId = null;
    saleCustomerPicker.clear();
    salePayActive = new Set(['cash']);
    saleDebtMode = false;
    salePayTouched = false;
    $('saleDebtDetails').open = false;
    syncSalePayButtons();
    renderSaleItems();
    renderSaleSummary();
    await refreshHeldSales();
    showMessage('اتعلّقت البيعة ✓ هتلاقيها فوق شاشة البيع والرئيسية لما ترجع');
  } catch (err) { showMessage(`ما اتعلّقتش: ${err.message}`); }
});

/* تصحيح سعر بيعة متسجلة غلط: سبب إلزامي وتسوية فرق موثقة،
   البيعة الأصلية ما بتتعدلش ساكت ولا بتتمسح. */
async function correctSalePriceFlow(saleId) {
  try {
    const detail = await call(window.shopApi.getSale, saleId);
    const correctable = detail.items.filter((i) => i.quantity - i.returned_quantity > 0);
    if (!correctable.length) { showMessage('مفيش بند في البيعة دي سعره يتصحح.'); return; }
    let item = correctable[0];
    if (correctable.length > 1) {
      const pick = await openDialog({
        title: 'تصحيح سعر بيعة — اختار الصنف',
        intro: 'اختار الصنف اللي سعره المتفق عليه اتسجل غلط.',
        fields: [{
          name: 'saleItemId', label: 'الصنف', type: 'radio', required: true,
          value: correctable[0].id,
          options: correctable.map((i) => ({
            value: i.id,
            label: `${i.item_name || 'الصنف'}${i.quantity > 1 ? ` × ${i.quantity}` : ''}`,
            sub: `المتفق عليه المتسجل ${money(i.effective_unit_price_piasters)}${i.quantity > 1 ? ' للواحدة' : ''}`,
          })),
        }],
        confirmLabel: 'كمّل التصحيح',
      });
      if (!pick) return;
      item = correctable.find((i) => i.id === pick.saleItemId) || item;
    }
    const remainingQty = item.quantity - item.returned_quantity;
    const currentPrice = (item.effective_unit_price_piasters ?? item.unit_price_piasters) / 100;
    const cost = item.unit_cost_frozen_piasters / 100;
    const debtRemaining = detail.debts
      .filter((d) => d.status === 'open')
      .reduce((a, d) => a + d.remaining_amount_piasters, 0) / 100;
    const hasCustomer = !!detail.sale.customer_id;
    const settlementOptions = [
      { value: 'auto', label: 'تسوية تلقائية',
        sub: debtRemaining > 0
          ? 'السعر نزل: إلغاء من الدين الأول وباقيه رد كاش. طلع: تحصيل كاش'
          : 'السعر نزل: رد كاش. طلع: تحصيل كاش' },
      { value: 'money', label: 'فلوس بوسيلة دفع', sub: 'رد لو السعر نزل، تحصيل لو طلع' },
    ];
    if (hasCustomer) {
      settlementOptions.push(
        { value: 'debt', label: 'من الدين / على الدين',
          sub: debtRemaining > 0 ? `الدين المتبقي ${egp(debtRemaining)}` : 'هيتعمل دين جديد لو السعر طلع' },
        { value: 'credit', label: 'رصيد دائن للعميل',
          sub: 'السعر نزل: الفرق يبقى رصيد. طلع: يتخصم من رصيده' },
      );
    }
    const answer = await openDialog({
      title: `تصحيح سعر «${item.item_name || 'الصنف'}»`,
      intro: `السعر المتفق عليه المتسجل حاليًا ${egp(currentPrice)}${remainingQty > 1 ? ' للواحدة' : ''} `
        + `(التكلفة ${egp(cost)}، الربح الحالي ${egp((currentPrice - cost) * remainingQty)}). `
        + 'اكتب السعر الصحيح وسبب التصحيح، وفرق الفلوس هيتسوى بقيود موثقة بتاريخ النهاردة '
        + 'والربح والخزنة والدين هيتصححوا — البيعة الأصلية مش هتتعدل ساكت ولا تتمسح.',
      fields: [
        { name: 'newPrice', label: `السعر المتفق عليه الصحيح${remainingQty > 1 ? ' للواحدة' : ''} (جنيه)`,
          type: 'number', min: 0, step: 100, value: currentPrice, required: true,
          help: 'عدّله بأسهم 100 أو اكتبه. مثال: اتفقتوا على 10,500 واتسجلت 11,000.' },
        { name: 'reason', label: 'سبب تصحيح السعر (لازم يتكتب)', type: 'textarea', required: true,
          placeholder: 'مثال: السعر النهائي المتفق عليه 10,500 واتسجلت 11,000 بالغلط' },
        { name: 'settlementMode', label: 'فرق الفلوس هيتسوى إزاي؟', type: 'radio',
          required: true, value: 'auto', options: settlementOptions },
        { name: 'method', label: 'وسيلة الدفع (لو التسوية فلوس)', type: 'method', value: 'cash' },
      ],
      confirmLabel: 'سجّل تصحيح السعر',
    });
    if (!answer) return;
    const newPrice = parseNum(answer.newPrice);
    const delta = (newPrice - currentPrice) * remainingQty;
    if (!delta) { showMessage('السعر الجديد هو نفسه المتسجل، مفيش حاجة تتصحح.'); return; }
    const absDelta = Math.abs(delta);
    let settlement = null;
    if (answer.settlementMode === 'money') {
      const payments = { cash: '0', vodafone: '0', instapay: '0' };
      payments[answer.method] = String(absDelta);
      settlement = delta < 0 ? { refundPayments: payments } : { collectPayments: payments };
    } else if (answer.settlementMode === 'debt') {
      if (delta < 0) {
        const debtCancelled = Math.min(debtRemaining, absDelta);
        const rest = absDelta - debtCancelled;
        const payments = { cash: '0', vodafone: '0', instapay: '0' };
        payments[answer.method] = String(rest);
        settlement = { debtCancelled: String(debtCancelled), refundPayments: payments };
      } else {
        settlement = { debtAdded: String(absDelta) };
      }
    } else if (answer.settlementMode === 'credit') {
      settlement = delta < 0
        ? { creditAmount: String(absDelta) } : { creditUsed: String(absDelta) };
    }
    const result = await call(window.shopApi.correctSalePrice, {
      saleId, saleItemId: item.id, newUnitPrice: String(newPrice),
      reason: answer.reason, settlement, idempotencyKey: newKey(),
    });
    const parts = [];
    if (result.refundedPiasters) parts.push(`اترد ${money(result.refundedPiasters)}`);
    if (result.collectedPiasters) parts.push(`اتحصّل ${money(result.collectedPiasters)}`);
    if (result.debtCancelledPiasters) parts.push(`اتلغى دين ${money(result.debtCancelledPiasters)}`);
    if (result.debtAddedPiasters) parts.push(`اتزود دين ${money(result.debtAddedPiasters)}`);
    if (result.creditCreatedPiasters) parts.push(`رصيد دائن ${money(result.creditCreatedPiasters)}`);
    if (result.creditUsedPiasters) parts.push(`من رصيد دائن ${money(result.creditUsedPiasters)}`);
    showMessage(`اتصحح السعر المتفق عليه من ${money(result.oldUnitPricePiasters)} `
      + `لـ${money(result.newUnitPricePiasters)} ✓ ${parts.join('، ')}. `
      + `الإجمالي الفعلي للبيعة ${money(result.effectiveTotalPiasters)}.`);
    await Promise.all([refreshSaleSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتصححش السعر: ${err.message}`); }
}

async function returnSaleFlow(saleId) {
  try {
    const detail = await call(window.shopApi.getSale, saleId);
    const returnable = detail.items.filter((i) => i.quantity - i.returned_quantity > 0);
    if (!returnable.length) { showMessage('مفيش أصناف قابلة للمرتجع في البيعة دي.'); return; }
    const returnValueAll = returnable.reduce((sum, i) =>
      sum + (i.quantity - i.returned_quantity) * (i.effective_unit_price_piasters ?? i.unit_price_piasters), 0) / 100;
    const debtRemaining = detail.debts
      .filter((d) => d.status === 'open')
      .reduce((a, d) => a + d.remaining_amount_piasters, 0) / 100;
    // جهاز جه في استبدال: المرتجع = إلغاء الاستبدال، رد الفرق بس
    // والجهاز القديم يرجع للعميل.
    const origin = detail.exchangeOrigin && detail.exchangeOrigin.oldDeviceInStock
      ? detail.exchangeOrigin : null;
    const refundedOut = detail.payments
      .filter((pay) => pay.direction === 'out' && pay.purpose === 'refund')
      .reduce((a, pay) => a + pay.amount_piasters, 0) / 100;
    const netDiff = origin
      ? (detail.collectedPiasters || 0) / 100 - refundedOut
        - origin.refundedPiasters / 100 : 0;
    const oldNames = origin
      ? origin.oldDevices.map((d) => d.model).join('، ') : '';
    const fields = [
      { name: 'reason', label: 'سبب المرتجع أو الإلغاء', type: 'textarea', required: true,
        placeholder: 'مثال: العميل رجع الجهاز في نفس اليوم' },
    ];
    for (const item of returnable) {
      const left = item.quantity - item.returned_quantity;
      const name = item.item_name || item.accessory_name || item.other_name || 'الصنف';
      if (item.item_type !== 'device' && left > 1) {
        fields.push({ name: `qty_${item.id}`, label: `هترجع كام من «${name}»؟ المتاح ${left}`,
          type: 'number', min: 0, max: left, step: 1, value: left, required: true });
      }
      if (item.item_type === 'device') {
        fields.push({ name: `resellable_${item.id}`, label: `الموبايل «${name}» حالته إيه؟`,
          type: 'radio', required: true, value: 'yes',
          options: [{ value: 'yes', label: 'صالح يتباع تاني ✓' },
            { value: 'no', label: 'تالف ومش هيظهر متاح' }] });
      }
    }
    fields.push(
      { name: 'refundCash',
        label: origin && netDiff < 0 ? 'هتلم من العميل كام؟ (جنيه)' : 'هترد كاش كام؟ (جنيه)',
        type: 'number', min: 0, step: 100,
        value: origin ? Math.abs(netDiff)
          : Math.max(0, returnValueAll - debtRemaining), required: true,
        help: origin
          ? `ده إلغاء استبدال: الجهاز البديل (${egp(returnValueAll)}) هيرجع المخزن، `
            + `و«${oldNames}» القديم هيرجع للعميل، `
            + (netDiff >= 0
              ? `ويترد له الفرق اللي دفعه بس ${egp(netDiff)}`
              : `وهيتلم منه الفرق اللي خده وقت الاستبدال ${egp(-netDiff)}`)
            + (debtRemaining ? `، ودين البيعة البديلة ${egp(debtRemaining)} هيتلغي` : '')
            + '.'
          : `قيمة المرتجع الكاملة ${egp(returnValueAll)} والدين المتبقي ${egp(debtRemaining)}. الباقي هيتلغي من الدين أو يبقى رصيد دائن.` },
      { name: 'refundMethod', label: 'الرد هيبقى إزاي؟', type: 'method', value: 'cash' },
      { name: 'opDate', label: 'تاريخ المرتجع (سيبه فاضي لو النهاردة)', type: 'date' },
      { name: 'correctionReason', label: 'سبب التصحيح (لو اليوم مقفل)', type: 'text',
        placeholder: 'اكتبه بس لو التسجيل بتاريخ يوم مقفل' },
    );
    const answer = await openDialog({
      title: origin ? 'إلغاء الاستبدال' : 'مرتجع / إلغاء بيعة',
      intro: origin
        ? `الجهاز ده جه في استبدال. البديل هيرجع المخزن و«${oldNames}» القديم هيرجع للعميل، `
          + 'والفرق بس هو اللي هيتحرك فلوس. راجع وسجّل.'
        : 'راجع الأصناف والكمية وحالة الموبايل، وبعدين سجّل. العملية الأصلية مش هتتمسح، هيتعمل مرتجع موثق.',
      fields, confirmLabel: origin ? 'أيوه، الغي الاستبدال' : 'سجّل المرتجع',
    });
    if (!answer) return;
    const items = [];
    for (const item of returnable) {
      const left = item.quantity - item.returned_quantity;
      const quantity = item.item_type !== 'device' && left > 1
        ? parseNum(answer[`qty_${item.id}`]) : left;
      if (!quantity) continue;
      items.push({
        saleItemId: item.id, quantity,
        resellable: item.item_type === 'device' ? answer[`resellable_${item.id}`] === 'yes' : true,
      });
    }
    if (!items.length) { showMessage('اختار صنف واحد على الأقل للمرتجع.'); return; }
    const returnValue = items.reduce((sum, req) => {
      const line = detail.items.find((i) => i.id === req.saleItemId);
      return sum + req.quantity * (line.effective_unit_price_piasters ?? line.unit_price_piasters);
    }, 0) / 100;
    const refundCash = parseNum(answer.refundCash);
    if (origin) {
      const refundPayments = { cash: '0', vodafone: '0', instapay: '0' };
      const collectPayments = { cash: '0', vodafone: '0', instapay: '0' };
      if (netDiff >= 0) refundPayments[answer.refundMethod] = String(refundCash);
      else collectPayments[answer.refundMethod] = String(refundCash);
      const result = await call(window.shopApi.returnSale, {
        saleId, items, reason: answer.reason, refundPayments, collectPayments,
        creditAmount: '0', debtCancelled: String(debtRemaining),
        operationDate: answer.opDate || null,
        correctionReason: answer.correctionReason || null,
        idempotencyKey: newKey(),
      });
      showMessage(`اتلغى الاستبدال ✓ البديل رجع المخزن و«${oldNames}» رجع للعميل، `
        + (result.refundedPiasters ? `واترد الفرق ${money(result.refundedPiasters)}.` : '')
        + (result.collectedPiasters ? `واتلم الفرق ${money(result.collectedPiasters)}.` : '')
        + (result.debtCancelledPiasters ? ` واتلغى دين ${money(result.debtCancelledPiasters)}.` : ''));
      await Promise.all([refreshSaleSection(), refreshStatus()]);
      return;
    }
    if (refundCash > returnValue) {
      showMessage('الرد الكاش أكبر من قيمة المرتجع، قلله وحاول تاني.');
      return;
    }
    const rest = returnValue - refundCash;
    const debtCancelled = Math.min(debtRemaining, rest);
    const creditAmount = rest - debtCancelled;
    if (creditAmount > 0 && !await confirmDialog('رصيد دائن للعميل',
      `الباقي ${egp(creditAmount)} هيبقى رصيد دائن للعميل يقدر يستخدمه بعد كده. تمام؟`,
      'أيوه، تمام')) return;
    const refundPayments = { cash: '0', vodafone: '0', instapay: '0' };
    refundPayments[answer.refundMethod] = String(refundCash);
    const result = await call(window.shopApi.returnSale, {
      saleId, items, reason: answer.reason,
      refundPayments,
      creditAmount: String(creditAmount),
      debtCancelled: String(debtCancelled),
      operationDate: answer.opDate || null,
      correctionReason: answer.correctionReason || null,
      idempotencyKey: newKey(),
    });
    showMessage(`تم المرتجع بقيمة ${money(result.returnValuePiasters)}: رد ${money(result.refundedPiasters)}، `
      + `رصيد دائن ${money(result.creditPiasters)}، إلغاء دين ${money(result.debtCancelledPiasters)}.`);
    await Promise.all([refreshSaleSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتعملش المرتجع: ${err.message}`); }
}

async function refundSaleFlow(saleId) {
  try {
    const answer = await openDialog({
      title: 'رد مبلغ من غير رجوع المنتج',
      intro: 'المنتج هيفضل مع العميل والمخزون مش هيتغير، والمبلغ هيتخصم من الربح والخزنة.',
      fields: [
        { name: 'amount', label: 'هترد مبلغ كام؟ (جنيه)', type: 'number', min: 0,
          step: 100, required: true },
        { name: 'method', label: 'الرد هيبقى إزاي؟', type: 'method', value: 'cash' },
        { name: 'reason', label: 'سبب رد المبلغ', type: 'textarea', required: true,
          placeholder: 'مثال: خصم متفق عليه بعد البيع' },
        { name: 'opDate', label: 'تاريخ الرد (سيبه فاضي لو النهاردة)', type: 'date' },
        { name: 'correctionReason', label: 'سبب التصحيح (لو اليوم مقفل)', type: 'text' },
      ],
      confirmLabel: 'سجّل رد المبلغ',
    });
    if (!answer) return;
    const result = await call(window.shopApi.refundWithoutReturn, {
      saleId, amount: answer.amount, method: answer.method, reason: answer.reason,
      operationDate: answer.opDate || null,
      correctionReason: answer.correctionReason || null,
      idempotencyKey: newKey(),
    });
    showMessage(`تم رد ${money(result.amountPiasters)} من غير رجوع المنتج للمخزون.`);
    await Promise.all([refreshSaleSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتردش المبلغ: ${err.message}`); }
}

async function exchangeSaleFlow(saleId) {
  try {
    const detail = await call(window.shopApi.getSale, saleId);
    const deviceItem = detail.items.find((i) => i.item_type === 'device'
      && i.quantity - i.returned_quantity > 0);
    if (!deviceItem) {
      showMessage('الاستبدال من الشاشة دي للموبايلات بس، والعملية دي مفيهاش موبايل قابل للرجوع.');
      return;
    }
    const [{ phones }, customers] = await Promise.all([
      call(window.shopApi.listStock, ''),
      call(window.shopApi.listCustomers, '', { recentFirst: true }),
    ]);
    if (!phones.length) { showMessage('مفيش موبايلات في المخزن للاستبدال بيها.'); return; }
    const sorted = [...phones].sort(comparePhonesForSale);
    const returnValue = (deviceItem.effective_unit_price_piasters ?? deviceItem.unit_price_piasters) / 100;
    const debtRemaining = detail.debts
      .filter((d) => d.status === 'open')
      .reduce((a, d) => a + d.remaining_amount_piasters, 0) / 100;
    let selectedCustomer = detail.sale.customer_id
      ? customers.find((c) => c.id === detail.sale.customer_id)
        || { id: detail.sale.customer_id, name: 'عميل البيعة الأصلية' }
      : null;
    let amountTouched = false;
    let agreedPrice = sorted[0].sale_price_piasters / 100;
    let priceTouched = false;

    const calc = (replacement) => {
      const newPrice = agreedPrice;
      const debtCancelled = Math.min(debtRemaining, returnValue);
      const available = returnValue - debtCancelled;
      const offset = Math.min(available, newPrice);
      return {
        newPrice, debtCancelled, offset,
        refundRemainder: available - offset,
        collectRemainder: newPrice - offset,
      };
    };
    const first = calc(sorted[0]);
    const firstDiff = Math.max(first.refundRemainder, first.collectRemainder);

    const answer = await openDialog({
      title: 'استبدال موبايل',
      intro: `الموبايل الراجع قيمته ${egp(returnValue)}. دوس على الجهاز البديل، `
        + 'وقيمته هتتخصم من سعر البديل والفرق بس هو اللي هيتحرك.',
      fields: [
        { name: 'replacementId', label: 'هيستبدل بأنهي جهاز؟', type: 'picker', required: true,
          value: sorted[0].entry_id,
          options: sorted.map((phone) => ({
            value: phone.entry_id,
            label: `${phone.model} — بداية بيع ${money(phone.sale_price_piasters)}`,
            sub: `${phone.storage || ''} • بطارية ${phone.battery_percent ?? '—'}% • `
              + `${TAX_LABEL[phone.tax_status] || TAX_LABEL.unpaid} • IMEI ${phone.imei1}`,
          })) },
        { name: 'newPrice', label: 'السعر النهائي المتفق عليه للبديل',
          type: 'number', min: 0, step: 100,
          value: sorted[0].sale_price_piasters / 100, required: true,
          help: 'بيبدأ بسعر بداية البيع من المخزن، عدّله والفرق هيتحسب عليه.' },
        { name: 'preview', type: 'preview', value: '' },
        { name: 'customer', label: 'العميل (اختياري — لازم بس لو الباقي دين أو رصيد دائن)',
          type: 'custom',
          html: `<div class="picker exchange-customer-picker">
            <label>دوّر واختار<input type="search" class="picker-search"
              placeholder="دوّر بالاسم أو الرقم…"></label>
            <div class="picker-list"></div>
            <div class="quick-add">
              <label>اسم جديد<input type="text" class="qa-name" placeholder="الاسم"></label>
              <label>رقم الهاتف (اختياري)<input type="tel" class="qa-phone" placeholder="01xxxxxxxxx"></label>
              <button type="button" class="secondary qa-add">إضافة واختيار</button>
            </div>
          </div>` },
        { name: 'settlementMode', label: 'الفرق هيتسوى إزاي؟', type: 'radio', required: true,
          value: 'money',
          options: [
            { value: 'money', label: 'فلوس دلوقتي — تحصيل أو رد الفرق' },
            { value: 'credit', label: 'رصيد دائن / دين على العميل' },
          ] },
        { name: 'amount', label: 'مبلغ الفرق اللي هيتحرك دلوقتي (جنيه)', type: 'number',
          min: 0, step: 100, value: firstDiff, required: true,
          help: 'لو قللته عن الفرق، الباقي هيبقى دين أو رصيد دائن ولازم عميل مسجل.' },
        { name: 'method', label: 'الدفع أو الرد هيبقى إزاي؟', type: 'method', value: 'cash' },
        { name: 'reason', label: 'سبب الاستبدال', type: 'textarea', required: true },
        { name: 'resellable', label: 'الموبايل الراجع حالته إيه؟', type: 'radio', required: true,
          value: 'yes',
          options: [{ value: 'yes', label: 'صالح يتباع تاني ✓' },
            { value: 'no', label: 'تالف ومش هيظهر متاح' }] },
        { name: 'opDate', label: 'تاريخ الاستبدال (سيبه فاضي لو النهاردة)', type: 'date' },
        { name: 'correctionReason', label: 'سبب التصحيح (لو اليوم مقفل)', type: 'text' },
      ],
      confirmLabel: 'سجّل الاستبدال',
      onOpen: (overlay) => {
        const amountInput = overlay.querySelector('input[name="amount"]');
        const priceInput = overlay.querySelector('input[name="newPrice"]');
        const previewEl = overlay.querySelector('[data-dialog-preview="preview"]');
        const pickerBox = overlay.querySelector('.exchange-customer-picker');
        const listEl = pickerBox.querySelector('.picker-list');
        const searchInput = pickerBox.querySelector('.picker-search');
        let people = [...customers];
        let replacement = sorted[0];
        let mode = 'money';

        function renderPeople() {
          const noneRow = `<button type="button" class="picker-row${selectedCustomer === null ? ' selected' : ''}"
            data-pick-none="1"><span>من غير عميل — الفرق كله فلوس دلوقتي</span></button>`;
          listEl.innerHTML = noneRow + people.map((c) => `
            <button type="button" class="picker-row${selectedCustomer && selectedCustomer.id === c.id ? ' selected' : ''}"
              data-pick-id="${esc(c.id)}">
              <span>${esc(c.name)}${c.phone ? `<br><span class="p-sub">${esc(c.phone)}</span>` : ''}</span>
            </button>`).join('');
          listEl.querySelectorAll('[data-pick-id]').forEach((btn) => {
            btn.addEventListener('click', () => {
              selectedCustomer = people.find((c) => c.id === btn.dataset.pickId) || null;
              renderPeople(); updatePreview();
            });
          });
          listEl.querySelector('[data-pick-none]').addEventListener('click', () => {
            selectedCustomer = null;
            renderPeople(); updatePreview();
          });
        }
        function updatePreview() {
          const c = calc(replacement);
          const diff = Math.max(c.refundRemainder, c.collectRemainder);
          const amount = mode === 'credit' ? 0 : parseNum(amountInput.value || 0);
          const leftover = Math.max(0, diff - amount);
          let direction;
          if (c.collectRemainder > 0) {
            direction = `العميل يدفع فرق ${egp(c.collectRemainder)}`;
          } else if (c.refundRemainder > 0) {
            direction = `يترد للعميل فرق ${egp(c.refundRemainder)}`;
          } else {
            direction = 'مفيش فرق فلوس';
          }
          let tail = '';
          if (mode === 'credit') {
            tail = selectedCustomer
              ? (c.collectRemainder > 0 ? ' وهيتسجل دين على العميل.' : ' وهيتسجل رصيد دائن للعميل.')
              : ' — اختار عميل مسجل الأول، أو سوّي الفرق فلوس دلوقتي.';
          } else if (leftover > 0) {
            tail = selectedCustomer
              ? ` والباقي ${egp(leftover)} هيبقى ${c.collectRemainder > 0 ? 'دين على العميل' : 'رصيد دائن للعميل'}.`
              : ` — الباقي ${egp(leftover)} محتاج عميل مسجل، أو حرّك الفرق كله دلوقتي.`;
          }
          const startPrice = replacement.sale_price_piasters / 100;
          const profit = c.newPrice - replacement.purchase_cost_piasters / 100;
          previewEl.textContent = `قيمة الراجع ${egp(returnValue)}`
            + (c.debtCancelled > 0 ? ` (منها ${egp(c.debtCancelled)} هتلغي دين قديم)` : '')
            + ` • البديل بداية بيعه ${egp(startPrice)} والمتفق عليه ${egp(c.newPrice)}`
            + ` • ربح البديل ${egp(profit)} • ${direction}${tail}`;
          previewEl.className = `preview exchange-preview `
            + `${(mode === 'credit' || leftover > 0) && !selectedCustomer && diff > 0
              ? 'preview-error' : 'preview-paid'}`;
        }

        priceInput.addEventListener('input', () => {
          priceTouched = true;
          agreedPrice = parseNum(priceInput.value || 0);
          if (!amountTouched && mode === 'money') {
            const c = calc(replacement);
            amountInput.value = String(Math.max(c.refundRemainder, c.collectRemainder));
          }
          updatePreview();
        });
        overlay.querySelector('[data-dialog-choices="replacementId"]')
          .addEventListener('dialog-choice', (event) => {
            replacement = sorted.find((phone) => phone.entry_id === event.detail) || replacement;
            if (!priceTouched) {
              agreedPrice = replacement.sale_price_piasters / 100;
              priceInput.value = String(agreedPrice);
            }
            if (!amountTouched && mode === 'money') {
              const c = calc(replacement);
              amountInput.value = String(Math.max(c.refundRemainder, c.collectRemainder));
            }
            updatePreview();
          });
        overlay.querySelector('[data-dialog-choices="settlementMode"]')
          .addEventListener('dialog-choice', (event) => {
            mode = event.detail;
            amountInput.disabled = mode === 'credit';
            if (mode === 'credit') amountInput.value = '0';
            else if (!amountTouched) {
              const c = calc(replacement);
              amountInput.value = String(Math.max(c.refundRemainder, c.collectRemainder));
            }
            updatePreview();
          });
        amountInput.addEventListener('input', () => { amountTouched = true; updatePreview(); });

        let timer = null;
        searchInput.addEventListener('input', () => {
          clearTimeout(timer);
          timer = setTimeout(async () => {
            try {
              people = await call(window.shopApi.listCustomers,
                searchInput.value, { recentFirst: true });
              renderPeople();
            } catch (err) { showMessage(err.message); }
          }, 200);
        });
        pickerBox.querySelector('.qa-add').addEventListener('click', async () => {
          const name = pickerBox.querySelector('.qa-name').value.trim();
          const phone = pickerBox.querySelector('.qa-phone').value.trim() || null;
          if (!name) { showMessage('اكتب الاسم الأول وبعدين دوس إضافة واختيار'); return; }
          try {
            const created = await call(window.shopApi.createCustomer,
              { name, phone, idempotencyKey: newKey() });
            selectedCustomer = { id: created.id, name, phone };
            people = await call(window.shopApi.listCustomers, '', { recentFirst: true });
            renderPeople(); updatePreview();
            showMessage(`اتضاف ${name} واتختار ✓`);
          } catch (err) { showMessage(err.message); }
        });
        renderPeople();
        updatePreview();
      },
    });
    if (!answer) return;
    const replacement = sorted.find((phone) => phone.entry_id === answer.replacementId);
    if (!replacement) return;
    const args = {
      saleId,
      returnItems: [{ saleItemId: deviceItem.id, quantity: 1, resellable: answer.resellable === 'yes' }],
      reason: answer.reason,
      customerId: selectedCustomer ? selectedCustomer.id : null,
      settlement: {
        mode: answer.settlementMode,
        method: answer.method,
        amount: answer.settlementMode === 'credit' ? '0' : String(answer.amount),
      },
      operationDate: answer.opDate || null,
      correctionReason: answer.correctionReason || null,
      newSale: {
        items: [{ type: 'device', deviceEntryId: replacement.entry_id,
          price: String(answer.newPrice) }],
      },
      idempotencyKey: newKey(),
    };
    const result = await call(window.shopApi.exchangeSale, args);
    const s = result.settlement || {};
    const settleText = s.collectedPiasters > 0
      ? `اتحصّل فرق ${money(s.collectedPiasters)}`
      : s.refundedPiasters > 0 ? `اترد فرق ${money(s.refundedPiasters)}`
        : s.creditPiasters > 0 ? `بقى رصيد دائن ${money(s.creditPiasters)}`
          : s.debtPiasters > 0 ? `بقى دين ${money(s.debtPiasters)}` : 'من غير فرق فلوس';
    showMessage(`تم الاستبدال ✓ قيمة الراجع ${money(result.returnValuePiasters)}، `
      + `والبيعة الجديدة إجماليها ${money(result.newSale.salesTotalPiasters)}، و${settleText}.`);
    await Promise.all([refreshSaleSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتعملش الاستبدال: ${err.message}`); }
}

/* ---------- الشراء والموردون ---------- */
document.querySelectorAll('#purchaseSubTabs .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('#purchaseSubTabs .chip').forEach((b) => {
      const on = b === btn;
      b.classList.toggle('active', on);
      b.setAttribute('aria-pressed', on ? 'true' : 'false');
    });
    document.querySelectorAll('[data-purchase-panel]').forEach((panel) => {
      panel.classList.toggle('hidden', panel.dataset.purchasePanel !== btn.dataset.panel);
    });
  });
});
function showPurchasePanel(name) {
  document.querySelector(`#purchaseSubTabs [data-panel="${name}"]`)?.click();
}

const uiPrefs = (() => {
  try { return JSON.parse(window.localStorage.getItem('phoneShopUiPrefs') || '{}'); }
  catch { return {}; }
})();
function saveUiPrefs() {
  try { window.localStorage.setItem('phoneShopUiPrefs', JSON.stringify(uiPrefs)); } catch { /* تفضيلات واجهة بس */ }
}

/* موديلات آيفون من الأقدم للأحدث، iPhone 7 لحد iPhone 18 Pro Max،
   بالنسخ اللي نزلت فعلًا (Plus / Pro / Pro Max / mini / SE / Air / e). */
const IPHONE_MODELS = [
  'iPhone 7', 'iPhone 7 Plus',
  'iPhone 8', 'iPhone 8 Plus',
  'iPhone X', 'iPhone XR', 'iPhone XS', 'iPhone XS Max',
  'iPhone 11', 'iPhone 11 Pro', 'iPhone 11 Pro Max',
  'iPhone SE (2020)',
  'iPhone 12 mini', 'iPhone 12', 'iPhone 12 Pro', 'iPhone 12 Pro Max',
  'iPhone 13 mini', 'iPhone 13', 'iPhone 13 Pro', 'iPhone 13 Pro Max',
  'iPhone SE (2022)',
  'iPhone 14', 'iPhone 14 Plus', 'iPhone 14 Pro', 'iPhone 14 Pro Max',
  'iPhone 15', 'iPhone 15 Plus', 'iPhone 15 Pro', 'iPhone 15 Pro Max',
  'iPhone 16', 'iPhone 16 Plus', 'iPhone 16 Pro', 'iPhone 16 Pro Max', 'iPhone 16e',
  'iPhone 17', 'iPhone 17 Air', 'iPhone 17 Pro', 'iPhone 17 Pro Max', 'iPhone 17e',
  'iPhone 18', 'iPhone 18 Plus', 'iPhone 18 Pro', 'iPhone 18 Pro Max',
];
let knownModelsCache = [];
function normalizeModelText(text) {
  return String(text || '').toLowerCase()
    .replace(/آيفون|ايفون/g, 'iphone')
    .replace(/برو ماكس/g, 'pro max').replace(/برو/g, 'pro')
    .replace(/بلس/g, 'plus').replace(/ميني/g, 'mini')
    .replace(/\s+/g, ' ').trim();
}
/**
 * قائمة موديلات من صنعنا بدل datalist المتصفح: بتتسكرول بعجلة الماوس
 * جوه القائمة نفسها من غير ما الصفحة تتحرك، والكتابة بتفلتر،
 * والأسهم وEnter شغالين. الموديلات اللي اتسجلت قبل كده بتظهر بعد الآيفون.
 */
function modelPicker(inputId) {
  const input = $(inputId);
  const wrap = document.createElement('div');
  wrap.className = 'model-picker';
  input.parentNode.insertBefore(wrap, input);
  wrap.appendChild(input);
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'model-picker-toggle';
  toggle.setAttribute('aria-label', 'افتح قائمة الموديلات');
  toggle.setAttribute('aria-haspopup', 'listbox');
  toggle.textContent = '▾';
  wrap.appendChild(toggle);
  const list = document.createElement('div');
  list.className = 'model-picker-list hidden';
  list.setAttribute('role', 'listbox');
  wrap.appendChild(list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');
  let activeIndex = -1;

  function options() {
    const query = normalizeModelText(input.value);
    const all = [...IPHONE_MODELS,
      ...knownModelsCache.filter((m) => !IPHONE_MODELS.includes(m))];
    if (!query || query === 'iphone') return all;
    const words = query.split(' ').filter(Boolean);
    return all.filter((m) => {
      const text = normalizeModelText(m);
      return words.every((w) => text.includes(w));
    });
  }
  function render() {
    const items = options();
    list.innerHTML = items.length
      ? items.map((m, i) => `<button type="button" role="option"
          class="model-picker-option${i === activeIndex ? ' active' : ''}"
          data-model-option="${esc(m)}" aria-selected="${i === activeIndex}">${esc(m)}</button>`).join('')
      : '<div class="model-picker-empty">مفيش موديل مطابق — كمّل كتابة الاسم بنفسك وهيتسجل زي ما هو.</div>';
    list.querySelectorAll('[data-model-option]').forEach((btn) => {
      btn.addEventListener('mousedown', (event) => {
        event.preventDefault();
        select(btn.dataset.modelOption);
      });
    });
  }
  function open() {
    render();
    list.classList.remove('hidden');
    input.setAttribute('aria-expanded', 'true');
  }
  function close() {
    list.classList.add('hidden');
    input.setAttribute('aria-expanded', 'false');
    activeIndex = -1;
  }
  function select(model) {
    input.value = model;
    close();
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.focus();
  }
  input.addEventListener('focus', open);
  input.addEventListener('click', open);
  input.addEventListener('input', () => { activeIndex = -1; open(); });
  input.addEventListener('blur', () => setTimeout(close, 150));
  input.addEventListener('keydown', (event) => {
    const items = options();
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open();
      activeIndex = event.key === 'ArrowDown'
        ? Math.min(items.length - 1, activeIndex + 1)
        : Math.max(0, activeIndex - 1);
      render();
      list.querySelector('.model-picker-option.active')
        ?.scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter' && !list.classList.contains('hidden')
      && activeIndex >= 0 && items[activeIndex]) {
      event.preventDefault();
      select(items[activeIndex]);
    } else if (event.key === 'Escape') {
      close();
    }
  });
  toggle.addEventListener('mousedown', (event) => {
    event.preventDefault();
    if (list.classList.contains('hidden')) { input.focus(); open(); } else close();
  });
  return { open, close, refresh: render };
}
const phModelPicker = modelPicker('phModel');
const repDevicePicker = modelPicker('repDevice');

const BRANDS = [
  { value: 'آيفون', label: 'آيفون', prefix: 'iPhone ' },
  { value: 'سامسونج', label: 'سامسونج', prefix: 'Samsung ' },
  { value: 'شاومي', label: 'شاومي', prefix: 'Xiaomi ' },
  { value: 'أوبو', label: 'أوبو', prefix: 'Oppo ' },
  { value: 'ريلمي', label: 'ريلمي', prefix: 'Realme ' },
  { value: 'فيفو', label: 'فيفو', prefix: 'Vivo ' },
  { value: 'هونر', label: 'هونر', prefix: 'Honor ' },
  { value: 'إنفينكس', label: 'إنفينكس', prefix: 'Infinix ' },
  { value: 'تكنو', label: 'تكنو', prefix: 'Tecno ' },
  { value: 'ايتيل', label: 'ايتيل', prefix: 'Itel ' },
  { value: 'نوكيا', label: 'نوكيا', prefix: 'Nokia ' },
  { value: 'جوجل', label: 'جوجل', prefix: 'Google Pixel ' },
  { value: 'أخرى', label: 'أخرى', prefix: '' },
];
let phBrand = uiPrefs.brand || 'آيفون';
let phBrandsExpanded = phBrand !== 'آيفون';
function onPhBrandChange(values) {
  const old = BRANDS.find((b) => b.value === phBrand);
  phBrand = values[0] || null;
  uiPrefs.brand = phBrand;
  saveUiPrefs();
  const brand = BRANDS.find((b) => b.value === phBrand);
  const modelInput = $('phModel');
  const current = modelInput.value.trim();
  const onlyPrefix = !current || (old && current === old.prefix.trim())
    || current === 'iPhone';
  if (brand && brand.value === 'آيفون' && onlyPrefix) {
    modelInput.value = '';
    modelInput.focus();
    phModelPicker.open();
  } else if (brand && brand.prefix && onlyPrefix) {
    modelInput.value = brand.prefix;
    modelInput.focus();
  } else {
    modelInput.focus();
  }
}
/* ٩٥٪ آيفون: شريحة آيفون باينة، وباقي الماركات ورا «ماركة تانية». */
function renderBrandChips() {
  const box = $('phBrands');
  const shown = phBrandsExpanded ? BRANDS : BRANDS.slice(0, 1);
  box.innerHTML = shown.map((b) => `<button type="button"
      class="chip${phBrand === b.value ? ' active' : ''}"
      data-brand-value="${esc(b.value)}" aria-pressed="${phBrand === b.value}">${esc(b.label)}</button>`).join('')
    + `<button type="button" class="chip brand-more" id="phBrandMore"
        aria-expanded="${phBrandsExpanded}">${phBrandsExpanded ? 'ماركات أقل' : 'ماركة تانية…'}</button>`;
  box.querySelectorAll('[data-brand-value]').forEach((btn) => {
    btn.addEventListener('click', () => {
      onPhBrandChange([btn.dataset.brandValue]);
      renderBrandChips();
    });
  });
  $('phBrandMore').addEventListener('click', () => {
    phBrandsExpanded = !phBrandsExpanded;
    renderBrandChips();
  });
}
const phBrandChips = {
  values: () => (phBrand ? [phBrand] : []),
  value: () => phBrand,
  set(values) {
    phBrand = (values && values[0]) || null;
    if (phBrand && phBrand !== 'آيفون') phBrandsExpanded = true;
    renderBrandChips();
  },
};
renderBrandChips();
const phStorageChips = chipGroup('phStorageChips',
  ['16 جيجا', '32 جيجا', '64 جيجا', '128 جيجا', '256 جيجا', '512 جيجا', '1 تيرا', '2 تيرا'],
  {
    initial: [uiPrefs.storage || '128 جيجا'],
    onChange: (values) => { uiPrefs.storage = values[0] || null; saveUiPrefs(); },
  });
const phConditionChips = chipGroup('phConditionChips',
  ['ممتازة', 'جيدة جدًا', 'جيدة', 'مقبولة', 'ضعيفة'],
  {
    initial: uiPrefs.condition ? [uiPrefs.condition] : [],
    onChange: (values) => { uiPrefs.condition = values[0] || null; saveUiPrefs(); },
  });
const PH_CHECKS = ['شاشة سليمة', 'كاميرا', 'بصمة/فيس آي دي', 'سماعة', 'مايك', 'شبكة وواي فاي', 'أزرار', 'شحن', 'علبة', 'شاحن'];
const phCheckChips = chipGroup('phCheckChips', PH_CHECKS, { multi: true });
$('phCheckAll').addEventListener('click', () => phCheckChips.set([...PH_CHECKS]));

// الموديل بيبدأ فاضي والقائمة بتفتح بالدوس، أقدم موديل فوق وأحدث تحت.
let phTax = 'unpaid';
document.querySelectorAll('#phTaxToggle .toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    phTax = btn.dataset.tax;
    document.querySelectorAll('#phTaxToggle .toggle-btn').forEach((b) =>
      b.classList.toggle('active', b === btn));
  });
});
function setPhTax(value) {
  phTax = value;
  document.querySelectorAll('#phTaxToggle .toggle-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.tax === value));
}
function syncBatteryUi() {
  const empty = $('phBattery').value === '';
  $('phBatteryRange').value = empty ? '0' : $('phBattery').value;
  $('phBatteryRange').classList.toggle('battery-empty', empty);
}
document.querySelectorAll('[data-battery-step]').forEach((btn) => {
  btn.addEventListener('click', () => {
    // أول دوسة من فاضي تبدأ من 85 كنقطة بداية معلنة، مش قيمة متسجلة سلفًا.
    const current = $('phBattery').value === '' ? 85 : Number($('phBattery').value);
    const next = Math.max(0, Math.min(100, current + Number(btn.dataset.batteryStep)));
    $('phBattery').value = String(next);
    syncBatteryUi();
  });
});
$('phBatteryRange').addEventListener('input', () => {
  $('phBattery').value = $('phBatteryRange').value;
  syncBatteryUi();
});
$('phBattery').addEventListener('input', syncBatteryUi);
$('phBatteryClear').addEventListener('click', () => {
  $('phBattery').value = '';
  syncBatteryUi();
});
syncBatteryUi();

let phPaidMode = 'full';
function updatePhPreviews() {
  const cost = num('phCost');
  const sale = num('phSalePrice');
  $('phProfitPreview').textContent = cost > 0 && sale > 0
    ? `الربح المتوقع لو اتباع بالسعر ده: ${egp(sale - cost)}` : '';
  $('phProfitPreview').className = `preview ${sale >= cost ? 'preview-paid' : 'preview-error'}`;
  if (phPaidMode === 'part') {
    const paid = num('phPaid');
    $('phRemainPreview').textContent = cost > 0
      ? `الباقي للمورد: ${egp(Math.max(0, cost - paid))}` : '';
  } else if (phPaidMode === 'none') {
    $('phRemainPreview').textContent = cost > 0 ? `كله هيبقى مستحق للمورد: ${egp(cost)}` : '';
  } else {
    $('phRemainPreview').textContent = cost > 0 ? `هتدفع الكل دلوقتي: ${egp(cost)}` : '';
  }
  $('phRemainPreview').className = `preview ${phPaidMode === 'full' ? 'preview-paid' : 'preview-debt'}`;
}
document.querySelectorAll('[data-paid-mode]').forEach((btn) => {
  btn.addEventListener('click', () => {
    phPaidMode = btn.dataset.paidMode;
    document.querySelectorAll('[data-paid-mode]').forEach((b) =>
      b.classList.toggle('active', b === btn));
    $('phPaidWrap').classList.toggle('hidden', phPaidMode !== 'part');
    updatePhPreviews();
  });
});
document.querySelector('[data-paid-mode="full"]').classList.add('active');
['phCost', 'phSalePrice', 'phPaid'].forEach((id) =>
  $(id).addEventListener('input', updatePhPreviews));

const phSupplierPicker = personPicker('phSupplierPicker', {
  kind: 'supplier', supplierType: 'goods',
  allowNone: true, noneLabel: 'من غير مورد / بائع (اختياري)',
  searchPlaceholder: 'دوّر على مورد بالاسم أو الرقم…',
});
const acSupplierPicker = personPicker('acSupplierPicker', {
  kind: 'supplier', supplierType: 'goods',
  allowNone: true, noneLabel: 'من غير مورد / بائع (اختياري)',
  searchPlaceholder: 'دوّر على مورد بالاسم أو الرقم…',
});

function renderRecentModelChips(containerId, inputId, models) {
  const box = $(containerId);
  if (!box) return;
  box.innerHTML = (models || []).slice(0, 6).map((m) => `<button type="button"
    class="chip recent-model" data-recent-model="${esc(m)}">${esc(m)}</button>`).join('')
    || '<span class="field-hint">لسه مفيش موديلات سابقة</span>';
  box.querySelectorAll('[data-recent-model]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $(inputId).value = btn.dataset.recentModel;
      $(inputId).dispatchEvent(new Event('input', { bubbles: true }));
      $(inputId).dispatchEvent(new Event('change', { bubbles: true }));
    });
  });
}
let openPurchasesCache = [];
let suppliersCache = [];
let supplierSelectedId = null;
function renderSupplierDetails() {
  const box = $('supplierDetails');
  const supplier = suppliersCache.find((x) => x.id === supplierSelectedId);
  if (!supplier) {
    box.innerHTML = emptyState('اختار مورد من القائمة',
      'دوس على مورد وتفاصيله ومستحقه هيظهروا هنا.', '', '', true);
    return;
  }
  const openForSupplier = openPurchasesCache.filter((x) => x.supplier_id === supplier.id);
  box.innerHTML = `
    <h3>${esc(supplier.name)}</h3>
    <span class="badge gray">${SUPPLIER_TYPE_LABEL[supplier.type] || ''}</span>
    <div class="kv">
      <div><div class="k">رقم الهاتف</div><div class="v">${esc(supplier.phone || '—')}</div></div>
      <div><div class="k">المستحق له</div><div class="v">${money(supplier.balance_owed_piasters || 0)}</div></div>
      <div><div class="k">عمليات عليها باقي</div><div class="v">${openForSupplier.length}</div></div>
    </div>
    <p class="muted">اختار عملية الشراء من تحت، والمبلغ هيتعبى بالمتبقي كله وتقدر تقلله.</p>`;
  if (openForSupplier.length) {
    $('payPurchase').value = openForSupplier[0].id;
    $('payAmount').value = String(openForSupplier[0].remaining_piasters / 100);
  }
}
async function refreshPurchaseSection() {
  try {
    const [suppliers, open, models, accessoryNames, purchases, recent] = await Promise.all([
      call(window.shopApi.listSuppliers, { recentFirst: true, type: 'goods' }),
      call(window.shopApi.listOpenPurchases),
      call(window.shopApi.knownModels),
      call(window.shopApi.knownAccessoryNames),
      call(window.shopApi.listPurchases),
      call(window.shopApi.recentModels, 6),
    ]);
    renderRecentModelChips('phRecentModels', 'phModel', recent);
    openPurchasesCache = open;
    knownModelsCache = models;
    $('knownAccessoriesList').innerHTML = accessoryNames
      .map((n) => `<option value="${esc(n)}">`).join('');
    await Promise.all([phSupplierPicker.reload(), acSupplierPicker.reload()]);

    const suppliersOwed = suppliers.reduce((sum, x) => sum + Math.max(0, x.balance_owed_piasters || 0), 0);
    const suppliersWithBalance = suppliers.filter((x) => x.balance_owed_piasters > 0).length;
    $('suppliersSummary').innerHTML = `
      <div class="summary-cell"><div class="s-label">موردون مسجلون</div><div class="s-value">${suppliers.length}</div></div>
      <div class="summary-cell ${suppliersOwed ? 'danger' : ''}"><div class="s-label">إجمالي المستحق لهم</div><div class="s-value">${money(suppliersOwed)}</div></div>
      <div class="summary-cell ${suppliersWithBalance ? 'amber' : ''}"><div class="s-label">عليهم باقي</div><div class="s-value">${suppliersWithBalance}</div></div>`;
    suppliersCache = suppliers;
    if (!suppliers.some((x) => x.id === supplierSelectedId)) {
      const owed = suppliers.find((x) => x.balance_owed_piasters > 0);
      supplierSelectedId = owed ? owed.id : (suppliers[0]?.id || null);
    }
    $('suppliersList').innerHTML = suppliers.length
      ? suppliers.map((x) => `
        <button type="button" class="person-row${x.id === supplierSelectedId ? ' selected' : ''}"
          data-select-supplier="${esc(x.id)}" aria-pressed="${x.id === supplierSelectedId}">
          <span>
            <span class="person-name">${esc(x.name)}</span>
            <span class="badge gray">${SUPPLIER_TYPE_LABEL[x.type] || ''}</span>
            ${x.phone ? `<span class="person-sub">${esc(x.phone)}</span>` : ''}
          </span>
          <span class="person-actions">
            ${x.balance_owed_piasters > 0
              ? `<span class="balance-red">له ${money(x.balance_owed_piasters)}</span>`
              : '<span class="muted">مفيش مستحق</span>'}
          </span>
        </button>`).join('')
      : emptyState('لسه مفيش موردين', 'ضيف واحد من «إضافة مورد جديد» تحت، أو من منتقي المورد وقت الشراء.', '', '', true);
    $('suppliersList').querySelectorAll('[data-select-supplier]').forEach((btn) => {
      btn.addEventListener('click', () => {
        supplierSelectedId = btn.dataset.selectSupplier;
        $('suppliersList').querySelectorAll('[data-select-supplier]').forEach((b) => {
          const on = b.dataset.selectSupplier === supplierSelectedId;
          b.classList.toggle('selected', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderSupplierDetails();
      });
    });
    $('payPurchase').innerHTML = open.length
      ? open.map((p) => `<option value="${p.id}" data-remaining="${p.remaining_piasters}">
          ${esc(p.supplier_name || 'من غير مورد')} — متبقي ${money(p.remaining_piasters)}
          (${esc(formatDateAr(p.purchased_at))})</option>`).join('')
      : '<option value="">مفيش مبالغ متبقية لموردين</option>';
    renderSupplierDetails();

    $('srPurchase').innerHTML = purchases.length
      ? purchases.map((p) => `<option value="${p.id}">
          ${esc(p.supplier_name || 'من غير مورد')} — ${money(p.total_piasters)}
          (${esc(formatDateAr(p.purchased_at))})</option>`).join('')
      : '<option value="">مفيش عمليات شراء</option>';
    await refreshSupplierReturnItems();
  } catch (err) {
    showMessage(`تعذر تحميل بيانات الشراء: ${err.message}`);
  }
}

$('payPurchase').addEventListener('change', () => {
  const option = $('payPurchase').selectedOptions[0];
  const remaining = option ? Number(option.dataset.remaining || 0) : 0;
  if (remaining > 0) $('payAmount').value = String(remaining / 100);
});
document.querySelectorAll('[data-ac-cat]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const cat = btn.dataset.acCat;
    const input = $('acName');
    const rest = input.value.trim()
      .replace(/^(سماعة|شاحن|اسكرينة|جراب)\s*/, '');
    input.value = rest ? `${cat} ${rest}` : `${cat} `;
    document.querySelectorAll('[data-ac-cat]').forEach((b) =>
      b.classList.toggle('active', b === btn));
    input.focus();
  });
});
function updateAccessoryPreview() {
  const qty = Math.max(0, num('acQty'));
  const cost = num('acUnitCost');
  const price = num('acSalePrice');
  const el = $('acPreview');
  if (!qty || !cost) { el.textContent = ''; el.className = 'preview'; return; }
  const total = qty * cost;
  const paidText = val('acPaid');
  const remaining = paidText === '' ? 0 : total - num('acPaid');
  el.textContent = `إجمالي الشراء ${egp(total)}`
    + (price ? ` • ربح الواحدة ${egp(price - cost)} • ربح الكمية ${egp(qty * (price - cost))}` : '')
    + (remaining > 0 ? ` • الباقي للمورد ${egp(remaining)} — لازم تختار المورد تحت` : '');
  el.className = `preview ${price && price < cost ? 'preview-error' : 'preview-paid'}`;
}
['acQty', 'acUnitCost', 'acSalePrice', 'acPaid'].forEach((id) =>
  $(id).addEventListener('input', updateAccessoryPreview));

formHandler('phoneForm', async () => {
  const supplier = phSupplierPicker.getSelected();
  const checks = phCheckChips.values();
  const notesParts = [];
  if (checks.length) notesParts.push(`فحص: ${checks.join('، ')}`);
  if (val('phNotes')) notesParts.push(val('phNotes'));
  const paid = phPaidMode === 'full' ? null : (phPaidMode === 'none' ? '0' : val('phPaid'));
  const result = await call(window.shopApi.purchasePhone, {
    model: val('phModel'), imei1: val('phImei1'), imei2: orNull('phImei2'),
    storage: phStorageChips.value(),
    batteryPercent: orNull('phBattery') === null ? null : Number(val('phBattery')),
    condition: phConditionChips.value(),
    notes: notesParts.join(' | ') || null,
    taxStatus: phTax, cost: val('phCost'),
    salePrice: orNull('phSalePrice') ?? 0,
    supplierId: supplier ? supplier.id : null,
    paid, method: payMethod.ph, opening: $('phOpening').checked,
    purchasedAt: correctionArgs('ph').date,
    correctionReason: correctionArgs('ph').correctionReason,
    idempotencyKey: newKey(),
  });
  phSupplierPicker.clear();
  phCheckChips.clear();
  setPhTax('unpaid');
  phPaidMode = 'full';
  document.querySelectorAll('[data-paid-mode]').forEach((b) =>
    b.classList.toggle('active', b.dataset.paidMode === 'full'));
  $('phPaidWrap').classList.add('hidden');
  // بعد مسح النموذج نرجع اختيارات آخر مرة (ماركة/مساحة/حالة) جاهزة للجهاز اللي بعده
  setTimeout(() => {
    phBrandChips.set(uiPrefs.brand ? [uiPrefs.brand] : []);
    phStorageChips.set(uiPrefs.storage ? [uiPrefs.storage] : []);
    phConditionChips.set(uiPrefs.condition ? [uiPrefs.condition] : []);
    const brand = BRANDS.find((b) => b.value === uiPrefs.brand);
    if (brand && brand.prefix && brand.value !== 'آيفون') $('phModel').value = brand.prefix;
    $('phBattery').value = '';
    syncBatteryUi();
    updatePhPreviews();
  }, 0);
  await Promise.all([refreshStatus(), refreshPurchaseSection()]);
  return result;
}, () => `اتسجل شراء ${val('phModel')} ودخل المخزن ✓ اشتريته بـ${egp(num('phCost'))}` + (num('phSalePrice') ? ` وهتبيعه بـ${egp(num('phSalePrice'))}.` : '.'));

formHandler('accessoryForm', async () => {
  const supplier = acSupplierPicker.getSelected();
  const total = num('acQty') * num('acUnitCost');
  if (!$('acOpening').checked && val('acPaid') !== '' && num('acPaid') < total && !supplier) {
    $('acSupplierDetails').open = true;
    throw new Error('فيه باقي ما اتدفعش — اختار المورد من تحت الأول عشان الباقي يبقى على حسابه، أو ادفع الكل');
  }
  const result = await call(window.shopApi.purchaseAccessory, {
    name: val('acName'), quantity: Number(val('acQty')), unitCost: val('acUnitCost'),
    salePrice: orNull('acSalePrice'),
    supplierId: supplier ? supplier.id : null,
    paid: orNull('acPaid'), method: payMethod.ac, opening: $('acOpening').checked,
    purchasedAt: correctionArgs('ac').date,
    correctionReason: correctionArgs('ac').correctionReason,
    idempotencyKey: newKey(),
  });
  acSupplierPicker.clear();
  const boughtName = val('acName');
  await Promise.all([refreshStatus(), refreshPurchaseSection()]);
  // وريه الصنف في المخزون على طول عشان يتأكد إنه دخل بالكمية الصح.
  $('topSearch').value = boughtName;
  gotoTab('stock');
  return result;
}, () => `اتسجل شراء ${val('acQty')} × ${val('acName')} ودخلت المخزن ✓ الإجمالي ${egp(num('acQty') * num('acUnitCost'))}.`);

formHandler('supplierForm', async () => {
  const result = await call(window.shopApi.createSupplier, {
    name: val('supName'), phone: orNull('supPhone'), type: 'goods',
    idempotencyKey: newKey(),
  });
  await refreshPurchaseSection();
  return result;
}, () => `اتضاف المورد ${val('supName')} ✓`);

formHandler('paySupplierForm', async () => {
  const result = await call(window.shopApi.paySupplier, {
    purchaseId: $('payPurchase').value, amount: val('payAmount'),
    method: payMethod.pay, paidAt: correctionArgs('paySup').date,
    correctionReason: correctionArgs('paySup').correctionReason,
    idempotencyKey: newKey(),
  });
  await Promise.all([refreshStatus(), refreshPurchaseSection()]);
  return result;
}, () => `اتسجل سداد مورد ${egp(num('payAmount'))} ${METHOD_LABEL[payMethod.pay]} ✓`);

/* مرتجع لمورد */
let srItemsCache = [];
async function refreshSupplierReturnItems() {
  const purchaseId = $('srPurchase').value;
  // امسح أصناف العملية اللي قبلها فورًا، عشان دوسة سريعة ما تبعتش بند غلط.
  $('srItem').innerHTML = ''; srItemsCache = []; updateSrPreview();
  if (!purchaseId) return;
  try {
    const detail = await call(window.shopApi.getPurchase, purchaseId);
    srItemsCache = detail.items || [];
    $('srItem').innerHTML = srItemsCache.map((item) => `
      <option value="${item.id}" data-unit-cost="${item.unit_cost_piasters}" data-qty="${item.quantity}">
        ${esc(item.model || item.accessory_name || 'صنف')} — كمية ${item.quantity}
        — الواحدة ${money(item.unit_cost_piasters)}</option>`).join('');
    updateSrPreview();
  } catch (err) { showMessage(err.message); }
}
function updateSrPreview() {
  const option = $('srItem').selectedOptions[0];
  if (!option) { $('srPreview').textContent = ''; return; }
  const value = (Number(option.dataset.unitCost || 0) * Math.max(1, num('srQty'))) / 100;
  const refund = num('srRefund');
  $('srPreview').textContent = `قيمة المرتجع ${egp(value)} — مسترد ${egp(refund)}`
    + ` — هيقلل المستحق للمورد بـ${egp(Math.max(0, value - refund))}.`;
}
$('srPurchase').addEventListener('change', refreshSupplierReturnItems);
['srItem', 'srQty', 'srRefund'].forEach((id) => $(id).addEventListener('input', updateSrPreview));
formHandler('supplierReturnForm', async () => {
  const result = await call(window.shopApi.returnToSupplier, {
    purchaseId: $('srPurchase').value,
    items: [{ purchaseItemId: $('srItem').value, quantity: Number(val('srQty')) }],
    reason: val('srReason'),
    refundAmount: val('srRefund') || '0',
    refundMethod: payMethod.sr || 'cash',
    idempotencyKey: newKey(),
  });
  await Promise.all([refreshStatus(), refreshPurchaseSection()]);
  return result;
}, () => `اتسجل مرتجع المورد ✓ السبب: ${val('srReason')}`);

/* ---------- الصيانة: استلام في دقيقة وتسوية شهرية لمحلين ثابتين ---------- */
let fixedShopNames = { parts: 'محل قطع الغيار', external: 'محل الصيانة الخارجية' };
function updateRepairShopHints() {
  const hint = $('repShopHint');
  if (hint) {
    hint.textContent = repType === 'heavy'
      ? `الجهاز هيروح لـ«${fixedShopNames.external}» وحسابه هيتجمع للتسوية الشهرية.`
      : `القطعة من «${fixedShopNames.parts}» وحسابها هيتجمع للتسوية الشهرية.`;
  }
  const rcHint = $('rcShopHint');
  if (rcHint) {
    const order = repairsCache.find((r) => r.id === $('rcOrder').value);
    const name = order && order.repair_type === 'heavy'
      ? fixedShopNames.external : fixedShopNames.parts;
    rcHint.textContent = `التكلفة هتتضاف على حساب «${name}» وتتسدد في التسوية الشهرية.`;
  }
}
let repAgreedAutoFilled = false;
function repFaultLabels() {
  // «أخرى» بتتبدل بنصها المكتوب في كل حاجة بتتعرض أو تتسجل.
  return repFaultChips.values().map((f) =>
    (f === 'أخرى' ? (val('repOtherFault') || 'أخرى') : f));
}
async function updateFaultPriceHint() {
  const faults = repFaultChips.values().filter((f) => f !== 'أخرى');
  const hint = $('repFaultPriceHint');
  if (!faults.length) {
    hint.textContent = repFaultChips.values().includes('أخرى')
      ? 'اكتب العطل بنفسك واكتب السعر المتفق عليه — مفيش سعر سابق لعطل مكتوب.'
      : '';
    hint.className = 'preview';
    return;
  }
  try {
    const r = await call(window.shopApi.repairPriceHint,
      { faults, device: val('repDevice') });
    if (r && r.totalPiasters) {
      const pounds = r.totalPiasters / 100;
      const breakdown = r.parts.filter((part) => part.agreedPiasters)
        .map((part) => `${part.fault} ${egp(part.agreedPiasters / 100)}`).join(' + ');
      hint.textContent = (faults.length > 1
        ? `آخر سعر لكل عطل: ${breakdown} = ${egp(pounds)}`
        : `آخر مرة «${faults[0]}»${r.exactModel ? ' على نفس الموديل' : ''} كان المتفق عليه ${egp(pounds)}`)
        + (r.missing.length ? ` — و«${r.missing.join('، ')}» مالوش سعر سابق، زوّده بنفسك` : '')
        + ' — عبّيناه لك، عدّله لو السعر اختلف.';
      hint.className = 'preview preview-paid';
      if (!$('repAgreed').value || repAgreedAutoFilled) {
        $('repAgreed').value = String(pounds);
        repAgreedAutoFilled = true;
        updateRepairPreview();
      }
    } else {
      hint.textContent = '';
      hint.className = 'preview';
    }
  } catch { hint.textContent = ''; }
}
const repFaultChips = chipGroup('repFaultChips',
  ['شاشة', 'بطارية', 'سوكت شحن', 'سوفت وير', 'مياه', 'كاميرا', 'سماعة/مايك', 'زرار', 'ظهر', 'مش بيفتح', 'بصمة/فيس آي دي', 'أخرى'],
  { multi: true, onChange: (values, changed) => {
    const otherOn = values.includes('أخرى');
    $('repOtherFaultWrap').classList.toggle('hidden', !otherOn);
    if (otherOn && changed === 'أخرى') $('repOtherFault').focus();
    updateFaultPriceHint();
  } });
const repAccessoryChips = chipGroup('repAccessoryChips',
  ['شاحن', 'كابل', 'علبة', 'شريحة', 'كارت ميموري', 'جراب', 'سماعة', 'أخرى'],
  { multi: true, onChange: (values, changed) => {
    const otherOn = values.includes('أخرى');
    $('repOtherAccessoryWrap').classList.toggle('hidden', !otherOn);
    if (otherOn && changed === 'أخرى') $('repOtherAccessory').focus();
  } });
const rcDescChips = chipGroup('rcDescChips',
  ['شاشة', 'بطارية', 'سوكت شحن', 'ظهر', 'كاميرا', 'سماعة/مايك', 'زرار', 'حساب المحل الخارجي', 'قطعة تانية'],
  { multi: true, onChange: (values) => { $('rcDesc').value = values.join(' + '); } });

let repType = 'simple';
document.querySelectorAll('#repTypeToggle .toggle-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    repType = btn.dataset.repType;
    document.querySelectorAll('#repTypeToggle .toggle-btn').forEach((b) =>
      b.classList.toggle('active', b === btn));
    updateRepairShopHints();
  });
});
$('repDeposit').addEventListener('input', () => {
  $('repDepositMethodWrap').classList.toggle('hidden', !(num('repDeposit') > 0));
});

function repairAgeDays(receivedAt) {
  const then = new Date(String(receivedAt).replace(' ', 'T'));
  if (Number.isNaN(then.getTime())) return 0;
  return Math.max(0, Math.floor((Date.now() - then.getTime()) / 86400000));
}
function repairNextAction(order) {
  if (order.status === 'in_repair') {
    return order.repair_type === 'heavy'
      ? { label: 'ابعت للمحل الخارجي ←', status: 'sent_external' }
      : { label: 'خلص — جاهز للتسليم ✓', status: 'ready' };
  }
  if (order.status === 'sent_external') return { label: 'رجع من المحل ←', status: 'returned_external' };
  if (order.status === 'returned_external') return { label: 'جاهز للتسليم ✓', status: 'ready' };
  if (order.status === 'ready') return { label: 'تسليم للعميل', deliver: true };
  return null;
}
function repairStatusBadge(r) {
  const age = repairAgeDays(r.received_at);
  if (r.status === 'ready') return '<span class="st st-ready">جاهز للتسليم</span>';
  if (age >= 3 && !['delivered', 'not_repaired', 'cancelled'].includes(r.status)) {
    return `<span class="st st-late">متأخر ${age} أيام</span>`;
  }
  const cls = {
    in_repair: 'st-shop', sent_external: 'st-out', returned_external: 'st-out',
    delivered: 'st-done', not_repaired: 'st-done', cancelled: 'st-done',
  }[r.status] || 'st-shop';
  return `<span class="st ${cls}">${REPAIR_STATUS_LABEL[r.status] || esc(r.status)}</span>`;
}
let repairsCache = [];
let repairSelectedId = null;
function repairRowHtml(r) {
  const age = repairAgeDays(r.received_at);
  const overdue = age >= 3 && r.status !== 'ready';
  const agreed = r.final_amount_piasters ?? r.agreed_amount_piasters;
  const remaining = Math.max(0, agreed - r.paid_by_customer_piasters);
  return `<button type="button"
    class="repair-row${overdue ? ' overdue' : ''}${repairSelectedId === r.id ? ' selected' : ''}"
    data-repair-select="${r.id}" aria-pressed="${repairSelectedId === r.id}">
    <span class="r-head"><span>${esc(r.customer_name || 'عميل صيانة')} — ${esc(r.device_description)}</span>
      ${repairStatusBadge(r)}</span>
    <span class="r-meta">طلب ${r.order_number} • ${esc(r.fault)} •
      ${r.repair_type === 'heavy' ? 'تقيلة' : 'بسيطة'} •
      ${age === 0 ? 'من النهاردة' : `من ${age} يوم`} • المتبقي ${money(remaining)}</span>
  </button>`;
}
function renderRepairDetails() {
  const box = $('repairDetails');
  const r = repairsCache.find((x) => x.id === repairSelectedId);
  if (!r) {
    box.innerHTML = emptyState('اختار طلب من القائمة',
      'دوس على أي طلب وتفاصيله وزر الخطوة الجاية هيظهروا هنا.', '', '', true);
    return;
  }
  const age = repairAgeDays(r.received_at);
  const agreed = r.final_amount_piasters ?? r.agreed_amount_piasters;
  const remaining = Math.max(0, agreed - r.paid_by_customer_piasters);
  const next = repairNextAction(r);
  box.innerHTML = `
    <h3>${esc(r.customer_name || 'عميل صيانة')} — ${esc(r.device_description)}</h3>
    ${repairStatusBadge(r)}
    <span class="badge ${r.repair_type === 'heavy' ? 'amber' : 'blue'}">
      ${r.repair_type === 'heavy'
        ? `تقيلة — ${esc(fixedShopNames.external)}` : `بسيطة — ${esc(fixedShopNames.parts)}`}</span>
    <div class="kv">
      <div><div class="k">رقم الطلب</div><div class="v">${r.order_number}</div></div>
      <div><div class="k">قاعد من</div><div class="v">${age === 0 ? 'النهاردة' : `${age} يوم`}</div></div>
      <div><div class="k">العطل</div><div class="v">${esc(r.fault)}</div></div>
      <div><div class="k">رقم العميل</div><div class="v">${esc(r.customer_phone || '—')}</div></div>
      <div><div class="k">المتفق عليه</div><div class="v">${money(agreed)}</div></div>
      <div><div class="k">دفع قبل كده</div><div class="v">${money(r.paid_by_customer_piasters)}</div></div>
      <div><div class="k">المتبقي عند التسليم</div><div class="v">${money(remaining)}</div></div>
      <div><div class="k">تكلفة مباشرة</div><div class="v">${money(r.direct_cost_piasters || 0)}</div></div>
    </div>
    ${r.direct_cost_remaining_piasters > 0
      ? `<p class="preview preview-error">متبقي للمحل ${money(r.direct_cost_remaining_piasters)}</p>` : ''}
    <div class="r-actions">
      ${next ? `<button type="button" class="r-next"
        data-repair-next="${r.id}" data-next-status="${next.status || ''}"
        data-next-deliver="${next.deliver ? '1' : ''}">${next.deliver
          ? `الخطوة الجاية: سلّم الجهاز وحصّل ${money(remaining)}` : `الخطوة الجاية: ${next.label}`}</button>` : ''}
      <button type="button" class="secondary" data-repair-cost="${r.id}">تكلفة / قطعة</button>
      <button type="button" class="secondary" data-repair-payment="${r.id}">دفعة من العميل</button>
      <button type="button" class="danger" data-repair-close="${r.id}">لم يتم الإصلاح</button>
    </div>`;
  bindRepairActionButtons(box);
}
function bindRepairActionButtons(root) {
  root.querySelectorAll('[data-repair-next]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (btn.dataset.nextDeliver) { deliverRepairFlow(btn.dataset.repairNext); return; }
      try {
        await call(window.shopApi.setRepairStatus, {
          repairOrderId: btn.dataset.repairNext,
          status: btn.dataset.nextStatus, idempotencyKey: newKey(),
        });
        showMessage(`اتحدثت حالة طلب الصيانة ✓ بقت: ${REPAIR_STATUS_LABEL[btn.dataset.nextStatus] || btn.dataset.nextStatus}`);
        await refreshRepairsSection();
      } catch (err) { showMessage(err.message); }
    });
  });
  root.querySelectorAll('[data-repair-cost]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('rcOrder').value = btn.dataset.repairCost;
      $('repairCostForm').closest('details').open = true;
      $('repairCostForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('rcDesc').focus();
    });
  });
  root.querySelectorAll('[data-repair-payment]').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('rpOrder').value = btn.dataset.repairPayment;
      $('repairPaymentForm').closest('details').open = true;
      $('repairPaymentForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('rpAmount').focus();
    });
  });
  root.querySelectorAll('[data-repair-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeRepairFlow(btn.dataset.repairClose));
  });
}
const settleMethod = { parts: 'cash', external: 'cash' };
function renderRepairSettlement(settlement) {
  const box = $('repairSettlement');
  if (!settlement || !settlement.shops) { box.innerHTML = ''; return; }
  for (const shop of settlement.shops) fixedShopNames[shop.role] = shop.name;
  const summaryEl = $('settlementSummaryText');
  if (summaryEl) {
    summaryEl.textContent = settlement.totalRemainingPiasters > 0
      ? `تسوية محلات الصيانة الشهرية — مستحق ${money(settlement.totalRemainingPiasters)} (دوس للتسديد)`
      : 'تسوية محلات الصيانة الشهرية — مفيش مستحق ✓';
  }
  box.innerHTML = `<div class="settlement-head">
      <strong>تسوية محلات الصيانة — شهر ${esc(settlement.month)}</strong>
      <span class="muted">التكاليف بتتجمع هنا وتتسدد مرة واحدة أو على دفعات.</span>
    </div>
    ${settlement.shops.map((shop) => `
    <div class="settlement-row" data-settle-role="${shop.role}">
      <div class="settlement-main">
        <strong>${esc(shop.name)}</strong>
        <span class="muted">مستحق الشهر ده ${money(shop.monthRemainingPiasters)}
          • اتسدد الشهر ده ${money(shop.monthSettledPiasters)}</span>
        <span class="settlement-total">الإجمالي المستحق ${money(shop.totalRemainingPiasters)}</span>
      </div>
      <div class="settlement-pay">
        <label>مبلغ التسوية (جنيه)
          <input type="number" min="0" step="100" data-settle-amount="${shop.role}"
            value="${shop.totalRemainingPiasters / 100}"></label>
        <div class="pay-methods settlement-methods">
          ${['cash', 'vodafone', 'instapay'].map((m) => `
            <button type="button" class="pay-btn${settleMethod[shop.role] === m ? ' active' : ''}"
              data-settle-method="${shop.role}:${m}">${METHOD_LABEL[m]}</button>`).join('')}
        </div>
        <button type="button" data-settle-shop="${shop.role}"
          ${shop.totalRemainingPiasters > 0 ? '' : 'disabled'}>سدّد لـ${esc(shop.name)}</button>
      </div>
    </div>`).join('')}`;
  box.querySelectorAll('[data-settle-method]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const [role, method] = btn.dataset.settleMethod.split(':');
      settleMethod[role] = method;
      box.querySelectorAll(`[data-settle-method^="${role}:"]`).forEach((b) =>
        b.classList.toggle('active', b === btn));
    });
  });
  box.querySelectorAll('[data-settle-shop]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const role = btn.dataset.settleShop;
      const amount = box.querySelector(`[data-settle-amount="${role}"]`).value;
      const shop = settlement.shops.find((x) => x.role === role);
      if (!await confirmDialog('تسوية محل صيانة',
        `تسدّد ${egp(Number(amount || 0))} لـ«${shop ? shop.name : ''}» ${METHOD_LABEL[settleMethod[role]]}؟`
        + ` المستحق كله ${shop ? money(shop.totalRemainingPiasters) : ''}.`,
        'أيوه، سدّد')) return;
      btn.disabled = true;
      try {
        const result = await call(window.shopApi.settleRepairShop, {
          role, amount, method: settleMethod[role], idempotencyKey: newKey(),
        });
        showMessage(`اتسدد ${money(result.amountPiasters)} لـ«${result.name}» ✓`
          + ` المتبقي ${money(result.remainingPiasters)}.`);
        await Promise.all([refreshRepairsSection(), refreshStatus()]);
      } catch (err) {
        showMessage(`ما اتسددتش التسوية: ${err.message}`);
        btn.disabled = false;
      }
    });
  });
  updateRepairShopHints();
}

async function refreshRepairsSection() {
  try {
    const [orders, models, settlement, recentCustomers, recent] = await Promise.all([
      call(window.shopApi.listRepairs, {}),
      call(window.shopApi.knownModels),
      call(window.shopApi.repairSettlement, {}),
      call(window.shopApi.listCustomers, '', { recentFirst: true }),
      call(window.shopApi.recentModels, 6),
    ]);
    renderRecentModelChips('repRecentModels', 'repDevice', recent);
    knownModelsCache = models;
    renderRepairSettlement(settlement);
    $('repRecentCustomers').innerHTML = recentCustomers.slice(0, 5).map((c) => `
      <button type="button" class="chip" data-recent-customer="${esc(c.id)}"
        data-customer-name="${esc(c.name)}" data-customer-phone="${esc(c.phone || '')}">
        ${esc(c.name)}</button>`).join('');
    $('repRecentCustomers').querySelectorAll('[data-recent-customer]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('repCustomerName').value = btn.dataset.customerName;
        $('repCustomerPhone').value = btn.dataset.customerPhone;
        $('repDevice').focus();
      });
    });

    const openOrdersAll = orders.filter((r) => !['delivered', 'not_repaired', 'cancelled'].includes(r.status));
    const overdueCount = openOrdersAll.filter((r) => r.status !== 'ready' && repairAgeDays(r.received_at) >= 3).length;
    const readyCount = openOrdersAll.filter((r) => r.status === 'ready').length;
    const repairRemaining = openOrdersAll.reduce((sum, r) =>
      sum + Math.max(0, (r.final_amount_piasters ?? r.agreed_amount_piasters) - r.paid_by_customer_piasters), 0);
    $('repairsSummary').innerHTML = `
      <div class="summary-cell"><div class="s-label">طلبات مفتوحة</div><div class="s-value">${openOrdersAll.length}</div></div>
      <div class="summary-cell ${readyCount ? '' : ''}"><div class="s-label">جاهز للتسليم</div><div class="s-value">${readyCount}</div></div>
      <div class="summary-cell ${overdueCount ? 'danger' : ''}"><div class="s-label">متأخر 3 أيام+</div><div class="s-value">${overdueCount}</div></div>
      <div class="summary-cell purple"><div class="s-label">باقي على العملاء</div><div class="s-value">${money(repairRemaining)}</div></div>`;
    repairsCache = openOrdersAll;
    // الجاهز والمتأخر الأول، وبعده الأقدم قعودًا.
    const rank = (r) => (r.status === 'ready' ? 0
      : repairAgeDays(r.received_at) >= 3 ? 1 : 2);
    const sorted = [...openOrdersAll].sort((a, b) =>
      rank(a) - rank(b) || repairAgeDays(b.received_at) - repairAgeDays(a.received_at));
    if (!sorted.some((r) => r.id === repairSelectedId)) {
      repairSelectedId = sorted.length ? sorted[0].id : null;
    }
    $('repairsBoard').innerHTML = sorted.length
      ? sorted.map(repairRowHtml).join('')
      : emptyState('مفيش طلبات صيانة مفتوحة', 'دوس «استلام جهاز صيانة» فوق وهيظهر الطلب هنا.', '', '', true);
    $('repairsBoard').querySelectorAll('[data-repair-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        repairSelectedId = btn.dataset.repairSelect;
        $('repairsBoard').querySelectorAll('[data-repair-select]').forEach((b) => {
          const on = b.dataset.repairSelect === repairSelectedId;
          b.classList.toggle('selected', on);
          b.setAttribute('aria-pressed', on ? 'true' : 'false');
        });
        renderRepairDetails();
      });
    });
    renderRepairDetails();
    const done = orders.filter((r) => ['delivered', 'not_repaired', 'cancelled'].includes(r.status));
    $('repairsDone').innerHTML = done.length ? `<div class="table-wrap"><table>
      <thead><tr><th>رقم</th><th>العميل والجهاز</th><th>الحالة</th><th>المتفق عليه</th><th>ربح معترف به</th></tr></thead>
      <tbody>${done.map((r) => `<tr><td>${r.order_number}</td>
        <td>${esc(r.customer_name || '—')} — ${esc(r.device_description)}</td>
        <td>${REPAIR_STATUS_LABEL[r.status] || esc(r.status)}</td>
        <td>${money(r.final_amount_piasters ?? r.agreed_amount_piasters)}</td>
        <td>${money(r.recognized_profit_piasters || 0)}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('لسه مفيش طلبات خلصت', 'الطلبات المسلمة هتظهر هنا بربحها.', '', '', true);

    const openOrders = orders.filter((r) => !['delivered', 'not_repaired', 'cancelled'].includes(r.status));
    const orderOptions = openOrders.map((r) =>
      `<option value="${r.id}">طلب ${r.order_number} — ${esc(r.customer_name || '')} — ${esc(r.device_description)}</option>`).join('')
      || '<option value="">مفيش طلبات مفتوحة</option>';
    $('rcOrder').innerHTML = orderOptions;
    $('rpOrder').innerHTML = orderOptions;
    if (repairSelectedId) {
      $('rcOrder').value = repairSelectedId;
      $('rpOrder').value = repairSelectedId;
    }
    updateRepairShopHints();
  } catch (err) { showMessage(err.message); }
}

async function deliverRepairFlow(repairOrderId) {
  try {
    const detail = await call(window.shopApi.getRepair, repairOrderId);
    const agreed = (detail.order.final_amount_piasters ?? detail.order.agreed_amount_piasters) / 100;
    const paid = detail.paidByCustomerPiasters / 100;
    const remainder = Math.max(0, agreed - paid);
    let amountTouched = false;
    const fields = [
      { name: 'finalAmount', label: 'المتفق عليه النهائي (جنيه)', type: 'number',
        min: 0, step: 100, value: agreed, required: true,
        help: `كان المتفق عليه ${egp(agreed)} ودفع قبل كده ${egp(paid)}. عدّله لو السعر اتغير أو اتفاصلتوا عند التسليم.` },
      { name: 'amount', label: 'العميل هيدفع عند التسليم كام؟ (جنيه)', type: 'number',
        min: 0, step: 100, value: remainder, required: true,
        help: 'الباقي بعد الدفعة دي هيبقى دين على العميل.' },
      { name: 'method', label: 'الدفع هيبقى إزاي؟', type: 'method', value: 'cash' },
    ];
    if (detail.directCostRemainingPiasters > 0) {
      fields.push({ name: 'payableInfo', type: 'preview',
        value: `فيه ${money(detail.directCostRemainingPiasters)} مستحق للمحل الثابت، هيبقى مستحق للتسوية الشهرية لوحده.` });
    }
    fields.push(
      { name: 'opDate', label: 'تاريخ التسليم (سيبه فاضي لو النهاردة)', type: 'date' },
      { name: 'correctionReason', label: 'سبب التصحيح (لو اليوم مقفل)', type: 'text' },
    );
    const answer = await openDialog({
      title: 'تسليم جهاز الصيانة للعميل',
      intro: `${detail.order.customer_name || ''} — ${detail.order.device_description}`,
      fields, confirmLabel: 'سلّم الجهاز وسجّل',
      onOpen: (overlay) => {
        const finalInput = overlay.querySelector('input[name="finalAmount"]');
        const amountInput = overlay.querySelector('input[name="amount"]');
        amountInput.addEventListener('input', () => { amountTouched = true; });
        finalInput.addEventListener('input', () => {
          if (!amountTouched) {
            amountInput.value = String(Math.max(0, parseNum(finalInput.value || 0) - paid));
          }
        });
      },
    });
    if (!answer) return;
    const amount = Number(answer.amount);
    const payments = { cash: '0', vodafone: '0', instapay: '0' };
    payments[answer.method] = String(amount);
    const result = await call(window.shopApi.deliverRepair, {
      repairOrderId, payments, finalAmount: answer.finalAmount,
      keepDirectCostPayable: true,
      deliveredAt: answer.opDate || null,
      correctionReason: answer.correctionReason || null,
      idempotencyKey: newKey(),
    });
    showMessage(`تم التسليم ✓ إيراد الصيانة ${money(result.revenuePiasters)}، `
      + `التكلفة ${money(result.directCostPiasters)}، الربح ${money(result.profitPiasters)}، `
      + `الدين الجديد ${money(result.newDebtPiasters)}.`);
    await Promise.all([refreshRepairsSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتسلمش: ${err.message}`); }
}

async function closeRepairFlow(repairOrderId) {
  try {
    const detail = await call(window.shopApi.getRepair, repairOrderId);
    const deposits = detail.paidByCustomerPiasters / 100;
    const fields = [
      { name: 'reason', label: 'سبب عدم الإصلاح أو رفض العميل', type: 'textarea', required: true },
      { name: 'refund', label: 'هترد للعميل كام؟ (جنيه)', type: 'number', min: 0,
        step: 100, value: deposits, required: true,
        help: `العميل دفع ${egp(deposits)}. الباقي هيتحسب مقابل كشف أو تكلفة محملة عليه.` },
      { name: 'method', label: 'الرد هيبقى إزاي؟', type: 'method', value: 'cash' },
    ];
    if (detail.directCostRemainingPiasters > 0) {
      fields.push({ name: 'payableInfo', type: 'preview',
        value: `فيه ${money(detail.directCostRemainingPiasters)} مستحق للمحل الثابت، هيبقى مستحق للتسوية الشهرية لوحده.` });
    }
    fields.push(
      { name: 'opDate', label: 'تاريخ القفل (سيبه فاضي لو النهاردة)', type: 'date' },
      { name: 'correctionReason', label: 'سبب التصحيح (لو اليوم مقفل)', type: 'text' },
    );
    const answer = await openDialog({
      title: 'قفل الطلب من غير إصلاح',
      intro: `${detail.order.customer_name || ''} — ${detail.order.device_description}`,
      fields, confirmLabel: 'اقفل الطلب وسجّل',
    });
    if (!answer) return;
    const refund = Number(answer.refund);
    if (refund > deposits) {
      showMessage('الرد أكبر من اللي العميل دفعه، قلله وحاول تاني.');
      return;
    }
    const rest = Math.max(0, deposits - refund);
    const result = await call(window.shopApi.closeRepairNotRepaired, {
      repairOrderId, reason: answer.reason, refundAmount: String(refund),
      refundMethod: answer.method,
      inspectionFee: String(rest), keepDirectCostPayable: true,
      closedAt: answer.opDate || null,
      correctionReason: answer.correctionReason || null,
      idempotencyKey: newKey(),
    });
    showMessage(`اتقفل الطلب من غير إصلاح. الإيراد المعترف به ${money(result.revenuePiasters)}، `
      + `التكلفة ${money(result.directCostPiasters)}، النتيجة ${money(result.profitPiasters)}.`);
    await Promise.all([refreshRepairsSection(), refreshStatus()]);
  } catch (err) { showMessage(`ما اتقفلش الطلب: ${err.message}`); }
}

function updateRepairPreview() {
  const agreed = num('repAgreed');
  const deposit = num('repDeposit');
  const el = $('repPreview');
  if (!agreed) { el.textContent = ''; el.className = 'preview'; return; }
  const remaining = agreed - deposit;
  el.textContent = remaining >= 0
    ? `المتفق عليه ${egp(agreed)} • عربون ${egp(deposit)} • الباقي عند التسليم ${egp(remaining)}`
    : `العربون أكبر من المتفق عليه بـ${egp(-remaining)}`;
  el.className = `preview ${remaining < 0 ? 'preview-error' : deposit ? 'preview-debt' : 'preview-paid'}`;
}
['repAgreed', 'repDeposit'].forEach((id) => $(id).addEventListener('input', updateRepairPreview));
$('repAgreed').addEventListener('input', () => { repAgreedAutoFilled = false; });
$('repDevice').addEventListener('change', updateFaultPriceHint);
$('repOtherFault').addEventListener('input', updateFaultPriceHint);

let repQuick = false;
document.querySelectorAll('[data-rep-quick]').forEach((btn) => {
  btn.addEventListener('click', () => {
    repQuick = btn.dataset.repQuick === 'yes';
    document.querySelectorAll('[data-rep-quick]').forEach((b) =>
      b.classList.toggle('active', b === btn));
    $('repQuickWrap').classList.toggle('hidden', !repQuick);
    $('repSubmitBtn').textContent = repQuick
      ? 'خلّص وسلّم وحصّل دلوقتي' : 'استلام الجهاز';
    if (repQuick) {
      repType = 'simple';
      document.querySelectorAll('#repTypeToggle .toggle-btn').forEach((b) =>
        b.classList.toggle('active', b.dataset.repType === 'simple'));
      updateRepairShopHints();
    }
  });
});
$('rcOrder').addEventListener('change', updateRepairShopHints);

$('repairIntakeToggle').addEventListener('click', () => {
  const card = $('repairIntakeCard');
  const open = card.classList.toggle('hidden') === false;
  $('repairIntakeToggle').setAttribute('aria-expanded', open ? 'true' : 'false');
  $('repairIntakeToggle').textContent = open ? 'إخفاء فورم الاستلام' : '+ استلام جهاز صيانة';
  if (open) {
    card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    $('repCustomerName').focus();
  }
});
formHandler('repairForm', async () => {
  if (!val('repCustomerName')) {
    $('repCustomerName').classList.add('field-invalid');
    $('repCustomerName').focus();
    throw new Error('اكتب اسم العميل الأول، عشان تعرف الجهاز بتاع مين لما يرجع');
  }
  const faults = repFaultChips.values();
  if (faults.includes('أخرى') && !val('repOtherFault')) {
    $('repOtherFault').classList.add('field-invalid');
    $('repOtherFault').focus();
    throw new Error('اخترت «أخرى» — اكتب العطل بنفسك في الخانة اللي ظهرت');
  }
  if (!faults.length && !val('repFaultNote')) {
    throw new Error('اختار العطل من الاختيارات أو اكتب ملحوظة');
  }
  const faultLabels = repFaultLabels();
  const faultParts = [...faultLabels];
  if (val('repFaultNote')) faultParts.push(val('repFaultNote'));
  const accessories = repAccessoryChips.values().map((a) =>
    (a === 'أخرى' ? (val('repOtherAccessory') || 'أخرى') : a));
  if (repAccessoryChips.values().includes('أخرى') && !val('repOtherAccessory')) {
    $('repOtherAccessory').classList.add('field-invalid');
    $('repOtherAccessory').focus();
    throw new Error('اخترت «أخرى» في اللي استلمته مع الجهاز — اكتبه بنفسك');
  }
  if (accessories.length) faultParts.push(`استلمت معاه: ${accessories.join('، ')}`);
  if (repQuick) {
    const quick = await call(window.shopApi.quickRepair, {
      customerName: val('repCustomerName'),
      customerPhone: orNull('repCustomerPhone'),
      deviceDescription: val('repDevice'),
      fault: faultParts.join('، '),
      faults, otherFaultText: orNull('repOtherFault'),
      agreedAmount: val('repAgreed'),
      costAmount: val('repQuickCost') || '0',
      costDescription: faultLabels.join(' + ') || null,
      method: payMethod.repQuick,
      receivedAt: correctionArgs('rep').date,
      correctionReason: correctionArgs('rep').correctionReason,
      idempotencyKey: newKey(),
    });
    repFaultChips.clear();
    repAccessoryChips.clear();
    $('repOtherFaultWrap').classList.add('hidden');
    $('repOtherAccessoryWrap').classList.add('hidden');
    repAgreedAutoFilled = false;
    repQuick = false;
    document.querySelectorAll('[data-rep-quick]').forEach((b) =>
      b.classList.toggle('active', b.dataset.repQuick === 'no'));
    $('repQuickWrap').classList.add('hidden');
    $('repSubmitBtn').textContent = 'استلام الجهاز';
    $('repairIntakeCard').classList.add('hidden');
    $('repairIntakeToggle').setAttribute('aria-expanded', 'false');
    $('repairIntakeToggle').textContent = '+ استلام جهاز صيانة';
    await Promise.all([refreshRepairsSection(), refreshStatus()]);
    return { ...quick, depositNote: ` واتحصّل ${money(quick.collectedNowPiasters)}`
      + ` والربح ${money(quick.profitPiasters)} واتسلّم للعميل.` };
  }
  const result = await call(window.shopApi.createRepair, {
    customerId: null,
    customerName: val('repCustomerName'),
    customerPhone: orNull('repCustomerPhone'),
    deviceDescription: val('repDevice'),
    fault: faultParts.join('، '),
    faults, otherFaultText: orNull('repOtherFault'),
    repairType: repType, agreedAmount: val('repAgreed'),
    receivedAt: correctionArgs('rep').date,
    correctionReason: correctionArgs('rep').correctionReason,
    idempotencyKey: newKey(),
  });
  let depositNote = '';
  if (num('repDeposit') > 0) {
    try {
      await call(window.shopApi.addRepairPayment, {
        repairOrderId: result.id, amount: val('repDeposit'),
        method: payMethod.repDeposit,
        paidAt: correctionArgs('rep').date,
        correctionReason: correctionArgs('rep').correctionReason,
        idempotencyKey: newKey(),
      });
      depositNote = ` واتسجل عربون ${egp(num('repDeposit'))}.`;
    } catch (err) {
      depositNote = ` بس العربون ما اتسجلش: ${err.message} — سجله من «دفعة من العميل».`;
    }
  }
  repFaultChips.clear();
  repAccessoryChips.clear();
  $('repOtherFaultWrap').classList.add('hidden');
  $('repOtherAccessoryWrap').classList.add('hidden');
  repAgreedAutoFilled = false;
  repType = 'simple';
  document.querySelectorAll('#repTypeToggle .toggle-btn').forEach((b) =>
    b.classList.toggle('active', b.dataset.repType === 'simple'));
  $('repDepositMethodWrap').classList.add('hidden');
  $('repairIntakeCard').classList.add('hidden');
  $('repairIntakeToggle').setAttribute('aria-expanded', 'false');
  $('repairIntakeToggle').textContent = '+ استلام جهاز صيانة';
  updateRepairShopHints();
  await Promise.all([refreshRepairsSection(), refreshStatus()]);
  return { ...result, depositNote };
}, (r) => `تم استلام الجهاز ✓ رقم الطلب ${r.orderNumber}.${r.depositNote || ''}`);

formHandler('repairCostForm', async () => {
  const order = repairsCache.find((r) => r.id === $('rcOrder').value);
  const result = await call(window.shopApi.addRepairCost, {
    repairOrderId: $('rcOrder').value, description: val('rcDesc'),
    amount: val('rcAmount'),
    kind: order && order.repair_type === 'heavy' ? 'external' : 'part',
    incurredAt: correctionArgs('rc').date,
    correctionReason: correctionArgs('rc').correctionReason,
    idempotencyKey: newKey(),
  });
  rcDescChips.clear();
  await Promise.all([refreshRepairsSection(), refreshStatus()]);
  return result;
}, (r) => `اتضافت التكلفة على حساب المحل الثابت ✓ المتبقي للتسوية ${money(r.remainingPiasters)}`
  + (r.lossWarning ? ' — تنبيه: التكلفة بقت أعلى من مبلغ العميل، الطلب خسران.' : '.'));
formHandler('repairPaymentForm', async () => {
  const result = await call(window.shopApi.addRepairPayment, {
    repairOrderId: $('rpOrder').value, amount: val('rpAmount'),
    method: payMethod.rp, paidAt: correctionArgs('rp').date,
    correctionReason: correctionArgs('rp').correctionReason,
    idempotencyKey: newKey(),
  });
  await Promise.all([refreshRepairsSection(), refreshStatus()]);
  return result;
}, (r) => `تم تسجيل الدفعة. إجمالي ما دفعه العميل ${money(r.paidByCustomerPiasters)}.`);
/* ---------- الديون والعملاء ---------- */
let debtsCache = [];
let customersCache = [];
let debtSelectedId = null;
function selectDebt(debtId, focusAmount = false) {
  debtSelectedId = debtId;
  const debt = debtsCache.find((d) => d.id === debtId);
  if (debt) {
    $('payDebtSelect').value = debt.id;
    $('payDebtAmount').value = String(debt.remaining_amount_piasters / 100);
    $('payDebtWho').textContent =
      `تحصيل من ${debt.customer_name} — المتبقي ${money(debt.remaining_amount_piasters)}`
      + ` (من ${repairAgeDays(debt.operation_date || debt.created_at)} يوم)`;
  }
  renderDebtDetails();
  document.querySelectorAll('[data-select-debt]').forEach((b) => {
    const on = b.dataset.selectDebt === debtSelectedId;
    b.classList.toggle('selected', on);
    b.setAttribute('aria-pressed', on ? 'true' : 'false');
  });
  if (focusAmount) $('payDebtAmount').focus();
}
function renderDebtDetails() {
  const box = $('debtDetails');
  const debt = debtsCache.find((d) => d.id === debtSelectedId);
  if (!debt) {
    box.innerHTML = emptyState('اختار دين من القائمة',
      'دوس على عميل عليه دين وتفاصيله والتحصيل هيظهروا هنا.', '', '', true);
    return;
  }
  box.innerHTML = `
    <h3>${esc(debt.customer_name)}</h3>
    <span class="badge gray">${{ sale: 'بيع', repair: 'صيانة', manual: 'يدوي', opening: 'افتتاحي' }[debt.source_type] || esc(debt.source_type)}</span>
    <div class="kv">
      <div><div class="k">رقم العميل</div><div class="v">${esc(debt.customer_phone || '—')}</div></div>
      <div><div class="k">أصل الدين</div><div class="v">${money(debt.initial_amount_piasters ?? debt.original_amount_piasters)}</div></div>
      <div><div class="k">اتدفع</div><div class="v">${money(debt.paid_amount_piasters)}</div></div>
      <div><div class="k">المتبقي</div><div class="v balance-red">${money(debt.remaining_amount_piasters)}</div></div>
    </div>
    <details class="more reminder-details">
      <summary>رسالة تذكير جاهزة للنسخ (واتساب)${debt.last_reminder_at
        && String(debt.last_reminder_at).slice(0, 10) === todayIso() ? ' — اتبعت النهارده ✓' : ''}</summary>
      <label>الرسالة
        <textarea id="debtReminderText" rows="3" readonly>أهلًا ${esc(debt.customer_name)}، تذكير بسيط من ${esc($('shopName').textContent || 'H store')}: المتبقي عندك ${money(debt.remaining_amount_piasters)}. شكرًا ليك.</textarea>
      </label>
      <div class="row">
        <button type="button" class="secondary" id="copyDebtReminder">انسخ الرسالة</button>
        <button type="button" class="secondary" id="markDebtReminder">اتبعت النهارده ✓</button>
      </div>
      <p class="muted">${debt.last_reminder_at
        ? `آخر تذكير اتعلّم: ${esc(String(debt.last_reminder_at).slice(0, 16))}. `
        : ''}النسخ والتعليم بس، البرنامج مش بيبعت حاجة لحد.</p>
    </details>`;
  $('markDebtReminder').addEventListener('click', async () => {
    try {
      await call(window.shopApi.markDebtReminder,
        { debtId: debt.id, idempotencyKey: newKey() });
      showMessage(`اتعلّم إن تذكير ${debt.customer_name} اتبعت النهارده ✓`);
      await refreshDebtsSection();
    } catch (err) { showMessage(err.message); }
  });
  $('copyDebtReminder').addEventListener('click', async () => {
    const text = $('debtReminderText').value;
    try {
      await navigator.clipboard.writeText(text);
      showMessage('اتنسخت رسالة التذكير ✓ الصقها في واتساب بنفسك');
    } catch {
      $('debtReminderText').select();
      document.execCommand('copy');
      showMessage('اتنسخت رسالة التذكير ✓ الصقها في واتساب بنفسك');
    }
  });
}
function renderDebtsSummary() {
  const total = debtsCache.reduce((sum, d) => sum + Math.max(0, d.remaining_amount_piasters || 0), 0);
  const customers = new Set(debtsCache.map((d) => d.customer_id || d.customer_name)).size;
  const biggest = debtsCache.reduce((max, d) => Math.max(max, d.remaining_amount_piasters || 0), 0);
  $('debtsSummary').innerHTML = `
    <div class="summary-cell purple"><div class="s-label">إجمالي الديون المفتوحة</div><div class="s-value">${money(total)}</div></div>
    <div class="summary-cell"><div class="s-label">عملاء عليهم دين</div><div class="s-value">${customers}</div></div>
    <div class="summary-cell ${biggest ? 'amber' : ''}"><div class="s-label">أكبر دين متبقي</div><div class="s-value">${money(biggest)}</div></div>`;
}
function renderDebts() {
  renderDebtsSummary();
  const q = $('debtSearch').value.trim();
  const shown = debtsCache.filter((d) => !q
    || d.customer_name.includes(q) || (d.customer_phone || '').includes(q));
  if (!shown.some((d) => d.id === debtSelectedId)) {
    debtSelectedId = shown.length ? shown[0].id : null;
  }
  $('debtsList').innerHTML = shown.length
    ? shown.map((d) => `
      <button type="button" class="person-row${d.id === debtSelectedId ? ' selected' : ''}"
        data-select-debt="${esc(d.id)}" aria-pressed="${d.id === debtSelectedId}">
        <span>
          <span class="person-name">${esc(d.customer_name)}</span>
          <span class="badge gray">${{ sale: 'بيع', repair: 'صيانة', manual: 'يدوي', opening: 'افتتاحي' }[d.source_type] || esc(d.source_type)}</span>
          <span class="person-sub">${d.customer_phone ? `${esc(d.customer_phone)} • ` : ''}
            أصل الدين ${money(d.initial_amount_piasters ?? d.original_amount_piasters)}
            • اتدفع ${money(d.paid_amount_piasters)}
            • من ${repairAgeDays(d.operation_date || d.created_at)} يوم${d.last_reminder_at
              && String(d.last_reminder_at).slice(0, 10) === todayIso()
              ? ' • اتبعت تذكير النهارده ✓' : ''}</span>
        </span>
        <span class="person-actions">
          <span class="balance-red">متبقي ${money(d.remaining_amount_piasters)}</span>
        </span>
      </button>`).join('')
    : emptyState('مفيش ديون مفتوحة مطابقة', 'لو البحث فاضي يبقى مفيش ديون مفتوحة أصلًا، وده خبر حلو.', 'بيع', 'sale');
  $('debtsList').querySelectorAll('[data-select-debt]').forEach((btn) => {
    btn.addEventListener('click', () => selectDebt(btn.dataset.selectDebt));
  });
  renderDebtDetails();
}
function renderCustomers() {
  const q = $('customerSearch').value.trim();
  const shown = customersCache.filter((c) => !q
    || c.name.includes(q) || (c.phone || '').includes(q));
  $('customersList').innerHTML = shown.length
    ? shown.map((c) => `
      <div class="person-row">
        <div>
          <span class="person-name">${esc(c.name)}</span>
          ${c.phone ? `<div class="person-sub">${esc(c.phone)}</div>` : ''}
        </div>
        <div class="person-actions">
          ${c.open_debt_piasters > 0 ? `<span class="balance-red">عليه ${money(c.open_debt_piasters)}</span>` : ''}
          ${c.credit_piasters > 0 ? `<span class="balance-green">له رصيد ${money(c.credit_piasters)}</span>` : ''}
          ${c.open_debt_piasters > 0
            ? `<button type="button" data-collect-customer="${esc(c.id)}">تحصيل</button>` : ''}
        </div>
      </div>`).join('')
    : emptyState('مفيش عملاء مطابقين', 'جرّب جزء من الاسم أو الرقم، أو ضيف عميل من تحت.', '', '', true);
  $('customersList').querySelectorAll('[data-collect-customer]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const debt = debtsCache.find((d) => d.customer_id === btn.dataset.collectCustomer);
      if (debt) selectDebt(debt.id);
      $('payDebtForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
      $('payDebtAmount').focus();
    });
  });
}
async function refreshDebtsSection() {
  try {
    [debtsCache, customersCache] = await Promise.all([
      call(window.shopApi.listDebts, {}),
      call(window.shopApi.listCustomers, '', { recentFirst: true }),
    ]);
    renderDebts();
    renderCustomers();
    $('creditCustomer').innerHTML = customersCache.filter((c) => c.credit_piasters > 0).map((c) =>
      `<option value="${c.id}" data-credit="${c.credit_piasters}">${esc(c.name)} — رصيد ${money(c.credit_piasters)}</option>`).join('')
      || '<option value="">مفيش أرصدة دائنة</option>';
    if (debtSelectedId && debtsCache.some((d) => d.id === debtSelectedId)) {
      selectDebt(debtSelectedId);
    }
  } catch (err) { showMessage(err.message); }
}
$('debtSearch').addEventListener('input', renderDebts);
$('customerSearch').addEventListener('input', renderCustomers);
$('creditCustomer').addEventListener('change', () => {
  const option = $('creditCustomer').selectedOptions[0];
  const credit = option ? Number(option.dataset.credit || 0) : 0;
  if (credit > 0) $('creditAmount').value = String(credit / 100);
});
formHandler('payDebtForm', async () => {
  const result = await call(window.shopApi.payDebt, {
    debtId: $('payDebtSelect').value, amount: val('payDebtAmount'),
    method: payMethod.payDebt, paidAt: correctionArgs('payDebt').date,
    correctionReason: correctionArgs('payDebt').correctionReason,
    idempotencyKey: newKey(),
  });
  await Promise.all([refreshDebtsSection(), refreshStatus()]);
  return result;
}, (r) => `تم السداد ✓ المتبقي من الدين ${money(r.remainingPiasters)}.`);
formHandler('customerForm', async () => {
  const result = await call(window.shopApi.createCustomer,
    { name: val('custName'), phone: val('custPhone') || null, idempotencyKey: newKey() });
  await refreshDebtsSection();
  return result;
}, () => `تمت إضافة العميل ${val('custName')} ✓`);
let mdType = 'opening';
document.querySelectorAll('#mdTypeChips .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    mdType = btn.dataset.mdType;
    document.querySelectorAll('#mdTypeChips .chip').forEach((b) =>
      b.classList.toggle('active', b === btn));
  });
});
formHandler('manualDebtForm', async () => {
  const result = await call(window.shopApi.createManualDebt, {
    customerName: val('mdCustomer'), amount: val('mdAmount'),
    sourceType: mdType, idempotencyKey: newKey(),
  });
  await Promise.all([refreshDebtsSection(), refreshStatus()]);
  return result;
}, () => `تم تسجيل دين ${egp(num('mdAmount'))} على ${val('mdCustomer')} ✓`);
formHandler('creditRefundForm', async () => {
  const result = await call(window.shopApi.refundCustomerCredit, {
    customerId: $('creditCustomer').value, amount: val('creditAmount'),
    method: payMethod.credit, idempotencyKey: newKey(),
  });
  await Promise.all([refreshDebtsSection(), refreshStatus()]);
  return result;
}, () => `تم رد رصيد دائن ${egp(num('creditAmount'))} ${METHOD_LABEL[payMethod.credit]} ✓`);

/* ---------- الخزنة وتقفيل اليوم ---------- */
function syncExpenseOther() {
  const other = expCategoryChips.value() === 'أخرى';
  $('expDescWrap').firstChild.textContent = other
    ? 'المصروف على إيه بالظبط؟ (لازم) ' : 'ملحوظة (اختياري) ';
}
const expCategoryChips = chipGroup('expCategoryChips',
  ['إيجار', 'كهرباء', 'مرتبات', 'نقل', 'إنترنت وشحن', 'صيانة محل', 'أخرى'], {
    initial: uiPrefs.expenseCategory ? [uiPrefs.expenseCategory] : [],
    onChange: (values) => {
      uiPrefs.expenseCategory = values[0] || null; saveUiPrefs();
      syncExpenseOther();
      if (values[0] === 'أخرى') $('expDesc').focus();
    },
  });
syncExpenseOther();
let treasuryBalancesCache = { cash: 0, vodafone: 0, instapay: 0 };
function updateCountedPreview() {
  const el = $('countedPreview');
  if (!el) return;
  if ($('closeDate').value && $('closeDate').value !== todayIso()) {
    el.textContent = 'الفرق هيتحسب على رصيد يوم التقفيل نفسه وقت التسجيل.';
    el.className = 'preview preview-debt';
    return;
  }
  const fields = { cash: 'countedCash', vodafone: 'countedVodafone', instapay: 'countedInstapay' };
  const parts = [];
  let anyCounted = false;
  let totalVariance = 0;
  for (const [method, id] of Object.entries(fields)) {
    if (val(id) === '') continue;
    anyCounted = true;
    const variance = Math.round(num(id) * 100) - (treasuryBalancesCache[method] || 0);
    totalVariance += variance;
    parts.push(`${METHOD_LABEL[method]}: الدفاتر ${money(treasuryBalancesCache[method] || 0)}`
      + ` والعد ${egp(num(id))} والفرق ${money(variance)}`);
  }
  const reasonWrap = $('varianceReasonWrap');
  if (!anyCounted) {
    el.textContent = 'اكتب العد الفعلي، أو دوس «العد زي الدفاتر» لو مطابق.';
    el.className = 'preview';
    if (reasonWrap) reasonWrap.classList.add('hidden');
    return;
  }
  el.textContent = parts.join(' • ')
    + (totalVariance === 0 ? ' • مفيش فرق ✓' : ' • اكتب سبب الفرق تحت قبل التقفيل.');
  el.className = `preview ${totalVariance === 0 ? 'preview-paid' : 'preview-error'}`;
  if (reasonWrap) reasonWrap.classList.toggle('hidden', totalVariance === 0);
}
['countedCash', 'countedVodafone', 'countedInstapay', 'closeDate'].forEach((id) => {
  $(id).addEventListener('input', updateCountedPreview);
});
$('countedLikeBooks').addEventListener('click', () => {
  $('countedCash').value = String((treasuryBalancesCache.cash || 0) / 100);
  $('countedVodafone').value = String((treasuryBalancesCache.vodafone || 0) / 100);
  $('countedInstapay').value = String((treasuryBalancesCache.instapay || 0) / 100);
  updateCountedPreview();
  showMessage('اتعبّى العد زي الدفاتر ✓ راجع وقفّل');
});
async function refreshTreasurySection() {
  try {
    const [balances, closings] = await Promise.all([
      call(window.shopApi.treasuryBalances),
      call(window.shopApi.listDayClosings),
    ]);
    closedDayDates = closings.filter((c) => !c.reopened_at).map((c) => c.business_date);
    updateCorrectionVisibility();
    treasuryBalancesCache = balances;
    $('treasuryBalances').innerHTML = treasuryCellsHtml(balances);
    updateCountedPreview();
    const treasuryTotal = ['cash', 'vodafone', 'instapay']
      .reduce((sum, method) => sum + (balances[method] || 0), 0);
    $('treasuryTotal').innerHTML = `<div class="treasury-total">
      <div class="s-label">إجمالي الخزنة بكل وسائل الدفع</div>
      <div class="s-value">${money(treasuryTotal)}</div></div>`;
    if (!$('closeDate').value) $('closeDate').value = todayIso();
    $('closingsTable').innerHTML = closings.length ? `<div class="table-wrap"><table>
      <thead><tr><th>اليوم</th><th>مبيعات</th><th>ربح مبيعات</th><th>تحصيل</th><th>فرق العد</th><th>الحالة</th><th></th></tr></thead>
      <tbody>${closings.map((c) => `<tr><td>${esc(formatDateAr(c.business_date))}</td>
        <td>${money(c.totals.salesNetPiasters || 0)}</td>
        <td>${money(c.totals.salesProfitPiasters || 0)}</td>
        <td>${money(c.totals.collectionsTotalPiasters || 0)}</td>
        <td>${money((c.variance.cash || 0) + (c.variance.vodafone || 0) + (c.variance.instapay || 0))}</td>
        <td>${c.reopened_at ? 'أعيد فتحه' : 'مقفل'}</td>
        <td>${c.reopened_at ? '' : `<button type="button" class="secondary" data-reopen-day="${esc(c.business_date)}">إعادة فتح</button>`}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('لسه مفيش أيام مقفلة', 'اقفل أول يوم من فوق بعد عد الفلوس.', '', '', true);
    document.querySelectorAll('[data-reopen-day]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const answer = await openDialog({
          title: `إعادة فتح يوم ${btn.dataset.reopenDay}`,
          intro: 'التقفيل الأصلي هيفضل متسجل في السجل، وسبب إعادة الفتح هيتوثق.',
          fields: [{ name: 'reason', label: 'سبب إعادة فتح اليوم', type: 'textarea',
            required: true, placeholder: 'مثال: نسيت أسجل بيعة قبل التقفيل' }],
          confirmLabel: 'افتح اليوم تاني',
        });
        if (!answer) return;
        const reason = answer.reason;
        try {
          await call(window.shopApi.reopenDay, {
            businessDate: btn.dataset.reopenDay, reason, idempotencyKey: newKey(),
          });
          showMessage('اتفتح اليوم تاني، والتقفيل الأصلي متسجل في السجل.');
          await refreshTreasurySection();
        } catch (err) { showMessage(err.message); }
      });
    });
  } catch (err) { showMessage(err.message); }
}
formHandler('expenseForm', async () => {
  const category = expCategoryChips.value();
  if (category === 'أخرى' && !val('expDesc')) {
    $('expDesc').classList.add('field-invalid');
    $('expDesc').focus();
    throw new Error('اخترت «أخرى» — اكتب المصروف على إيه بالظبط');
  }
  const result = await call(window.shopApi.addExpense, {
    amount: val('expAmount'),
    category: category && category !== 'أخرى' ? category : null,
    description: val('expDesc') || null,
    method: payMethod.exp, expenseAt: correctionArgs('exp').date,
    correctionReason: correctionArgs('exp').correctionReason,
    idempotencyKey: newKey(),
  });
  await Promise.all([refreshTreasurySection(), refreshStatus()]);
  return result;
}, () => `تم تسجيل مصروف ${egp(num('expAmount'))} ${METHOD_LABEL[payMethod.exp]} ✓`);
formHandler('withdrawalForm', async () => {
  const result = await call(window.shopApi.addWithdrawal, {
    amount: val('wdAmount'), notes: val('wdNotes') || null,
    method: payMethod.wd, idempotencyKey: newKey(),
  });
  await Promise.all([refreshTreasurySection(), refreshStatus()]);
  return result;
}, () => `تم تسجيل مسحوب شخصي ${egp(num('wdAmount'))} ${METHOD_LABEL[payMethod.wd]} ✓`);
formHandler('closeDayForm', async () => {
  const counted = {};
  if (val('countedCash')) counted.cash = val('countedCash');
  if (val('countedVodafone')) counted.vodafone = val('countedVodafone');
  if (val('countedInstapay')) counted.instapay = val('countedInstapay');
  if (!await confirmDialog('تقفيل اليوم',
    'تقفيل اليوم ده؟ بعد التقفيل أي تسجيل بتاريخه هيحتاج سبب تصحيح موثق.',
    'أيوه، قفّل اليوم')) {
    throw new Error('اتلغى التقفيل');
  }
  const result = await call(window.shopApi.closeDay, {
    businessDate: $('closeDate').value, counted,
    varianceReason: val('varianceReason') || null, idempotencyKey: newKey(),
  });
  $('closeResult').innerHTML = `<div class="summary-strip report-summary">
    <div class="summary-cell"><div class="s-label">صافي مبيعات اليوم</div><div class="s-value">${money(result.totals.salesNetPiasters)}</div></div>
    <div class="summary-cell"><div class="s-label">ربح المبيعات والصيانة</div><div class="s-value">${money(result.totals.salesProfitPiasters + result.totals.repairProfitPiasters)}</div></div>
    <div class="summary-cell purple"><div class="s-label">ديون جديدة</div><div class="s-value">${money(result.totals.newDebtsPiasters)}</div></div>
    </div><p>مبيعات اليوم ${money(result.totals.salesNetPiasters)}، `
    + `ربح المبيعات ${money(result.totals.salesProfitPiasters)}، `
    + `ربح الصيانة ${money(result.totals.repairProfitPiasters)}، `
    + `التحصيل ${money(result.totals.collectionsTotalPiasters)}، `
    + `ديون جديدة ${money(result.totals.newDebtsPiasters)}، `
    + `مصاريف ${money(result.totals.expensesPiasters)}، `
    + `مسحوبات ${money(result.totals.withdrawalsPiasters)}.</p>`
    + `<p>رصيد آخر اليوم — كاش ${money(result.endBalances.cash)}، `
    + `فودافون كاش ${money(result.endBalances.vodafone)}، `
    + `إنستاباي ${money(result.endBalances.instapay)}.</p>`;
  await Promise.all([refreshTreasurySection(), refreshStatus()]);
  return result;
}, () => `تم تقفيل يوم ${formatDateAr($('closeDate').value)} ✓`);

/* ---------- التقارير ---------- */
let reportPeriod = 'today';
function reportDates() {
  const now = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (reportPeriod === 'today') return { from: iso(now), to: iso(now) };
  if (reportPeriod === 'week') {
    const start = new Date(now); start.setDate(start.getDate() - 6);
    return { from: iso(start), to: iso(now) };
  }
  if (reportPeriod === 'month') {
    return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to: iso(now) };
  }
  return { from: $('reportFrom').value || null, to: $('reportTo').value || null };
}
document.querySelectorAll('#reportPeriodChips .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    reportPeriod = btn.dataset.period;
    document.querySelectorAll('#reportPeriodChips .chip').forEach((b) =>
      b.classList.toggle('active', b === btn));
    $('reportCustomDates').classList.toggle('hidden', reportPeriod !== 'custom');
    if (reportPeriod !== 'custom') $('reportForm').requestSubmit();
  });
});
async function refreshReports() {
  const now = new Date();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  if (!$('reportFrom').value) $('reportFrom').value = iso(new Date(now.getFullYear(), now.getMonth(), 1));
  if (!$('reportTo').value) $('reportTo').value = iso(now);
  $('reportForm').requestSubmit();
}
formHandler('reportForm', async () => {
  const r = await call(window.shopApi.report, reportDates());
  const rows = [
    ['إجمالي المبيعات قبل المرتجعات', r.salesGrossPiasters],
    ['مرتجعات', -r.salesReturnedPiasters],
    ['رد مبالغ من غير مرتجع', -r.refundNoReturnPiasters],
    ['صافي المبيعات', r.salesNetPiasters, true],
    ['ربح المبيعات', r.salesProfitPiasters],
    ['إيراد الصيانة المعترف به', r.repairRevenuePiasters],
    ['ربح الصيانة', r.repairProfitPiasters],
    ['مصاريف التشغيل', -r.expensesPiasters],
    ['صافي الربح التقريبي', r.netProfitPiasters, true],
    ['التحصيل كله', r.collectionsTotalPiasters],
    ['تحصيل كاش', r.collectionsByMethod.cash],
    ['تحصيل فودافون كاش', r.collectionsByMethod.vodafone],
    ['تحصيل إنستاباي', r.collectionsByMethod.instapay],
    ['ديون جديدة في الفترة', r.newDebtsPiasters],
    ['تحصيل ديون قديمة', r.oldDebtCollectionsPiasters],
    ['مشتريات الفترة', r.purchasesTotalPiasters],
    ['المدفوع من المشتريات', r.purchasesPaidPiasters],
    ['سداد موردين ومحلات صيانة', r.supplierPaymentsPiasters],
    ['مسحوبات شخصية (لا تخصم من الربح)', r.withdrawalsPiasters],
    ['ديون عملاء متبقية دلوقتي', r.remainingDebtsPiasters],
    ['مستحق للموردين والمحلات دلوقتي', r.supplierDuesPiasters],
    ['منها تسوية محلات الصيانة', r.repairSettlementDuePiasters || 0],
    ['قيمة المخزون بسعر الشراء', r.stockValuePiasters],
  ];
  $('reportResult').innerHTML = `<div class="summary-strip report-summary">
      <div class="summary-cell ${r.netProfitPiasters < 0 ? 'danger' : ''}"><div class="s-label">صافي الربح التقريبي</div><div class="s-value">${money(r.netProfitPiasters)}</div></div>
      <div class="summary-cell"><div class="s-label">صافي المبيعات</div><div class="s-value">${money(r.salesNetPiasters)}</div></div>
      <div class="summary-cell"><div class="s-label">التحصيل كله</div><div class="s-value">${money(r.collectionsTotalPiasters)}</div></div>
      <div class="summary-cell purple"><div class="s-label">ديون متبقية دلوقتي</div><div class="s-value">${money(r.remainingDebtsPiasters)}</div></div>
    </div><div class="table-wrap report-table-wrap"><table class="report-table">
    <thead><tr><th>البند</th><th>المبلغ</th></tr></thead><tbody>
    ${rows.map(([label, value, highlight]) => `<tr${highlight ? ' class="report-highlight"' : ''}>
      <td class="report-label">${label}</td><td class="money-cell">${money(value)}</td></tr>`).join('')}
    </tbody></table></div>
    <div class="section-heading">أكثر الموديلات مبيعًا</div>
    ${r.topModels.length ? `<div class="table-wrap report-table-wrap"><table class="report-table">
      <thead><tr><th>الموديل</th><th>اتباع</th><th>المبيعات</th><th>الربح</th></tr></thead><tbody>
      ${r.topModels.map((m) => `<tr><td><strong>${esc(m.model)}</strong></td><td>${m.sold_count} جهاز</td><td class="money-cell">مبيعات ${money(m.sales_piasters)}</td><td class="money-cell">ربح ${money(m.profit_piasters || 0)}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('مفيش مبيعات أجهزة في الفترة دي', 'جرّب فترة أطول من فوق.', '', '', true)}
    <div class="section-heading">أجهزة قاعدة في المخزون من زمان</div>
    ${r.longStaying.length ? `<div class="table-wrap report-table-wrap"><table class="report-table">
      <thead><tr><th>الجهاز</th><th>قاعد من</th><th>سعر الشراء</th></tr></thead><tbody>
      ${r.longStaying.slice(0, 10).map((d) => `<tr><td><strong>${esc(d.model)}</strong> — ${esc(d.imei1)}</td>
        <td><span class="badge amber">${d.days_in_stock} يوم</span></td><td class="money-cell">${money(d.purchase_cost_piasters)}</td></tr>`).join('')}
      </tbody></table></div>` : emptyState('مفيش أجهزة قاعدة من زمان', 'المخزون بيتحرك كويس.', '', '', true)}`;
  return r;
}, null);

/* ---------- سجل الحركات ---------- */
const AUDIT_ACTION_LABEL = {
  supplier_created: 'إضافة مورد', supplier_paid: 'سداد مورد',
  phone_purchased: 'شراء موبايل', opening_phone_added: 'موبايل افتتاحي',
  accessory_purchased: 'شراء إكسسوارات', opening_accessory_added: 'إكسسوار افتتاحي',
  accessory_quantity_adjusted: 'تعديل كمية', customer_created: 'إضافة عميل',
  customer_credit_created: 'رصيد دائن', customer_credit_refunded: 'رد رصيد دائن',
  sale_created: 'بيع', debt_created: 'دين جديد', debt_paid: 'سداد دين',
  sale_returned: 'مرتجع بيع', refund_no_return: 'رد مبلغ', sale_exchanged: 'استبدال',
  sale_exchange_reversed: 'إلغاء استبدال',
  sale_price_corrected: 'تصحيح سعر بيعة',
  supplier_return: 'مرتجع لمورد', repair_created: 'استلام صيانة',
  repair_direct_cost_added: 'تكلفة صيانة', repair_direct_cost_adjusted: 'تعديل تكلفة صيانة',
  repair_cost_paid: 'سداد محل صيانة', repair_payment_added: 'دفعة صيانة',
  repair_status_changed: 'تغيير حالة صيانة', repair_delivered: 'تسليم صيانة',
  repair_closed_not_repaired: 'قفل من غير إصلاح', expense_added: 'مصروف',
  withdrawal_added: 'مسحوب شخصي', day_closed: 'تقفيل يوم', day_reopened: 'إعادة فتح يوم',
  settings_updated: 'تعديل إعدادات', opening_treasury_set: 'رصيد خزنة افتتاحي',
  repair_shop_settled: 'تسوية محل صيانة',
  debt_reminder_marked: 'تعليم تذكير دين', sale_held: 'تعليق بيعة',
  sale_held_deleted: 'مسح بيعة معلّقة',
  opening_supplier_due_created: 'مستحق مورد افتتاحي',
  starting_price_updated: 'تعديل سعر بداية البيع',
};
const AUDIT_ENTITY_LABEL = {
  supplier: 'مورد', purchase: 'عملية شراء', device_stock_entry: 'جهاز في المخزن',
  accessory_item: 'إكسسوار', customer: 'عميل', sale: 'بيعة', debt: 'دين',
  repair_order: 'طلب صيانة', expense: 'مصروف', owner_withdrawal: 'مسحوب',
  day_closing: 'تقفيل يوم', settings: 'إعدادات', treasury: 'خزنة', held_sale: 'بيعة معلّقة',
};
const AUDIT_KEY_LABEL = {
  name: 'الاسم', model: 'الموديل', imei1: 'رقم IMEI', reason: 'السبب',
  description: 'الوصف', method: 'وسيلة الدفع', type: 'النوع', kind: 'النوع',
  taxStatus: 'حالة الضريبة', status: 'الحالة', before: 'قبل', after: 'بعد',
  delta: 'التعديل', quantity: 'الكمية', orderNumber: 'رقم طلب الصيانة',
  repairType: 'نوع الصيانة', source: 'المصدر', sourceType: 'مصدر الدين',
  businessDate: 'اليوم', firstScreen: 'أول شاشة', shopName: 'اسم المحل',
  partsShopName: 'اسم محل قطع الغيار', externalShopName: 'اسم محل الصيانة الخارجية',
  role: 'المحل الثابت', fixedRole: 'المحل الثابت',
  opening: 'بضاعة افتتاحية', lossWarning: 'تنبيه خسارة',
  mode: 'طريقة التسوية', adjustmentId: 'رقم التسوية', newSaleId: 'رقم البيعة الجديدة',
  keepDirectCostPayable: 'المستحق للمحل فضل مسجل', items: 'الأصناف',
  refundMap: 'الرد', variance: 'فرق العد', counted: 'العد الفعلي', book: 'رصيد الدفاتر',
};
const AUDIT_VALUE_LABEL = {
  cash: 'كاش', vodafone: 'فودافون كاش', instapay: 'إنستاباي',
  paid: 'الضريبة مدفوعة', unpaid: 'الضريبة مش مدفوعة', unknown: 'الضريبة مش مدفوعة',
  goods: 'بضاعة', repair_parts: 'قطع صيانة', external_repair: 'محل صيانة خارجي',
  simple: 'بسيطة', heavy: 'تقيلة', part: 'قطعة', external: 'محل خارجي',
  parts: 'محل قطع الغيار',
  sale: 'بيع', repair: 'صيانة', manual: 'يدوي',
  return: 'مرتجع', cancel: 'إلغاء', exchange: 'استبدال', exchange_reversal: 'إلغاء استبدال',
  cancel_sale: 'إلغاء بيعة', return_full: 'مرتجع كامل',
  return_partial: 'مرتجع جزئي', refund_no_return: 'رد مبلغ من غير مرتجع',
  price_correction: 'تصحيح سعر بيعة',
  supplier_return: 'مرتجع لمورد', treasury_variance: 'فرق تقفيل يوم',
  opening_balance: 'رصيد افتتاحي', opening: 'افتتاحي من الدفتر',
  purchase_in: 'دخول شراء', opening_in: 'دخول افتتاحي', sale_out: 'خروج بيع',
  return_in: 'رجوع للمخزن', damaged_out: 'خروج تالف',
  supplier_return_out: 'رجوع لمورد', manual_adjustment: 'تعديل يدوي',
  created: 'اتعمل', used_in_sale: 'اتستخدم في بيعة', refunded: 'اترد',
  completed: 'تمت', partially_returned: 'مرتجع جزئي', returned: 'مرتجعة',
  in_stock: 'في المخزن', sold: 'اتباع', damaged: 'تالف',
  open: 'مفتوح', settled: 'اتسدد', used: 'اتستخدم',
  in_repair: 'في الصيانة', sent_external: 'عند محل خارجي',
  returned_external: 'رجع من المحل الخارجي', ready: 'جاهز للتسليم',
  delivered: 'تم التسليم', not_repaired: 'لم يتم الإصلاح', cancelled: 'ملغي',
  home: 'الرئيسية', treasury: 'الخزنة', credit: 'رصيد دائن',
  money: 'فلوس دلوقتي',
};
function formatDateAr(value) {
  const text = String(value || '');
  const m = text.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) return text;
  const date = `${m[3]}/${m[2]}/${m[1]}`;
  return m[4] ? `${date} الساعة ${m[4]}:${m[5]}` : date;
}
function auditMoneyLabel(key) {
  const labels = {
    amountPiasters: 'المبلغ', totalPiasters: 'الإجمالي', profitPiasters: 'الربح',
    collectedPiasters: 'التحصيل', collectedNowPiasters: 'اتدفع دلوقتي',
    newDebtPiasters: 'دين جديد', remainingPiasters: 'المتبقي',
    costPiasters: 'التكلفة', paidPiasters: 'المدفوع', unitCostPiasters: 'تكلفة الواحدة',
    newAvgCostPiasters: 'متوسط التكلفة الجديد', returnValuePiasters: 'قيمة المرتجع',
    profitReversedPiasters: 'ربح اتعكس', creditPiasters: 'رصيد دائن',
    debtCancelPiasters: 'دين اتلغى', refundPiasters: 'اترد', liabilityPiasters: 'قلل المستحق',
    agreedPiasters: 'المتفق عليه', finalPiasters: 'المبلغ النهائي',
    directCostPiasters: 'التكلفة المباشرة', depositsPiasters: 'العربون المدفوع',
    inspectionPiasters: 'مقابل الكشف', chargePiasters: 'محمل على العميل',
    beforePiasters: 'قبل', afterPiasters: 'بعد',
    differencePiasters: 'الفرق', refundedPiasters: 'اترد',
    collectedPiasters: 'اتحصّل', offsetPiasters: 'اتخصم من سعر البديل',
  };
  return labels[key] || 'مبلغ';
}
function auditValueText(key, value) {
  if (value === null || value === undefined || value === '') return '';
  if (/Piasters$/.test(key) && typeof value === 'number') {
    return `${auditMoneyLabel(key)} ${money(value)}`;
  }
  if (key === 'refundMap' || key === 'variance' || key === 'counted' || key === 'book') {
    if (typeof value !== 'object') return '';
    const parts = Object.entries(value)
      .filter(([, v]) => typeof v === 'number' && v !== 0)
      .map(([m, v]) => `${METHOD_LABEL[m] || 'وسيلة دفع'} ${money(v)}`);
    return parts.length ? `${AUDIT_KEY_LABEL[key]}: ${parts.join('، ')}` : '';
  }
  if (Array.isArray(value)) {
    return value.length ? `${AUDIT_KEY_LABEL[key] || 'تفاصيل'}: ${value.join('، ')}` : '';
  }
  if (typeof value === 'boolean') {
    return AUDIT_KEY_LABEL[key] ? `${AUDIT_KEY_LABEL[key]}: ${value ? 'أيوه' : 'لا'}` : '';
  }
  if (key === 'businessDate') return `اليوم ${formatDateAr(value)}`;
  const label = AUDIT_KEY_LABEL[key];
  if (!label) return '';
  const text = AUDIT_VALUE_LABEL[value]
    || (/^[a-z][a-z0-9_]*$/.test(String(value)) ? 'مسجلة' : String(value));
  return `${label}: ${text}`;
}
function auditDetailsText(details) {
  if (!details || typeof details !== 'object') return 'من غير تفاصيل إضافية';
  const parts = Object.entries(details)
    .map(([key, value]) => auditValueText(key, value))
    .filter(Boolean);
  return parts.length ? parts.join(' • ') : 'من غير تفاصيل إضافية';
}
async function refreshAudit() {
  try {
    const rows = await call(window.shopApi.auditLog, { search: $('auditSearch').value, limit: 50 });
    $('auditTable').innerHTML = rows.length ? `<div class="table-wrap"><table>
      <thead><tr><th>الوقت</th><th>الحركة</th><th>على إيه</th><th>تفاصيل</th></tr></thead>
      <tbody>${rows.map((row) => `<tr><td>${esc(formatDateAr(row.created_at))}</td>
        <td><span class="badge blue action-badge">${esc(AUDIT_ACTION_LABEL[row.action] || 'حركة في البرنامج')}</span></td>
        <td>${esc(AUDIT_ENTITY_LABEL[row.entity_type] || 'حاجة في المحل')}</td>
        <td><span class="audit-details">${esc(auditDetailsText(row.details))}</span></td></tr>`).join('')}
      </tbody></table></div>`
      : emptyState('مفيش حركات مطابقة', 'جرّب IMEI أو اسم أو كلمة أقصر.', '', '', true);
  } catch (err) { showMessage(err.message); }
}
let auditTimer = null;
$('auditSearch').addEventListener('input', () => {
  clearTimeout(auditTimer);
  auditTimer = setTimeout(refreshAudit, 250);
});
formHandler('deviceHistoryForm', async () => {
  const h = await call(window.shopApi.deviceHistory, val('historyImei'));
  $('deviceHistoryResult').innerHTML = `<p><strong>${esc(h.device.model)}</strong> — IMEI ${esc(h.device.imei1)}</p>`
    + h.entries.map((e) => `<p>دخل المخزون ${esc(formatDateAr(e.acquired_at))} `
      + `بشراء ${money(e.purchase_cost_piasters)} من ${esc(e.supplier_name || 'غير مسجل')}، `
      + `الحالة ${{ in_stock: 'في المخزن', sold: 'اتباع', damaged: 'تالف', returned: 'رجع' }[e.status] || 'مسجلة'}، ${TAX_LABEL[e.tax_status] || TAX_LABEL.unpaid}`
      + `${e.storage ? `، مساحة ${esc(e.storage)}` : ''}`
      + `${e.battery_percent === null ? '' : `، بطارية ${e.battery_percent}%`}`
      + `${e.notes ? `، ملحوظات: ${esc(e.notes)}` : ''}.</p>`).join('')
    + h.sales.map((s) => `<p>اتباع ${esc(formatDateAr(s.sold_at))} `
      + `لـ${esc(s.customer_name || 'عميل غير مسجل')} بـ${money(s.effective_unit_price_piasters ?? s.unit_price_piasters)}، `
      + `حالة العملية ${SALE_STATUS_LABEL[s.status] || esc(s.status)}.</p>`).join('')
    + (h.returns.length ? `<p>مرتجعات وإلغاءات: ${h.returns.length}</p>` : '');
  return h;
}, () => `تم عرض تاريخ الجهاز ${val('historyImei')} ✓`);

/* ---------- الإعدادات والنسخ والتجربة ---------- */
let firstScreenChoice = 'home';
document.querySelectorAll('#setFirstScreenChips .chip').forEach((btn) => {
  btn.addEventListener('click', () => {
    firstScreenChoice = btn.dataset.firstScreen;
    document.querySelectorAll('#setFirstScreenChips .chip').forEach((b) =>
      b.classList.toggle('active', b === btn));
  });
});
async function refreshSettings() {
  try {
    const [settings, status] = await Promise.all([
      call(window.shopApi.getSettings), window.shopApi.getStatus(),
    ]);
    $('setShopName').value = settings.shop_name || 'H store';
    $('setPartsShopName').value = settings.parts_shop_name || 'محل قطع الغيار';
    $('setExternalShopName').value = settings.external_shop_name || 'محل الصيانة الخارجية';
    firstScreenChoice = settings.first_screen || 'home';
    document.querySelectorAll('#setFirstScreenChips .chip').forEach((b) =>
      b.classList.toggle('active', b.dataset.firstScreen === firstScreenChoice));
    $('backupInfo').textContent = status.lastBackupAt
      ? `آخر نسخة احتياطية: ${status.lastBackupAt}${status.backupReminder ? ' — عدّى عليها أكثر من أسبوع، اعمل نسخة جديدة.' : ''}`
      : 'لسه مفيش نسخة احتياطية. اعمل واحدة وحطها على فلاشة.';
  } catch (err) { showMessage(err.message); }
}
formHandler('settingsForm', async () => {
  const result = await call(window.shopApi.updateSettings, {
    shopName: val('setShopName'), firstScreen: firstScreenChoice,
    partsShopName: val('setPartsShopName') || null,
    externalShopName: val('setExternalShopName') || null,
    idempotencyKey: newKey(),
  });
  await refreshStatus();
  return result;
}, () => `تم حفظ الإعدادات ✓ اسم المحل: ${val('setShopName')}`);
formHandler('openingTreasuryForm', async () => {
  const result = await call(window.shopApi.setOpeningTreasury, {
    method: payMethod.ot, amount: val('otAmount'), idempotencyKey: newKey(),
  });
  await refreshStatus();
  return result;
}, () => `تم تسجيل رصيد افتتاحي ${egp(num('otAmount'))} ${METHOD_LABEL[payMethod.ot]} ✓`);
formHandler('openingSupplierForm', async () => {
  const result = await call(window.shopApi.createOpeningSupplierDue, {
    supplierName: val('osName'), amount: val('osAmount'), idempotencyKey: newKey(),
  });
  await refreshStatus();
  return result;
}, () => `تم تسجيل مستحق افتتاحي ${egp(num('osAmount'))} للمورد ${val('osName')} ✓`);

$('demoBtn').addEventListener('click', async () => {
  try {
    await call(window.shopApi.openDemo);
    showMessage('أنت دلوقتي في وضع التجربة ببيانات مثال منفصلة تمامًا عن الشغل الحقيقي.');
    saleCart.clear();
    await refreshStatus();
  } catch (err) { showMessage(err.message); }
});
$('realBtn').addEventListener('click', async () => {
  try {
    await call(window.shopApi.openReal);
    showMessage('رجعت لبيانات الشغل الحقيقي.');
    saleCart.clear();
    await refreshStatus();
  } catch (err) { showMessage(err.message); }
});
$('clearDemoBtn').addEventListener('click', async () => {
  if (!await confirmDialog('مسح بيانات التجربة',
    'مسح ملف بيانات التجربة بس؟ الشغل الحقيقي مش هيتلمس.', 'أيوه، امسح التجربة')) return;
  try {
    await call(window.shopApi.clearDemo);
    showMessage('اتمسحت بيانات التجربة، وأنت على الشغل الحقيقي.');
    saleCart.clear();
    await refreshStatus();
  } catch (err) { showMessage(err.message); }
});

/* ---------- البداية ---------- */
(async () => {
  await refreshStatus();
  try {
    const status = await window.shopApi.getStatus();
    if (status.firstScreen && status.firstScreen !== 'home'
      && TABS.includes(status.firstScreen)) {
      gotoTab(status.firstScreen);
    }
  } catch { /* الرئيسية هي الافتراضي */ }
})();
