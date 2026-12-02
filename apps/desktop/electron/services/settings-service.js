const crypto = require('crypto');
const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { logger } = require('../logging/logger');

class SettingsService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
  }

  // --- 1. Store Profile (بيانات المتجر والفاتورة) ---
  getStoreProfile() {
    const db = this.dbConn.getDb();
    const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'store_%'").all();
    const profile = {
      storeName: 'mohamed saed',
      phone: '01000000000',
      address: 'القاهرة، مصر',
      taxNumber: '',
      invoiceFooter: 'شكرًا لتعاملكم مع mohamed saed. يرجى الحفاظ على البدلة وإرجاعها في الموعد المحدد.',
      currency: 'EGP',
      logo: '',
      logoPosition: 'right'
    };

    for (const r of rows) {
      const cleanKey = r.key.replace('store_', '');
      profile[cleanKey] = r.value;
    }
    return profile;
  }

  updateStoreProfile(data) {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const stmt = tDb.prepare(`
        INSERT INTO settings (key, value, description, updated_at)
        VALUES (?, ?, 'بيانات المتجر العامة', datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
      `);

      for (const [k, v] of Object.entries(data)) {
        stmt.run(`store_${k}`, String(v));
      }
      logger.info('Updated store profile successfully');
      return true;
    });
  }

  // --- 2. Printer Preferences (إعدادات الطابعات) ---
  getPrinterSettings() {
    const db = this.dbConn.getDb();
    const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'printer_%'").all();
    const settings = {
      receiptPrinter: 'Default Thermal 80mm',
      invoicePrinter: 'Default A4',
      autoPrintReceipt: true,
      previewBeforePrint: false
    };

    for (const r of rows) {
      const cleanKey = r.key.replace('printer_', '');
      settings[cleanKey] = r.value === 'true' ? true : (r.value === 'false' ? false : r.value);
    }
    return settings;
  }

  updatePrinterSettings(settings) {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const stmt = tDb.prepare(`
        INSERT INTO settings (key, value, description, updated_at)
        VALUES (?, ?, 'إعدادات الطابعة', datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
      `);

      for (const [k, v] of Object.entries(settings)) {
        stmt.run(`printer_${k}`, String(v));
      }
      logger.info('Updated printer settings');
      return true;
    });
  }

  // --- 3. Screen Lock & Security PIN (قفل الشاشة وحماية النظام) ---
  hashPin(pin) {
    return crypto.createHash('sha256').update(String(pin)).digest('hex');
  }

  getSecuritySettings() {
    const db = this.dbConn.getDb();
    const pinRow = db.prepare("SELECT value FROM settings WHERE key = 'security_pin_hash'").get();
    const pagesRow = db.prepare("SELECT value FROM settings WHERE key = 'security_protected_pages'").get();
    let protectedPages = [];
    try {
      if (pagesRow?.value) protectedPages = JSON.parse(pagesRow.value);
    } catch (e) {
      protectedPages = [];
    }
    return {
      hasPin: !!pinRow,
      protectedPages: Array.isArray(protectedPages) ? protectedPages : []
    };
  }

  setProtectedPages(pages) {
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('security_protected_pages', ?, 'قائمة الصفحات المحمية برمز PIN', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `);
    stmt.run(JSON.stringify(Array.isArray(pages) ? pages : []));
    logger.info('Updated protected pages successfully');
    return true;
  }

  setPin(newPin) {
    if (!newPin || String(newPin).length < 4) {
      throw new Error('رمز PIN يجب أن يتكون من 4 أرقام على الأقل.');
    }
    const hash = this.hashPin(newPin);
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('security_pin_hash', ?, 'رمز قفل الشاشة المشفر', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `);
    stmt.run(hash);
    logger.info('Security PIN updated successfully');
    return true;
  }

  verifyPin(inputPin) {
    const db = this.dbConn.getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'security_pin_hash'").get();
    if (!row) {
      // Default initial PIN: 1234
      return String(inputPin) === '1234';
    }
    const inputHash = this.hashPin(inputPin);
    return row.value === inputHash;
  }

  // --- 4. WhatsApp Automation Settings (إعدادات الإرسال التلقائي للتنبيهات) ---
  getWhatsAppSettings() {
    const db = this.dbConn.getDb();
    const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'whatsapp_auto_%'").all();
    const settings = {
      autoSendAlerts: false, // الزر الرئيسي: إرسال تلقائي بدون الحاجة للضغط اليدوي
      autoSendReturns: true,  // تذكير بمواعيد إرجاع البدل (اليوم وغداً)
      autoSendOverdue: true,  // تنبيهات عاجلة للبدل المتأخرة
      autoSendFittings: true, // تذكير بمواعيد البروفات
      autoSendPickups: true   // تذكير بمواعيد استلام البدل (يوم الاستلام)
    };

    for (const r of rows) {
      const cleanKey = r.key.replace('whatsapp_auto_', '');
      settings[cleanKey] = r.value === 'true' ? true : (r.value === 'false' ? false : r.value);
    }
    return settings;
  }

  updateWhatsAppSettings(settings) {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const stmt = tDb.prepare(`
        INSERT INTO settings (key, value, description, updated_at)
        VALUES (?, ?, 'إعدادات الإرسال التلقائي لواتساب', datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
      `);

      for (const [k, v] of Object.entries(settings)) {
        stmt.run(`whatsapp_auto_${k}`, String(v));
      }
      logger.info('Updated WhatsApp automation settings successfully');
      return true;
    });
  }

  // --- 6. Sidebar Navigation Order (ترتيب عناصر القائمة الجانبية) ---
  getNavOrder() {
    const db = this.dbConn.getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'nav_order'").get();
    if (!row || !row.value) return null;
    try {
      const arr = JSON.parse(row.value);
      return Array.isArray(arr) ? arr : null;
    } catch (e) {
      return null;
    }
  }

  setNavOrder(order) {
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('nav_order', ?, 'ترتيب عناصر القائمة الجانبية المخصص', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `);
    stmt.run(JSON.stringify(Array.isArray(order) ? order : []));
    logger.info('Sidebar nav order updated successfully');
    return true;
  }

  getNavInventoryOrder() {
    const db = this.dbConn.getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'nav_inventory_order'").get();
    if (!row || !row.value) return null;
    try {
      const arr = JSON.parse(row.value);
      return Array.isArray(arr) ? arr : null;
    } catch (e) {
      return null;
    }
  }

  setNavInventoryOrder(order) {
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('nav_inventory_order', ?, 'ترتيب أصناف المخزون داخل القائمة الجانبية', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `);
    stmt.run(JSON.stringify(Array.isArray(order) ? order : []));
    logger.info('Inventory nav order updated successfully');
    return true;
  }

  // --- 5. Keyboard Shortcuts (اختصارات لوحة المفاتيح المخصصة) ---
  getKeyboardShortcuts() {
    const db = this.dbConn.getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'keyboard_shortcuts'").get();
    if (!row || !row.value) return null;
    try {
      return JSON.parse(row.value);
    } catch (e) {
      return null;
    }
  }

  updateKeyboardShortcuts(shortcuts) {
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('keyboard_shortcuts', ?, 'تخصيص اختصارات لوحة المفاتيح السريعة', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `);
    stmt.run(JSON.stringify(shortcuts || {}));
    logger.info('Updated keyboard shortcuts settings successfully');
    return true;
  }
}

const settingsService = new SettingsService();
module.exports = { settingsService, SettingsService };

