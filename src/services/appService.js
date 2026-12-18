'use strict';

const fs = require('node:fs');
const path = require('node:path');
const {
  openDatabase, runMigrations, currentSchemaVersion, integrityCheck,
} = require('../db/database');
const { exportBackup, restoreBackup } = require('./backup');
const { StockService } = require('./stockService');
const { ShopService } = require('./shopService');
const { seedDemoData } = require('./demoService');
const { localDateTimeStr } = require('./localTime');

class AppService {
  constructor(dbPath) {
    this.realDbPath = dbPath;
    this.dbPath = dbPath;
    this.demoDbPath = path.join(path.dirname(dbPath), 'phone-shop-demo.db');
    this.isDemo = false;
    this.db = null;
    this.stock = null;
    this.shop = null;
  }

  init() {
    this.db = openDatabase(this.dbPath);
    runMigrations(this.db);
    // إعدادات افتراضية فقط، من غير أي بيانات تجريبية في قاعدة الشغل الحقيقية.
    this.db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('shop_name', 'H store')"
    ).run();
    this.db.prepare(
      "INSERT OR IGNORE INTO settings (key, value) VALUES ('first_screen', 'home')"
    ).run();
    this.stock = new StockService(this.db);
    this.shop = new ShopService(this.db, this.stock);
    return this;
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
      this.stock = null;
      this.shop = null;
    }
  }

  getStatus() {
    const settings = this.shop ? this.shop.getSettings() : {};
    const lastBackup = this.db.prepare(
      "SELECT created_at FROM backup_records WHERE status = 'ok' ORDER BY created_at DESC LIMIT 1"
    ).get();
    const dashboard = this.shop ? this.shop.dashboard() : null;
    return {
      shopName: settings.shop_name || 'H store',
      firstScreen: settings.first_screen || 'home',
      isDemo: this.isDemo,
      schemaVersion: currentSchemaVersion(this.db),
      integrity: integrityCheck(this.db),
      lastBackupAt: lastBackup ? lastBackup.created_at : null,
      backupReminder: dashboard ? dashboard.backupReminder : true,
      dashboard,
    };
  }

  createBackup(destPath) {
    return exportBackup(this.db, destPath, { kind: 'export' });
  }

  /** استرجاع كامل: نقفل الوصلة، نستبدل، ثم نعيد الفتح والترحيلات. */
  restore(candidatePath, preRestoreDir) {
    const wasDemo = this.isDemo;
    this.close();
    try {
      const result = restoreBackup({
        currentDbPath: this.dbPath,
        candidatePath,
        preRestoreDir,
      });
      this.isDemo = wasDemo;
      this.init();
      return result;
    } catch (err) {
      // نعيد فتح البيانات الحالية كما هي حتى لو فشل الاسترجاع.
      if (!this.db) this.init();
      throw err;
    }
  }

  /** فتح قاعدة تجريبية منفصلة تمامًا عن قاعدة الشغل الحقيقية. */
  openDemo() {
    if (this.isDemo) return { isDemo: true, seeded: false };
    this.close();
    this.dbPath = this.demoDbPath;
    this.isDemo = true;
    this.init();
    const seeded = seedDemoData(this.stock, this.shop);
    return { isDemo: true, ...seeded, status: this.getStatus() };
  }

  /** بدء العمل الحقيقي: الرجوع لملف القاعدة الحقيقية، من غير مسح أي بيانات حقيقية. */
  openReal() {
    if (!this.isDemo) return { isDemo: false };
    this.close();
    this.dbPath = this.realDbPath;
    this.isDemo = false;
    this.init();
    return { isDemo: false, status: this.getStatus() };
  }

  /** مسح ملف التجربة فقط. يرفض لو الملف الحالي هو القاعدة الحقيقية. */
  clearDemo() {
    if (path.resolve(this.demoDbPath) === path.resolve(this.realDbPath)) {
      throw new Error('رفض المسح: ملف التجربة هو نفسه ملف الشغل الحقيقي');
    }
    const wasDemo = this.isDemo;
    if (wasDemo) this.close();
    for (const suffix of ['', '-wal', '-shm', '.json']) {
      const file = `${this.demoDbPath}${suffix}`;
      if (fs.existsSync(file)) fs.unlinkSync(file);
    }
    if (wasDemo) {
      this.dbPath = this.realDbPath;
      this.isDemo = false;
      this.init();
    }
    return { cleared: true, isDemo: this.isDemo };
  }
}

function defaultBackupFileName() {
  const stamp = localDateTimeStr().replace(/[: ]/g, '-');
  return `phone-shop-backup-${stamp}.db`;
}

module.exports = { AppService, defaultBackupFileName };
