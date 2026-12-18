'use strict';

/* توقيت الجهاز المحلي (مش UTC): شغل بعد نص الليل لازم يتسجل بتاريخ
   اليوم المحلي، لا اليوم اللي قبله. */

function pad(n) { return String(n).padStart(2, '0'); }

function localDateStr(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function localDateTimeStr(date = new Date()) {
  return `${localDateStr(date)} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

module.exports = { localDateStr, localDateTimeStr };
