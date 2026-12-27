const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const SMTP_CONFIG_FILE = path.join(__dirname, '..', 'logs', 'email-smtp-config.json');
const EMAIL_CAMPAIGN_FILE = path.join(__dirname, '..', 'logs', 'email-campaign-job.json');

class EmailMarketingService {
  constructor() {
    this.campaign = this.loadCampaignFromDisk();
    this._isLoopActive = false;
    this._shouldPause = false;
    this._shouldStop = false;
  }

  getRawSmtpConfig() {
    let fileConfig = {};
    try {
      if (fs.existsSync(SMTP_CONFIG_FILE)) {
        fileConfig = JSON.parse(fs.readFileSync(SMTP_CONFIG_FILE, 'utf8')) || {};
      }
    } catch (_) {}

    const host = fileConfig.host || process.env.SMTP_HOST || '';
    const port = Number(fileConfig.port || process.env.SMTP_PORT || 587);
    const user = fileConfig.user || process.env.SMTP_USER || '';
    const pass = fileConfig.pass || process.env.SMTP_PASS || '';
    const fromName = fileConfig.fromName || process.env.SMTP_FROM_NAME || 'منصة كرماوي';
    const fromEmail = fileConfig.fromEmail || process.env.SMTP_FROM || user;
    const secure = fileConfig.secure !== undefined ? Boolean(fileConfig.secure) : port === 465;

    return { host, port, user, pass, fromName, fromEmail, secure };
  }

  getPublicSmtpConfig() {
    const cfg = this.getRawSmtpConfig();
    return {
      configured: !!(cfg.host && cfg.user && cfg.pass),
      host: cfg.host,
      port: cfg.port,
      user: cfg.user,
      hasPassword: !!cfg.pass,
      fromName: cfg.fromName,
      fromEmail: cfg.fromEmail,
      secure: cfg.secure
    };
  }

  saveSmtpConfig({ host, port, user, pass, fromName, fromEmail, secure }) {
    const current = this.getRawSmtpConfig();
    const nextConfig = {
      host: (host !== undefined ? host : current.host).trim(),
      port: Number(port || current.port || 587),
      user: (user !== undefined ? user : current.user).trim(),
      pass: pass && pass.trim() ? pass.trim() : current.pass,
      fromName: (fromName !== undefined ? fromName : current.fromName).trim() || 'منصة كرماوي',
      fromEmail: (fromEmail !== undefined ? fromEmail : current.fromEmail).trim() || (user || current.user).trim(),
      secure: secure !== undefined ? Boolean(secure) : Number(port || current.port) === 465
    };

    const dir = path.dirname(SMTP_CONFIG_FILE);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(SMTP_CONFIG_FILE, JSON.stringify(nextConfig, null, 2), 'utf8');
    return this.getPublicSmtpConfig();
  }

  _createTransporter() {
    const cfg = this.getRawSmtpConfig();
    if (!cfg.host || !cfg.user || !cfg.pass) {
      throw new Error('إعدادات البريد الإلكتروني (SMTP) غير مكتملة. يرجى ضبطها أولاً.');
    }
    return {
      cfg,
      transporter: nodemailer.createTransport({
        host: cfg.host,
        port: cfg.port,
        secure: cfg.secure,
        auth: { user: cfg.user, pass: cfg.pass }
      })
    };
  }

  _wrapHtmlTemplate(subject, bodyTextOrHtml) {
    const hasHtmlTags = /<[a-z][\s\S]*>/i.test(bodyTextOrHtml);
    const formattedBody = hasHtmlTags
      ? bodyTextOrHtml
      : bodyTextOrHtml
          .split(/\r?\n/)
          .map(line => (line.trim() ? `<p style="margin:0 0 12px 0;line-height:1.8;color:#1e293b;">${line}</p>` : '<br/>'))
          .join('');

    return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1.0"></head>
<body style="margin:0;padding:0;background:#f6f8fb;font-family:Tahoma,Arial,sans-serif;direction:rtl;">
  <table width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;background:#f6f8fb;">
    <tr>
      <td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0;">
          <tr>
            <td style="background:#1b2e4b;padding:20px 24px;color:#ffffff;">
              <div style="font-size:18px;font-weight:bold;">منصة كرماوي</div>
              <div style="font-size:12px;color:#cbd5e1;margin-top:4px;">${subject}</div>
            </td>
          </tr>
          <tr>
            <td style="padding:24px;font-size:14px;text-align:right;">
              ${formattedBody}
            </td>
          </tr>
          <tr>
            <td style="padding:16px 24px;background:#f8fafc;border-top:1px solid #e2e8f0;text-align:center;">
              <a href="https://karamawy.com" style="display:inline-block;padding:10px 24px;background:#f86d0b;color:#ffffff;text-decoration:none;border-radius:10px;font-weight:bold;font-size:13px;">تصفح العروض الآن</a>
              <div style="font-size:11px;color:#94a3b8;margin-top:12px;">جميع الحقوق محفوظة © منصة كرماوي</div>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
  }

