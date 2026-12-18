'use strict';

const path = require('node:path');
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const { AppService, defaultBackupFileName } = require('./services/appService');

let service = null;
// Test/screenshot hooks are disabled in the packaged (production) app.
const TEST_HOOKS = !app.isPackaged;
let mainWindow = null;

function dbPath() {
  // قاعدة البيانات في مجلد بيانات المستخدم، لا داخل مجلد تثبيت البرنامج،
  // حتى لا يمسح التحديث أو إعادة التثبيت بيانات المحل.
  return path.join(app.getPath('userData'), 'phone-shop.db');
}

function backupsDir() {
  return path.join(app.getPath('userData'), 'backups');
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: (TEST_HOOKS && Number(process.env.PHONE_SHOP_WINDOW_WIDTH)) || 1280,
    height: (TEST_HOOKS && Number(process.env.PHONE_SHOP_WINDOW_HEIGHT)) || 860,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  // التقاط شاشة اختياري للاختبار فقط عند تعيين متغير البيئة،
  // مع إمكانية فتح قسم معين قبل الالتقاط.
  if (TEST_HOOKS && process.env.PHONE_SHOP_SCREENSHOT) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          const tab = process.env.PHONE_SHOP_SCREENSHOT_TAB;
          if (tab) {
            await mainWindow.webContents.executeJavaScript(
              `document.querySelector('[data-tab="${tab}"]')?.click()`);
            await new Promise((r) => setTimeout(r, 1200));
          }
          // للاختبار فقط: تنفيذ تفاعلات واجهة قبل الالتقاط (دوس على بطاقات واختيارات).
          if (process.env.PHONE_SHOP_SCREENSHOT_SCRIPT) {
            const scriptResult = await mainWindow.webContents.executeJavaScript(
              process.env.PHONE_SHOP_SCREENSHOT_SCRIPT);
            if (scriptResult) console.log('SCREENSHOT_SCRIPT_RESULT', scriptResult);
            await new Promise((r) => setTimeout(r, 800));
          }
          const scrollY = Number(process.env.PHONE_SHOP_SCREENSHOT_SCROLL) || 0;
          if (scrollY) {
            await mainWindow.webContents.executeJavaScript(`window.scrollTo(0, ${scrollY})`);
            await new Promise((r) => setTimeout(r, 400));
          }
          const image = await mainWindow.webContents.capturePage();
          require('node:fs').writeFileSync(process.env.PHONE_SHOP_SCREENSHOT, image.toPNG());
        } finally {
          app.quit();
        }
      }, 2500);
    });
  }
}

// للاختبار فقط: مجلد بيانات بديل حتى لا تلمس لقطات الشاشة بيانات حقيقية.
if (TEST_HOOKS && process.env.PHONE_SHOP_USER_DATA) {
  app.setPath('userData', process.env.PHONE_SHOP_USER_DATA);
}

