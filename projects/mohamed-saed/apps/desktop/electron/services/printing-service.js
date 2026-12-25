const { dbConnection } = require('../database/connection');
const { logger } = require('../logging/logger');
const { toLocalDate, toLocalDateTime } = require('../utils/local-time');

class PrintingService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
  }

  /**
   * قوالب الطباعة الافتراضية (HTML) — تُستخدم كقوالب بداية في المحرر
   * وتُستبدل كلياً عند حفظ قالب مخصص من الإعدادات
   */
  getDefaultPrintTemplates() {
    return {
      INVOICE: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><title>فاتورة - {{invoice_number}}</title>
<style>
  @page { size: {{page_size}}; margin: 15mm; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; direction: rtl; font-size: 13px; color: #1f2937; }
  .header { border-bottom: 3px double #d4af37; padding-bottom: 12px; margin-bottom: 15px; }
  .box { border: 1px solid #e5e7eb; border-radius: 6px; padding: 12px; margin-bottom: 12px; background: #f9fafb; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #111827; color: #fff; padding: 8px; font-size: 12px; }
  td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
  .totals { width: 300px; margin-right: auto; }
  .totals td { border: none; padding: 4px 0; }
  .sig { margin-top: 60px; display: table; width: 100%; }
  .sig > div { display: table-cell; width: 50%; text-align: center; }
  .sig-line { border-top: 1px solid #000; width: 180px; margin: 35px auto 5px; }
</style></head>
<body>
  <div class="header">
    <h1 style="margin:0;font-size:20px;">{{store_name}}</h1>
    <div style="font-size:12px;color:#4b5563;">{{store_address}} | هاتف: {{store_phone}}</div>
    <div style="margin-top:8px;"><strong>{{invoice_title}}</strong> — رقم: <b>{{invoice_number}}</b> — التاريخ: {{invoice_date}} — {{invoice_time}}</div>
    <div>حالة السداد: {{payment_status}} | طريقة الدفع: {{payment_method}}</div>
  </div>
  <div class="box">
    <strong>بيانات العميل:</strong> {{customer_name}} | هاتف: {{customer_phone}} | {{customer_address}} | الرقم القومي: {{customer_national_id}}
    <br><strong>المخزن:</strong> {{warehouse_name}} {{#if booking_number}}| مرجع الحجز: {{booking_number}}{{/if}} {{#if sale_number}}| البيع: {{sale_number}}{{/if}}
    {{#if pickup_date}}<br><strong>تاريخ الاستلام:</strong> {{pickup_date}} — <strong>الإرجاع المتوقع:</strong> {{return_due_date}}{{/if}}
  </div>
  <table>
    <thead><tr><th style="width:40px;">م</th><th>الصنف</th><th style="width:60px;">الكمية</th><th style="width:100px;">السعر</th><th style="width:100px;">الإجمالي</th></tr></thead>
    <tbody>{{items_rows}}</tbody>
  </table>
  <table class="totals">
    <tr><td>المجموع الفرعي:</td><td style="text-align:left;"><b>{{subtotal}}</b></td></tr>
    {{#if discount}}<tr><td>الخصم:</td><td style="text-align:left;color:#dc2626;">- {{discount}}</td></tr>{{/if}}
    {{#if tax}}<tr><td>الضريبة:</td><td style="text-align:left;">+ {{tax}}</td></tr>{{/if}}
    <tr><td style="font-weight:bold;font-size:15px;">الصافي الإجمالي:</td><td style="text-align:left;font-weight:bold;font-size:15px;color:#d4af37;"><b>{{total}}</b></td></tr>
    <tr><td>المسدد:</td><td style="text-align:left;"><b>{{paid}}</b></td></tr>
    {{#if remaining}}<tr><td style="color:#dc2626;font-weight:bold;">المتبقي:</td><td style="text-align:left;color:#dc2626;font-weight:bold;"><b>{{remaining}}</b></td></tr>{{/if}}
    {{#if deposit_amount}}<tr><td>التأمين المسترد:</td><td style="text-align:left;"><b>{{deposit_amount}}</b></td></tr>{{/if}}
  </table>
  <div style="margin-top:15px;font-size:12px;color:#6b7280;"><strong>الشروط:</strong> {{footer_text}}</div>
  <div class="sig"><div><div>توقيع العميل</div><div class="sig-line"></div></div><div><div>ختم الإدارة</div><div class="sig-line"></div></div></div>
</body></html>`,
      RECEIPT: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><title>إيصال - {{receipt_number}}</title>
<style>
  @page { size: {{page_size}}; margin: 0; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; width: 72mm; margin: 0 auto; padding: 8px 4px; direction: rtl; font-size: 12px; color: #000; }
  .c { text-align: center; } .b { font-weight: bold; } .mono { font-family: monospace; }
  .d { border-top: 1px dashed #000; margin: 8px 0; }
  table { width: 100%; border-collapse: collapse; }
  td, th { padding: 3px 0; }
</style></head>
<body>
  <div class="c"><h2 style="margin:0;">{{store_name}}</h2><div style="font-size:11px;">هاتف: {{store_phone}}</div></div>
  <div class="d"></div>
  <div>رقم الإيصال: <span class="mono b">{{receipt_number}}</span></div>
  <div>التاريخ: {{date}} — الوقت: {{time}}</div>
  <div>الكاشير: {{cashier}} — العميل: {{customer}}</div>
  <div class="d"></div>
  <table>
    <tr style="border-bottom:1px solid #000;font-size:11px;"><th style="text-align:right;">الصنف</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr>
    <tbody>{{items_rows}}</tbody>
  </table>
  <div class="d"></div>
  <table>
    <tr><td>المجموع الفرعي:</td><td style="text-align:left;" class="mono">{{subtotal}}</td></tr>
    {{#if discount}}<tr><td>الخصم:</td><td style="text-align:left;" class="mono">- {{discount}}</td></tr>{{/if}}
    <tr class="b"><td>الصافي:</td><td style="text-align:left;" class="mono">{{total}}</td></tr>
    <tr><td>الدفع:</td><td style="text-align:left;">{{payment_method}}</td></tr>
    <tr><td>المدفوع:</td><td style="text-align:left;" class="mono">{{paid}}</td></tr>
    {{#if change}}<tr><td>الباقي (فكة):</td><td style="text-align:left;" class="mono b">{{change}}</td></tr>{{/if}}
  </table>
  <div class="d"></div>
  <div class="c mono b" style="letter-spacing:3px;">*{{receipt_number}}*</div>
  <div class="c" style="font-size:10px;margin-top:8px;">{{footer_text}}<br><b>شكراً لزيارتكم! {{store_name}}</b></div>
</body></html>`,
      CONTRACT: `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><title>عقد - {{contract_number}}</title>
<style>
  @page { size: {{page_size}}; margin: 15mm; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; direction: rtl; font-size: 12px; color: #1f2937; }
  .header { border-bottom: 2px solid #d4af37; padding-bottom: 10px; margin-bottom: 15px; }
  .box { border: 1px solid #e5e7eb; border-radius: 6px; padding: 12px; margin-bottom: 12px; background: #f9fafb; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 12px; }
  th { background: #f3f4f6; padding: 8px; font-size: 11px; border-bottom: 2px solid #d1d5db; }
  td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
  .sig { margin-top: 50px; display: table; width: 100%; }
  .sig > div { display: table-cell; width: 50%; text-align: center; }
  .sig-line { border-top: 1px solid #000; width: 180px; margin: 35px auto 5px; }
</style></head>
<body>
  <div class="header">
    <h2 style="margin:0;font-size:18px;">{{store_name}}</h2>
    <div style="font-size:12px;color:#4b5563;">هاتف: {{store_phone}} — {{store_address}}</div>
    <div style="margin-top:8px;">رقم العقد: <b style="color:#d4af37;">{{contract_number}}</b> — تاريخ التحرير: {{contract_date}} — {{contract_time}}</div>
  </div>
  <div style="text-align:center;background:#111827;color:#d4af37;padding:8px;border-radius:4px;margin-bottom:15px;font-weight:bold;">عقد واتفاقية استئجار وإقرار استلام أمانات</div>
  <div class="box">
    <strong>الطرف الثاني (المستأجر):</strong> {{customer_name}} | الرقم القومي: {{customer_national_id}} | هاتف: {{customer_phone}} | بديل: {{customer_alt_phone}} | {{customer_address}}
    <br><strong>تاريخ المناسبة:</strong> {{event_date}} — <strong>الاستلام:</strong> {{pickup_date}} — <strong>الإرجاع:</strong> {{return_due_date}}
    <br><strong>ملاحظات:</strong> {{notes}}
  </div>
  <table>
    <thead><tr><th style="width:30px;">#</th><th>الصنف</th><th>الباركود</th><th style="width:60px;">المقاس</th><th style="width:100px;">الإيجار</th><th style="width:110px;">التأمين</th></tr></thead>
    <tbody>{{items_rows}}</tbody>
    <tfoot>
      <tr style="font-weight:bold;"><td colspan="4" style="text-align:right;">إجمالي الإيجار:</td><td style="text-align:left;">{{total_rental}}</td><td style="text-align:left;color:#b45309;">{{deposit_amount}}</td></tr>
      {{#if discount}}<tr style="font-weight:bold;color:#059669;"><td colspan="4" style="text-align:right;">الخصم:</td><td style="text-align:left;">- {{discount}}</td><td></td></tr>{{/if}}
      <tr style="font-weight:bold;font-size:13px;"><td colspan="4" style="text-align:right;">الصافي بعد الخصم:</td><td style="text-align:left;">{{final_amount}}</td><td></td></tr>
    </tfoot>
  </table>
  <div class="box">
    <strong>الملخص المالي:</strong> الإجمالي {{total_rental}} | الخصم {{discount}} | الصافي {{final_amount}} | العربون {{paid_advance}} | الباقي <b style="color:#dc2626;">{{remaining_rental}}</b> | التأمين {{deposit_amount}} ({{deposit_paid_status}})
    <br><strong>غرامة التأخير:</strong> {{late_fee_per_day}} عن كل يوم.
  </div>
  <div class="box" style="background:#fffbeb;border-color:#fde68a;"><strong>إقرار أمانات:</strong> يقر المستأجر بسداد مبلغ التأمين كأمانة نقدية وتتعهد الإدارة برده بالكامل فور التسليم بالحالة الأصلية.</div>
  <div class="sig"><div><div>توقيع المستأجر</div><div class="sig-line"></div><div>الاسم: ........................</div></div><div><div>ختم وتوقيع الإدارة</div><div class="sig-line"></div></div></div>
</body></html>`
    };
  }

  /** استرجاع قوالب الطباعة المخصصة والأحجام الافتراضية من الإعدادات */
  getPrintTemplateSettings() {
    const defaults = this.getDefaultPrintTemplates();
    const result = {
      templates: {},
      sizes: { invoice: 'A4', receipt: '80mm', contract: 'A4' },
      defaults
    };
    try {
      const rows = this.dbConn.all("SELECT key, value FROM settings WHERE key LIKE 'print_%'");
      const map = { INVOICE: 'invoice', RECEIPT: 'receipt', CONTRACT: 'contract' };
      for (const [kind, prefix] of Object.entries(map)) {
        const saved = rows.find(r => r.key === `print_tpl_${prefix}`);
        result.templates[kind] = {
          key: kind,
          template: (saved && saved.value && saved.value.trim()) ? saved.value : defaults[kind],
          isCustom: !!(saved && saved.value && saved.value.trim())
        };
        const sizeRow = rows.find(r => r.key === `print_size_${prefix}`);
        if (sizeRow && sizeRow.value) result.sizes[prefix] = sizeRow.value;
      }
    } catch (e) {
      logger.warn('Could not read print template settings:', e.message);
      for (const kind of Object.keys(defaults)) {
        result.templates[kind] = { key: kind, template: defaults[kind], isCustom: false };
      }
    }
    return result;
  }

  /** حفظ قوالب الطباعة والأحجام الافتراضية */
  updatePrintTemplateSettings(payload = {}) {
    const db = this.dbConn.getDb ? this.dbConn.getDb() : this.dbConn.db;
    const { TransactionHelper } = require('../database/transaction-helper');
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const upsert = tDb.prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      const delViz = tDb.prepare(`DELETE FROM settings WHERE key = ?`);
      const validSizes = ['A4', 'A5', 'A6', 'Letter', '80mm', '58mm'];
      const tplMap = { INVOICE: 'invoice', RECEIPT: 'receipt', CONTRACT: 'contract' };
      const templates = payload.templates || {};
      for (const [kind, prefix] of Object.entries(tplMap)) {
        const t = templates[kind];
        const html = typeof t === 'string' ? t : (t && t.template);
        if (typeof html === 'string') {
          upsert.run(`print_tpl_${prefix}`, html.trim() === '' ? this.getDefaultPrintTemplates()[kind] : html);
          // حفظ HTML خام يلغي وضع التصميم المرئي
          delViz.run(`print_vis_${kind.toLowerCase()}`);
        }
      }
      const sizes = payload.sizes || {};
      for (const [prefix, size] of Object.entries(sizes)) {
        if (tplMap && validSizes.includes(size)) {
          upsert.run(`print_size_${prefix}`, size);
        }
      }
      return { success: true, message: 'تم حفظ قوالب وأحجام الطباعة بنجاح.' };
    });
  }

  /** عدد النسخ والمدة بين النسخ من إعدادات الطابعة (printer_copies / printer_copy_delay_seconds) */
  getCopySettings() {
    let copies = 1;
    let delaySeconds = 0;
    try {
      const db = this.dbConn.getDb ? this.dbConn.getDb() : this.dbConn.db;
      const rowC = db.prepare("SELECT value FROM settings WHERE key = 'printer_copies'").get();
      const rowD = db.prepare("SELECT value FROM settings WHERE key = 'printer_copy_delay_seconds'").get();
      const c = parseInt(rowC?.value, 10);
      const d = parseInt(rowD?.value, 10);
      if (Number.isFinite(c) && c >= 1) copies = Math.min(c, 10);
      if (Number.isFinite(d) && d >= 0) delaySeconds = Math.min(d, 60);
    } catch (_) { }
    return { copies, delaySeconds, delayMs: delaySeconds * 1000 };
  }

  /** الحجم الافتراضي لمستند معين */
  getPrintPageSize(kind = 'invoice') {
    const prefix = { invoice: 'invoice', receipt: 'receipt', contract: 'contract' }[kind] || kind;
    try {
      const db = this.dbConn.getDb ? this.dbConn.getDb() : this.dbConn.db;
      const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(`print_size_${prefix}`);
      if (row && row.value) return row.value;
    } catch (_) { }
    return prefix === 'receipt' ? '80mm' : 'A4';
  }

  /** قيمة @page size صالحة لحجم الورق المضبوط — يدعم A4/A5/A6/Letter والمقاسات الحرارية */
  _pageSizeCss(kind) {
    const size = String(this.getPrintPageSize(kind) || 'A4');
    if (size === '80mm' || size === '58mm') {
      const w = size === '58mm' ? 58 : 80;
      return { css: `${w}mm 1000mm`, thermal: true, widthMm: w };
    }
    const valid = ['A4', 'A5', 'A6', 'Letter', 'Legal'];
    return { css: valid.includes(size) ? size : 'A4', thermal: false, widthMm: null };
  }

  _escapeHtml(str) {
    return String(str ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /**
   * استبدال متغيرات {{var}} / {var} في قالب مخصص.
   * المتغيرات المنتهية بـ _rows أو _html تُدرج كـ HTML خام، والباقي يُهرَّب.
   * يدعم أيضاً شروط {{#if var}}...{{/if}}.
   */
  _renderCustomPrintTemplate(kind, vars = {}, templateOverride = null) {
    let html = null;
    if (templateOverride && String(templateOverride).trim()) {
      html = String(templateOverride);
    } else {
      let settings;
      try { settings = this.getPrintTemplateSettings(); } catch (_) { return null; }
      const tpl = settings.templates[kind];
      if (!tpl || !tpl.isCustom || !tpl.template) return null;
      html = String(tpl.template);
    }

    // شروط {{#if var}}...{{/if}}
    html = html.replace(/\{\{#if\s+([a-zA-Z_][a-zA-Z0-9_]*)\}\}([\s\S]*?)\{\{\/if\}\}/g, (m, key, inner) => {
      const v = vars[key];
      return (v !== undefined && v !== null && v !== '' && v !== '0' && v !== 0) ? inner : '';
    });

    for (const [key, val] of Object.entries(vars)) {
      if (val === undefined || val === null) continue;
      const isRaw = key.endsWith('_rows') || key.endsWith('_html') || key === 'page_size';
      const replacement = isRaw ? String(val) : this._escapeHtml(val);
      html = html.split(`{{${key}}}`).join(replacement).split(`{${key}}`).join(replacement);
    }
    // حذف أي متغيرات متبقية بلا قيمة
    html = html.replace(/\{\{?[a-zA-Z_][a-zA-Z0-9_]*\}?\}/g, '');
    return html;
  }

  // ==================== المحرر المرئي للقوالب ====================

  getDefaultVisualConfigs() {
    return {
      INVOICE: {
        primary: '#d4af37', dark: '#111827', fontSize: 13,
        showLogo: true, showNationalId: true, showAddress: true,
        showSignatures: true, showTerms: true, compact: false,
        footerNote: '', titleNote: ''
      },
      RECEIPT: {
        primary: '#000000', dark: '#000000', fontSize: 12,
        showStorePhone: true, showBarcode: true, showFooter: true,
        footerNote: '', titleNote: ''
      },
      CONTRACT: {
        primary: '#d4af37', dark: '#111827', fontSize: 12,
        showLogo: true, showAltPhone: true, showNationalId: true,
        showSignatures: true, showDepositBox: true, showTerms: true,
        footerNote: '', titleNote: ''
      }
    };
  }

  _vizCfg(kind) {
    const d = this.getDefaultVisualConfigs()[kind] || {};
    try {
      const row = this.dbConn.get(`SELECT value FROM settings WHERE key = ?`, [`print_vis_${kind.toLowerCase()}`]);
      if (row && row.value) return { ...d, ...JSON.parse(row.value) };
    } catch (_) { }
    return d;
  }

  /** بناء قالب HTML كامل من إعدادات مرئية — يحتوي متغيرات {{var}} */
  composeVisualTemplate(kind, cfg = {}) {
    const c = { ...this.getDefaultVisualConfigs()[kind], ...cfg };
    const fs = c.fontSize || 13;
    const primary = c.primary || '#d4af37';
    const dark = c.dark || '#111827';
    const wrap = (body, title, pageMargin) => `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head><meta charset="UTF-8"><title>${title}</title>
<style>
  @page { size: {{page_size}}; margin: ${pageMargin}; }
  body { font-family: 'Segoe UI', Tahoma, Arial, sans-serif; direction: rtl; font-size: ${fs}px; color: #1f2937; background:#fff; margin:0; padding:0; line-height:1.6; }
  .v-header { border-bottom: 3px double ${primary}; padding-bottom: 12px; margin-bottom: 15px; }
  .v-box { border: 1px solid #e5e7eb; border-radius: 6px; padding: 12px; margin-bottom: 12px; background: #f9fafb; }
  .v-table { width: 100%; border-collapse: collapse; margin-bottom: 15px; }
  .v-table th { background: ${dark}; color: #fff; padding: 8px; font-size: ${Math.max(10, fs - 1)}px; }
  .v-table td { padding: 8px; border-bottom: 1px solid #e5e7eb; }
  .v-totals { width: 300px; margin-right: auto; border: 1px solid #e5e7eb; border-radius: 6px; padding: 12px; background: #f9fafb; }
  .v-totals td { border: none; padding: 4px 0; }
  .v-sig { margin-top: 60px; display: table; width: 100%; }
  .v-sig > div { display: table-cell; width: 50%; text-align: center; }
  .v-sig-line { border-top: 1px solid #000; width: 180px; margin: 35px auto 5px; }
  .v-accent { color: ${primary}; }
  .v-note { margin-top: 15px; font-size: ${Math.max(10, fs - 1)}px; color: #6b7280; }
</style></head>
<body>${body}</body></html>`;

    if (kind === 'RECEIPT') {
      const body = `
  <div style="text-align:center;">
    <h2 style="margin:0;">{{store_name}}</h2>
    ${c.showStorePhone ? `<div style="font-size:11px;">هاتف: {{store_phone}}</div>` : ''}
    ${c.titleNote ? `<div style="font-size:11px;color:${primary};font-weight:bold;">${this._escapeHtml(c.titleNote)}</div>` : ''}
  </div>
  <hr style="border:none;border-top:1px dashed #000;margin:8px 0;">
  <div>رقم الإيصال: <b style="font-family:monospace;">{{receipt_number}}</b></div>
  <div>التاريخ: {{date}} — الوقت: {{time}}</div>
  <div>الكاشير: {{cashier}} — العميل: {{customer}}</div>
  <hr style="border:none;border-top:1px dashed #000;margin:8px 0;">
  <table class="v-table" style="margin-bottom:8px;">
    <thead><tr><th style="text-align:right;">الصنف</th><th>العدد</th><th>السعر</th><th>الإجمالي</th></tr></thead>
    <tbody>{{items_rows}}</tbody>
  </table>
  <hr style="border:none;border-top:1px dashed #000;margin:8px 0;">
  <table style="width:100%;border-collapse:collapse;">
    <tr><td>المجموع الفرعي:</td><td style="text-align:left;font-family:monospace;">{{subtotal}}</td></tr>
    {{#if discount}}<tr><td>الخصم:</td><td style="text-align:left;font-family:monospace;">- {{discount}}</td></tr>{{/if}}
    <tr style="font-weight:bold;"><td>الصافي:</td><td style="text-align:left;font-family:monospace;">{{total}}</td></tr>
    <tr><td>الدفع:</td><td style="text-align:left;">{{payment_method}}</td></tr>
    <tr><td>المدفوع:</td><td style="text-align:left;font-family:monospace;">{{paid}}</td></tr>
    {{#if change}}<tr><td>الباقي (فكة):</td><td style="text-align:left;font-family:monospace;font-weight:bold;">{{change}}</td></tr>{{/if}}
  </table>
  <hr style="border:none;border-top:2px solid #000;margin:8px 0;">
  ${c.showBarcode ? `<div style="text-align:center;font-family:monospace;font-weight:bold;letter-spacing:4px;font-size:14px;">*{{receipt_number}}*</div>` : ''}
  ${c.showFooter !== false ? `<div style="text-align:center;font-size:10px;margin-top:8px;">{{footer_text}}${c.footerNote ? `<br>${this._escapeHtml(c.footerNote)}` : ''}<br><b>شكراً لزيارتكم! {{store_name}}</b></div>` : ''}
`;
      return wrap(body, 'إيصال', '0');
    }

    if (kind === 'CONTRACT') {
      const body = `
  <div class="v-header" style="border-bottom:2px solid ${primary};">
    <div style="display:flex;justify-content:space-between;">
      <div>
        <h2 style="margin:0;font-size:18px;">{{store_name}}</h2>
        <div style="font-size:12px;color:#4b5563;">هاتف: {{store_phone}} — {{store_address}}</div>
        ${c.titleNote ? `<div style="font-size:11px;color:${primary};font-weight:bold;">${this._escapeHtml(c.titleNote)}</div>` : ''}
      </div>
      <div style="text-align:left;">
        <div>رقم العقد: <b class="v-accent" style="font-family:monospace;">{{contract_number}}</b></div>
        <div style="font-size:11px;color:#4b5563;">تاريخ التحرير: {{contract_date}} — {{contract_time}}</div>
      </div>
    </div>
  </div>
  <div style="text-align:center;background:${dark};color:${primary};padding:8px;border-radius:4px;margin-bottom:15px;font-weight:bold;">عقد واتفاقية استئجار وإقرار استلام أمانات</div>
  <div class="v-box">
    <strong>الطرف الثاني (المستأجر):</strong> {{customer_name}}
    ${c.showNationalId ? `| الرقم القومي: {{customer_national_id}}` : ''}
    | هاتف: {{customer_phone}}${c.showAltPhone ? ` | بديل: {{customer_alt_phone}}` : ''} | {{customer_address}}
    <br><strong>تاريخ المناسبة:</strong> {{event_date}} — <strong>الاستلام:</strong> {{pickup_date}} — <strong>الإرجاع:</strong> <span style="color:#dc2626;font-weight:bold;">{{return_due_date}}</span>
    <br><strong>ملاحظات:</strong> {{notes}}
  </div>
  <table class="v-table">
    <thead><tr><th style="width:30px;">#</th><th>الصنف</th><th>الباركود</th><th style="width:60px;">المقاس</th><th style="width:100px;">الإيجار</th><th style="width:110px;">التأمين</th></tr></thead>
    <tbody>{{items_rows}}</tbody>
    <tfoot>
      <tr style="font-weight:bold;"><td colspan="4" style="text-align:right;">إجمالي الإيجار:</td><td style="text-align:left;">{{total_rental}}</td><td style="text-align:left;color:#b45309;">{{deposit_amount}}</td></tr>
      {{#if discount}}<tr style="font-weight:bold;color:#059669;"><td colspan="4" style="text-align:right;">الخصم:</td><td style="text-align:left;">- {{discount}}</td><td></td></tr>{{/if}}
      <tr style="font-weight:bold;"><td colspan="4" style="text-align:right;">الصافي بعد الخصم:</td><td style="text-align:left;" class="v-accent"><b>{{final_amount}}</b></td><td></td></tr>
    </tfoot>
  </table>
  <div class="v-box">
    <strong>الملخص المالي:</strong> الإجمالي {{total_rental}} | الخصم {{discount}} | الصافي {{final_amount}} | العربون {{paid_advance}} | الباقي <b style="color:#dc2626;">{{remaining_rental}}</b> | التأمين {{deposit_amount}} ({{deposit_paid_status}})
    <br><strong>غرامة التأخير:</strong> {{late_fee_per_day}} عن كل يوم.
  </div>
  ${c.showDepositBox ? `<div class="v-box" style="background:#fffbeb;border-color:#fde68a;"><strong>إقرار أمانات:</strong> يقر المستأجر بسداد مبلغ التأمين كأمانة نقدية وتتعهد الإدارة برده بالكامل فور التسليم بالحالة الأصلية.</div>` : ''}
  ${c.showTerms ? `<div class="v-note"><strong>الشروط والأحكام:</strong> {{footer_text}}</div>` : ''}
  ${c.footerNote ? `<div class="v-note">${this._escapeHtml(c.footerNote)}</div>` : ''}
  ${c.showSignatures ? `<div class="v-sig"><div><div>توقيع المستأجر</div><div class="v-sig-line"></div><div>الاسم: ........................</div></div><div><div>ختم وتوقيع الإدارة</div><div class="v-sig-line"></div></div></div>` : ''}
`;
      return wrap(body, 'عقد تأجير', '15mm');
    }

    // INVOICE (default)
    const body = `
  <div class="v-header">
    <div style="display:flex;justify-content:space-between;align-items:flex-start;">
      <div style="display:flex;align-items:center;gap:12px;">
        ${c.showLogo ? `<img src="{{store_logo}}" alt="" style="max-height:56px;max-width:90px;object-fit:contain;" onerror="this.style.display='none'">` : ''}
        <div>
          <h1 style="margin:0;font-size:20px;">{{store_name}}</h1>
          <div style="font-size:12px;color:#4b5563;">{{store_address}} | هاتف: {{store_phone}}</div>
          ${c.titleNote ? `<div style="font-size:11px;color:${primary};font-weight:bold;">${this._escapeHtml(c.titleNote)}</div>` : ''}
        </div>
      </div>
      <div style="text-align:left;">
        <h2 style="margin:0;color:${primary};font-size:16px;">{{invoice_title}}</h2>
        <div style="margin-top:4px;">رقم الفاتورة: <b style="font-family:monospace;">{{invoice_number}}</b></div>
        <div style="font-size:11px;color:#4b5563;">{{invoice_date}} — {{invoice_time}}</div>
        <div style="font-size:11px;">حالة السداد: {{payment_status}} | {{payment_method}}</div>
      </div>
    </div>
  </div>
  <div class="v-box">
    <strong>بيانات العميل:</strong> {{customer_name}} | هاتف: {{customer_phone}}
    ${c.showNationalId ? `| الرقم القومي: {{customer_national_id}}` : ''}
    ${c.showAddress ? `| {{customer_address}}` : ''}
    <br><strong>المخزن:</strong> {{warehouse_name}} {{#if booking_number}}| مرجع الحجز: {{booking_number}}{{/if}} {{#if sale_number}}| البيع: {{sale_number}}{{/if}}
    {{#if pickup_date}}<br><strong>تاريخ الاستلام:</strong> {{pickup_date}} — <strong>الإرجاع المتوقع:</strong> {{return_due_date}}{{/if}}
  </div>
  <table class="v-table">
    <thead><tr><th style="width:40px;">م</th><th>الصنف</th><th style="width:60px;">الكمية</th><th style="width:100px;">السعر</th><th style="width:100px;">الإجمالي</th></tr></thead>
    <tbody>{{items_rows}}</tbody>
  </table>
  <table class="v-totals">
    <tr><td>المجموع الفرعي:</td><td style="text-align:left;"><b>{{subtotal}}</b></td></tr>
    {{#if discount}}<tr><td>الخصم:</td><td style="text-align:left;color:#dc2626;">- {{discount}}</td></tr>{{/if}}
    {{#if tax}}<tr><td>الضريبة:</td><td style="text-align:left;">+ {{tax}}</td></tr>{{/if}}
    <tr><td style="font-weight:bold;font-size:15px;">الصافي الإجمالي:</td><td style="text-align:left;font-weight:bold;font-size:15px;color:${primary};"><b>{{total}}</b></td></tr>
    <tr><td>المسدد:</td><td style="text-align:left;"><b>{{paid}}</b></td></tr>
    {{#if remaining}}<tr><td style="color:#dc2626;font-weight:bold;">المتبقي:</td><td style="text-align:left;color:#dc2626;font-weight:bold;"><b>{{remaining}}</b></td></tr>{{/if}}
    {{#if deposit_amount}}<tr><td>التأمين المسترد:</td><td style="text-align:left;"><b>{{deposit_amount}}</b></td></tr>{{/if}}
  </table>
  ${c.showTerms ? `<div class="v-note"><strong>الشروط والأحكام:</strong> {{footer_text}}</div>` : ''}
  ${c.footerNote ? `<div class="v-note">${this._escapeHtml(c.footerNote)}</div>` : ''}
  ${c.showSignatures ? `<div class="v-sig"><div><div>توقيع العميل</div><div class="v-sig-line"></div></div><div><div>ختم الإدارة</div><div class="v-sig-line"></div></div></div>` : ''}
`;
    return wrap(body, 'فاتورة', '15mm');
  }

  /** حفظ الإعدادات المرئية + توليد القالب HTML وحفظه */
  updateVisualTemplateSettings(payload = {}) {
    const db = this.dbConn.getDb ? this.dbConn.getDb() : this.dbConn.db;
    const { TransactionHelper } = require('../database/transaction-helper');
    const kindMap = { INVOICE: 'invoice', RECEIPT: 'receipt', CONTRACT: 'contract' };
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const upsert = tDb.prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      const deleteStmt = tDb.prepare(`DELETE FROM settings WHERE key = ?`);
      const configs = payload.configs || {};
      for (const [kind, prefix] of Object.entries(kindMap)) {
        const cfg = configs[kind];
        if (cfg && typeof cfg === 'object') {
          upsert.run(`print_vis_${kind.toLowerCase()}`, JSON.stringify(cfg));
          const composed = this.composeVisualTemplate(kind, cfg);
          if (composed) upsert.run(`print_tpl_${prefix}`, composed);
        } else if (cfg === null) {
          // مسح القالب المخصص والعودة للافتراضي
          deleteStmt.run(`print_tpl_${prefix}`);
          deleteStmt.run(`print_vis_${kind.toLowerCase()}`);
        }
      }
      const sizes = payload.sizes || {};
      const validSizes = ['A4', 'A5', 'A6', 'Letter', '80mm', '58mm'];
      for (const [prefix, size] of Object.entries(sizes)) {
        if (validSizes.includes(size)) upsert.run(`print_size_${prefix}`, size);
      }
      return { success: true, message: 'تم حفظ التصميم المرئي للقوالب بنجاح.' };
    });
  }

  /** جلب الإعدادات المرئية + حالة كل قالب */
  getVisualTemplateSettings() {
    const base = this.getPrintTemplateSettings();
    const out = { sizes: base.sizes, kinds: {} };
    for (const kind of ['INVOICE', 'RECEIPT', 'CONTRACT']) {
      const prefix = kind.toLowerCase();
      let mode = 'default';
      let hasViz = false;
      try {
        const vizRow = this.dbConn.get(`SELECT value FROM settings WHERE key = ?`, [`print_vis_${prefix}`]);
        hasViz = !!(vizRow && vizRow.value);
      } catch (_) { }
      if (base.templates[kind] && base.templates[kind].isCustom) mode = hasViz ? 'visual' : 'html';
      out.kinds[kind] = {
        mode,
        config: this._vizCfg(kind),
        template: base.templates[kind] ? base.templates[kind].template : '',
        isCustom: base.templates[kind] ? base.templates[kind].isCustom : false
      };
    }
    return out;
  }

  /** بيانات تجريبية للمعاينة الحية */
  _samplePrintVars(kind) {
    const store = this.getStoreSettings();
    const common = {
      page_size: kind === 'RECEIPT' ? '80mm auto' : 'A4',
      store_name: store.name, store_address: store.address, store_phone: store.phone,
      store_logo: store.logo || '', footer_text: store.returnPolicy,
      customer_name: 'أحمد محمد السيد', customer_phone: '01012345678',
      customer_address: 'القاهرة - مصر الجديدة', customer_national_id: '12345678901234',
      customer_alt_phone: '01100000000',
      warehouse_name: 'المخزن الرئيسي', booking_number: 'BK-1001', sale_number: 'INV-2001',
      payment_method: 'نقدي (كاش)', payment_status: 'مسددة بالكامل',
      pickup_date: '2026-12-05', return_due_date: '2026-12-10',
      event_date: '2026-12-20', notes: 'مناسبة زفاف — مقاس ضيق',
      invoice_title: 'فاتورة مبيعات رسمية', invoice_type: 'مبيعات مباشرة (POS)',
      invoice_number: 'INV-2001', invoice_date: '2026-12-01', invoice_time: '05:30 م',
      receipt_number: 'REC-5001', date: '2026-12-01', time: '05:30 م',
      cashier: 'الكاشير الرئيسي', customer: 'أحمد محمد السيد (01012345678)',
      contract_number: 'CON-3001', contract_date: '2026-12-01', contract_time: '05:30 م',
      items_count: 2,
      subtotal: '1,500.00 ج.م', discount: '100.00 ج.م', tax: '',
      total: '1,400.00 ج.م', paid: '1,000.00 ج.م', remaining: '400.00 ج.م',
      deposit_amount: '500.00 ج.م', total_rental: '1,200.00 ج.م',
      final_amount: '1,100.00 ج.م', paid_advance: '600.00 ج.م',
      remaining_rental: '500.00 ج.م', deposit_paid_status: 'مدفوع',
      late_fee_per_day: '300 ج.م', change: '0.00 ج.م'
    };
    if (kind === 'RECEIPT') {
      common.items_rows = `<tr><td style="padding:4px 0;text-align:right;">بدلة سهرة كلاسيك - مقاس 52</td><td style="text-align:center;">1</td><td style="text-align:left;font-family:monospace;">1,200.00</td><td style="text-align:left;font-family:monospace;font-weight:bold;">1,200.00</td></tr>
<tr><td style="padding:4px 0;text-align:right;">قميص أبيض</td><td style="text-align:center;">2</td><td style="text-align:left;font-family:monospace;">150.00</td><td style="text-align:left;font-family:monospace;font-weight:bold;">300.00</td></tr>`;
    } else if (kind === 'CONTRACT') {
      common.items_rows = `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:8px;text-align:center;">1</td><td style="padding:8px;font-weight:bold;">بدلة زفاف كلاسيك</td><td style="padding:8px;font-family:monospace;">UNT-PRD-0001-1-ABC</td><td style="padding:8px;text-align:center;">52</td><td style="padding:8px;text-align:left;font-family:monospace;">1,200.00 ج.م</td><td style="padding:8px;text-align:left;font-family:monospace;color:#b45309;">500.00 ج.م</td></tr>`;
    } else {
      common.items_rows = `<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:8px;text-align:center;">1</td><td style="padding:8px;font-family:monospace;font-size:11px;">PRD-0001</td><td style="padding:8px;font-weight:600;">بدلة سهرة كلاسيك - مقاس 52</td><td style="padding:8px;text-align:center;">1</td><td style="padding:8px;text-align:left;font-family:monospace;">1,200.00 ج.م</td><td style="padding:8px;text-align:left;font-family:monospace;">0.00 ج.م</td><td style="padding:8px;text-align:left;font-family:monospace;font-weight:bold;">1,200.00 ج.م</td></tr>
<tr style="border-bottom:1px solid #e5e7eb;"><td style="padding:8px;text-align:center;">2</td><td style="padding:8px;font-family:monospace;font-size:11px;">PRD-0002</td><td style="padding:8px;font-weight:600;">قميص أبيض</td><td style="padding:8px;text-align:center;">2</td><td style="padding:8px;text-align:left;font-family:monospace;">150.00 ج.م</td><td style="padding:8px;text-align:left;font-family:monospace;">0.00 ج.م</td><td style="padding:8px;text-align:left;font-family:monospace;font-weight:bold;">300.00 ج.م</td></tr>`;
    }
    return common;
  }

  /** معاينة حية: يركّب القالب من config أو يستخدم HTML خام ثم يملأ ببيانات تجريبية */
  previewPrintTemplate({ kind = 'INVOICE', config = null, template = null, pageSize = null } = {}) {
    const vars = this._samplePrintVars(kind);
    if (pageSize) vars.page_size = pageSize === '80mm' ? '80mm auto' : (pageSize === '58mm' ? '58mm auto' : pageSize);
    let html = null;
    if (template && String(template).trim()) {
      html = this._renderCustomPrintTemplate(kind, vars, template);
    } else if (config && typeof config === 'object') {
      const composed = this.composeVisualTemplate(kind, config);
      html = this._renderCustomPrintTemplate(kind, vars, composed);
    }
    if (!html) {
      // بدون تخصيص: استخدم المولّد الافتراضي مع بيانات تجريبية
      const sample = {
        invoiceNumber: vars.invoice_number, invoiceDate: vars.invoice_date, date: vars.date,
        customerName: vars.customer_name, customerPhone: vars.customer_phone,
        customerAddress: vars.customer_address, customerNationalId: vars.customer_national_id,
        customerAltPhone: vars.customer_alt_phone,
        items: kind === 'RECEIPT'
          ? [{ name: 'بدلة سهرة كلاسيك - مقاس 52', quantity: 1, unit_price: 1200, total: 1200 }, { name: 'قميص أبيض', quantity: 2, unit_price: 150, total: 300 }]
          : kind === 'CONTRACT'
            ? [{ suit_name: 'بدلة زفاف كلاسيك', unit_barcode: 'UNT-PRD-0001-1-ABC', size_name: '52', rental_price: 1200, deposit_amount: 500 }]
            : [{ code: 'PRD-0001', name: 'بدلة سهرة كلاسيك - مقاس 52', quantity: 1, unit_price: 1200, total: 1200 }, { code: 'PRD-0002', name: 'قميص أبيض', quantity: 2, unit_price: 150, total: 300 }],
        subtotal: 1500, discount: 100, tax: 0, totalAmount: kind === 'RECEIPT' ? 1500 : 1400,
        total: 1400, paidAmount: 1000, paidAdvance: 600, receiptNumber: vars.receipt_number,
        contractNumber: vars.contract_number, contractDate: vars.contract_date,
        bookingNumber: vars.booking_number, saleNumber: vars.sale_number,
        pickupDate: vars.pickup_date, returnDueDate: vars.return_due_date,
        eventDate: vars.event_date, notes: vars.notes,
        totalRental: 1200, finalAmount: 1100, remainingRental: 500,
        depositAmount: 500, depositPaid: 500, lateFeePerDay: 300,
        paymentMethod: 'CASH', warehouseName: vars.warehouse_name,
        invoiceTitle: vars.invoice_title, isBooking: false, isMerged: false,
        created_at: new Date().toISOString()
      };
      if (kind === 'RECEIPT') html = this.generateThermalReceipt80mm(sample);
      else if (kind === 'CONTRACT') html = this.generateRentalContractA4(sample);
      else html = this.generateInvoiceA4(sample);
    }
    return { success: true, html, pageSize: pageSize || this.getPrintPageSize(kind === 'RECEIPT' ? 'receipt' : kind === 'CONTRACT' ? 'contract' : 'invoice') };
  }

  /**
   * استرجاع بيانات المحل الأساسية من الإعدادات
   */
  getStoreSettings() {
    try {
      const rows = this.dbConn.all("SELECT key, value FROM settings WHERE key LIKE 'store_%'");
      const s = {
        name: 'محل محمد السعيد',
        address: 'القاهرة، مصر',
        phone: '01012345678',
        taxNumber: '',
        commercialRegister: '',
        logo: '',
        returnPolicy: 'البضاعة المباعة تستبدل وترد خلال 14 يوماً بحالتها الأصلية مصحوبة بالإيصال.'
      };

      for (const r of rows) {
        if ((r.key === 'store_name' || r.key === 'store_storeName') && r.value) s.name = r.value;
        if (r.key === 'store_address' && r.value) s.address = r.value;
        if (r.key === 'store_phone' && r.value) s.phone = r.value;
        if (r.key === 'store_tax_number' && r.value) s.taxNumber = r.value;
        if ((r.key === 'store_return_policy' || r.key === 'store_invoiceFooter') && r.value) s.returnPolicy = r.value;
        if (r.key === 'store_logo' && r.value) s.logo = r.value;
      }
      return s;
    } catch (_) {
      return {
        name: 'محل محمد السعيد',
        address: 'القاهرة، مصر',
        phone: '01012345678',
        taxNumber: '',
        commercialRegister: '',
        logo: '',
        returnPolicy: 'البضاعة المباعة تستبدل وترد خلال 14 يوماً بحالتها الأصلية مصحوبة بالإيصال.'
      };
    }
  }

  /**
   * استرجاع الطابعات المتاحة بالنظام
   */
  async getPrinters() {
    try {
      if (typeof process !== 'undefined' && process.versions && process.versions.electron) {
        const { BrowserWindow } = require('electron');
        const win = BrowserWindow.getFocusedWindow() || BrowserWindow.getAllWindows()[0];
        if (win && win.webContents && win.webContents.getPrintersAsync) {
          const printers = await win.webContents.getPrintersAsync();
          return printers;
        }
      }
    } catch (err) {
      logger.warn('Could not query Electron native printers, returning standard printers:', err.message);
    }

    return [
      { name: 'الطابعة الافتراضية للنظام (Default)', isDefault: true, status: 0 },
      { name: 'طابعة الإيصالات الحرارية (Thermal POS 80mm)', isDefault: false, status: 0 },
      { name: 'Microsoft Print to PDF', isDefault: false, status: 0 }
    ];
  }

  /**
   * تنسيق التاريخ والوقت بصيغة 12 ساعة مع ص/م للطباعة
   */
  formatTime12h(dateInput) {
    if (!dateInput) return '—';
    const date = (dateInput instanceof Date) ? dateInput : new Date(dateInput);
    if (isNaN(date.getTime())) return String(dateInput);

    const hours = date.getHours();
    const minutes = date.getMinutes();
    const period = hours < 12 ? 'ص' : 'م';
    const hours12 = hours % 12 || 12;
    const hoursStr = String(hours12).padStart(2, '0');
    const minutesStr = String(minutes).padStart(2, '0');
    return `${hoursStr}:${minutesStr} ${period}`;
  }

  formatDateTime12h(dateInput) {
    if (!dateInput) return '—';
    let date;
    if (dateInput instanceof Date) {
      date = dateInput;
    } else {
      const str = String(dateInput).trim();
      // Parse 'YYYY-MM-DD HH:MM:SS' (SQLite localtime format) as local time explicitly
      const m = str.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?/);
      date = m
        ? new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0))
        : new Date(str);
    }
    if (isNaN(date.getTime())) return String(dateInput);

    const hours = date.getHours();
    const minutes = date.getMinutes();
    const period = hours < 12 ? 'ص' : 'م';
    const hours12 = hours % 12 || 12;
    const hoursStr = String(hours12).padStart(2, '0');
    const minutesStr = String(minutes).padStart(2, '0');

    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');

    return `${y}/${m}/${d} ${hoursStr}:${minutesStr} ${period}`;
  }

  /** ترجمة كود طريقة الدفع لأسم عربي واضح في المستندات المطبوعة */
  _paymentMethodLabel(method) {
    const map = {
      CASH: 'نقدي (كاش)',
      CARD: 'فيزا / بطاقة',
      VISA: 'فيزا / بطاقة',
      VISA_CARD: 'فيزا / بطاقة',
      INSTAPAY: 'إنستاباي / محفظة إلكترونية',
      VODAFONE_CASH: 'محفظة إلكترونية (فودافون كاش)',
      BANK_TRANSFER: 'تحويل بنكي',
      WALLET: 'محفظة إلكترونية',
      DEBT: 'آجل / دين'
    };
    const key = String(method || 'CASH').trim().toUpperCase();
    if (map[key]) return map[key];
    // لو القيمة وصلت عربي جاهز (من البيانات القديمة أو القوالب) — نرجعها كما هي
    return /[\u0600-\u06FF]/.test(method || '') ? method : 'نقدي (كاش)';
  }

  /**
   * 1. قالب الإيصال الحراري السريع 80mm (Thermal POS Receipt)
   */
  generateThermalReceipt80mm(data = {}) {
    // عرض الورق الفعلي: 58mm أو 80mm — المحتوى الداخلي بيكون أضيق شوية للهامش
    const paperMm = String(data.paperSize || this.getPrintPageSize('receipt')) === '58mm' ? 58 : 80;
    // عرض المحتوى = عرض الورق ناقص ~10mm (5mm هامش كل جهة) متمركز —
    // printable area بقى يطابق عرض الورق بعد ضبط التعريف
    const innerMm = paperMm === 58 ? 48 : 72;
    const store = this.getStoreSettings();
    const receiptNumber = data.receiptNumber || data.invoiceNumber || `REC-${Date.now().toString().slice(-6)}`;
    const dateStr = data.date ? this.formatDateTime12h(data.date) : this.formatDateTime12h(new Date());
    const cashier = data.cashierName || 'الكاشير الرئيسي';
    const customer = data.customerName ? `${data.customerName} (${data.customerPhone || ''})` : 'عميل نقدي';
    const items = data.items || [];
    const subtotal = Number(data.subtotal || data.totalAmount || 0);
    const discount = Number(data.discount || 0);
    const total = Number(data.totalAmount || (subtotal - discount));
    const paid = data.paidAmount !== undefined && data.paidAmount !== null ? Number(data.paidAmount) : total;
    const change = Math.max(0, paid - total);
    const remaining = Math.max(0, total - paid);
    const paymentMethod = this._paymentMethodLabel(data.paymentMethod);

    const itemRows = items.map((it, idx) => `
      <tr>
        <td style="padding: 4px 0; text-align: right;">${it.name || it.product_name || `صنف #${idx + 1}`}</td>
        <td style="padding: 4px 0; text-align: center;">${it.quantity || 1}</td>
        <td style="padding: 4px 0; text-align: left; font-family: monospace;">${Number(it.unit_price || it.price || 0).toFixed(2)}</td>
        <td style="padding: 4px 0; text-align: left; font-family: monospace; font-weight: bold;">${Number(it.total || ((it.quantity || 1) * (it.unit_price || it.price || 0))).toFixed(2)}</td>
      </tr>
    `).join('') || `<tr><td colspan="4" style="text-align: center; padding: 10px;">لا توجد أصناف</td></tr>`;

    // قالب مخصص من الإعدادات له الأولوية على القالب الافتراضي
    const customHtml = this._renderCustomPrintTemplate('RECEIPT', {
      page_size: 'auto',
      store_name: store.name, store_phone: store.phone, store_address: store.address,
      footer_text: store.returnPolicy,
      receipt_number: receiptNumber, date: dateStr.split(' ')[0] || dateStr,
      time: this.formatTime12h(data.date || new Date()),
      cashier, customer, payment_method: paymentMethod,
      items_rows: itemRows, items_count: items.length,
      subtotal: `${subtotal.toFixed(2)} ج.م`,
      discount: discount > 0 ? `${discount.toFixed(2)} ج.م` : '',
      total: `${total.toFixed(2)} ج.م`,
      paid: `${paid.toFixed(2)} ج.م`,
      change: change > 0 ? `${change.toFixed(2)} ج.م` : '',
      remaining: remaining > 0 ? `${remaining.toFixed(2)} ج.م` : ''
    });
    if (customHtml) {
      // القوالب المخصصة المحفوظة ممكن تكون مكتوب فيها 80mm/72mm ثابتين — نوحّدها مع المقاس الفعلي
      return String(customHtml)
        .replace(/size:\s*(?:80|58)mm\s*(?:auto)?\s*;/, `size: ${paperMm}mm auto;`)
        .replace(/width:\s*72mm/, `width: ${innerMm}mm`);
    }

    return `
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>إيصال استلام - ${receiptNumber}</title>
  <style>
    @page {
      margin: 0;
    }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      width: ${innerMm}mm;
      margin: 0 auto;
      padding: 6px 2px;
      direction: rtl;
      font-size: 12px;
      color: #000;
      background: #fff;
    }
    .text-center { text-align: center; }
    .text-right { text-align: right; }
    .text-left { text-align: left; }
    .bold { font-weight: bold; }
    .mono { font-family: 'Courier New', Courier, monospace; }
    .divider { border-top: 1px dashed #000; margin: 8px 0; }
    .double-divider { border-top: 2px solid #000; margin: 8px 0; }
    table { width: 100%; border-collapse: collapse; }
    .totals-table td { padding: 3px 0; }
    .barcode-box {
      margin: 10px 0 5px;
      text-align: center;
      letter-spacing: 4px;
      font-family: monospace;
      font-size: 14px;
      font-weight: bold;
    }
    @media print {
      body { width: ${innerMm}mm; }
      .no-print { display: none; }
    }
  </style>
</head>
<body>
  <div class="text-center">
    <h2 style="margin: 0; font-size: 16px;">${store.name}</h2>
    <div style="font-size: 11px; margin-top: 4px;">هاتف: <span dir="ltr">${store.phone}</span></div>
  </div>

  <div class="divider"></div>

  <div style="font-size: 11px;">
    <div><strong>رقم الإيصال:</strong> <span class="mono bold">${receiptNumber}</span></div>
    <div><strong>التاريخ:</strong> ${dateStr.split(' ')[0] || dateStr}</div>
    <div><strong>وقت الإنشاء:</strong> ${this.formatTime12h(data.date || new Date())}</div>
    <div><strong>الكاشير:</strong> ${cashier}</div>
    <div><strong>العميل:</strong> ${customer}</div>
  </div>

  <div class="divider"></div>

  <table>
    <thead>
      <tr style="border-bottom: 1px solid #000; font-size: 11px;">
        <th style="text-align: right; padding-bottom: 4px;">الصنف</th>
        <th style="text-align: center; padding-bottom: 4px;">العدد</th>
        <th style="text-align: left; padding-bottom: 4px;">السعر</th>
        <th style="text-align: left; padding-bottom: 4px;">الإجمالي</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>

  <div class="divider"></div>

  <table class="totals-table">
    <tr>
      <td>المجموع الفرعي:</td>
      <td class="text-left mono">${subtotal.toFixed(2)} ج.م</td>
    </tr>
    ${discount > 0 ? `
    <tr>
      <td>الخصم الممنوح:</td>
      <td class="text-left mono" style="color: #000;">- ${discount.toFixed(2)} ج.م</td>
    </tr>` : ''}
    <tr class="bold" style="font-size: 14px;">
      <td>الصافي النهائي:</td>
      <td class="text-left mono">${total.toFixed(2)} ج.م</td>
    </tr>
    <tr>
      <td>طريقة الدفع:</td>
      <td class="text-left">${paymentMethod}</td>
    </tr>
    <tr>
      <td>المبلغ المدفوع:</td>
      <td class="text-left mono">${paid.toFixed(2)} ج.م</td>
    </tr>
    ${remaining > 0 ? `
    <tr>
      <td>الباقي على العميل:</td>
      <td class="text-left mono bold" style="color: #000;">${remaining.toFixed(2)} ج.م</td>
    </tr>` : ''}
    ${change > 0 ? `
    <tr>
      <td>المبلغ المتبقي (فكة):</td>
      <td class="text-left mono bold">${change.toFixed(2)} ج.م</td>
    </tr>` : ''}
  </table>

  <div class="double-divider"></div>

  <div class="barcode-box">
    *${receiptNumber}*
  </div>

  <div class="text-center" style="font-size: 10px; margin-top: 8px;">
    <div>${store.returnPolicy}</div>
    <div style="margin-top: 6px; font-weight: bold;">شكراً لزيارتكم ونسعد بخدمتكم دائماً! 👔</div>
  </div>
</body>
</html>
    `.trim();
  }

  /**
   * 2. قالب الفاتورة الضريبية / الرسمية A4 (Official A4 Tax Invoice)
   */
  generateInvoiceA4(data = {}) {
    const store = this.getStoreSettings();
    const invoiceNumber = data.invoiceNumber || `INV-${Date.now().toString().slice(-6)}`;
    const invoiceDate = data.invoiceDate || data.date || toLocalDate();
    const customer = {
      name: data.customerName || 'عميل نقدي',
      phone: data.customerPhone || '—',
      address: data.customerAddress || '—',
      nationalId: data.customerNationalId || 'غير مسجل'
    };
    const items = data.items || [];
    const subtotal = Number(data.subtotal || data.totalAmount || 0);
    const discount = Number(data.discount || 0);
    const tax = Number(data.tax || 0);
    const total = Number(data.totalAmount !== undefined ? data.totalAmount : (subtotal - discount + tax));
    const paid = Number(data.paidAmount !== undefined ? data.paidAmount : (data.paidAdvance !== undefined ? data.paidAdvance : total));
    const remaining = Math.max(0, total - paid);
    const paymentStatus = remaining <= 0 ? 'مسددة بالكامل (PAID)' : (paid > 0 ? 'مسددة جزئياً' : 'غير مسددة (UNPAID)');
    const isMerged = !!data.isMerged;
    const rentalSubtotal = Number(data.rentalSubtotal || 0);
    const saleSubtotal = Number(data.saleSubtotal || 0);
    const invoiceTitle = data.invoiceTitle || (isMerged ? 'فاتورة شاملة مدمجة (تأجير + مبيعات)' : (data.isBooking ? 'فاتورة حجز وتأجير بدل' : 'فاتورة مبيعات رسمية'));
    const invoiceType = data.invoiceType || (isMerged ? 'عقد تأجير + فاتورة مبيعات موحدة' : (data.isBooking ? 'حجز وتأجير بدل ومستلزمات' : 'مبيعات مباشرة (POS)'));

    const itemRows = items.map((it, idx) => {
      const catBadge = it.itemCategory === 'SALE'
        ? '<span style="background:#d1fae5;color:#065f46;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:bold;margin-left:4px;">بيع</span>'
        : (it.itemCategory === 'RENTAL' ? '<span style="background:#dbeafe;color:#1e40af;padding:2px 6px;border-radius:4px;font-size:10px;font-weight:bold;margin-left:4px;">إيجار</span>' : '');
      return `
      <tr style="border-bottom: 1px solid #e5e7eb;">
        <td style="padding: 10px; text-align: center;">${idx + 1}</td>
        <td style="padding: 10px; font-family: monospace; font-size: 11px;">${it.code || it.sku || `ITEM-${idx + 1}`}</td>
        <td style="padding: 10px; font-weight: 600;">${catBadge}${it.name || it.product_name}</td>
        <td style="padding: 10px; text-align: center;">${it.quantity || 1}</td>
        <td style="padding: 10px; text-align: left; font-family: monospace;">${Number(it.unit_price || it.price || 0).toFixed(2)} ج.م</td>
        <td style="padding: 10px; text-align: left; font-family: monospace;">${Number(it.discount || 0).toFixed(2)} ج.م</td>
        <td style="padding: 10px; text-align: left; font-family: monospace; font-weight: bold;">${Number(it.total || ((it.quantity || 1) * (it.unit_price || it.price || 0))).toFixed(2)} ج.م</td>
      </tr>
    `;
    }).join('') || `<tr><td colspan="7" style="text-align: center; padding: 20px;">لا توجد أصناف مدرجة بالفاتورة</td></tr>`;

    // حجم الورق من الإعدادات — A4/A5/A6/Letter أو حراري 80mm/58mm
    const pageInfo = this._pageSizeCss('invoice');

    // قالب مخصص من الإعدادات له الأولوية على القالب الافتراضي
    const customHtml = this._renderCustomPrintTemplate('INVOICE', {
      page_size: pageInfo.css,
      store_name: store.name, store_address: store.address, store_phone: store.phone,
      store_logo: store.logo, footer_text: store.returnPolicy,
      invoice_number: invoiceNumber, invoice_date: invoiceDate,
      invoice_time: this.formatTime12h(data.created_at || data.createdAt || data.date || new Date()),
      invoice_title: invoiceTitle, invoice_type: invoiceType,
      payment_status: paymentStatus, payment_method: this._paymentMethodLabel(data.paymentMethod),
      cashier_name: data.cashierName || data.cashier_name || '',
      customer_name: customer.name, customer_phone: customer.phone,
      customer_address: customer.address, customer_national_id: customer.nationalId,
      booking_number: data.bookingNumber || '', sale_number: data.saleNumber || '',
      pickup_date: (data.pickupDate && data.pickupDate !== '—') ? data.pickupDate : '',
      return_due_date: (data.returnDueDate && data.returnDueDate !== '—') ? data.returnDueDate : '',
      warehouse_name: data.warehouseName || 'المخزن الرئيسي (المحل)',
      items_rows: itemRows, items_count: items.length,
      subtotal: `${subtotal.toFixed(2)} ج.م`,
      discount: discount > 0 ? `${discount.toFixed(2)} ج.م` : '',
      tax: tax > 0 ? `${tax.toFixed(2)} ج.م` : '',
      total: `${total.toFixed(2)} ج.م`,
      paid: `${paid.toFixed(2)} ج.م`,
      remaining: remaining > 0 ? `${remaining.toFixed(2)} ج.م` : '',
      deposit_amount: Number(data.depositAmount || 0) > 0 ? `${Number(data.depositAmount).toFixed(2)} ج.م` : ''
    });
    if (customHtml) return customHtml;

    return `
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>فاتورة ضريبية - ${invoiceNumber}</title>
  <style>
    @page {
      size: ${pageInfo.css};
      margin: ${pageInfo.thermal ? '2mm' : '15mm'};
    }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      direction: rtl;
      font-size: 13px;
      color: #1f2937;
      background: #fff;
      margin: 0;
      padding: 0;
      line-height: 1.5;
    }
    .header-table {
      width: 100%;
      border-bottom: 3px double #d4af37;
      padding-bottom: 15px;
      margin-bottom: 20px;
    }
    .info-grid {
      display: table;
      width: 100%;
      margin-bottom: 25px;
    }
    .info-col {
      display: table-cell;
      width: 50%;
      vertical-align: top;
      background: #f9fafb;
      padding: 15px;
      border-radius: 6px;
      border: 1px solid #e5e7eb;
    }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 25px;
    }
    .items-table th {
      background: #111827;
      color: #fff;
      padding: 10px;
      font-size: 12px;
    }
    .totals-box {
      width: 320px;
      float: left;
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      padding: 15px;
    }
    .totals-row {
      display: flex;
      justify-content: space-between;
      padding: 5px 0;
      font-size: 13px;
    }
    .signatures {
      clear: both;
      margin-top: 80px;
      display: table;
      width: 100%;
    }
    .sig-col {
      display: table-cell;
      width: 50%;
      text-align: center;
    }
    .sig-line {
      width: 200px;
      margin: 40px auto 5px;
      border-top: 1px solid #000;
    }
    .badge {
      display: inline-block;
      padding: 3px 8px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: bold;
    }
    .badge-paid { background: #d1fae5; color: #065f46; }
    .badge-partial { background: #fef3c7; color: #92400e; }
  </style>
</head>
<body>
  <!-- Header -->
  <table class="header-table">
    <tr>
      <td style="text-align: right; width: 60%; vertical-align: middle;">
        <div style="display: flex; align-items: center; gap: 12px;">
          ${store.logo ? `<img src="${store.logo}" alt="Logo" style="max-height: 56px; max-width: 90px; object-fit: contain; border-radius: 6px;">` : ''}
          <div>
            <h1 style="margin: 0; font-size: 22px; color: #111827;">${store.name}</h1>
            <div style="font-size: 12px; color: #4b5563; margin-top: 4px;">${store.address ? `${store.address} | ` : ''}هاتف: <span dir="ltr" style="font-weight: 600;">${store.phone}</span></div>
          </div>
        </div>
      </td>
      <td style="text-align: left; width: 40%; vertical-align: top;">
        <h2 style="margin: 0; color: #d4af37; font-size: 17px;">${invoiceTitle}</h2>
        <div style="margin-top: 5px;"><strong>رقم الفاتورة:</strong> <span style="font-family: monospace; font-weight: bold;">${invoiceNumber}</span></div>
        ${data.bookingNumber && data.saleNumber ? `<div style="font-size: 11px; color: #4b5563;"><strong>مرجع الحجز:</strong> <span style="font-family: monospace;">#${data.bookingNumber}</span> | <strong>البيع:</strong> <span style="font-family: monospace;">#${data.saleNumber}</span></div>` : ''}
        <div><strong>تاريخ الإصدار:</strong> ${invoiceDate}</div>
        <div><strong>وقت الإنشاء:</strong> ${this.formatTime12h(data.created_at || data.createdAt || data.date || new Date())}</div>
        <div><strong>حالة السداد:</strong> <span class="badge ${remaining <= 0 ? 'badge-paid' : 'badge-partial'}">${paymentStatus}</span></div>
      </td>
    </tr>
  </table>

  <!-- Customer & Billing Info -->
  <div class="info-grid">
    <div class="info-col" style="border-left: 10px solid #fff;">
      <h4 style="margin: 0 0 10px; color: #374151; font-size: 14px; border-bottom: 1px solid #e5e7eb; padding-bottom: 5px;">بيانات العميل (Customer Details)</h4>
      <div><strong>الاسم:</strong> ${customer.name}</div>
      <div><strong>رقم الهاتف:</strong> <span dir="ltr">${customer.phone}</span></div>
      <div><strong>الرقم القومي:</strong> ${customer.nationalId}</div>
      <div><strong>العنوان:</strong> ${customer.address}</div>
    </div>
    <div class="info-col">
      <h4 style="margin: 0 0 10px; color: #374151; font-size: 14px; border-bottom: 1px solid #e5e7eb; padding-bottom: 5px;">بيانات العملية والمخزن (Order Info)</h4>
      <div><strong>نوع الفاتورة:</strong> ${invoiceType}</div>
      <div><strong>طريقة السداد:</strong> ${this._paymentMethodLabel(data.paymentMethod)}</div>
      ${data.cashierName || data.cashier_name ? `<div><strong>صادرة من (الموظف):</strong> ${data.cashierName || data.cashier_name}</div>` : ''}
      ${data.pickupDate && data.pickupDate !== '—' ? `<div><strong>تاريخ استلام البدلة:</strong> ${data.pickupDate}</div>` : ''}
      ${data.returnDueDate && data.returnDueDate !== '—' ? `<div><strong>تاريخ الإرجاع المتوقع:</strong> ${data.returnDueDate}</div>` : ''}
      ${data.depositAmount !== undefined && Number(data.depositAmount) > 0 ? `<div><strong>مبلغ التأمين المسترد:</strong> ${Number(data.depositAmount).toFixed(2)} ج.م ${data.depositPaid > 0 ? '(مسدد)' : '(مستحق عند الاستلام)'}</div>` : ''}
      <div><strong>المخزن / الفرع:</strong> ${data.warehouseName || 'المخزن الرئيسي (المحل)'}</div>
    </div>
  </div>

  <!-- Items Table -->
  <table class="items-table">
    <thead>
      <tr>
        <th style="width: 40px;">م</th>
        <th style="width: 110px;">كود / باركود</th>
        <th style="text-align: right;">البيان والصنف والمقاس</th>
        <th style="width: 50px;">الكمية</th>
        <th style="width: 90px; text-align: left;">السعر</th>
        <th style="width: 70px; text-align: left;">الخصم</th>
        <th style="width: 100px; text-align: left;">الإجمالي</th>
      </tr>
    </thead>
    <tbody>
      ${itemRows}
    </tbody>
  </table>

  <!-- Totals Section -->
  <div>
    <div style="float: right; width: 50%; font-size: 12px; color: #6b7280; padding-top: 15px;">
      <strong>الشروط والأحكام:</strong>
      <ul style="padding-right: 18px; margin-top: 5px;">
        ${(data.isBooking || isMerged) ? `
          <li>يلتزم العميل بإرجاع قطع الإيجار في موعد الإرجاع المحدد أعلاه وبحالتها الأصلية دون تلف.</li>
          <li>مبلغ التأمين يُسترد بالكامل فور فحص سلامة البدلة ومشتملاتها عند إرجاعها للمحل.</li>
          <li>العربون المدفوع يخصم بالكامل من إجمالي الفاتورة، ويسدد الباقي عند الاستلام.</li>
        ` : ''}
        ${(!data.isBooking || isMerged) ? `
          <li>البضاعة المباعة ترد أو تستبدل خلال 14 يوماً من تاريخ الفاتورة بالحالة الأصلية.</li>
          <li>لا يتم استبدال أو استرجاع الإكسسوارات الشخصية بعد فتح الغلاف.</li>
        ` : ''}
      </ul>
    </div>

    <div class="totals-box">
      ${(isMerged && rentalSubtotal > 0 && saleSubtotal > 0) ? `
      <div class="totals-row" style="font-size: 12px; color: #1e40af;">
        <span>إجمالي قطع الإيجار:</span>
        <span style="font-family: monospace;">${rentalSubtotal.toFixed(2)} ج.م</span>
      </div>
      <div class="totals-row" style="font-size: 12px; color: #065f46;">
        <span>إجمالي أصناف المبيعات:</span>
        <span style="font-family: monospace;">${saleSubtotal.toFixed(2)} ج.م</span>
      </div>` : ''}
      <div class="totals-row">
        <span>المجموع الفرعي:</span>
        <span style="font-family: monospace;">${subtotal.toFixed(2)} ج.م</span>
      </div>
      ${discount > 0 ? `
      <div class="totals-row" style="color: #dc2626;">
        <span>إجمالي الخصم:</span>
        <span style="font-family: monospace;">- ${discount.toFixed(2)} ج.م</span>
      </div>` : ''}
      ${tax > 0 ? `
      <div class="totals-row">
        <span>ضريبة القيمة المضافة:</span>
        <span style="font-family: monospace;">+ ${tax.toFixed(2)} ج.م</span>
      </div>` : ''}
      <div class="totals-row" style="border-top: 2px solid #111827; margin-top: 6px; padding-top: 8px; font-weight: bold; font-size: 15px;">
        <span>الصافي الإجمالي:</span>
        <span style="font-family: monospace; color: #d4af37;">${total.toFixed(2)} ج.م</span>
      </div>
      <div class="totals-row" style="font-size: 12px;">
        <span>إجمالي المسدد:</span>
        <span style="font-family: monospace; font-weight: bold;">${paid.toFixed(2)} ج.م</span>
      </div>
      ${remaining > 0 ? `
      <div class="totals-row" style="font-size: 12px; color: #dc2626; font-weight: bold;">
        <span>المتبقي المطلوب:</span>
        <span style="font-family: monospace;">${remaining.toFixed(2)} ج.م</span>
      </div>` : ''}
      ${Number(data.depositAmount || 0) > 0 ? `
      <div class="totals-row" style="color: #b45309; border-top: 1px dashed #d1d5db; margin-top: 4px; padding-top: 4px; font-size: 12px;">
        <span>التأمين المسترد:</span>
        <span style="font-family: monospace; font-weight: bold;">${Number(data.depositAmount).toFixed(2)} ج.م</span>
      </div>` : ''}
    </div>
  </div>

  <!-- Signatures -->
  <div class="signatures">
    <div class="sig-col">
      <div>توقيع واستلام العميل</div>
      <div class="sig-line"></div>
    </div>
    <div class="sig-col">
      <div>ختم وتوقيع إدارة المبيعات</div>
      <div class="sig-line"></div>
    </div>
  </div>
</body>
</html>
    `.trim();
  }

  /**
   * 3. قالب عقد تأجير البدلة وإقرار استلام الأمانات A4 (Rental Contract & Escrow Guarantee)
   */
  generateRentalContractA4(data = {}) {
    const store = this.getStoreSettings();
    const contractNumber = data.contractNumber || data.bookingNumber || `CON-${Date.now().toString().slice(-6)}`;
    const contractDate = data.contractDate || toLocalDate();
    const customer = {
      name: data.customerName || 'عميل محترم',
      phone: data.customerPhone || '01000000000',
      altPhone: data.customerAltPhone || 'غير مدخل',
      nationalId: data.customerNationalId || 'غير مسجل',
      address: data.customerAddress || 'جمهورية مصر العربية'
    };
    const booking = {
      eventDate: data.eventDate || 'غير محدد',
      pickupDate: data.pickupDate || 'غير محدد',
      returnDueDate: data.returnDueDate || 'غير محدد',
      notes: data.notes || 'لا توجد ملاحظات خاصة'
    };

    const items = data.items || [];
    const totalRental = Number(data.totalRental !== undefined ? data.totalRental : (data.total_rental_amount !== undefined ? data.total_rental_amount : data.finalAmount || 0));
    const discount = Number(data.discount !== undefined ? data.discount : (data.discountAmount !== undefined ? data.discountAmount : data.discount_amount || 0));
    const finalAmount = data.finalAmount !== undefined ? Number(data.finalAmount) : Math.max(0, totalRental - discount);
    const paidAdvance = Number(data.paidAdvance !== undefined ? data.paidAdvance : (data.paidAmount !== undefined ? data.paidAmount : data.paid_amount || 0));
    const remainingRental = Math.max(0, finalAmount - paidAdvance);
    const depositAmount = Number(data.totalDeposit || data.depositAmount || 0);
    const depositPaid = Number(data.depositPaid || 0);
    const lateFeePerDay = Number(data.lateFeePerDay || 300);

    const suitRows = items.map((it, idx) => `
      <tr style="border-bottom: 1px solid #e5e7eb;">
        <td style="padding: 10px; text-align: center;">${idx + 1}</td>
        <td style="padding: 10px; font-weight: bold;">${it.suit_name || it.model_name || it.name || 'بدلة زفاف كاملة'}</td>
        <td style="padding: 10px; font-family: monospace;">${it.unit_barcode || it.barcode || 'SUIT-001'}</td>
        <td style="padding: 10px; text-align: center;">${it.size_name || it.size || '50'}</td>
        <td style="padding: 10px; text-align: left; font-family: monospace;">${Number(it.rental_price || 0).toFixed(2)} ج.م</td>
        <td style="padding: 10px; text-align: left; font-family: monospace; font-weight: bold; color: #b45309;">${Number(it.deposit_amount || it.deposit_price || 0).toFixed(2)} ج.م</td>
      </tr>
    `).join('') || `<tr><td colspan="6" style="text-align: center; padding: 15px;">لا توجد قطع مؤجرة محددة</td></tr>`;

    // حجم الورق من الإعدادات — A4/A5/A6/Letter أو حراري 80mm/58mm
    const pageInfo = this._pageSizeCss('contract');

    // قالب مخصص من الإعدادات له الأولوية على القالب الافتراضي
    const customHtml = this._renderCustomPrintTemplate('CONTRACT', {
      page_size: pageInfo.css,
      store_name: store.name, store_phone: store.phone, store_address: store.address,
      footer_text: store.returnPolicy,
      contract_number: contractNumber, contract_date: contractDate,
      contract_time: this.formatTime12h(data.created_at || data.createdAt || data.date || new Date()),
      customer_name: customer.name, customer_phone: customer.phone,
      customer_alt_phone: customer.altPhone, customer_national_id: customer.nationalId,
      customer_address: customer.address,
      event_date: booking.eventDate, pickup_date: booking.pickupDate,
      return_due_date: booking.returnDueDate, notes: booking.notes,
      items_rows: suitRows, items_count: items.length,
      total_rental: `${totalRental.toFixed(2)} ج.م`,
      discount: discount > 0 ? `${discount.toFixed(2)} ج.م` : '',
      final_amount: `${finalAmount.toFixed(2)} ج.م`,
      paid_advance: `${paidAdvance.toFixed(2)} ج.م`,
      remaining_rental: `${remainingRental.toFixed(2)} ج.م`,
      deposit_amount: `${depositAmount.toFixed(2)} ج.م`,
      deposit_paid_status: depositPaid > 0 ? 'مدفوع' : 'مستحق',
      late_fee_per_day: `${lateFeePerDay} ج.م`
    });
    if (customHtml) return customHtml;

    return `
<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
  <meta charset="UTF-8">
  <title>عقد تأجير بدلة وإقرار أمانات - ${contractNumber}</title>
  <style>
    @page {
      size: ${pageInfo.css};
      margin: ${pageInfo.thermal ? '2mm' : '15mm'};
    }
    body {
      font-family: 'Segoe UI', Tahoma, Arial, sans-serif;
      direction: rtl;
      font-size: 12px;
      color: #1f2937;
      background: #fff;
      margin: 0;
      padding: 0;
      line-height: 1.5;
    }
    .header-box {
      border-bottom: 2px solid #d4af37;
      padding-bottom: 10px;
      margin-bottom: 15px;
      display: table;
      width: 100%;
    }
    .header-cell {
      display: table-cell;
      vertical-align: middle;
    }
    .title-banner {
      background: #111827;
      color: #d4af37;
      text-align: center;
      padding: 8px;
      border-radius: 4px;
      margin-bottom: 15px;
      font-size: 15px;
      font-weight: bold;
      letter-spacing: 0.5px;
    }
    .grid-2 {
      display: table;
      width: 100%;
      margin-bottom: 15px;
    }
    .grid-col {
      display: table-cell;
      width: 50%;
      vertical-align: top;
      background: #fdfdfd;
      border: 1px solid #e5e7eb;
      border-radius: 6px;
      padding: 12px;
    }
    .data-table {
      width: 100%;
      border-collapse: collapse;
      margin-bottom: 15px;
    }
    .data-table th {
      background: #f3f4f6;
      color: #111827;
      padding: 8px 10px;
      font-size: 11px;
      border-bottom: 2px solid #d1d5db;
    }
    .escrow-box {
      background: #fffbeb;
      border: 1px solid #fde68a;
      border-right: 4px solid #d97706;
      padding: 12px;
      border-radius: 4px;
      margin-bottom: 15px;
      font-size: 11.5px;
      color: #78350f;
    }
    .terms-box {
      background: #f9fafb;
      border: 1px solid #e5e7eb;
      padding: 10px 14px;
      border-radius: 6px;
      margin-bottom: 20px;
      font-size: 11px;
    }
    .terms-box ol {
      margin: 5px 0 0;
      padding-right: 20px;
    }
    .terms-box li {
      margin-bottom: 4px;
    }
    .signatures-table {
      width: 100%;
      margin-top: 25px;
    }
    .sig-block {
      width: 50%;
      text-align: center;
      vertical-align: top;
    }
    .sig-line {
      width: 180px;
      border-top: 1px solid #000;
      margin: 35px auto 4px;
    }
    .badge {
      display: inline-block;
      padding: 2px 6px;
      border-radius: 4px;
      font-size: 10px;
      font-weight: bold;
    }
  </style>
</head>
<body>
  <!-- Header -->
  <div class="header-box">
    <div class="header-cell" style="width: 60%; text-align: right;">
      <h2 style="margin: 0; font-size: 18px; color: #111827;">${store.name}</h2>
      <div style="font-size: 12px; color: #4b5563; margin-top: 4px;">هاتف: <span dir="ltr" style="font-weight: 600;">${store.phone}</span></div>
    </div>
    <div class="header-cell" style="width: 40%; text-align: left;">
      <div style="font-size: 12px;"><strong>رقم العقد:</strong> <span style="font-family: monospace; font-weight: bold; color: #d4af37;">${contractNumber}</span></div>
      <div style="font-size: 11px; color: #4b5563;">تاريخ التحرير: ${contractDate}</div>
      <div style="font-size: 11px; color: #4b5563;">وقت الإنشاء: ${this.formatTime12h(data.created_at || data.createdAt || data.date || new Date())}</div>
    </div>
  </div>

  <div class="title-banner">
    عقد واتفاقية استئجار بدلة رجالي وإقرار استلام أمانات (Rental Contract & Escrow Guarantee)
  </div>

  <!-- Parties & Dates Info -->
  <div class="grid-2">
    <div class="grid-col" style="border-left: 8px solid #fff;">
      <h4 style="margin: 0 0 8px; font-size: 13px; color: #111827; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px;">الطرف الثاني (المستأجر)</h4>
      <div><strong>الاسم الكامل:</strong> ${customer.name}</div>
      <div><strong>الرقم القومي:</strong> <span style="font-family: monospace;">${customer.nationalId}</span></div>
      <div><strong>الهاتف الأساسي:</strong> <span dir="ltr">${customer.phone}</span></div>
      <div><strong>الهاتف البديل:</strong> <span dir="ltr">${customer.altPhone}</span></div>
      <div><strong>محل الإقامة:</strong> ${customer.address}</div>
    </div>
    <div class="grid-col">
      <h4 style="margin: 0 0 8px; font-size: 13px; color: #111827; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px;">مواعيد الحجز والمناسبة</h4>
      <div><strong>تاريخ المناسبة (الزفاف):</strong> <span style="font-weight: bold;">${booking.eventDate}</span></div>
      <div><strong>تاريخ استلام البدلة:</strong> ${booking.pickupDate}</div>
      <div><strong>تاريخ الإرجاع المحدد:</strong> <span style="font-weight: bold; color: #dc2626;">${booking.returnDueDate}</span></div>
      <div><strong>ملاحظات التجهيز:</strong> ${booking.notes}</div>
    </div>
  </div>

  <!-- Rented Items Table -->
  <table class="data-table">
    <thead>
      <tr>
        <th style="width: 30px;">#</th>
        <th style="text-align: right;">موديل البدلة / الملحقات</th>
        <th style="width: 120px;">الباركود التسلسلي</th>
        <th style="width: 60px;">المقاس</th>
        <th style="width: 100px; text-align: left;">قيمة الإيجار</th>
        <th style="width: 110px; text-align: left;">مبلغ التأمين (الأمانة)</th>
      </tr>
    </thead>
    <tbody>
      ${suitRows}
    </tbody>
    <tfoot>
      <tr style="background: #f9fafb; font-weight: bold; border-top: 2px solid #d1d5db;">
        <td colspan="4" style="padding: 10px; text-align: right;">إجمالي قيمة الإيجار:</td>
        <td style="padding: 10px; text-align: left; font-family: monospace;">${totalRental.toFixed(2)} ج.م</td>
        <td style="padding: 10px; text-align: left; font-family: monospace; color: #b45309;">${depositAmount.toFixed(2)} ج.م</td>
      </tr>
      ${discount > 0 ? `
      <tr style="background: #fff; font-weight: bold; color: #059669;">
        <td colspan="4" style="padding: 6px 10px; text-align: right;">الخصم الممنوح:</td>
        <td style="padding: 6px 10px; text-align: left; font-family: monospace;">-${discount.toFixed(2)} ج.م</td>
        <td></td>
      </tr>
      <tr style="background: #f3f4f6; font-weight: bold; font-size: 13px;">
        <td colspan="4" style="padding: 8px 10px; text-align: right;">الصافي بعد الخصم:</td>
        <td style="padding: 8px 10px; text-align: left; font-family: monospace; color: #111827;">${finalAmount.toFixed(2)} ج.م</td>
        <td></td>
      </tr>
      ` : ''}
    </tfoot>
  </table>

  <!-- Financial Summary -->
  <div style="background: #f3f4f6; border-radius: 6px; padding: 10px 14px; margin-bottom: 15px; display: table; width: 100%;">
    <div style="display: table-cell; width: ${discount > 0 ? '20%' : '25%'};">
      <span style="color: #4b5563;">إجمالي الإيجار:</span>
      <strong style="font-family: monospace; color: #111827;">${totalRental.toFixed(2)} ج.م</strong>
    </div>
    ${discount > 0 ? `
    <div style="display: table-cell; width: 20%;">
      <span style="color: #059669;">الخصم:</span>
      <strong style="font-family: monospace; color: #059669;">-${discount.toFixed(2)} ج.م</strong>
    </div>
    <div style="display: table-cell; width: 20%;">
      <span style="color: #111827;">الصافي:</span>
      <strong style="font-family: monospace; color: #111827;">${finalAmount.toFixed(2)} ج.م</strong>
    </div>
    ` : ''}
    <div style="display: table-cell; width: ${discount > 0 ? '20%' : '25%'};">
      <span style="color: #4b5563;">العربون المدفوع:</span>
      <strong style="font-family: monospace; color: #059669;">${paidAdvance.toFixed(2)} ج.م</strong>
    </div>
    <div style="display: table-cell; width: ${discount > 0 ? '20%' : '25%'};">
      <span style="color: #4b5563;">باقي الإيجار:</span>
      <strong style="font-family: monospace; color: #dc2626;">${remainingRental.toFixed(2)} ج.م</strong>
    </div>
    <div style="display: table-cell; width: ${discount > 0 ? '20%' : '25%'};">
      <span style="color: #4b5563;">التأمين (الأمانة):</span>
      <strong style="font-family: monospace; color: #b45309;">${depositAmount.toFixed(2)} ج.م</strong>
    </div>
  </div>

  <!-- Escrow Legal Guarantee Clause (ADR-011) -->
  <div class="escrow-box">
    <strong>🛡️ إقرار أمانات واسترداد التأمين (Security Escrow Acknowledgment):</strong><br>
    يقر المستأجر المذكور أعلاه بسداد مبلغ التأمين الموضح وقدره <strong>(${depositAmount.toFixed(2)} ج.م)</strong> كأمانة نقدية تحت يد الطرف الأول، وتتعهد إدارة المحل برد هذا التأمين بالكامل فور تسليم البدلة وملحقاتها في الموعد المحدد بالحالة الأصلية السليمة.
  </div>

  <!-- Terms and Conditions -->
  <div class="terms-box">
    <strong>الشروط والأحكام والالتزامات القانونية:</strong>
    <ol>
      <li>يلتزم المستأجر بإرجاع البدلة في موعد أقصاه تاريخ الإرجاع المحدد أعلاه.</li>
      <li>في حالة التأخر عن موعد الإرجاع، تطبق غرامة تأخير قدرها <strong>(${lateFeePerDay} ج.م)</strong> عن كل يوم تأخير وتخصم تلقائياً من مبلغ التأمين.</li>
      <li>المستأجر مسئول مسئولية قانونية ومدنية كاملة عن أي تلفيات (حروق، تمزق، بقع غير قابلة للإزالة) ويلتزم بسداد قيمة الإصلاح أو تكلفة البدلة بالكامل.</li>
      <li>لا يعتد بأي تعديلات في المقاسات أو قص الأقمشة دون إشراف ترزي وموافقة إدارة المحل الرسمية.</li>
    </ol>
  </div>

  <!-- Signatures Block -->
  <table class="signatures-table">
    <tr>
      <td class="sig-block">
        <div><strong>الطرف الثاني (المستأجر المقر بما فيه)</strong></div>
        <div style="font-size: 10px; color: #6b7280;">أقر بأنني استلمت البدلة بحالة ممتازة ومطابقة للمقاس</div>
        <div class="sig-line"></div>
        <div>الاسم: .......................................</div>
      </td>
      <td class="sig-block">
        <div><strong>الطرف الأول (إدارة المحل والخزينة)</strong></div>
        <div style="font-size: 10px; color: #6b7280;">خاتم وتوقيع استلام العربون والأمانات</div>
        <div class="sig-line"></div>
        <div>التوقيع والختم: .......................................</div>
      </td>
    </tr>
  </table>
</body>
</html>
    `.trim();
  }

  /**
   * 4. تنفيذ أمر الطباعة أو استخراج المستند
   */
  async printDocument({ html, printerName = null, silent = false, pageSize = 'A4', copies = 1, copyDelayMs = 0 } = {}) {
    if (!html || !html.trim()) {
      throw new Error('محتوى المستند المراد طباعته فارغ.');
    }

    try {
      if (typeof process !== 'undefined' && process.versions && process.versions.electron) {
        const { BrowserWindow } = require('electron');
        const printWin = new BrowserWindow({
          show: false,
          webPreferences: { nodeIntegration: false, contextIsolation: true }
        });

        await printWin.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);

        let thermalPageSize = null;
        if (pageSize === '80mm' || pageSize === '58mm') {
          // قيس ارتفاع المحتوى الفعلي من body.scrollHeight فقط —
          // documentElement.scrollHeight بيرجّع ارتفاع نافذة الطباعة مش المحتوى
          // (ده كان سبب الفراغ الفاضي فوق وتحت الورق الحراري)
          const paperMmNum = pageSize === '58mm' ? 58 : 80;
          let contentHeightMicrons = 0;
          try {
            const hPx = await printWin.webContents.executeJavaScript(
              'Math.ceil(document.body ? document.body.scrollHeight : document.documentElement.scrollHeight)'
            );
            if (hPx > 0) {
              // +8mm سفلياً — آخر ~4mm من الصفحة مش بتتطبع في الطابعات الحرارية
              // فكان ذيل الفاتورة بيختفي؛ والـ 2mm زيادة عشان أمان
              const pageHeightMm = Math.ceil(hPx * 0.264583) + 8;
              contentHeightMicrons = pageHeightMm * 1000;
              logger.info(`Thermal print layout: content=${hPx}px -> page=${paperMmNum}mm x ${pageHeightMm}mm`);
              // احقن @page بالارتفاع المقاس بالظبط — قيمة "auto" كارتفاع غير صالحة
              // في CSS فكانت بتتلغي القاعدة كلها وترجع الصفحة لحجم Letter الافتراضي
              // (ده سبب التغذية اللامتناهية والمحتوى خارج المنتصف)
              // @media print بيورّث نفس الـ margin من القاعدة الأساسية —
              // مفيش حاجة إضافية محتاجينها هنا
              await printWin.webContents.executeJavaScript(
                `(() => { const st = document.createElement('style'); st.textContent = '@page { size: ${paperMmNum}mm ${pageHeightMm}mm; margin: 0; }'; document.head.appendChild(st); return true; })()`
              );
            }
          } catch (_) {}
          thermalPageSize = {
            width: paperMmNum * 1000,
            height: contentHeightMicrons > 10000 ? Math.min(contentHeightMicrons, 2000000) : 200000
          };
        }

        const printOptions = {
          silent: !!silent,
          printBackground: true,
          deviceName: printerName || '',
          margins: { marginType: 'none' }
        };
        if (thermalPageSize) {
          printOptions.pageSize = thermalPageSize;
        } else if (['A4', 'A5', 'A6', 'Letter', 'Legal'].includes(pageSize)) {
          printOptions.pageSize = pageSize;
        } else {
          printOptions.pageSize = 'A4';
        }

        const totalCopies = Math.max(1, Math.min(10, parseInt(copies, 10) || 1));
        const delayMs = Math.max(0, Math.min(60000, parseInt(copyDelayMs, 10) || 0));

        const printOnce = () => new Promise((resolve) => {
          printWin.webContents.print(printOptions, (success, errorType) => {
            logger.info(`Print job finished: success=${success} errorType=${errorType || 'none'} printer="${printerName || 'Default'}" pageSize=${pageSize}`);
            if (!success && errorType && errorType !== 'cancelled') {
              logger.warn(`Electron print finished with issue: ${errorType}`);
            }
            resolve({
              success: true,
              printed: !!success,
              errorType: errorType || null,
              pageSize,
              printerName: printerName || 'Default',
              printedAt: toLocalDateTime()
            });
          });
        });

        return (async () => {
          let lastResult = null;
          for (let i = 0; i < totalCopies; i++) {
            lastResult = await printOnce();
            if (i < totalCopies - 1) {
              if (delayMs > 0) await new Promise(r => setTimeout(r, delayMs));
              // مهلة قصيرة إضافية بين النسخ حتى لا تتزاحم أوامر الطباعة على الطابعة
              else await new Promise(r => setTimeout(r, 400));
            }
          }
          printWin.close();
          if (lastResult) lastResult.copies = totalCopies;
          return lastResult;
        })();
      }
    } catch (err) {
      logger.warn('Direct Electron silent printing not available in current environment:', err.message);
    }

    // Standard headless / simulator fallback
    return {
      success: true,
      html,
      pageSize,
      printerName: printerName || 'Default',
      printedAt: toLocalDateTime()
    };
  }
}

const printingService = new PrintingService();

module.exports = {
  PrintingService,
  printingService
};