  async sendEmail({ to, subject, body }) {
    const { cfg, transporter } = this._createTransporter();
    const html = this._wrapHtmlTemplate(subject, body);
    await transporter.sendMail({
      from: `"${cfg.fromName}" <${cfg.fromEmail || cfg.user}>`,
      to,
      subject,
      text: body.replace(/<[^>]+>/g, ''),
      html
    });
    return { success: true, to };
  }

  loadCampaignFromDisk() {
    try {
      if (!fs.existsSync(EMAIL_CAMPAIGN_FILE)) return null;
      const raw = fs.readFileSync(EMAIL_CAMPAIGN_FILE, 'utf8');
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && parsed.status === 'running') parsed.status = 'paused';
      if (parsed) parsed.waitingSeconds = 0;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  persistCampaign() {
    try {
      if (!this.campaign) return;
      const dir = path.dirname(EMAIL_CAMPAIGN_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(EMAIL_CAMPAIGN_FILE, JSON.stringify(this.campaign), 'utf8');
    } catch (_) {}
  }

  getCampaignStatus() {
    if (!this.campaign) return null;
    const { recipients, ...publicFields } = this.campaign;
    return {
      ...publicFields,
      recentLogs: (this.campaign.logs || []).slice(-25).reverse()
    };
  }

  startCampaign({ recipients, subject, bodyTemplate, minDelaySeconds = 4, maxDelaySeconds = 8 }) {
    this._createTransporter(); // Validate SMTP before starting
    if (!Array.isArray(recipients) || recipients.length === 0) {
      throw new Error('يجب اختيار عميل واحد على الأقل لديه بريد إلكتروني.');
    }
    if (!subject || !subject.trim() || !bodyTemplate || !bodyTemplate.trim()) {
      throw new Error('يرجى كتابة عنوان البريد ونص الرسالة.');
    }

    const validRecipients = recipients.filter(r => r.email && String(r.email).includes('@'));
    if (validRecipients.length === 0) {
      throw new Error('لا يوجد بريد إلكتروني صالح ضمن العملاء المحددين.');
    }

    const minSec = Math.max(1, Number(minDelaySeconds) || 4);
    const maxSec = Math.max(minSec, Number(maxDelaySeconds) || minSec);

    this._shouldPause = false;
    this._shouldStop = false;

    this.campaign = {
      campaignId: `em_camp_${Date.now()}`,
      status: 'running',
      total: validRecipients.length,
      processed: 0,
      succeeded: 0,
      failed: 0,
      minDelaySeconds: minSec,
      maxDelaySeconds: maxSec,
      waitingSeconds: 0,
      subject: subject.trim(),
      bodyTemplate: bodyTemplate.trim(),
      startedAt: new Date().toISOString(),
      completedAt: null,
      recipients: validRecipients.map(r => ({
        name: r.name || 'عميلنا العزيز',
        email: String(r.email).trim(),
        visitCount: r.visitCount || 1
      })),
      logs: []
    };

    this.persistCampaign();
    this._runLoop();
    return this.getCampaignStatus();
  }

  pauseCampaign() {
    if (!this.campaign) return null;
    this._shouldPause = true;
    this.campaign.status = 'paused';
    this.campaign.waitingSeconds = 0;
    this.persistCampaign();
    return this.getCampaignStatus();
  }

  resumeCampaign() {
    if (!this.campaign) throw new Error('لا توجد حملة بريدية لاستئنافها.');
    this._createTransporter();
    if (this.campaign.processed >= this.campaign.total) {
      this.campaign.status = 'completed';
      this.persistCampaign();
      return this.getCampaignStatus();
    }
    this._shouldPause = false;
    this._shouldStop = false;
    this.campaign.status = 'running';
    this.persistCampaign();
    this._runLoop();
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

  _runLoop() {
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

          const r = this.campaign.recipients[this.campaign.processed];
          const firstName = (r.name || 'عميلنا العزيز').trim().split(' ')[0];
          const personalize = (str) =>
            str
              .replace(/\{name\}/gi, r.name || 'عميلنا العزيز')
              .replace(/\{first_name\}/gi, firstName)
              .replace(/\{email\}/gi, r.email || '')
              .replace(/\{visits\}/gi, String(r.visitCount || 1));

          try {
            await this.sendEmail({
              to: r.email,
              subject: personalize(this.campaign.subject),
              body: personalize(this.campaign.bodyTemplate)
            });
            this.campaign.succeeded++;
            this.campaign.logs.push({ name: r.name, email: r.email, status: 'sent', at: new Date().toISOString() });
          } catch (err) {
            this.campaign.failed++;
            this.campaign.logs.push({
              name: r.name,
              email: r.email,
              status: 'failed',
              error: err.message,
              at: new Date().toISOString()
            });
          }

          this.campaign.processed++;
          if (this.campaign.logs.length > 200) this.campaign.logs = this.campaign.logs.slice(-200);
          this.persistCampaign();

          if (this.campaign.processed < this.campaign.total && !this._shouldPause && !this._shouldStop) {
            const min = this.campaign.minDelaySeconds;
            const max = this.campaign.maxDelaySeconds;
            const delaySec = Math.floor(Math.random() * (max - min + 1)) + min;
            for (let rem = delaySec; rem > 0; rem--) {
              if (this._shouldPause || this._shouldStop) break;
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

module.exports = new EmailMarketingService();
