const crypto = require('crypto');
const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { logger } = require('../logging/logger');

class SettingsService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
    this._masterCodeOtp = null; // { otpHash, newCodeHash, expiresAt, attempts }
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
      receiptPrinter: '',
      invoicePrinter: '',
      autoPrintReceipt: true,
      previewBeforePrint: false,
      copies: 1,
      copyDelaySeconds: 0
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

  // --- 5. Master Security Code (الرقم السري الرئيسي — يتغير عبر OTP واتساب للتاجر) ---
  _hashMasterCode(code) {
    return crypto.createHash('sha256').update(`master:${String(code).trim()}`).digest('hex');
  }

  getMasterCodeHash() {
    const db = this.dbConn.getDb();
    const row = db.prepare("SELECT value FROM settings WHERE key = 'master_security_code_hash'").get();
    return row?.value || this._hashMasterCode('8888');
  }

  verifyMasterCode(code) {
    if (!code) return false;
    return this._hashMasterCode(code) === this.getMasterCodeHash();
  }

  _saveMasterCodeHash(hash) {
    const db = this.dbConn.getDb();
    db.prepare(`
      INSERT INTO settings (key, value, description, updated_at)
      VALUES ('master_security_code_hash', ?, 'الرقم السري الرئيسي المشفر', datetime('now', 'localtime'))
      ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now', 'localtime')
    `).run(hash);
  }

  /**
   * طلب تغيير الرقم السري: يولّد OTP ويرجعه مع رقم التاجر لإرساله عبر واتساب
   */
  requestMasterCodeChange(newCode) {
    const code = String(newCode || '').trim();
    if (!/^\d{4,8}$/.test(code)) {
      throw new Error('الرقم السري الجديد يجب أن يكون من 4 إلى 8 أرقام.');
    }
    const phone = String(this.getStoreProfile().phone || '').trim();
    if (!phone) {
      throw new Error('رقم هاتف التاجر غير مسجل في بيانات المتجر — أضفه من إعدادات المتجر أولاً.');
    }
    const otp = crypto.randomInt(100000, 1000000).toString();
    this._masterCodeOtp = {
      otpHash: this._hashMasterCode(`otp:${otp}`),
      newCodeHash: this._hashMasterCode(code),
      expiresAt: Date.now() + 5 * 60 * 1000,
      attempts: 0
    };
    return { otp, phone };
  }

  /**
   * تأكيد تغيير الرقم السري بكود الـ OTP المرسل على واتساب
   */
  confirmMasterCodeChange(otp) {
    const rec = this._masterCodeOtp;
    if (!rec) throw new Error('لا يوجد طلب تغيير رقم سري معلّق — اطلب كود تحقق جديد.');
    if (Date.now() > rec.expiresAt) {
      this._masterCodeOtp = null;
      throw new Error('انتهت صلاحية كود التحقق (5 دقائق) — اطلب كوداً جديداً.');
    }
    if (rec.attempts >= 5) {
      this._masterCodeOtp = null;
      throw new Error('محاولات خاطئة كثيرة — اطلب كود تحقق جديد.');
    }
    rec.attempts++;
    if (this._hashMasterCode(`otp:${String(otp || '').trim()}`) !== rec.otpHash) {
      throw new Error('كود التحقق غير صحيح.');
    }
    this._saveMasterCodeHash(rec.newCodeHash);
    this._masterCodeOtp = null;
    logger.info('Master security code changed successfully via WhatsApp OTP');
    return { success: true };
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
      autoSendPickups: true,  // تذكير بمواعيد استلام البدل (يوم الاستلام)
      autoSendPreparation: true, // تنبيه تأخير تجهيز البدلة عن موعد الاستلام
      reminderDaysBefore: 1,  // إرسال تذكير الإرجاع قبل الموعد بعدد الأيام المحدد
      overdueRepeatHours: 24, // إعادة تنبيه المتأخرات كل عدد الساعات المحدد
      sendWindowStart: 0,     // بداية نافذة الإرسال التلقائي (ساعة 0-23)
      sendWindowEnd: 23,      // نهاية نافذة الإرسال التلقائي (ساعة 0-23)
      waTplSchedule: null,    // JSON: { TPL_KEY: { enabled, day:'DAILY'|0-6, hour:0-23 } } — موعد إرسال كل قالب
      batchDelaySeconds: 120  // الفاصل الزمني بين الرسائل في الإرسال الجماعي (بالثواني)
    };

    const delayRow = db.prepare("SELECT value FROM settings WHERE key = 'whatsapp_batch_delay_seconds'").get();
    if (delayRow && delayRow.value !== null && delayRow.value !== undefined && delayRow.value !== '') {
      const d = parseInt(delayRow.value, 10);
      if (Number.isFinite(d) && d >= 1) settings.batchDelaySeconds = d;
    }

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
        const key = k === 'batchDelaySeconds' ? 'whatsapp_batch_delay_seconds' : `whatsapp_auto_${k}`;
        stmt.run(key, String(v));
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

