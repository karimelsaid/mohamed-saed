const { BrowserWindow, app } = require('electron');
const { dbConnection } = require('../database/connection');
const { logger } = require('../logging/logger');
const { toLocalDateTime } = require('../utils/local-time');

class WhatsappDirectService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
    this.waWindow = null;
    this.isQuitting = false;
    this.isSending = false;
    this.sendQueue = [];
    this.isReady = false;
    this.pollInterval = null;
    this.onReadyCallback = null; // callback عند اكتمال الربط
    this.defaultBatchSendDelayMs = 120000; // افتراضي: دقيقتان بين الرسائل في الإرسال الجماعي (قابل للتعديل من إعدادات الإشعارات)
  }

  /**
   * تهيئة النافذة الخلفية لواتساب ويب داخل بيئة Electron
   */
  getOrCreateWindow() {
    if (this.waWindow && !this.waWindow.isDestroyed()) {
      return this.waWindow;
    }

    logger.info('Initializing hidden background WhatsApp Web session...');

    this.waWindow = new BrowserWindow({
      width: 1024,
      height: 800,
      show: false, // يعمل في الخلفية دائماً بدون أي إزعاج للمستخدم
      title: 'ربط واتساب - امسح الباركود بهاتفك (الأجهزة المرتبطة)',
      autoHideMenuBar: true,
      webPreferences: {
        partition: 'persist:whatsapp', // يحفظ تسجيل الدخول بشكل دائم عبر الجلسات
        contextIsolation: false,
        nodeIntegration: false,
        backgroundThrottling: false // يمنع إيقاف الجلسة أو تجميدها عند العمل في الخلفية
      }
    });

    // استخدام User Agent حديث ومتوافق مع متصفح Chrome لسطح المكتب
    this.waWindow.webContents.setUserAgent(
      'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36'
    );

    // منع تجميد أو تقييد موارد العملية في الخلفية لضمان سرعة الإرسال على كافة الأجهزة
    try {
      this.waWindow.webContents.setBackgroundThrottling(false);
    } catch (_) {}

    // عند إغلاق النافذة من قبل المستخدم أثناء الربط، نقوم بإخفائها فقط لتبقى تعمل في الخلفية
    this.waWindow.on('close', (e) => {
      if (!this.isQuitting) {
        e.preventDefault();
        this.waWindow.hide();
        logger.info('WhatsApp window hidden (kept running in background).');
      }
    });

    // تحميل صفحة واتساب ويب
    this.waWindow.loadURL('https://web.whatsapp.com');

    // مراقبة حالة تسجيل الدخول تلقائياً
    this.startLoginWatcher();

    return this.waWindow;
  }

  /**
   * مراقبة تلقائية لمعرفة متى تم مسح الباركود واكتمال الدخول لإخفاء النافذة
   */
  startLoginWatcher() {
    if (this.pollInterval) clearInterval(this.pollInterval);

    this.pollInterval = setInterval(async () => {
      if (!this.waWindow || this.waWindow.isDestroyed()) return;

      try {
        const state = await this.waWindow.webContents.executeJavaScript(`
          (() => {
            const hasChatList = !!document.querySelector('#pane-side, #side, [data-icon=\"chat\"], [data-icon=\"default-user\"], [data-testid=\"chat-list\"], header');
            const hasWid = !!(localStorage.getItem('last-wid') || localStorage.getItem('last-wid-md') || localStorage.getItem('WAToken1'));
            const canvas = document.querySelector('canvas');
            return {
              isLogged: (hasChatList || hasWid) && !canvas
            };
          })()
        `);

        if (state.isLogged) {
          if (!this.isReady) {
            this.isReady = true;
            logger.info('WhatsApp Web paired and ready! Hiding window automatically.');
            // إعادة إرسال تلقائية للرسائل الفاشلة عند استعادة الاتصال
            this._autoRetryFailed().catch(e => logger.warn(`Auto-retry failed logs error: ${e.message}`));
            if (typeof this.onReadyCallback === 'function') {
              try {
                this.onReadyCallback();
              } catch (cbErr) {
                logger.error('Error in onReadyCallback:', cbErr);
              }
            }
          }
          if (this.waWindow.isVisible()) {
            this.waWindow.hide();
          }
        }
      } catch (_) {}
    }, 2000);
  }

  /**
   * فحص حالة الاتصال الحالية لواتساب
   */
  async getStatus() {
    if (!this.waWindow || this.waWindow.isDestroyed()) {
      return { isReady: false, status: 'NOT_INITIALIZED' };
    }
    const win = this.waWindow;

    try {
      const execPromise = win.webContents.executeJavaScript(`
        (() => {
          const hasChatList = !!document.querySelector('#pane-side, #side, [data-icon=\"chat\"], [data-icon=\"default-user\"], [data-testid=\"chat-list\"], header');
          const canvas = document.querySelector('canvas');
          const hasWid = !!(localStorage.getItem('last-wid') || localStorage.getItem('last-wid-md') || localStorage.getItem('WAToken1'));

          // الجلسة متصلة إذا وُجدت قائمة المحادثات أو معرّف الحساب المخزن محلياً ولا يوجد باركود
          const isReady = (hasChatList || hasWid) && !canvas;

          let qrData = null;
          try {
            if (canvas) qrData = canvas.toDataURL();
          } catch (_) {}

          return {
            isReady: isReady || hasChatList,
            hasQr: !!canvas,
            qrData,
            hasWid,
            title: document.title
          };
        })()
      `);

      const timeoutPromise = new Promise(resolve => setTimeout(() => resolve({ isReady: !!this.isReady, isConnecting: true }), 800));
      const state = await Promise.race([execPromise, timeoutPromise]);

      if (state && state.isReady) {
        this.isReady = true;
      }

      return {
        isReady: this.isReady || !!state?.isReady,
        hasQr: !!state?.hasQr,
        qrData: state?.qrData,
        hasWid: state?.hasWid,
        isVisible: !win.isDestroyed() && win.isVisible()
      };
    } catch (e) {
      return { isReady: this.isReady, error: e.message };
    }
  }

  /**
   * إظهار نافذة مسح الباركود للمستخدم
   */
  openPairingWindow() {
    const win = this.getOrCreateWindow();
    if (win && !win.isDestroyed()) {
      // إظهار النافذة فوراً قبل أي تحميل — يمنع الإحساس بالتعليق
      try {
        if (!win.isVisible()) win.show();
        win.focus();
        if (!win.isMaximized()) win.maximize();
      } catch (_) {}

      // إعادة التحميل فقط لو النافذة مش على صفحة واتساب ويب بالفعل
      const currentUrl = (win.webContents.getURL && win.webContents.getURL()) || '';
      if (!currentUrl.includes('web.whatsapp.com')) {
        win.loadURL('https://web.whatsapp.com').catch(err => {
          logger.warn(`WhatsApp pairing loadURL failed: ${err.message}`);
        });
      }
      logger.info('WhatsApp pairing window opened for QR code scanning.');
      return { success: true };
    }
    return { success: false, error: 'تعذر فتح نافذة واتساب.' };
  }

  /**
   * إخفاء نافذة الواتساب
   */
  hideWindow() {
    if (this.waWindow && !this.waWindow.isDestroyed()) {
      this.waWindow.hide();
    }
    return { success: true };
  }

  /**
   * تسجيل الخروج وقطع الربط لمسح باركود جديد
   */
  async disconnect() {
    const win = this.getOrCreateWindow();
    try {
      await win.webContents.session.clearStorageData();
      await win.loadURL('https://web.whatsapp.com');
      this.isReady = false;
      logger.info('WhatsApp session disconnected and storage cleared.');
      return { success: true };
    } catch (e) {
      return { success: false, error: e.message };
    }
  }

  /**
   * تطبيع رقم الهاتف وتحويله للصيغة الدولية الصحيحة بدون أخطاء
   */
  normalizePhone(phone) {
    if (!phone) return null;
    let clean = String(phone).replace(/\D/g, '');
    if (!clean) return null;

    // إزالة أصفار البداية الدولية (مثل 0020... -> 20...)
    while (clean.startsWith('00')) {
      clean = clean.slice(2);
    }

    // معالجة الأرقام المصرية بمختلف أنماط الإدخال:
    // حالة الخطأ الشائع: كتابة كود مصر متبوعاً بصفر البداية 2001xxxxxxxxx (13 رقم)
    if (clean.startsWith('2001') && clean.length === 13) {
      clean = `20${clean.slice(3)}`;
    }
    // الرقم المحلي المعتاد 01xxxxxxxxx (11 رقم)
    else if (clean.startsWith('01') && clean.length === 11) {
      clean = `20${clean.slice(1)}`;
    }
    // الرقم بدون صفر البداية 1xxxxxxxxx (10 أرقام)
    else if (clean.startsWith('1') && clean.length === 10) {
      clean = `20${clean}`;
    }

    return clean;
  }

  /**
   * إرسال رسالة واتساب صامتة ومباشرة في الخلفية تدعم جميع الأجهزة ولغات واتساب
   */
  async sendMessage({ phone, message, customerId = null, bookingId = null, templateKey = null }) {
    if (!phone) throw new Error('رقم الهاتف مطلوب.');
    if (!message || !message.trim()) throw new Error('نص الرسالة مطلوب.');

    const cleanPhone = this.normalizePhone(phone);
    if (!cleanPhone || cleanPhone.length < 9) {
      throw new Error(`رقم الهاتف غير صالح: ${phone}`);
    }

    const win = this.getOrCreateWindow();

    // التحقق من حالة الجاهزية وتسجيل الدخول
    const status = await this.getStatus();
    if (!status.isReady) {
      const notReadyErr = new Error('واتساب غير متصل على هذا الجهاز. يرجى مسح باركود الربط أولاً من زر (ربط واتساب) بالأعلى.');
      this._logSendAttempt({ phone: cleanPhone, message, customerId, bookingId, templateKey, sentStatus: 'FAILED', errorMessage: notReadyErr.message });
      throw notReadyErr;
    }

    // منع التكرار: منع إرسال نفس الرسالة لنفس الرقم خلال 5 ثوانٍ
    const dedupKey = `${cleanPhone}:${message.trim()}`;
    const now = Date.now();
    if (!this._lastSentMap) this._lastSentMap = new Map();
    if (this._lastSentMap.has(dedupKey)) {
      const lastTime = this._lastSentMap.get(dedupKey);
      if (now - lastTime < 5000) {
        logger.warn(`Suppressed duplicate WhatsApp message to +${cleanPhone} (sent ${now - lastTime}ms ago)`);
        return {
          success: true,
          phone: cleanPhone,
          suppressedDuplicate: true,
          timestamp: toLocalDateTime()
        };
      }
    }
    this._lastSentMap.set(dedupKey, now);
    if (this._lastSentMap.size > 200) {
      for (const [k, t] of this._lastSentMap.entries()) {
        if (now - t > 30000) this._lastSentMap.delete(k);
      }
    }

    logger.info(`Starting direct background WhatsApp message to +${cleanPhone}...`);

    // منع التداخل إذا كان هناك إرسال متزامن عبر طابور تسلسلي
    if (this.isSending) {
      return new Promise((resolve, reject) => {
        this.sendQueue.push({ phone, message, customerId, bookingId, templateKey, resolve, reject });
      });
    }

    this.isSending = true;

    try {
      const sendUrl = `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(message)}`;

      // الانتقال الذكي داخل تطبيق SPA لتسريع فتح المحادثة دون إعادة تحميل كاملة للجلسة
      const currentUrl = (win.webContents.getURL && win.webContents.getURL()) || '';
      if (currentUrl.includes('web.whatsapp.com')) {
        await win.webContents.executeJavaScript(`
          (() => {
            window.location.href = ${JSON.stringify(sendUrl)};
          })()
        `);
      } else {
        await win.loadURL(sendUrl);
      }

      // سكريبت شامل للإرسال التلقائي في الخلفية متوافق مع كافة واجهات وتحديثات واتساب ويب
      const sendScript = `
        (async () => {
          function findSendButton() {
            // محددات أزرار الإرسال في واتساب ويب (العربية، الإنجليزية، والأيقونات الحديثة)
            const selectors = [
              'button[data-testid="compose-btn-send"]',
              'button[data-testid="send"]',
              'button[aria-label="Send"]',
              'button[aria-label="إرسال"]',
              'button[aria-label*="Send"]',
              'button[aria-label*="إرسال"]',
              'span[data-icon="send"]',
              'span[data-icon="wds-ic-send-filled"]',
              'span[data-icon="send-light"]'
            ];

            for (const sel of selectors) {
              const el = document.querySelector(sel);
              if (el) {
                const btn = el.tagName === 'BUTTON' ? el : el.closest('button');
                if (btn && !btn.disabled) return btn;
              }
            }

            // فحص أي زر داخل الفوتر يحمل أيقونة إرسال
            const footerBtns = document.querySelectorAll('footer button, [data-testid="conversation-footer"] button');
            for (const btn of footerBtns) {
              const hasSendIcon = btn.querySelector('svg, span[data-icon*="send"]');
              const aria = (btn.getAttribute('aria-label') || '').toLowerCase();
              if ((hasSendIcon || aria.includes('send') || aria.includes('إرسال')) && !btn.disabled) {
                return btn;
              }
            }

            return null;
          }

          function findComposeBox() {
            return document.querySelector(
              'footer div[contenteditable="true"], ' +
              'div[contenteditable="true"][role="textbox"], ' +
              'div[contenteditable="true"][data-tab], ' +
              '[data-testid="conversation-compose-box-input"], ' +
              '#main footer div[contenteditable="true"]'
            );
          }

          // حلقة فحص متكيفة حتى 60 محاولة بفارق 750 مللي ثانية (إجمالي 45 ثانية لتغطية بطء شبكات الأجهزة المختلفة)
          for (let attempt = 0; attempt < 60; attempt++) {
            await new Promise(r => setTimeout(r, 750));

            // 1. فحص انقطاع الجلسة أو طلب مسح الباركود من جديد
            const canvas = document.querySelector('canvas');
            const qrBox = document.querySelector('[data-testid="qrcode"]');
            if (canvas || qrBox) {
              return {
                success: false,
                error: 'انقطع اتصال واتساب (تم تسجيل الخروج). يرجى الضغط على زر ربط واتساب لمسح الباركود بهاتفك مجدداً.'
              };
            }

            // 2. فحص ظهور نافذة تفيد بأن الرقم غير مسجل في واتساب
            const popup = document.querySelector('div[data-animate-modal-popup="true"], div[role="dialog"], [data-testid="popup-contents"]');
            if (popup) {
              const text = (popup.innerText || popup.textContent || '').toLowerCase();
              if (text.includes('invalid') || text.includes('غير صحيح') || text.includes('غير صالح') || text.includes('phone number shared via url is invalid')) {
                const okBtn = popup.querySelector('button');
                if (okBtn) okBtn.click();
                return {
                  success: false,
                  error: 'رقم الهاتف (+${cleanPhone}) غير مسجل في تطبيق واتساب أو غير صحيح.'
                };
              }
            }

            // 3. فحص وتفعيل زر الإرسال (ضغطة واحدة مؤكدة فقط لمنع التكرار)
            const sendBtn = findSendButton();
            if (sendBtn) {
              try {
                sendBtn.focus();
                sendBtn.click();
              } catch (_) {
                sendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, view: window }));
              }

              // الانتظار لتسجيل الإرسال في واتساب ويب
              await new Promise(r => setTimeout(r, 1500));
              return { success: true, needsInputEvent: false };
            }

            // 4. فحص مربع الكتابة وتجهيز المؤشر لإرسال ضغطة Enter
            const composeBox = findComposeBox();
            if (composeBox && composeBox.innerText && composeBox.innerText.trim().length > 0) {
              try {
                composeBox.focus();
              } catch (_) {}
              return { success: true, needsInputEvent: true };
            }
          }

          return {
            success: false,
            error: 'انتهت مهلة انتظار الإرسال (45 ثانية). تأكد من استقرار الإنترنت ومسح باركود الربط بهاتفك.'
          };
        })()
      `;

      let result = await win.webContents.executeJavaScript(sendScript);

      if (result && result.needsInputEvent) {
        // إرسال ضغطة مفتاح Enter حقيقية على مستوى Chromium / OS عبر Electron
        try {
          win.webContents.focus();
          win.webContents.sendInputEvent({ type: 'keyDown', keyCode: 'Return' });
          win.webContents.sendInputEvent({ type: 'char', keyCode: '\r' });
          win.webContents.sendInputEvent({ type: 'keyUp', keyCode: 'Return' });
          await new Promise(r => setTimeout(r, 1000));
        } catch (inputErr) {
          logger.warn(`Could not send OS Return input event: ${inputErr.message}`);
        }
      }

      if (!result || !result.success) {
        throw new Error((result && result.error) || 'تعذر إرسال الرسالة.');
      }

      logger.info(`WhatsApp message successfully sent to +${cleanPhone}!`);

      // تسجيل العملية في سجل رسائل الواتساب + مركز الإشعارات
      this._logSendAttempt({ phone: cleanPhone, message, customerId, bookingId, templateKey, sentStatus: 'SENT' });

      return {
        success: true,
        phone: cleanPhone,
        timestamp: toLocalDateTime()
      };
    } catch (sendErr) {
      this._logSendAttempt({ phone: cleanPhone, message, customerId, bookingId, templateKey, sentStatus: 'FAILED', errorMessage: sendErr.message });
      throw sendErr;
    } finally {
      this.isSending = false;
      // معالجة الرسالة التالية في الطابور إن وجدت
      if (this.sendQueue.length > 0) {
        const next = this.sendQueue.shift();
        this.sendMessage(next).then(next.resolve).catch(next.reject);
      }
    }
  }

  /**
   * تسجيل محاولة إرسال واتساب في notification_logs + إشعار في مركز الإشعارات
   */
  _logSendAttempt({ phone, message, customerId = null, bookingId = null, templateKey = null, sentStatus = 'SENT', errorMessage = null }) {
    try {
      const db = this.dbConn.getDb();
      const safeMsg = String(message || '').slice(0, 2000);
      // دمج المحاولات المتكررة لنفس الرسالة (نفس الهاتف + نفس النص) في سجل واحد محدث —
      // يمنع تراكم سجلات الفشل المتطابقة من التنبيهات التلقائية الدورية
      const existing = db.prepare(`
        SELECT id FROM notification_logs
        WHERE channel = 'WHATSAPP' AND phone = ? AND message_template = ?
        ORDER BY id DESC LIMIT 1
      `).get(phone, safeMsg);
      if (existing) {
        db.prepare(`
          UPDATE notification_logs
          SET sent_status = ?, error_message = ?, booking_id = COALESCE(?, booking_id), template_key = COALESCE(?, template_key), created_at = datetime('now', 'localtime')
          WHERE id = ?
        `).run(sentStatus, errorMessage || null, bookingId || null, templateKey || null, existing.id);
      } else {
        db.prepare(`
          INSERT INTO notification_logs (customer_id, channel, phone, message_template, sent_status, error_message, booking_id, template_key, created_at)
          VALUES (?, 'WHATSAPP', ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(customerId || null, phone, safeMsg, sentStatus, errorMessage || null, bookingId || null, templateKey || null);
      }
      // ملاحظة: سجل الواتساب يُعرض في قائمة الواتساب المخصصة فقط — لا إشعارات في مركز الإشعارات
    } catch (logErr) {
      logger.warn(`Could not log WhatsApp send attempt: ${logErr.message}`);
    }
  }

  /**
   * سجل رسائل الواتساب (مرسلة / فاشلة / روابط مولدة) لعرضها في قائمة الواتساب
   */
  getLogs({ limit = 100 } = {}) {
    return this.dbConn.all(`
      SELECT nl.id, nl.customer_id, nl.phone, nl.message_template, nl.sent_status, nl.error_message, nl.created_at, nl.booking_id, nl.template_key,
             c.name AS customer_name, c.phone AS customer_phone_db
      FROM notification_logs nl
      LEFT JOIN customers c ON nl.customer_id = c.id
      WHERE nl.channel = 'WHATSAPP' AND COALESCE(nl.is_hidden, 0) = 0
      ORDER BY nl.created_at DESC, nl.id DESC
      LIMIT ?
    `, [Math.min(Number(limit) || 100, 500)]);
  }

  deleteLog(logId) {
    if (!logId) throw new Error('معرف السجل مطلوب.');
    // حذف نهائي من الواجهة: إخفاء السجل نهائياً — لا يُحذف من القاعدة حتى لا تعود المحاولات الجديدة لإظهاره
    this.dbConn.run(`UPDATE notification_logs SET is_hidden = 1 WHERE id = ? AND channel = 'WHATSAPP'`, [logId]);
    return { success: true, logId };
  }

  clearLogs() {
    this.dbConn.run(`UPDATE notification_logs SET is_hidden = 1 WHERE channel = 'WHATSAPP' AND COALESCE(is_hidden, 0) = 0`);
    return { success: true };
  }

  /**
   * إعادة إرسال رسالة فاشلة من السجل
   */
  async resendLog(logId) {
    const log = this.dbConn.get(`
      SELECT id, customer_id, phone, message_template, sent_status, booking_id, template_key
      FROM notification_logs WHERE id = ? AND channel = 'WHATSAPP'
    `, [logId]);
    if (!log) throw new Error('سجل الرسالة غير موجود.');
    if (!log.message_template) throw new Error('نص الرسالة غير محفوظ في السجل — لا يمكن إعادة الإرسال.');
    // تجاوز قفل منع التكرار (5 ثوانٍ) حتى لا تُحظر إعادة الإرسال المباشرة بعد فشل
    try {
      const clean = this.normalizePhone(log.phone);
      if (this._lastSentMap) this._lastSentMap.delete(`${clean}:${String(log.message_template).trim()}`);
    } catch (_) {}
    return this.sendMessage({
      phone: log.phone,
      message: log.message_template,
      customerId: log.customer_id,
      bookingId: log.booking_id || null,
      templateKey: log.template_key || null
    });
  }

  /**
   * الفاصل الزمني بين الرسائل في الإرسال الجماعي — يُقرأ من الإعدادات (whatsapp_batch_delay_seconds)
   */
  _getBatchDelayMs() {
    try {
      const row = this.dbConn.get("SELECT value FROM settings WHERE key = 'whatsapp_batch_delay_seconds'");
      const secs = parseInt(row?.value, 10);
      if (Number.isFinite(secs) && secs >= 1) return Math.min(secs, 3600) * 1000;
    } catch (e) { /* ignore */ }
    return this.defaultBatchSendDelayMs;
  }

  /**
   * إعادة إرسال كل الرسائل الفاشلة خلال آخر 24 ساعة (يدوي أو تلقائي عند عودة الاتصال)
   */
  async retryFailedLogs() {
    const delayMs = this._getBatchDelayMs();
    const logs = this.dbConn.all(`
      SELECT id, customer_id, phone, message_template
      FROM notification_logs
      WHERE channel = 'WHATSAPP' AND sent_status = 'FAILED'
        AND created_at >= datetime('now', 'localtime', '-1 day')
      ORDER BY id ASC
      LIMIT 20
    `);
    let retried = 0, succeeded = 0;
    const errors = [];
    for (const log of logs) {
      if (!log.message_template) continue;
      retried++;
      try {
        await this.sendMessage({ phone: log.phone, message: log.message_template, customerId: log.customer_id });
        succeeded++;
        await new Promise(r => setTimeout(r, delayMs));
      } catch (e) {
        errors.push({ id: log.id, phone: log.phone, error: e.message });
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
    return { success: true, retried, succeeded, failed: errors.length, errors };
  }

  /**
   * إعادة إرسال تلقائية عند انتقال الجلسة لجاهزة — بحد أقصى 10 رسائل فاشلة حديثة
   */
  async _autoRetryFailed() {
    const logs = this.dbConn.all(`
      SELECT id, customer_id, phone, message_template
      FROM notification_logs
      WHERE channel = 'WHATSAPP' AND sent_status = 'FAILED'
        AND created_at >= datetime('now', 'localtime', '-1 day')
      ORDER BY id ASC
      LIMIT 10
    `);
    if (logs.length === 0) return;
    const delayMs = this._getBatchDelayMs();
    logger.info(`Auto-retrying ${logs.length} failed WhatsApp message(s) after reconnect...`);
    for (const log of logs) {
      if (!log.message_template) continue;
      try {
        await this.sendMessage({ phone: log.phone, message: log.message_template, customerId: log.customer_id });
        await new Promise(r => setTimeout(r, delayMs));
      } catch (e) {
        logger.warn(`Auto-retry failed for log #${log.id} (${log.phone}): ${e.message}`);
        await new Promise(r => setTimeout(r, delayMs));
      }
    }
  }

  /**
   * تنظيف الموارد عند إغلاق التطبيق
   */
  cleanup() {
    this.isQuitting = true;
    if (this.pollInterval) clearInterval(this.pollInterval);
    if (this.waWindow && !this.waWindow.isDestroyed()) {
      this.waWindow.destroy();
      this.waWindow = null;
    }
  }
}

const whatsappDirectService = new WhatsappDirectService();

module.exports = {
  WhatsappDirectService,
  whatsappDirectService
};

