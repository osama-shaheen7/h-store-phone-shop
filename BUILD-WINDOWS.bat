@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title بناء ملف تثبيت برنامج محل التليفونات

echo ============================================
echo   بناء ملف تثبيت برنامج محل التليفونات
echo ============================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js مش متثبت على الجهاز ده.
  echo هفتحلك موقع تنزيله دلوقتي. نزّل نسخة LTS وثبتها بالإعدادات العادية،
  echo وبعدين اقفل النافذة دي ودوس على الملف ده مرتين تاني.
  start "" https://nodejs.org/en/download
  pause
  exit /b 1
)

where npm >nul 2>nul
if errorlevel 1 (
  echo npm مش موجود. ثبّت Node.js نسخة LTS من جديد وبعدين شغّل الملف ده تاني.
  pause
  exit /b 1
)

echo [1 من 3] تجهيز ملفات البرنامج... دي محتاجة إنترنت مرة واحدة بس وممكن تاخد شوية.
call npm install
if errorlevel 1 (
  echo.
  echo حصلت مشكلة في خطوة التجهيز. صوّر النافذة دي وابعتها لأسامة أو لموس.
  pause
  exit /b 1
)

echo.
echo [2 من 3] تشغيل الاختبارات للتأكد إن الحسابات سليمة...
call npm test
if errorlevel 1 (
  echo.
  echo فيه اختبار فشل، فوقفنا قبل بناء ملف التثبيت. صوّر النافذة دي وابعتها.
  pause
  exit /b 1
)

echo.
echo [3 من 3] بناء ملف التثبيت...
call npm run dist
if errorlevel 1 (
  echo.
  echo حصلت مشكلة في بناء ملف التثبيت. صوّر النافذة دي وابعتها.
  pause
  exit /b 1
)

echo.
echo ============================================
echo   خلصنا. ملف التثبيت جوه مجلد dist
echo   هفتحهولك دلوقتي. دوس على ملف التثبيت مرتين.
echo   لو ظهر تحذير ويندوز اختار: مزيد من المعلومات ثم التشغيل على أي حال.
echo ============================================
if exist dist start "" dist
pause
endlocal
