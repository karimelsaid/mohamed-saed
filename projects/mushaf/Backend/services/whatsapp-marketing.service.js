const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const Order = require('../models/Order.model');
const User = require('../models/User.model');

const AUTH_DIR = path.join(__dirname, '..', 'whatsapp-auth');
const CAMPAIGN_FILE = path.join(__dirname, '..', 'logs', 'whatsapp-campaign-job.json');

class WhatsAppMarketingService {
  constructor() {
    this.sock = null;
    this.status = 'disconnected'; // 'disconnected' | 'connecting' | 'qr_ready' | 'connected'
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    this.campaign = this.loadCampaignFromDisk();
    this._isLoopActive = false;
    this._shouldPause = false;
    this._shouldStop = false;
    this._autoResumeOnConnect = false;
    this._baileysPromise = null;

    // Auto-restore session if auth credentials already exist
    if (fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
      this.connect().catch(err => {
        console.warn('⚠️ [WhatsApp Marketing] Auto-restore failed:', err.message);
      });
    }
  }

  async _getBaileys() {
    if (!this._baileysPromise) {
      this._baileysPromise = import('@whiskeysockets/baileys');
    }
    return this._baileysPromise;
  }

  loadCampaignFromDisk() {
    try {
      if (!fs.existsSync(CAMPAIGN_FILE)) return null;
      const raw = fs.readFileSync(CAMPAIGN_FILE, 'utf8');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.status === 'running') {
        parsed.status = 'paused';
      }
      if (parsed) {
        parsed.waitingSeconds = 0;
      }
      return parsed;
    } catch (err) {
      console.warn('⚠️ [WhatsApp Marketing] Failed to load campaign file:', err.message);
      return null;
    }
  }

  persistCampaign() {
    try {
      if (!this.campaign) return;
      const dir = path.dirname(CAMPAIGN_FILE);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(CAMPAIGN_FILE, JSON.stringify(this.campaign), 'utf8');
    } catch (err) {
      console.warn('⚠️ [WhatsApp Marketing] Failed to persist campaign:', err.message);
    }
  }

  getStatus() {
    return {
      status: this.status,
      qrDataUrl: this.qrDataUrl,
      connectedUser: this.connectedUser,
      lastError: this.lastError
    };
  }

  async connect() {
    if (this.status === 'connected' && this.sock) {
      return this.getStatus();
    }
    if (this.status === 'connecting' && this.sock) {
      return this.getStatus();
    }

    try {
      this.lastError = null;
      this.status = 'connecting';
      this.qrDataUrl = null;

      if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
      }

      const baileys = await this._getBaileys();
      const makeWASocket = baileys.default || baileys.makeWASocket;
      const { useMultiFileAuthState, DisconnectReason, fetchLatestBaileysVersion, fetchLatestWaWebVersion } = baileys;

      const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
      let version;
      try {
        const latestWeb = await fetchLatestWaWebVersion({});
        if (latestWeb?.isLatest && Array.isArray(latestWeb.version)) {
          version = latestWeb.version;
        }
      } catch (_) {}
      if (!version) {
        try {
          const latest = await fetchLatestBaileysVersion();
          version = latest.version;
        } catch (_) {
          version = undefined;
        }
      }

      const noopLogger = {
        level: 'silent',
        trace: () => {},
        debug: () => {},
        info: () => {},
        warn: () => {},
        error: () => {},
        fatal: () => {},
        child: () => noopLogger
      };

      const sock = makeWASocket({
        ...(version ? { version } : {}),
        auth: state,
        printQRInTerminal: false,
        logger: noopLogger,
        browser: ['Karamawy Admin', 'Chrome', '120.0.0'],
        syncFullHistory: false
      });

      this.sock = sock;

      sock.ev.on('creds.update', saveCreds);

      sock.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;

        if (qr) {
          try {
            this.qrDataUrl = await QRCode.toDataURL(qr, { width: 280, margin: 2 });
            this.status = 'qr_ready';
          } catch (qrErr) {
            console.error('❌ [WhatsApp Marketing] QR generation error:', qrErr.message);
          }
        }

        if (connection === 'open') {
          this.status = 'connected';
          this.qrDataUrl = null;
          this.lastError = null;
          const rawId = sock.user?.id || '';
          const phone = rawId.split(':')[0].split('@')[0];
          this.connectedUser = {
            id: rawId,
            phone,
            name: sock.user?.name || phone || 'حساب واتساب'
          };
          console.log('✅ [WhatsApp Marketing] Connected as:', this.connectedUser.phone);
          if (
            this._autoResumeOnConnect &&
            this.campaign &&
            this.campaign.status === 'paused' &&
            this.campaign.processed < this.campaign.total &&
            !this._shouldPause &&
            !this._shouldStop
          ) {
            this._autoResumeOnConnect = false;
            console.log('🔄 [WhatsApp Marketing] Auto-resuming paused campaign after reconnect...');
            this.campaign.status = 'running';
            this.persistCampaign();
            this._runCampaignLoop();
          }
        }

        if (connection === 'close') {
          const statusCode = lastDisconnect?.error?.output?.statusCode;
          const isLoggedOut = statusCode === DisconnectReason.loggedOut;
          this.sock = null;
          this.qrDataUrl = null;

          if (isLoggedOut) {
            this.status = 'disconnected';
            this.connectedUser = null;
            this.lastError = 'تم تسجيل الخروج من واتساب. يرجى مسح رمز QR مرة أخرى.';
            try {
              fs.rmSync(AUTH_DIR, { recursive: true, force: true });
            } catch (_) {}
          } else {
            this.status = 'disconnected';
            this.connectedUser = null;
            this.lastError = lastDisconnect?.error?.message || 'انقطع الاتصال بواتساب';
            // Auto-reconnect after short delay if credentials still exist
            if (fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
              setTimeout(() => {
                if (this.status === 'disconnected') {
                  this.connect().catch(() => {});
                }
              }, 3000);
            }
          }
        }
      });

      return this.getStatus();
    } catch (error) {
      this.status = 'disconnected';
      this.lastError = error.message || 'فشل تهيئة اتصال واتساب';
      throw error;
    }
  }

  async logout() {
    this._shouldStop = true;
    try {
      if (this.sock) {
        await this.sock.logout().catch(() => {});
        this.sock.end?.();
      }
    } catch (_) {}
    this.sock = null;
    this.status = 'disconnected';
    this.qrDataUrl = null;
    this.connectedUser = null;
    this.lastError = null;
    try {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    } catch (_) {}
    return this.getStatus();
  }

  normalizePhoneToJid(rawPhone, defaultCountryCode = '20') {
    if (!rawPhone) return null;
    let digits = String(rawPhone).replace(/[^\d]/g, '');
    if (!digits) return null;

    if (digits.startsWith('00')) {
      digits = digits.slice(2);
    }

    // Egyptian local format: 01XXXXXXXXX (11 digits) -> 201XXXXXXXXX
    if (digits.startsWith('0') && digits.length === 11 && defaultCountryCode === '20') {
      digits = '20' + digits.slice(1);
    } else if (digits.startsWith('0') && digits.length >= 9) {
      digits = String(defaultCountryCode) + digits.slice(1);
    } else if (digits.length === 10 && digits.startsWith('1') && defaultCountryCode === '20') {
      digits = '20' + digits;
    }

    if (digits.length < 10 || digits.length > 15) return null;
    return {
      phone: digits,
      jid: `${digits}@s.whatsapp.net`
    };
  }

  async getCustomers({ source = 'all', search = '' } = {}) {
    const customerMap = new Map();

    const addEntry = (name, rawPhone, email, entrySource) => {
      const normalized = this.normalizePhoneToJid(rawPhone);
      if (!normalized) return;
      if (!customerMap.has(normalized.phone)) {
        customerMap.set(normalized.phone, {
          name: (name || 'عميلنا العزيز').trim(),
          phone: normalized.phone,
          rawPhone: String(rawPhone).trim(),
          email: email || '',
          source: entrySource
        });
      }
    };

    if (source === 'all' || source === 'orders') {
      const orders = await Order.find({
        phone: { $exists: true, $nin: [null, ''] },
        source: { $ne: 'amazon' }
      })
        .select('customerName phone email orderDate')
        .sort({ orderDate: -1 })
        .limit(5000)
        .lean();

      for (const o of orders) {
        addEntry(o.customerName, o.phone, o.email, 'orders');
      }
    }

    if (source === 'all' || source === 'users') {
      const users = await User.find({
        role: 'user',
        phone: { $exists: true, $nin: [null, ''] }
      })
        .select('name username phone email')
        .sort({ createdAt: -1 })
        .limit(5000)
        .lean();

      for (const u of users) {
        addEntry(u.name || u.username, u.phone, u.email, 'users');
      }
    }

    let list = Array.from(customerMap.values());

    if (search && search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter(c =>
        c.name.toLowerCase().includes(q) ||
        c.phone.includes(q) ||
        c.rawPhone.includes(q) ||
        c.email.toLowerCase().includes(q)
      );
    }

    return list;
  }

  async sendMessageToPhone(rawPhone, text, defaultCountryCode = '20') {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('حساب الواتساب غير متصل. يرجى ربط الحساب أولاً.');
    }
    const normalized = this.normalizePhoneToJid(rawPhone, defaultCountryCode);
    if (!normalized) {
      throw new Error(`رقم الهاتف غير صالح: ${rawPhone}`);
    }

    // Optionally verify number is registered on WhatsApp; skip if usync query fails (e.g. bad-request)
    let targetJid = normalized.jid;
    try {
      const checkRes = await this.sock.onWhatsApp(normalized.phone);
      const exists = Array.isArray(checkRes) ? checkRes[0] : null;
      if (exists && exists.exists === false) {
        throw new Error(`الرقم ${normalized.phone} غير مسجل على واتساب`);
      }
      if (exists?.jid) {
        targetJid = exists.jid;
      }
    } catch (checkErr) {
      if (checkErr.message && checkErr.message.includes('غير مسجل على واتساب')) {
        throw checkErr;
      }
      console.warn(`⚠️ [WhatsApp Marketing] onWhatsApp check skipped for ${normalized.phone}:`, checkErr.message);
    }

    try {
      await this.sock.sendMessage(targetJid, { text });
      return { success: true, phone: normalized.phone };
    } catch (err) {
      console.error(`❌ [WhatsApp Marketing] sendMessage failed for ${targetJid}:`, err?.output || err?.data || err);
      throw new Error(err.message || 'فشل إرسال الرسالة');
    }
  }

  getCampaignStatus() {
    if (!this.campaign) return null;
    const { recipients, ...publicFields } = this.campaign;
    return {
      ...publicFields,
      recentLogs: (this.campaign.logs || []).slice(-25).reverse()
    };
  }

  startCampaign({ recipients, messageTemplate, minDelaySeconds = 10, maxDelaySeconds = 20 }) {
    if (this.status !== 'connected' || !this.sock) {
      throw new Error('يجب ربط وتوصيل حساب الواتساب أولاً قبل بدء الحملة.');
    }
    if (!Array.isArray(recipients) || recipients.length === 0) {
      throw new Error('يجب اختيار عميل واحد على الأقل.');
    }
    if (!messageTemplate || !messageTemplate.trim()) {
      throw new Error('يجب كتابة نص الرسالة التسويقية.');
    }

    const minSec = Math.max(2, Number(minDelaySeconds) || 10);
    const maxSec = Math.max(minSec, Number(maxDelaySeconds) || minSec);

    this._shouldPause = false;
    this._shouldStop = false;

    this.campaign = {
      campaignId: `wa_camp_${Date.now()}`,
      status: 'running',
      total: recipients.length,
      processed: 0,
      succeeded: 0,
      failed: 0,
      minDelaySeconds: minSec,
      maxDelaySeconds: maxSec,
      waitingSeconds: 0,
      messageTemplate: messageTemplate.trim(),
      startedAt: new Date().toISOString(),
      completedAt: null,
      recipients: recipients.map(r => ({
        name: r.name || 'عميلنا العزيز',
        phone: r.phone || r.rawPhone,
        email: r.email || '',
        visitCount: r.visitCount || 1
      })),
      logs: []
    };

    this.persistCampaign();
    this._runCampaignLoop();
    return this.getCampaignStatus();
  }

  pauseCampaign() {
    if (!this.campaign) return null;
    this._shouldPause = true;
    this._autoResumeOnConnect = false;
    this.campaign.status = 'paused';
    this.campaign.waitingSeconds = 0;
    this.persistCampaign();
    return this.getCampaignStatus();
  }

  async resumeCampaign() {
    if (!this.campaign) {
      throw new Error('لا توجد حملة لاستئنافها.');
    }
    if (this.campaign.processed >= this.campaign.total) {
      this.campaign.status = 'completed';
      this.persistCampaign();
      return this.getCampaignStatus();
    }

    this._shouldPause = false;
    this._shouldStop = false;

    if (this.status !== 'connected' || !this.sock) {
      if (!fs.existsSync(path.join(AUTH_DIR, 'creds.json'))) {
        throw new Error('حساب الواتساب غير متصل. يرجى مسح رمز QR للاتصال أولاً.');
      }
      this._autoResumeOnConnect = true;
      if (this.status === 'disconnected') {
        await this.connect().catch(() => {});
      }
      // Wait up to 8 seconds for socket to open
      for (let i = 0; i < 16; i++) {
        if (this.status === 'connected' && this.sock) break;
        await new Promise(resolve => setTimeout(resolve, 500));
      }
      if (this.status !== 'connected' || !this.sock) {
        if (this.status === 'qr_ready') {
          this._autoResumeOnConnect = false;
          throw new Error('انتهت جلسة الواتساب. يرجى مسح رمز QR للاتصال ثم استئناف الحملة.');
        }
        throw new Error('جاري إعادة الاتصال بواتساب الآن... انتظر ثوانٍ ثم اضغط استئناف مرة أخرى.');
      }
    }

    this._autoResumeOnConnect = false;
    this.campaign.status = 'running';
    this.persistCampaign();
    this._runCampaignLoop();
    return this.getCampaignStatus();
  }

  stopCampaign() {
    if (!this.campaign) return null;
    this._shouldStop = true;
    this._shouldPause = false;
    this.campaign.status = 'stopped';
    this.campaign.waitingSeconds = 0;
    this.campaign.completedAt = new Date().toISOString();
    this.persistCampaign();
    return this.getCampaignStatus();
  }

  _runCampaignLoop() {
    if (this._isLoopActive || !this.campaign) return;
    this._isLoopActive = true;

    (async () => {
      try {
        while (this.campaign && this.campaign.processed < this.campaign.total) {
          if (this._shouldStop) {
            this.campaign.status = 'stopped';
            this.campaign.waitingSeconds = 0;
            break;
          }
          if (this._shouldPause) {
            this.campaign.status = 'paused';
            this.campaign.waitingSeconds = 0;
            break;
          }
          if (this.status !== 'connected' || !this.sock) {
            this._autoResumeOnConnect = true;
            this.campaign.status = 'paused';
            this.campaign.waitingSeconds = 0;
            break;
          }

          const recipient = this.campaign.recipients[this.campaign.processed];
          const firstName = (recipient.name || 'عميلنا العزيز').trim().split(' ')[0];
          const text = this.campaign.messageTemplate
            .replace(/\{name\}/gi, recipient.name || 'عميلنا العزيز')
            .replace(/\{first_name\}/gi, firstName)
            .replace(/\{email\}/gi, recipient.email || '')
            .replace(/\{visits\}/gi, String(recipient.visitCount || 1));

          try {
            await this.sendMessageToPhone(recipient.phone, text);
            this.campaign.succeeded++;
            this.campaign.logs.push({
              name: recipient.name,
              phone: recipient.phone,
              status: 'sent',
              at: new Date().toISOString()
            });
          } catch (sendErr) {
            this.campaign.failed++;
            this.campaign.logs.push({
              name: recipient.name,
              phone: recipient.phone,
              status: 'failed',
              error: sendErr.message,
              at: new Date().toISOString()
            });
          }

          this.campaign.processed++;
          if (this.campaign.logs.length > 200) {
            this.campaign.logs = this.campaign.logs.slice(-200);
          }
          this.persistCampaign();

          // Wait interval between messages (unless this was the last recipient)
          if (this.campaign.processed < this.campaign.total && !this._shouldPause && !this._shouldStop) {
            const min = this.campaign.minDelaySeconds;
            const max = this.campaign.maxDelaySeconds;
            const delaySec = Math.floor(Math.random() * (max - min + 1)) + min;

            for (let rem = delaySec; rem > 0; rem--) {
              if (this._shouldPause || this._shouldStop || this.status !== 'connected') {
                break;
              }
              this.campaign.waitingSeconds = rem;
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
            this.campaign.waitingSeconds = 0;
          }
        }

        if (this.campaign && this.campaign.processed >= this.campaign.total) {
          this.campaign.status = 'completed';
          this.campaign.waitingSeconds = 0;
          this.campaign.completedAt = new Date().toISOString();
          this.persistCampaign();
        }
      } finally {
        this._isLoopActive = false;
        this.persistCampaign();
      }
    })();
  }
}

module.exports = new WhatsAppMarketingService();