app.whenReady().then(() => {
  service = new AppService(dbPath()).init();
  // للاختبار فقط: فتح وضع التجربة ببيانات مثال منفصلة قبل عرض النافذة.
  if (TEST_HOOKS && process.env.PHONE_SHOP_DEMO === '1') service.openDemo();

  ipcMain.handle('app:getStatus', () => service.getStatus());

  // المرحلة الثانية: المخزن والشراء والموردون.
  // كل قناة ترجع { ok, data } أو { ok:false, error } برسالة عربية بسيطة.
  const wrap = (fn) => (_event, args) => {
    try {
      return { ok: true, data: fn(args || {}) };
    } catch (err) {
      return {
        ok: false, error: err.message,
        code: err.code || null, confirmFlag: err.confirmFlag || null,
      };
    }
  };
  ipcMain.handle('stock:list', wrap((a) => service.stock.listStock(a.search || '')));
  ipcMain.handle('stock:adjustAccessory', wrap((a) => service.stock.adjustAccessoryQuantity(a)));
  ipcMain.handle('stock:updateStartingPrice', wrap((a) => service.stock.updateStartingPrice(a)));
  ipcMain.handle('suppliers:list', wrap((a) => service.stock.listSuppliers(a || {})));
  ipcMain.handle('stock:knownModels', wrap(() => service.stock.knownModels()));
  ipcMain.handle('stock:knownAccessoryNames', wrap(() => service.stock.knownAccessoryNames()));
  ipcMain.handle('app:globalSearch', wrap((a) => service.shop.globalSearch(a.query || '')));
  ipcMain.handle('suppliers:create', wrap((a) => service.stock.createSupplier(a)));
  ipcMain.handle('suppliers:statement', wrap((a) => service.stock.supplierStatement(a.supplierId)));
  ipcMain.handle('suppliers:pay', wrap((a) => service.stock.paySupplier(a)));
  ipcMain.handle('purchases:open', wrap(() => service.stock.listOpenPurchases()));
  ipcMain.handle('purchases:phone', wrap((a) => service.stock.purchasePhone(a)));
  ipcMain.handle('purchases:accessory', wrap((a) => service.stock.purchaseAccessory(a)));
  ipcMain.handle('treasury:balances', wrap(() => service.stock.treasuryBalances()));

  // المراحل ٣ إلى ٦: بيع وديون ومرتجعات وصيانة وخزنة وتقارير وسجل حركات.
  const shop = () => service.shop;
  ipcMain.handle('sales:create', wrap((a) => shop().createSale(a)));
  ipcMain.handle('sales:list', wrap((a) => shop().listSales(a)));
  ipcMain.handle('sales:get', wrap((a) => shop().getSale(a.saleId)));
  ipcMain.handle('sales:return', wrap((a) => shop().returnSale(a)));
  ipcMain.handle('sales:refundNoReturn', wrap((a) => shop().refundWithoutReturn(a)));
  ipcMain.handle('sales:exchange', wrap((a) => shop().exchangeSale(a)));
  ipcMain.handle('sales:correctPrice', wrap((a) => shop().correctSalePrice(a)));
  ipcMain.handle('purchases:list', wrap(() => shop().listPurchases()));
  ipcMain.handle('purchases:get', wrap((a) => shop().getPurchase(a.purchaseId)));
  ipcMain.handle('purchases:supplierReturn', wrap((a) => shop().returnToSupplier(a)));
  ipcMain.handle('customers:list', wrap((a) => shop().listCustomers(a.search || '', { recentFirst: !!a.recentFirst })));
  ipcMain.handle('customers:create', wrap((a) => shop().createCustomer(a)));
  ipcMain.handle('customers:statement', wrap((a) => shop().customerStatement(a.customerId)));
  ipcMain.handle('customers:refundCredit', wrap((a) => shop().refundCustomerCredit(a)));
  ipcMain.handle('debts:list', wrap((a) => shop().listDebts(a)));
  ipcMain.handle('debts:createManual', wrap((a) => shop().createManualDebt(a)));
  ipcMain.handle('debts:pay', wrap((a) => shop().payDebt(a)));
  ipcMain.handle('debts:markReminder', wrap((a) => shop().markDebtReminder(a)));
  ipcMain.handle('sales:hold', wrap((a) => shop().holdSale(a)));
  ipcMain.handle('sales:heldList', wrap(() => shop().listHeldSales()));
  ipcMain.handle('sales:heldDelete', wrap((a) => shop().deleteHeldSale(a)));
  ipcMain.handle('repairs:quick', wrap((a) => shop().quickRepair(a)));
  ipcMain.handle('repairs:priceHint', wrap((a) => (Array.isArray(a.faults) ? shop().repairPriceHints(a) : shop().repairPriceHint(a))));
  ipcMain.handle('app:recentModels', wrap((a) => shop().recentModels(a.limit)));
  ipcMain.handle('repairs:create', wrap((a) => shop().createRepairOrder(a)));
  ipcMain.handle('repairs:list', wrap((a) => shop().listRepairOrders(a)));
  ipcMain.handle('repairs:get', wrap((a) => shop().getRepairOrder(a.repairOrderId)));
  ipcMain.handle('repairs:addCost', wrap((a) => shop().addRepairDirectCost(a)));
  ipcMain.handle('repairs:adjustCost', wrap((a) => shop().adjustRepairDirectCost(a)));
  ipcMain.handle('repairs:payCost', wrap((a) => shop().payRepairCost(a)));
  ipcMain.handle('repairs:openCosts', wrap(() => shop().listOpenRepairCosts()));
  ipcMain.handle('repairs:settlement', wrap((a) => shop().repairSettlement(a || {})));
  ipcMain.handle('repairs:settleShop', wrap((a) => shop().settleRepairShop(a)));
  ipcMain.handle('repairs:addPayment', wrap((a) => shop().addRepairPayment(a)));
  ipcMain.handle('repairs:setStatus', wrap((a) => shop().setRepairStatus(a)));
  ipcMain.handle('repairs:deliver', wrap((a) => shop().deliverRepair(a)));
  ipcMain.handle('repairs:closeNotRepaired', wrap((a) => shop().closeRepairNotRepaired(a)));
  ipcMain.handle('treasury:addExpense', wrap((a) => shop().addExpense(a)));
  ipcMain.handle('treasury:addWithdrawal', wrap((a) => shop().addWithdrawal(a)));
  ipcMain.handle('treasury:closeDay', wrap((a) => shop().closeDay(a)));
  ipcMain.handle('treasury:reopenDay', wrap((a) => shop().reopenDay(a)));
  ipcMain.handle('treasury:closings', wrap(() => shop().listDayClosings()));
  ipcMain.handle('reports:get', wrap((a) => shop().report(a)));
  ipcMain.handle('reports:dashboard', wrap(() => shop().dashboard()));
  ipcMain.handle('audit:list', wrap((a) => shop().auditLog(a)));
  ipcMain.handle('audit:deviceHistory', wrap((a) => shop().deviceHistory(a.imei)));
  ipcMain.handle('settings:get', wrap(() => shop().getSettings()));
  ipcMain.handle('settings:update', wrap((a) => shop().updateSettings(a)));
  ipcMain.handle('settings:openingTreasury', wrap((a) => shop().setOpeningTreasury(a)));
  ipcMain.handle('settings:openingSupplierDue', wrap((a) => shop().createOpeningSupplierDue(a)));
  ipcMain.handle('app:openDemo', wrap(() => service.openDemo()));
  ipcMain.handle('app:openReal', wrap(() => service.openReal()));
  ipcMain.handle('app:clearDemo', wrap(() => service.clearDemo()));

  ipcMain.handle('backup:create', async () => {
    const result = await dialog.showSaveDialog(mainWindow, {
      title: 'حفظ نسخة احتياطية',
      defaultPath: path.join(backupsDir(), defaultBackupFileName()),
      filters: [{ name: 'نسخة احتياطية', extensions: ['db'] }],
    });
    if (result.canceled || !result.filePath) return { canceled: true };
    const meta = service.createBackup(result.filePath);
    return { canceled: false, filePath: result.filePath, createdAt: meta.createdAt };
  });

  ipcMain.handle('backup:restore', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'اختيار نسخة احتياطية للاسترجاع',
      properties: ['openFile'],
      filters: [{ name: 'نسخة احتياطية', extensions: ['db'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { canceled: true };
    const confirm = await dialog.showMessageBox(mainWindow, {
      type: 'warning',
      buttons: ['إلغاء', 'استرجاع واستبدال البيانات الحالية'],
      defaultId: 0,
      cancelId: 0,
      message: 'الاسترجاع هيستبدل البيانات الحالية بالكامل. هيتعمل نسخة احتياطية من البيانات الحالية الأول. متأكد؟',
    });
    if (confirm.response !== 1) return { canceled: true };
    service.restore(result.filePaths[0], backupsDir());
    return { canceled: false, status: service.getStatus() };
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (service) service.close();
  if (process.platform !== 'darwin') app.quit();
});
