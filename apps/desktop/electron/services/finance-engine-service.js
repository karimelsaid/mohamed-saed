const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { FinanceRepository } = require('../database/repositories/finance-repo');
const { logger } = require('../logging/logger');
const { toLocalDate, toLocalDateCompact, toLocalDateTime } = require('../utils/local-time');

class FinanceEngineService {
  constructor(dbConn = dbConnection, financeRepo = null) {
    this.dbConn = dbConn;
    this.financeRepo = financeRepo || new FinanceRepository(dbConn);
  }

  // =========================================================================
  // 1. CASH SESSIONS LIFECYCLE (دورة حياة جلسات الصندوق والوردية)
  // =========================================================================

  /**
   * إثراء تفاصيل الحركة النقدية ببيانات العميل، المنتجات المحجوزة، الملاحظات، وطريقة الدفع الدقيقة
   */
  enrichTransaction(t) {
    let customerName = '-';
    let customerPhone = '';
    let refNumber = '-';
    let paymentMethod = 'CASH';
    let generalNotes = '';
    let pickupDate = '';
    let returnDate = '';
    let bookingStatus = '';
    let items = [];

    // استنتاج طريقة الدفع من التصنيف أو البيان
    if (['VODAFONE_CASH', 'INSTAPAY', 'VISA_CARD', 'BANK_TRANSFER', 'CASH'].includes(t.category)) {
      paymentMethod = t.category;
    } else if (t.notes && (t.notes.includes('VODAFONE_CASH') || t.notes.includes('فودافون') || t.notes.includes('VODAFONE'))) {
      paymentMethod = 'VODAFONE_CASH';
    } else if (t.notes && (t.notes.includes('INSTAPAY') || t.notes.includes('إنستاباي') || t.notes.includes('انستاباي'))) {
      paymentMethod = 'INSTAPAY';
    } else if (t.notes && (t.notes.includes('VISA_CARD') || t.notes.includes('بطاقة') || t.notes.includes('فيزا'))) {
      paymentMethod = 'VISA_CARD';
    } else if (t.notes && (t.notes.includes('BANK_TRANSFER') || t.notes.includes('تحويل'))) {
      paymentMethod = 'BANK_TRANSFER';
    }

    // محاولة استخراج معرّف الحجز إذا لم يكن مسجلاً في reference_id مباشرة
    let bookingId = (t.reference_type === 'BOOKING') ? t.reference_id : null;
    let saleId = (t.reference_type === 'SALE') ? t.reference_id : null;
    let saleReturnId = (t.reference_type === 'SALE_RETURN') ? t.reference_id : null;
    let expenseId = (t.reference_type === 'EXPENSE') ? t.reference_id : null;

    if (!bookingId && !saleId && !expenseId && t.notes) {
      // فحص وجود رقم حجز في البيان مثل #BK-2026-0001 أو #BKG-1 أو #1
      const bkgMatch = t.notes.match(/#(BK-[\w-]+|\d+)/i) || t.notes.match(/#(BKG-[\w-]+|\d+)/i);
      if (bkgMatch) {
        const rawCode = bkgMatch[1];
        try {
          const bRow = this.dbConn.get(
            'SELECT id FROM bookings WHERE booking_number = ? OR id = ?',
            [rawCode, Number(rawCode) || -1]
          );
          if (bRow) bookingId = bRow.id;
        } catch (_) {}
      }
    }

    // جلب بيانات الحجز والعقد والمنتجات المرتبطة
    if (bookingId) {
      try {
        const b = this.dbConn.get(`
          SELECT b.id, b.booking_number, b.customer_id, b.customer_alias,
                 b.pickup_date, b.return_due_date, b.status, b.notes,
                 c.name as cust_name, c.phone as cust_phone
          FROM bookings b
          LEFT JOIN customers c ON c.id = b.customer_id
          WHERE b.id = ?
        `, [bookingId]);

        if (b) {
          refNumber = b.booking_number ? `#${b.booking_number}` : `#${b.id}`;
          customerName = b.customer_alias || b.cust_name || 'عميل حجز';
          customerPhone = b.cust_phone || '';
          pickupDate = b.pickup_date || '';
          returnDate = b.return_due_date || '';
          bookingStatus = b.status || '';
          generalNotes = b.notes || '';

          // جلب القطع والمنتجات المحجوزة في هذا العقد مع أسمائها ومقاساتها الحقيقية
          const bItems = this.dbConn.all(`
            SELECT bi.id, bi.item_type, bi.rental_price, bi.tailoring_notes,
                   COALESCE(sm.name, up.name, p.name, 'قطعة حجز') as model_name,
                   COALESCE(su_s.name, pv_s.name, ups.name, '') as size,
                   COALESCE(col.name, pv_col.name, '') as color
            FROM booking_items bi
            LEFT JOIN suit_units su ON su.id = bi.suit_unit_id
            LEFT JOIN suit_models sm ON sm.id = su.suit_model_id
            LEFT JOIN sizes su_s ON su_s.id = su.size_id
            LEFT JOIN colors col ON col.id = COALESCE(su.color_id, sm.color_id)
            LEFT JOIN product_variants upv ON upv.id = su.product_variant_id
            LEFT JOIN products up ON up.id = upv.product_id
            LEFT JOIN sizes ups ON ups.id = upv.size_id
            LEFT JOIN product_variants pv ON pv.id = bi.product_variant_id
            LEFT JOIN products p ON p.id = pv.product_id
            LEFT JOIN sizes pv_s ON pv_s.id = pv.size_id
            LEFT JOIN colors pv_col ON pv_col.id = pv.color_id
            WHERE bi.booking_id = ?
          `, [bookingId]);

          items = (bItems || []).map(it => ({
            type: it.item_type === 'SUIT' ? 'بدلة كاملة' : (it.item_type === 'SHOE' ? 'حذاء' : (it.item_type || 'قطعة')),
            name: it.model_name || 'موديل بدلة',
            size: it.size || '',
            color: it.color || '',
            price: it.rental_price || 0,
            notes: it.tailoring_notes || ''
          }));
        }
      } catch (_) {}
    }
    // جلب بيانات فاتورة المبيعات والأصناف المباعة
    else if (saleId) {
      try {
        const s = this.dbConn.get(`
          SELECT s.id, s.sale_number, s.customer_id, s.booking_id, s.payment_method, s.customer_name as sale_cust_name,
                 c.name as cust_name, c.phone as cust_phone,
                 b.booking_number, b.pickup_date, b.return_due_date, b.customer_alias as b_alias,
                 bc.name as b_cust_name, bc.phone as b_cust_phone
          FROM sales s
          LEFT JOIN customers c ON c.id = s.customer_id
          LEFT JOIN bookings b ON s.booking_id = b.id
          LEFT JOIN customers bc ON bc.id = b.customer_id
          WHERE s.id = ?
        `, [saleId]);

        if (s) {
          // العميل قد يكون فارغاً في فاتورة البيع المدمجة مع حجز — نرجع لعميل الحجز
          // أولوية الاسم: لقطة المعاملة (sales.customer_name) ثم alias الحجز ثم الاسم الرسمي
          refNumber = s.sale_number ? `#${s.sale_number}` : `#${s.id}`;
          customerName = s.sale_cust_name || s.b_alias || s.cust_name || s.b_cust_name || 'عميل نقدي';
          customerPhone = s.cust_phone || s.b_cust_phone || '';
          if (s.booking_number) {
            refNumber += ` (حجز #${s.booking_number})`;
            if (!pickupDate) pickupDate = s.pickup_date || '';
            if (!returnDate) returnDate = s.return_due_date || '';
          }
          if (s.payment_method) paymentMethod = s.payment_method;

          const sItems = this.dbConn.all(`
            SELECT si.quantity, si.unit_price, si.total_price,
                   COALESCE(sm.name, up.name, p.name, 'صنف مباع') as item_name
            FROM sale_items si
            LEFT JOIN suit_units su ON su.id = si.suit_unit_id
            LEFT JOIN suit_models sm ON sm.id = su.suit_model_id
            LEFT JOIN product_variants upv ON upv.id = su.product_variant_id
            LEFT JOIN products up ON up.id = upv.product_id
            LEFT JOIN product_variants pv ON pv.id = si.product_variant_id
            LEFT JOIN products p ON p.id = pv.product_id
            WHERE si.sale_id = ?
          `, [saleId]);

          items = (sItems || []).map(it => ({
            type: 'مبيعات',
            name: it.item_name || 'صنف مباع',
            size: '',
            color: '',
            price: it.unit_price || 0,
            qty: it.quantity || 1,
            notes: `الكمية: ${it.quantity || 1}`
          }));

          // في الفاتورة المدمجة مع حجز: نُظهر أيضاً الأصناف المؤجرة ضمن نفس الحركة
          if (s.booking_id) {
            const bItems = this.dbConn.all(`
              SELECT bi.id, bi.item_type, bi.rental_price, bi.tailoring_notes,
                     COALESCE(sm.name, up.name, p.name, 'قطعة حجز') as model_name,
                     COALESCE(su_s.name, pv_s.name, ups.name, '') as size,
                     COALESCE(col.name, pv_col.name, '') as color
              FROM booking_items bi
              LEFT JOIN suit_units su ON su.id = bi.suit_unit_id
              LEFT JOIN suit_models sm ON sm.id = su.suit_model_id
              LEFT JOIN sizes su_s ON su_s.id = su.size_id
              LEFT JOIN colors col ON col.id = COALESCE(su.color_id, sm.color_id)
              LEFT JOIN product_variants upv ON upv.id = su.product_variant_id
              LEFT JOIN products up ON up.id = upv.product_id
              LEFT JOIN sizes ups ON ups.id = upv.size_id
              LEFT JOIN product_variants pv ON pv.id = bi.product_variant_id
              LEFT JOIN products p ON p.id = pv.product_id
              LEFT JOIN sizes pv_s ON pv_s.id = pv.size_id
              LEFT JOIN colors pv_col ON pv_col.id = pv.color_id
              WHERE bi.booking_id = ?
            `, [s.booking_id]);

            items = items.concat((bItems || []).map(it => ({
              type: it.item_type === 'SUIT' ? 'بدلة كاملة (إيجار)' : (it.item_type === 'SHOE' ? 'حذاء (إيجار)' : (it.item_type || 'قطعة') + ' (إيجار)'),
              name: it.model_name || 'موديل بدلة',
              size: it.size || '',
              color: it.color || '',
              price: it.rental_price || 0,
              notes: it.tailoring_notes || ''
            })));
          }
        }
      } catch (_) {}
    }
    // جلب بيانات مرتجع المبيعات — قد يكون مرتبطاً بفاتورة بيع مدمجة مع حجز
    else if (saleReturnId) {
      try {
        const sr = this.dbConn.get(`
          SELECT sr.id, sr.return_number, sr.sale_id,
                 s.sale_number, s.customer_id, s.booking_id, s.payment_method,
                 c.name as cust_name, c.phone as cust_phone,
                 b.booking_number, b.pickup_date, b.return_due_date,
                 bc.name as b_cust_name, bc.phone as b_cust_phone
          FROM sales_returns sr
          JOIN sales s ON sr.sale_id = s.id
          LEFT JOIN customers c ON c.id = s.customer_id
          LEFT JOIN bookings b ON s.booking_id = b.id
          LEFT JOIN customers bc ON bc.id = b.customer_id
          WHERE sr.id = ?
        `, [saleReturnId]);

        if (sr) {
          refNumber = sr.return_number ? `#${sr.return_number}` : `#RET-${sr.id}`;
          if (sr.sale_number) refNumber += ` (بيع #${sr.sale_number})`;
          if (sr.booking_number) refNumber += ` (حجز #${sr.booking_number})`;
          customerName = sr.cust_name || sr.b_cust_name || 'عميل نقدي';
          customerPhone = sr.cust_phone || sr.b_cust_phone || '';
          if (!pickupDate) pickupDate = sr.pickup_date || '';
          if (!returnDate) returnDate = sr.return_due_date || '';
          if (sr.payment_method) paymentMethod = sr.payment_method;
        }
      } catch (_) {}
    }
    // جلب بيانات المصروفات
    else if (expenseId) {
      try {
        const exp = this.dbConn.get(`
          SELECT e.id, e.expense_number, e.amount, e.description, ec.name as category_name
          FROM expenses e
          LEFT JOIN expense_categories ec ON ec.id = e.category_id
          WHERE e.id = ?
        `, [expenseId]);

        if (exp) {
          refNumber = exp.expense_number ? `#${exp.expense_number}` : `#EXP-${exp.id}`;
          customerName = exp.category_name || 'مصروف تشغيلي';
          generalNotes = exp.description || '';
        }
      } catch (_) {}
    }

    // مطابقة العميل وطريقة الدفع من جدول المدفوعات (payments) كطبقة أمان إضافية
    // (تُطبَّق أيضاً عندما يكون الاسم مجرد قيمة افتراضية مثل "عميل نقدي" أو "عميل حجز")
    const isGenericCustomer = !customerName || customerName === '-' ||
      ['عميل نقدي', 'عميل حجز', 'مصروف تشغيلي'].includes(customerName);
    if (isGenericCustomer && t.reference_type && t.reference_id) {
      try {
        const payCust = this.dbConn.get(`
          SELECT c.name, c.phone, p.payment_method
          FROM payments p
          JOIN customers c ON c.id = p.customer_id
          WHERE p.reference_type = ? AND p.reference_id = ?
          ORDER BY p.id DESC LIMIT 1
        `, [t.reference_type, t.reference_id]);
        if (payCust) {
          customerName = payCust.name || customerName;
          customerPhone = payCust.phone || customerPhone;
          if (payCust.payment_method && (!paymentMethod || paymentMethod === 'CASH')) {
            paymentMethod = payCust.payment_method;
          }
        }
      } catch (_) {}
    }

    // مطابقة طريقة الدفع الدقيقة من جدول المدفوعات إن وجدت
    if (t.reference_type && t.reference_id && (!paymentMethod || paymentMethod === 'CASH')) {
      try {
        const pay = this.dbConn.get(`
          SELECT payment_method FROM payments
          WHERE reference_type = ? AND reference_id = ?
          ORDER BY id DESC LIMIT 1
        `, [t.reference_type, t.reference_id]);
        if (pay && pay.payment_method) {
          paymentMethod = pay.payment_method;
        }
      } catch (_) {}
    }

    const methodLabels = {
      CASH: '💵 كاش بالدرج',
      VODAFONE_CASH: '📱 محفظة إلكترونية (فودافون كاش)',
      INSTAPAY: '⚡ إنستاباي (InstaPay)',
      VISA_CARD: '💳 فيزا / بطاقة بنكية',
      BANK_TRANSFER: '🏦 تحويل بنكي'
    };

    return {
      ...t,
      operation_type: t.operation_type || (t.reference_type === 'SALE' || t.category === 'SALE' ? 'SALE' : 'RENTAL'),
      operation_type_label: (t.operation_type === 'SALE' || t.reference_type === 'SALE' || t.category === 'SALE') ? '🛍️ بيع' : '👔 إيجار',
      payment_method: paymentMethod || 'CASH',
      payment_method_label: methodLabels[paymentMethod] || '💵 نقدي (كاش)',
      customer_name: customerName,
      customer_phone: customerPhone,
      reference_number: refNumber,
      pickup_date: pickupDate,
      return_date: returnDate,
      booking_status: bookingStatus,
      general_notes: generalNotes,
      items: items
    };
  }

  /**
   * جلب تفاصيل جلسة الصندوق النشطة المفتوحة حاليًا مع تفصيل الحركات المثرية
   */
  getActiveCashSession(options = {}) {
    let session = this.dbConn.get(`
      SELECT * FROM cash_sessions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1
    `);

    // إذا لم تكن هناك جلسة مفتوحة، نجلب آخر جلسة (مغلقة) لإظهار حركاتها وبياناتها بدلاً من إخفاء كل شيء
    if (!session) {
      session = this.dbConn.get(`
        SELECT * FROM cash_sessions ORDER BY id DESC LIMIT 1
      `);
    }

    if (!session) return null;

    // Detailed transaction breakdown by category
    const breakdown = this.dbConn.all(`
      SELECT category, transaction_type,
             COUNT(*) as count,
             COALESCE(SUM(amount), 0) as total_amount
      FROM cash_transactions
      WHERE cash_session_id = ?
      GROUP BY category, transaction_type
    `, [session.id]);

    let rentalIn = 0;
    let saleIn = 0;
    let depositIn = 0;
    let depositRefundOut = 0;
    let expenseOut = 0;
    let manualIn = 0;
    let manualOut = 0;

    for (const b of breakdown) {
      if (b.category === 'RENTAL' && b.transaction_type === 'IN') rentalIn += b.total_amount;
      if (b.category === 'SALE' && b.transaction_type === 'IN') saleIn += b.total_amount;
      if (b.category === 'DEPOSIT' && b.transaction_type === 'IN') depositIn += b.total_amount;
      if ((b.category === 'DEPOSIT_REFUND' || b.category === 'DEPOSIT') && b.transaction_type === 'OUT') depositRefundOut += b.total_amount;
      if (b.category === 'EXPENSE' && b.transaction_type === 'OUT') expenseOut += b.total_amount;
      if (b.category === 'MANUAL_IN' && b.transaction_type === 'IN') manualIn += b.total_amount;
      if (b.category === 'MANUAL_OUT' && b.transaction_type === 'OUT') manualOut += b.total_amount;
    }

    // استعلام ديناميكي يدعم الفلترة بالتواريخ وطرق الدفع
    let query = `SELECT * FROM cash_transactions WHERE cash_session_id = ?`;
    const params = [session.id];

    if (options && options.startDate) {
      query += ` AND date(created_at) >= date(?)`;
      params.push(options.startDate);
    }
    if (options && options.endDate) {
      query += ` AND date(created_at) <= date(?)`;
      params.push(options.endDate);
    }
    if (options && options.operationType && options.operationType !== 'ALL') {
      const op = String(options.operationType).trim().toUpperCase();
      if (op === 'RENTAL') {
        query += ` AND (operation_type = 'RENTAL' OR reference_type = 'BOOKING' OR category IN ('RENTAL', 'DEPOSIT', 'DEPOSIT_REFUND'))`;
      } else if (op === 'SALE') {
        query += ` AND (operation_type = 'SALE' OR reference_type = 'SALE' OR category = 'SALE')`;
      }
    }
    if (options && options.paymentMethod && options.paymentMethod !== 'ALL') {
      const pm = options.paymentMethod;
      if (pm === 'CASH') {
        query += ` AND ((category = 'CASH' OR (notes LIKE '%CASH%' AND notes NOT LIKE '%VODAFONE%')) AND notes NOT LIKE '%فودافون%' AND notes NOT LIKE '%VODAFONE%' AND category != 'VODAFONE_CASH')`;
      } else if (pm === 'VODAFONE_CASH') {
        query += ` AND (category = 'VODAFONE_CASH' OR notes LIKE '%VODAFONE%' OR notes LIKE '%فودافون%')`;
      } else if (pm === 'INSTAPAY') {
        query += ` AND (category = 'INSTAPAY' OR notes LIKE '%INSTAPAY%' OR notes LIKE '%إنستاباي%' OR notes LIKE '%انستاباي%')`;
      } else {
        query += ` AND (category = ? OR notes LIKE ?)`;
        params.push(pm, `%${pm}%`);
      }
    }

    const limit = (options && options.limit) || 100;
    query += ` ORDER BY id DESC LIMIT ?`;
    params.push(limit);

    const rawTransactions = this.dbConn.all(query, params);
    const enrichedTransactions = (rawTransactions || []).map(t => this.enrichTransaction(t));

    const txCount = this.dbConn.get('SELECT COUNT(*) as total FROM cash_transactions WHERE cash_session_id = ?', [session.id]).total;

    return {
      ...session,
      transaction_count: txCount,
      breakdown: {
        rentalIn,
        saleIn,
        depositIn,
        depositRefundOut,
        expenseOut,
        manualIn,
        manualOut
      },
      recent_transactions: enrichedTransactions
    };
  }


  syncMissingRecords() {
    try {
      const db = this.dbConn.getDb();
      // تنظيف حركات وهمية سابقة: حركات IN أُنشئت خطأً من دفعات ديون لم تُستلم فعلياً
      // (sync القديم كان يحوّل CUSTOMER_DEBT/SETTLED_DEBT إلى حركات خزينة — تُطابق بالتوقيت+المبلغ+المرجع)
      try {
        db.prepare(`
          DELETE FROM cash_transactions
          WHERE transaction_type = 'IN'
            AND EXISTS (
              SELECT 1 FROM payments p
              WHERE p.payment_type IN ('CUSTOMER_DEBT', 'SETTLED_DEBT')
                AND p.reference_type = cash_transactions.reference_type
                AND p.reference_id = cash_transactions.reference_id
                AND p.amount = cash_transactions.amount
                AND p.created_at = cash_transactions.created_at
            )
        `).run();
      } catch (_) {}
      // Sync any missing payments from payments table
      const missingPayments = db.prepare(`
        SELECT p.*, b.booking_number
        FROM payments p
        LEFT JOIN bookings b ON p.reference_type = 'BOOKING' AND p.reference_id = b.id
        LEFT JOIN cash_transactions ct ON ct.reference_type = p.reference_type AND ct.reference_id = p.reference_id AND ct.amount = p.amount
        WHERE ct.id IS NULL AND p.amount > 0
          AND p.payment_type NOT IN ('CUSTOMER_DEBT', 'SETTLED_DEBT')
      `).all();

      if (missingPayments && missingPayments.length > 0) {
        let activeSes = db.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1").get();
        if (!activeSes) activeSes = db.prepare("SELECT id FROM cash_sessions ORDER BY id DESC LIMIT 1").get();
        const insertStmt = db.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'IN', ?, ?, ?, ?, ?, ?)
        `);
        for (const mp of missingPayments) {
          const sId = mp.cash_session_id || (activeSes ? activeSes.id : 1);
          const cat = mp.payment_type === 'RENTAL_ADVANCE' ? 'RENTAL' : (mp.payment_type || 'RENTAL');
          const note = mp.payment_type === 'RENTAL_ADVANCE' ? `عربون حجز #${mp.booking_number || mp.reference_id} (${mp.payment_method || 'CASH'})` : `سداد حجز #${mp.booking_number || mp.reference_id} (${mp.payment_method || 'CASH'})`;
          insertStmt.run(sId, cat, mp.amount, mp.reference_type, mp.reference_id, note, mp.created_at);
        }
      }

      // Sync any missing expenses from expenses table
      const missingExpenses = db.prepare(`
        SELECT e.*, ec.name as cat_name
        FROM expenses e
        LEFT JOIN expense_categories ec ON ec.id = e.category_id
        LEFT JOIN cash_transactions ct ON ct.reference_type = 'EXPENSE' AND ct.reference_id = e.id
        WHERE ct.id IS NULL AND e.amount > 0
      `).all();

      if (missingExpenses && missingExpenses.length > 0) {
        let activeSes = db.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1").get();
        if (!activeSes) activeSes = db.prepare("SELECT id FROM cash_sessions ORDER BY id DESC LIMIT 1").get();
        const insertStmt = db.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'OUT', 'EXPENSE', ?, 'EXPENSE', ?, ?, ?)
        `);
        for (const me of missingExpenses) {
          const sId = me.cash_session_id || (activeSes ? activeSes.id : 1);
          insertStmt.run(sId, me.amount, me.id, `مصروف: ${me.cat_name || 'عام'} - ${me.description || ''}`, me.created_at);
        }
      }
    } catch (_) {}
  }

  /**
   * جلب حركات النقدية والخزينة بشكل مستقل ومفصل (سواء داخل جلسة أو عامة أو عبر كل الجلسات)
   */
  getCashTransactions({
    sessionId = null, // null أو 'ALL' = جميع الحركات، 'CURRENT' = الجلسة الحالية/الأخيرة، أو رقم الجلسة
    paymentMethod = 'ALL',
    startDate = null,
    endDate = null,
    category = null,
    type = null, // 'IN' | 'OUT' | null
    limit = 100,
    offset = 0,
    operationType = 'ALL',
    warehouseId = null,
    warehouseType = null,
    categoryId = null
  } = {}) {
    this.syncMissingRecords();
    let targetSessionId = null;
    let sessionInfo = null;

    if (sessionId === 'CURRENT') {
      const activeOrLast = this.dbConn.get("SELECT * FROM cash_sessions ORDER BY CASE WHEN status = 'OPEN' THEN 1 ELSE 2 END ASC, id DESC LIMIT 1");
      if (activeOrLast) {
        targetSessionId = activeOrLast.id;
        sessionInfo = activeOrLast;
      }
    } else if (sessionId && sessionId !== 'ALL') {
      targetSessionId = Number(sessionId);
      sessionInfo = this.dbConn.get("SELECT * FROM cash_sessions WHERE id = ?", [targetSessionId]);
    }

    let query = `
      SELECT ct.*, cs.session_code, cs.status as session_status
      FROM cash_transactions ct
      LEFT JOIN cash_sessions cs ON ct.cash_session_id = cs.id
      WHERE 1=1
    `;
    const params = [];

    if (targetSessionId !== null) {
      query += ` AND ct.cash_session_id = ?`;
      params.push(targetSessionId);
    }

    if (operationType && operationType !== 'ALL') {
      const op = String(operationType).trim().toUpperCase();
      if (op === 'RENTAL') {
        query += ` AND (ct.operation_type = 'RENTAL' OR ct.reference_type = 'BOOKING' OR ct.category IN ('RENTAL', 'DEPOSIT', 'DEPOSIT_REFUND'))`;
      } else if (op === 'SALE') {
        query += ` AND (ct.operation_type = 'SALE' OR ct.reference_type = 'SALE' OR ct.category = 'SALE')`;
      }
    }

    if (startDate) {
      query += ` AND date(ct.created_at) >= date(?)`;
      params.push(startDate);
    }
    if (endDate) {
      query += ` AND date(ct.created_at) <= date(?)`;
      params.push(endDate);
    }
    if (paymentMethod && paymentMethod !== 'ALL') {
      if (paymentMethod === 'CASH') {
        query += ` AND ((ct.category = 'CASH' OR (ct.notes LIKE '%CASH%' AND ct.notes NOT LIKE '%VODAFONE%')) AND ct.notes NOT LIKE '%فودافون%' AND ct.notes NOT LIKE '%VODAFONE%' AND ct.category != 'VODAFONE_CASH')`;
      } else if (paymentMethod === 'VODAFONE_CASH') {
        query += ` AND (ct.category = 'VODAFONE_CASH' OR ct.notes LIKE '%VODAFONE%' OR ct.notes LIKE '%فودافون%')`;
      } else if (paymentMethod === 'INSTAPAY') {
        query += ` AND (ct.category = 'INSTAPAY' OR ct.notes LIKE '%INSTAPAY%' OR ct.notes LIKE '%إنستاباي%' OR ct.notes LIKE '%انستاباي%')`;
      } else {
        query += ` AND (ct.category = ? OR ct.notes LIKE ?)`;
        params.push(paymentMethod, `%${paymentMethod}%`);
      }
    }
    if (warehouseId && warehouseId !== 'ALL' && warehouseId !== '') {
      const whId = Number(warehouseId);
      if (Number.isFinite(whId)) {
        // حصر الحركات المرتبطة بمخزن معين عبر أصناف الحجز/البيع أو حركات المخزون
        query += ` AND (
          (ct.reference_type = 'BOOKING' AND (
            EXISTS (SELECT 1 FROM booking_items bi JOIN suit_units su ON bi.suit_unit_id = su.id WHERE bi.booking_id = ct.reference_id AND su.warehouse_id = ?)
            OR EXISTS (SELECT 1 FROM booking_items bi2 JOIN product_variants pv2 ON bi2.product_variant_id = pv2.id JOIN stock_movements sm2 ON sm2.product_variant_id = pv2.id WHERE bi2.booking_id = ct.reference_id AND sm2.warehouse_id = ?)
          ))
          OR (ct.reference_type = 'SALE' AND (
            EXISTS (SELECT 1 FROM sale_items si JOIN suit_units su2 ON si.suit_unit_id = su2.id WHERE si.sale_id = ct.reference_id AND su2.warehouse_id = ?)
            OR EXISTS (SELECT 1 FROM sale_items si2 JOIN stock_movements sm3 ON sm3.product_variant_id = si2.product_variant_id WHERE si2.sale_id = ct.reference_id AND sm3.warehouse_id = ?)
          ))
        )`;
        params.push(whId, whId, whId, whId);
      }
    }

    // فلتر قسم المخازن (RENTAL / SALE) — الفاتورة المدمجة تظهر إذا كان أي صنف فيها من هذا القسم
    if (warehouseType && warehouseType !== 'ALL' && warehouseType !== '') {
      const wtype = String(warehouseType).toUpperCase();
      const opCond = (alias) => wtype === 'SALE'
        ? `${alias}.operation_type = 'SALE'`
        : `COALESCE(${alias}.operation_type, 'RENTAL') <> 'SALE'`;
      query += ` AND (
        (ct.reference_type = 'BOOKING' AND (
          EXISTS (SELECT 1 FROM booking_items bi JOIN suit_units su ON bi.suit_unit_id = su.id JOIN warehouses w1 ON su.warehouse_id = w1.id WHERE bi.booking_id = ct.reference_id AND ${opCond('w1')})
          OR EXISTS (SELECT 1 FROM booking_items bi2 JOIN product_variants pv2 ON bi2.product_variant_id = pv2.id JOIN stock_movements sm2 ON sm2.product_variant_id = pv2.id JOIN warehouses w2 ON sm2.warehouse_id = w2.id WHERE bi2.booking_id = ct.reference_id AND ${opCond('w2')})
        ))
        OR (ct.reference_type = 'SALE' AND (
          EXISTS (SELECT 1 FROM sale_items si JOIN suit_units su3 ON si.suit_unit_id = su3.id JOIN warehouses w3 ON su3.warehouse_id = w3.id WHERE si.sale_id = ct.reference_id AND ${opCond('w3')})
          OR EXISTS (SELECT 1 FROM sale_items si2 JOIN stock_movements sm4 ON sm4.product_variant_id = si2.product_variant_id JOIN warehouses w4 ON sm4.warehouse_id = w4.id WHERE si2.sale_id = ct.reference_id AND ${opCond('w4')})
        ))
      )`;
    }
    // فلتر قسم/صنف المنتجات — الفاتورة المدمجة تظهر إذا كان أي صنف فيها يتبع هذا القسم
    if (categoryId && categoryId !== 'ALL' && categoryId !== '') {
      const catId = Number(categoryId);
      if (Number.isFinite(catId)) {
        query += ` AND (
          (ct.reference_type = 'BOOKING' AND (
            EXISTS (SELECT 1 FROM booking_items bi JOIN suit_units su ON bi.suit_unit_id = su.id JOIN suit_models sm ON su.suit_model_id = sm.id WHERE bi.booking_id = ct.reference_id AND sm.category_id = ?)
            OR EXISTS (SELECT 1 FROM booking_items bi2 JOIN product_variants pv ON bi2.product_variant_id = pv.id JOIN products p ON pv.product_id = p.id WHERE bi2.booking_id = ct.reference_id AND p.category_id = ?)
          ))
          OR (ct.reference_type = 'SALE' AND (
            EXISTS (SELECT 1 FROM sale_items si JOIN suit_units su3 ON si.suit_unit_id = su3.id JOIN suit_models sm3 ON su3.suit_model_id = sm3.id WHERE si.sale_id = ct.reference_id AND sm3.category_id = ?)
            OR EXISTS (SELECT 1 FROM sale_items si2 JOIN product_variants pv2 ON si2.product_variant_id = pv2.id JOIN products p2 ON pv2.product_id = p2.id WHERE si2.sale_id = ct.reference_id AND p2.category_id = ?)
          ))
        )`;
        params.push(catId, catId, catId, catId);
      }
    }
    if (category && category !== 'ALL') {
      query += ` AND ct.category = ?`;
      params.push(category);
    }
    if (type && type !== 'ALL') {
      query += ` AND ct.transaction_type = ?`;
      params.push(type);
    }

    // Get counts and totals
    const countSql = `SELECT COUNT(*) as total_count FROM (${query})`;
    const countRow = this.dbConn.get(countSql, params);
    const totalCount = countRow ? countRow.total_count : 0;

    const totalsSql = `
      SELECT 
        COALESCE(SUM(CASE WHEN ct.transaction_type = 'IN' THEN ct.amount ELSE 0 END), 0) as total_in,
        COALESCE(SUM(CASE WHEN ct.transaction_type = 'OUT' THEN ct.amount ELSE 0 END), 0) as total_out
      FROM (${query}) ct
    `;
    const totalsRow = this.dbConn.get(totalsSql, params);
    const totalIn = totalsRow ? totalsRow.total_in : 0;
    const totalOut = totalsRow ? totalsRow.total_out : 0;

    query += ` ORDER BY ct.id DESC LIMIT ? OFFSET ?`;
    params.push(limit, offset);

    const rawRows = this.dbConn.all(query, params);
    const enriched = (rawRows || []).map(r => this.enrichTransaction(r));

    return {
      transactions: enriched,
      totalCount,
      sessionInfo,
      summary: {
        totalIn,
        totalOut,
        netChange: totalIn - totalOut
      }
    };
  }

  /**
   * فتح جلسة صندوق جديدة برصيد افتتاحي
   */
  openCashSession({ openingBalance = 0, sessionCode = null, notes = '' } = {}) {
    const existing = this.dbConn.get("SELECT id, session_code FROM cash_sessions WHERE status = 'OPEN' LIMIT 1");
    if (existing) {
      throw new Error(`توجد بالفعل جلسة صندوق مفتوحة برقم [${existing.session_code}]. يجب إغلاقها أولاً قبل فتح جلسة جديدة.`);
    }

    const opBal = Math.max(0, Number(openingBalance) || 0);
    const code = sessionCode || `SES-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const stmt = tDb.prepare(`
        INSERT INTO cash_sessions (session_code, opened_at, opening_balance, total_cash_in, total_cash_out, calculated_balance, status, notes)
        VALUES (?, datetime('now', 'localtime'), ?, 0, 0, ?, 'OPEN', ?)
      `);
      const res = stmt.run(code, opBal, opBal, notes);
      const sessionId = res.lastInsertRowid;

      if (opBal > 0) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, notes, created_at)
          VALUES (?, 'IN', 'MANUAL_IN', ?, 'OPENING_BALANCE', 'رصيد افتتاحي للدرج عند فتح الوردية', datetime('now', 'localtime'))
        `).run(sessionId, opBal);
      }

      logger.info(`Opened Cash Session #${sessionId} (${code}) with opening balance: ${opBal} EGP`);
      return {
        id: sessionId,
        sessionCode: code,
        openingBalance: opBal,
        openedAt: toLocalDateTime()
      };
    });
  }

  /**
   * إغلاق جلسة الصندوق ومقارنة الرصيد المحسوب بالفعلي واحتساب العجز أو الزيادة
   */
  closeCashSession({ actualBalance, notes = '' }) {
    if (actualBalance === undefined || actualBalance === null || isNaN(actualBalance)) {
      throw new Error('يرجى إدخال الرصيد الفعلي الموجود بالدرج لإتمام الإغلاق.');
    }

    const actual = Number(actualBalance);
    if (actual < 0) {
      throw new Error('الرصيد الفعلي لا يمكن أن يكون بالسالب.');
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const session = tDb.prepare("SELECT * FROM cash_sessions WHERE status = 'OPEN' ORDER BY id DESC LIMIT 1").get();
      if (!session) {
        throw new Error('لا توجد جلسة صندوق مفتوحة حاليًا لإغلاقها.');
      }

      const difference = actual - session.calculated_balance;

      tDb.prepare(`
        UPDATE cash_sessions
        SET closed_at = datetime('now', 'localtime'),
            actual_balance = ?,
            difference = ?,
            status = 'CLOSED',
            notes = COALESCE(?, notes)
        WHERE id = ?
      `).run(actual, difference, notes, session.id);

      let discrepancyText = 'متطابق تماماً';
      if (difference < 0) {
        discrepancyText = `عجز بمقدار ${Math.abs(difference)} ج.م`;
      } else if (difference > 0) {
        discrepancyText = `زيادة بمقدار ${difference} ج.م`;
      }

      logger.info(`Closed Cash Session #${session.id} (${session.session_code}). Calculated: ${session.calculated_balance}, Actual: ${actual}, Discrepancy: ${discrepancyText}`);

      return {
        sessionId: session.id,
        sessionCode: session.session_code,
        openingBalance: session.opening_balance,
        totalCashIn: session.total_cash_in,
        totalCashOut: session.total_cash_out,
        calculatedBalance: session.calculated_balance,
        actualBalance: actual,
        difference,
        discrepancyText,
        closedAt: toLocalDateTime()
      };
    });
  }

  /**
   * جلب سجل جلسات الصندوق السابقة والمنتهية
   */
  getSessionsList({ limit = 30, offset = 0 } = {}) {
    const sql = `
      SELECT s.*,
             (SELECT COUNT(*) FROM cash_transactions ct WHERE ct.cash_session_id = s.id) as transaction_count
      FROM cash_sessions s
      ORDER BY s.id DESC
      LIMIT ? OFFSET ?
    `;
    return this.dbConn.all(sql, [limit, offset]);
  }

  // =========================================================================
  // 2. EXPENSE MANAGEMENT (إدارة المصروفات التشغيلية والنثرية)
  // =========================================================================

  /**
   * جلب تصنيفات المصروفات المعتمدة
   */
  getExpenseCategories() {
    return this.dbConn.all(`
      SELECT ec.*,
             (SELECT COUNT(*) FROM expenses e WHERE e.category_id = ec.id) as expense_count,
             (SELECT COALESCE(SUM(amount), 0) FROM expenses e WHERE e.category_id = ec.id) as total_spent
      FROM expense_categories ec
      WHERE ec.is_active = 1
      ORDER BY ec.id ASC
    `);
  }

  /**
   * إضافة تصنيف مصروف جديد
   */
  createExpenseCategory({ name, description = '' }) {
    if (!name || !name.trim()) throw new Error('اسم تصنيف المصروف مطلوب.');
    const db = this.dbConn.getDb();
    const res = db.prepare('INSERT INTO expense_categories (name, description, is_active) VALUES (?, ?, 1)')
      .run(name.trim(), description.trim());
    return { id: res.lastInsertRowid, name: name.trim(), description };
  }

  /**
   * تسجيل سند صرف / مصروف جديد وخصمه من الخزينة
   */
  recordExpense({
    category_id,
    amount,
    description,
    payment_method = 'CASH',
    receipt_image_path = null
  }) {
    if (!category_id) throw new Error('يرجى تحديد تصنيف المصروف.');
    const expAmount = Number(amount);
    if (!expAmount || expAmount <= 0) throw new Error('قيمة المصروف يجب أن تكون أكبر من الصفر.');
    if (!description || !description.trim()) throw new Error('بيان وتفاصيل المصروف حقل إلزامي.');

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Verify category
      const cat = tDb.prepare('SELECT id, name FROM expense_categories WHERE id = ?').get(category_id);
      if (!cat) throw new Error('تصنيف المصروف غير صالح أو غير موجود.');

      // 2. Active cash session check for cash payment
      let cashSession = tDb.prepare("SELECT id, session_code, calculated_balance FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (payment_method === 'CASH' && !cashSession) {
        // Auto open if none open
        const sessionRes = this.financeRepo.openCashSession(0, `SES-EXP-${Date.now().toString().slice(-6)}`);
        cashSession = { id: sessionRes.id, session_code: sessionRes.sessionCode, calculated_balance: 0 };
      }

      // 3. Generate expense number
      const expenseNumber = `EXP-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;

      // 4. Insert into expenses
      const expRes = tDb.prepare(`
        INSERT INTO expenses (expense_number, cash_session_id, category_id, amount, description, receipt_image_path, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(expenseNumber, cashSession ? cashSession.id : null, category_id, expAmount, description.trim(), receipt_image_path);
      const expenseId = expRes.lastInsertRowid;

      // 5. If CASH, deduct from active drawer session
      if (payment_method === 'CASH' && cashSession) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'OUT', 'EXPENSE', ?, 'EXPENSE', ?, ?, datetime('now', 'localtime'))
        `).run(cashSession.id, expAmount, expenseId, `مصروف: ${cat.name} - ${description.trim()}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_out = total_cash_out + ?,
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(expAmount, expAmount, cashSession.id);
      }

      logger.info(`Recorded Expense #${expenseNumber}: ${expAmount} EGP (${cat.name})`);
      return {
        success: true,
        expenseId,
        expenseNumber,
        categoryName: cat.name,
        amount: expAmount,
        paymentMethod: payment_method
      };
    });
  }

  /**
   * جلب قائمة المصروفات مع الفلاتر
   */
  getExpenses({ categoryId = null, limit = 50, offset = 0 } = {}) {
    let sql = `
      SELECT e.*, ec.name as category_name, cs.session_code
      FROM expenses e
      JOIN expense_categories ec ON e.category_id = ec.id
      LEFT JOIN cash_sessions cs ON e.cash_session_id = cs.id
      WHERE 1=1
    `;
    const params = [];

    if (categoryId) {
      sql += ' AND e.category_id = ?';
      params.push(categoryId);
    }

    sql += ' ORDER BY e.id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return this.dbConn.all(sql, params);
  }

  // =========================================================================
  // 3. MANUAL CASH ADJUSTMENTS (إيداع نثريات وسحب مسحوبات شخصية)
  // =========================================================================

  recordCashAdjustment({ type = 'IN', amount, reason = '' }) {
    const adjAmount = Number(amount);
    if (!adjAmount || adjAmount <= 0) throw new Error('المبلغ يجب أن يكون أكبر من الصفر.');
    if (!reason || !reason.trim()) throw new Error('سبب الإيداع أو السحب حقل إلزامي.');

    const cleanType = type === 'OUT' ? 'OUT' : 'IN';
    const category = cleanType === 'IN' ? 'MANUAL_IN' : 'MANUAL_OUT';

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const session = tDb.prepare("SELECT id, session_code, calculated_balance FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!session) {
        throw new Error('لا توجد جلسة صندوق مفتوحة حالياً لتنفيذ حركة النقدية.');
      }

      tDb.prepare(`
        INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, notes, created_at)
        VALUES (?, ?, ?, ?, 'MANUAL_ADJUSTMENT', ?, datetime('now', 'localtime'))
      `).run(session.id, cleanType, category, adjAmount, reason.trim());

      if (cleanType === 'IN') {
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(adjAmount, adjAmount, session.id);
      } else {
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_out = total_cash_out + ?,
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(adjAmount, adjAmount, session.id);
      }

      const updated = tDb.prepare('SELECT calculated_balance FROM cash_sessions WHERE id = ?').get(session.id);
      logger.info(`Manual Cash Adjustment (${cleanType}) of ${adjAmount} EGP: ${reason}. New balance: ${updated.calculated_balance}`);

      return {
        success: true,
        type: cleanType,
        amount: adjAmount,
        newBalance: updated.calculated_balance
      };
    });
  }

  // =========================================================================
  // 4. SECURITY DEPOSIT ISOLATION / ESCROW (عزل التأمينات كأمانات معلقة)
  // =========================================================================

  /**
   * حساب التأمينات المعلقة كأمانات للعملاء وعدم خلطها بأرباح المحل
   */
  getEscrowDepositsSummary() {
    const activeDeposits = this.dbConn.all(`
      SELECT b.id as booking_id,
             b.booking_number,
             b.pickup_date,
             b.return_due_date,
             b.status,
             b.total_deposit_amount,
             b.deposit_paid,
             b.deposit_refunded,
             (b.deposit_paid - b.deposit_refunded) as remaining_deposit,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE b.deposit_paid > b.deposit_refunded
        AND b.status IN ('CONFIRMED', 'PREPARED', 'DELIVERED', 'RETURNED')
      ORDER BY b.id DESC
    `);

    const totals = this.dbConn.get(`
      SELECT
        COALESCE(SUM(deposit_paid), 0) as total_deposits_received,
        COALESCE(SUM(deposit_refunded), 0) as total_deposits_refunded,
        COALESCE(SUM(deposit_paid - deposit_refunded), 0) as net_escrow_held
      FROM bookings
      WHERE deposit_paid > 0
    `);

    return {
      netEscrowHeld: totals ? totals.net_escrow_held : 0,
      totalDepositsReceived: totals ? totals.total_deposits_received : 0,
      totalDepositsRefunded: totals ? totals.total_deposits_refunded : 0,
      activeDepositsCount: activeDeposits.length,
      activeDepositsList: activeDeposits
    };
  }

  // =========================================================================
  // 5. FINANCIAL DASHBOARD & SUMMARY (ملخص الأرباح والتدفق النقدي)
  // =========================================================================

  getFinancialSummary() {
    // 1. Sales revenue (Net sales minus refunds)
    const salesTot = this.dbConn.get(`
      SELECT COALESCE(SUM(total_amount), 0) as total_sales FROM sales
    `).total_sales;

    const returnsTot = this.dbConn.get(`
      SELECT COALESCE(SUM(total_refund), 0) as total_returns FROM sales_returns
    `).total_returns;
    const netSalesRevenue = Math.max(0, salesTot - returnsTot);

    // 2. Rental revenue (Actual paid rentals excluding deposits)
    const rentalRevenue = this.dbConn.get(`
      SELECT COALESCE(SUM(amount), 0) as total_rental
      FROM payments
      WHERE payment_type IN ('RENTAL_ADVANCE', 'RENTAL_REMAINDER')
    `).total_rental;

    // 3. Late fees & Damage fees
    const fees = this.dbConn.get(`
      SELECT
        COALESCE(SUM(late_fee), 0) as total_late_fees,
        COALESCE(SUM(damage_fee), 0) as total_damage_fees
      FROM bookings
    `);

    // 4. Operating Expenses
    const totalExpenses = this.dbConn.get(`
      SELECT COALESCE(SUM(amount), 0) as total_expenses FROM expenses
    `).total_expenses;

    // 5. Cost of Goods Sold (COGS / تكلفة البضاعة المباعة للبيع المباشر والقطع)
    const cogsRow = this.dbConn.get(`
      SELECT COALESCE(SUM(
        CASE
          WHEN si.product_variant_id IS NOT NULL THEN (COALESCE(p.cost_price, 0) * si.quantity)
          WHEN si.suit_unit_id IS NOT NULL THEN COALESCE(NULLIF(u.purchase_cost, 0), sm.cost_price, 0)
          ELSE 0
        END
      ), 0) as total_cogs
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN product_variants pv ON si.product_variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      LEFT JOIN suit_units u ON si.suit_unit_id = u.id
      LEFT JOIN suit_models sm ON u.suit_model_id = sm.id
    `);
    const salesCogs = cogsRow ? cogsRow.total_cogs : 0;

    // 5b. Rental COGS (تكلفة الإيجارات - استخدام تكلفة شراء البدلة)
    const rentalCogsRow = this.dbConn.get(`
      SELECT COALESCE(SUM(
        COALESCE(NULLIF(u.purchase_cost, 0), sm.cost_price, 0)
      ), 0) as total_rental_cogs
      FROM booking_items bi
      JOIN bookings b ON bi.booking_id = b.id
      LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
      LEFT JOIN suit_models sm ON u.suit_model_id = sm.id
    `);
    const rentalCogs = rentalCogsRow ? rentalCogsRow.total_rental_cogs : 0;

    const totalCogs = salesCogs + rentalCogs;

    // 6. Escrow Deposits Held (Liabilities - NOT Revenue)
    const escrow = this.getEscrowDepositsSummary();

    // 7. Current active cash session
    const activeSession = this.getActiveCashSession();

    // Gross Operating Revenue = Net Sales + Rental Revenue + Late Fees + Damage Fees
    const grossOperatingRevenue = netSalesRevenue + rentalRevenue + fees.total_late_fees + fees.total_damage_fees;
    // Gross Profit = Gross Revenue - Cost of Goods Sold
    const grossProfit = Math.max(0, grossOperatingRevenue - totalCogs);
    // Net Operating Profit = Gross Profit - Operating Expenses
    const netOperatingProfit = grossProfit - totalExpenses;

    return {
      netSalesRevenue,
      rentalRevenue,
      lateFeesRevenue: fees.total_late_fees,
      damageFeesRevenue: fees.total_damage_fees,
      grossOperatingRevenue,
      salesCogs,
      rentalCogs,
      totalCogs,
      grossProfit,
      totalExpenses,
      netOperatingProfit,
      escrowDepositsHeld: escrow.netEscrowHeld,
      activeDepositsCount: escrow.activeDepositsCount,
      currentDrawerCash: activeSession ? activeSession.calculated_balance : 0,
      isSessionOpen: !!activeSession,
      activeSessionCode: activeSession ? activeSession.session_code : null
    };
  }

  // =========================================================================
  // 6. EMPLOYEES & SALARY ADVANCES (سلف الموظفين)
  // =========================================================================

  getEmployees({ includeInactive = false } = {}) {
    const sql = includeInactive
      ? 'SELECT * FROM employees ORDER BY name COLLATE NOCASE ASC'
      : "SELECT * FROM employees WHERE is_active = 1 ORDER BY name COLLATE NOCASE ASC";
    return this.dbConn.all(sql);
  }

  createEmployee({ name, phone = '', jobTitle = '', salaryFixed = 0, commissionType = 'NONE', commissionPercent = 0, absenceDeduction = 0 }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('اسم الموظف حقل إلزامي.');

    const existing = this.dbConn.get('SELECT id FROM employees WHERE name = ? COLLATE NOCASE', [cleanName]);
    if (existing) return { id: existing.id, name: cleanName, duplicate: true };

    const cType = ['NONE', 'RENTAL', 'SALE', 'BOTH'].includes(String(commissionType || 'NONE').toUpperCase())
      ? String(commissionType).toUpperCase() : 'NONE';
    const res = this.dbConn.run(
      'INSERT INTO employees (name, phone, job_title, salary_fixed, commission_type, commission_percent, absence_deduction) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [cleanName, String(phone || '').trim(), String(jobTitle || '').trim(),
       Math.max(0, Number(salaryFixed) || 0), cType,
       Math.min(100, Math.max(0, Number(commissionPercent) || 0)),
       Math.max(0, Number(absenceDeduction) || 0)]
    );
    return { id: res.lastInsertRowid, name: cleanName, duplicate: false };
  }

  getAdvances({ employeeId = null, status = null, limit = 100, offset = 0 } = {}) {
    let sql = `
      SELECT a.*,
             e.name AS employee_name,
             e.phone AS employee_phone,
             e.job_title AS employee_job,
             cs.session_code,
             (a.amount - a.paid_amount) AS remaining_amount
      FROM employee_advances a
      JOIN employees e ON a.employee_id = e.id
      LEFT JOIN cash_sessions cs ON a.cash_session_id = cs.id
      WHERE 1=1
    `;
    const params = [];
    if (employeeId) { sql += ' AND a.employee_id = ?'; params.push(employeeId); }
    if (status === 'OPEN' || status === 'SETTLED') { sql += ' AND a.status = ?'; params.push(status); }
    sql += ' ORDER BY a.id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);
    return this.dbConn.all(sql, params);
  }

  recordAdvance({ employeeId, amount, description = '', paymentMethod = 'CASH' }) {
    const advAmount = Number(amount);
    if (!advAmount || advAmount <= 0) throw new Error('قيمة السلفة يجب أن تكون أكبر من الصفر.');

    const cleanMethod = String(paymentMethod || 'CASH').trim().toUpperCase();
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const emp = tDb.prepare('SELECT * FROM employees WHERE id = ? AND is_active = 1').get(employeeId);
      if (!emp) throw new Error('الموظف غير موجود أو غير نشط.');

      let cashSession = tDb.prepare("SELECT id, session_code, calculated_balance FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!cashSession) {
        const sessionRes = this.financeRepo.openCashSession(0, `SES-ADV-${Date.now().toString().slice(-6)}`);
        cashSession = { id: sessionRes.id, session_code: sessionRes.sessionCode, calculated_balance: 0 };
      }

      const advanceNumber = `ADV-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;
      const desc = String(description || '').trim() || `سلفة للموظف: ${emp.name}`;

      const ins = tDb.prepare(`
        INSERT INTO employee_advances (advance_number, employee_id, amount, paid_amount, description, cash_session_id, status, created_at)
        VALUES (?, ?, ?, 0, ?, ?, 'OPEN', datetime('now', 'localtime'))
      `).run(advanceNumber, emp.id, advAmount, desc, cashSession.id);
      const advanceId = ins.lastInsertRowid;

      if (cleanMethod === 'CASH') {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'OUT', 'ADVANCE', ?, 'EMPLOYEE_ADVANCE', ?, ?, datetime('now', 'localtime'))
        `).run(cashSession.id, advAmount, advanceId, `سلفة موظف: ${emp.name} - ${desc}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_out = total_cash_out + ?,
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(advAmount, advAmount, cashSession.id);
      }

      logger.info(`Recorded employee advance #${advanceNumber}: ${advAmount} EGP for ${emp.name} (${cleanMethod})`);
      return { success: true, advanceId, advanceNumber, employeeName: emp.name, amount: advAmount, paymentMethod: cleanMethod };
    });
  }

  repayAdvance({ advanceId, amount, paymentMethod = 'CASH', notes = '' }) {
    const payAmount = Number(amount);
    if (!payAmount || payAmount <= 0) throw new Error('مبلغ السداد يجب أن يكون أكبر من الصفر.');

    const cleanMethod = String(paymentMethod || 'CASH').trim().toUpperCase();
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const adv = tDb.prepare(`
        SELECT a.*, e.name AS employee_name
        FROM employee_advances a
        JOIN employees e ON a.employee_id = e.id
        WHERE a.id = ?
      `).get(advanceId);
      if (!adv) throw new Error('السلفة غير موجودة.');

      const remaining = Math.max(0, Number(adv.amount) - Number(adv.paid_amount));
      if (remaining <= 0) throw new Error('هذه السلفة مسددة بالكامل بالفعل.');

      const collectAmount = Math.min(remaining, payAmount);

      let cashSession = tDb.prepare("SELECT id, session_code, calculated_balance FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!cashSession) {
        const sessionRes = this.financeRepo.openCashSession(0, `SES-ADVR-${Date.now().toString().slice(-6)}`);
        cashSession = { id: sessionRes.id, session_code: sessionRes.sessionCode, calculated_balance: 0 };
      }

      tDb.prepare(`
        INSERT INTO employee_advance_payments (advance_id, amount, payment_method, notes, cash_session_id, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(adv.id, collectAmount, cleanMethod, String(notes || '').trim(), cashSession.id);

      const newPaid = Number(adv.paid_amount) + collectAmount;
      const newStatus = newPaid >= Number(adv.amount) ? 'SETTLED' : 'OPEN';
      tDb.prepare('UPDATE employee_advances SET paid_amount = ?, status = ? WHERE id = ?')
        .run(newPaid, newStatus, adv.id);

      if (cleanMethod === 'CASH') {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'IN', 'ADVANCE_REPAY', ?, 'EMPLOYEE_ADVANCE', ?, ?, datetime('now', 'localtime'))
        `).run(cashSession.id, collectAmount, adv.id, `سداد سلفة موظف: ${adv.employee_name} (${adv.advance_number})${notes ? ' - ' + notes : ''}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(collectAmount, collectAmount, cashSession.id);
      }

      logger.info(`Employee advance #${adv.advance_number} repayment: ${collectAmount} EGP (${cleanMethod}), remaining: ${remaining - collectAmount} EGP`);
      return {
        success: true,
        advanceId: adv.id,
        advanceNumber: adv.advance_number,
        employeeName: adv.employee_name,
        collectedAmount: collectAmount,
        remainingAmount: remaining - collectAmount,
        status: newStatus,
        paymentMethod: cleanMethod
      };
    });
  }

  /**
   * كشف حساب موظف: بياناته + كل سلفه + سجل السدادات + الإجماليات
   */
  getEmployeeStatement(employeeId) {
    const emp = this.dbConn.get('SELECT * FROM employees WHERE id = ?', [employeeId]);
    if (!emp) throw new Error('الموظف غير موجود.');

    const advances = this.getAdvances({ employeeId, limit: 200 });
    const advanceIds = advances.map(a => a.id);
    let payments = [];
    if (advanceIds.length > 0) {
      const placeholders = advanceIds.map(() => '?').join(',');
      payments = this.dbConn.all(`
        SELECT p.*, a.advance_number
        FROM employee_advance_payments p
        JOIN employee_advances a ON p.advance_id = a.id
        WHERE p.advance_id IN (${placeholders})
        ORDER BY p.id DESC
      `, advanceIds);
    }

    const totals = advances.reduce((acc, a) => {
      acc.totalAdvanced += Number(a.amount || 0);
      acc.totalPaid += Number(a.paid_amount || 0);
      acc.totalRemaining += Number(a.remaining_amount || 0);
      if (a.status === 'OPEN') acc.openCount += 1;
      return acc;
    }, { totalAdvanced: 0, totalPaid: 0, totalRemaining: 0, openCount: 0 });

    return { employee: emp, advances, payments, totals };
  }

  /**
   * تحصيل دفعة واحدة: يسدد كل السلف المفتوحة للموظف (أو جزء من المتبقي)
   * بتوزيع المبلغ على السلف الأقدم أولاً
   */
  settleEmployeeAdvances({ employeeId, amount, paymentMethod = 'CASH', notes = '' }) {
    const cleanMethod = String(paymentMethod || 'CASH').trim().toUpperCase();
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const emp = tDb.prepare('SELECT * FROM employees WHERE id = ? AND is_active = 1').get(employeeId);
      if (!emp) throw new Error('الموظف غير موجود أو غير نشط.');

      const openAdvances = tDb.prepare(`
        SELECT * FROM employee_advances
        WHERE employee_id = ? AND status = 'OPEN'
        ORDER BY id ASC
      `).all(employeeId);
      if (openAdvances.length === 0) throw new Error('لا توجد سلف مفتوحة لهذا الموظف.');

      const totalRemaining = openAdvances.reduce((s, a) => s + Math.max(0, Number(a.amount) - Number(a.paid_amount)), 0);
      const requested = (amount !== undefined && amount !== null && Number(amount) > 0) ? Number(amount) : totalRemaining;
      const collectAmount = Math.min(totalRemaining, requested);
      if (collectAmount <= 0) throw new Error('مبلغ التحصيل يجب أن يكون أكبر من الصفر.');

      let cashSession = tDb.prepare("SELECT id, session_code, calculated_balance FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!cashSession) {
        const sessionRes = this.financeRepo.openCashSession(0, `SES-ADVR-${Date.now().toString().slice(-6)}`);
        cashSession = { id: sessionRes.id, session_code: sessionRes.sessionCode, calculated_balance: 0 };
      }

      // توزيع المبلغ على السلف بالترتيب (الأقدم أولاً)
      let left = collectAmount;
      const settled = [];
      const insPay = tDb.prepare(`
        INSERT INTO employee_advance_payments (advance_id, amount, payment_method, notes, cash_session_id, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `);
      const updAdv = tDb.prepare('UPDATE employee_advances SET paid_amount = ?, status = ? WHERE id = ?');

      for (const adv of openAdvances) {
        if (left <= 0) break;
        const advRemaining = Math.max(0, Number(adv.amount) - Number(adv.paid_amount));
        const take = Math.min(advRemaining, left);
        if (take <= 0) continue;

        insPay.run(adv.id, take, cleanMethod, String(notes || '').trim() || 'سداد دفعة واحدة', cashSession.id);
        const newPaid = Number(adv.paid_amount) + take;
        const newStatus = newPaid >= Number(adv.amount) ? 'SETTLED' : 'OPEN';
        updAdv.run(newPaid, newStatus, adv.id);
        settled.push({ advanceId: adv.id, advanceNumber: adv.advance_number, amount: take, status: newStatus });
        left -= take;
      }

      if (cleanMethod === 'CASH') {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'IN', 'ADVANCE_REPAY', ?, 'EMPLOYEE_ADVANCE', ?, ?, datetime('now', 'localtime'))
        `).run(cashSession.id, collectAmount, employeeId, `سداد دفعة واحدة لموظف: ${emp.name} — ${settled.length} سلفة${notes ? ' - ' + notes : ''}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(collectAmount, collectAmount, cashSession.id);
      }

      logger.info(`Employee #${employeeId} (${emp.name}) bulk advance settlement: ${collectAmount} EGP across ${settled.length} advances (${cleanMethod})`);
      return {
        success: true,
        employeeName: emp.name,
        collectedAmount: collectAmount,
        settledAdvances: settled,
        settledCount: settled.length,
        remainingAmount: totalRemaining - collectAmount,
        paymentMethod: cleanMethod
      };
    });
  }

  // =========================================================================
  // 7. PAYROLL, COMMISSION & ATTENDANCE (الرواتب والعمولات والحضور)
  // =========================================================================

  /**
   * تحديث بيانات موظف: الاسم/الهاتف/المسمى + الراتب الثابت + نوع و نسبة العمولة + خصم الغياب
   */
  updateEmployee(employeeId, data = {}) {
    const emp = this.dbConn.get('SELECT * FROM employees WHERE id = ?', [employeeId]);
    if (!emp) throw new Error('الموظف غير موجود.');

    const name = data.name !== undefined ? String(data.name || '').trim() : emp.name;
    if (!name) throw new Error('اسم الموظف حقل إلزامي.');

    const commissionType = ['NONE', 'RENTAL', 'SALE', 'BOTH'].includes(String(data.commissionType || emp.commission_type || 'NONE').toUpperCase())
      ? String(data.commissionType || emp.commission_type || 'NONE').toUpperCase()
      : 'NONE';

    const upd = this.dbConn.run(`
      UPDATE employees SET
        name = ?, phone = ?, job_title = ?,
        salary_fixed = ?, commission_type = ?, commission_percent = ?, absence_deduction = ?,
        is_active = ?
      WHERE id = ?
    `, [
      name,
      data.phone !== undefined ? String(data.phone || '').trim() : (emp.phone || ''),
      data.jobTitle !== undefined ? String(data.jobTitle || '').trim() : (emp.job_title || ''),
      Math.max(0, Number(data.salaryFixed ?? emp.salary_fixed) || 0),
      commissionType,
      Math.min(100, Math.max(0, Number(data.commissionPercent ?? emp.commission_percent) || 0)),
      Math.max(0, Number(data.absenceDeduction ?? emp.absence_deduction) || 0),
      data.isActive !== undefined ? (data.isActive ? 1 : 0) : (emp.is_active ?? 1),
      employeeId
    ]);
    return { success: true, employeeId };
  }

  /**
   * تسجيل حضور/غياب موظف ليوم معين (upsert — يوم واحد = سجل واحد)
   */
  setAttendance({ employeeId, workDate, status = 'PRESENT', notes = '' }) {
    const emp = this.dbConn.get('SELECT id, name FROM employees WHERE id = ?', [employeeId]);
    if (!emp) throw new Error('الموظف غير موجود.');
    const cleanStatus = String(status).toUpperCase() === 'ABSENT' ? 'ABSENT' : 'PRESENT';
    const dateStr = String(workDate || '').trim();
    if (!dateStr) throw new Error('تاريخ الحضور مطلوب.');

    this.dbConn.run(`
      INSERT INTO employee_attendance (employee_id, work_date, status, notes, created_at)
      VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
      ON CONFLICT(employee_id, work_date) DO UPDATE SET status = excluded.status, notes = excluded.notes
    `, [employeeId, dateStr, cleanStatus, String(notes || '').trim()]);

    return { success: true, employeeId, workDate: dateStr, status: cleanStatus };
  }

  /**
   * جلب حضور يوم معين لكل الموظفين (أو موظف محدد)
   */
  getAttendance({ date = null, employeeId = null } = {}) {
    const todayStr = toLocalDate();
    const d = date || todayStr;
    let sql = `
      SELECT a.id, a.employee_id, a.work_date, a.status, a.notes, a.created_at,
             e.name AS employee_name, e.phone AS employee_phone, e.job_title AS employee_job,
             e.is_active
      FROM employee_attendance a
      JOIN employees e ON a.employee_id = e.id
      WHERE a.work_date = ?
    `;
    const params = [d];
    if (employeeId) { sql += ' AND a.employee_id = ?'; params.push(employeeId); }
    sql += ' ORDER BY e.name COLLATE NOCASE ASC';
    return this.dbConn.all(sql, params);
  }

  /**
   * ملخص حضور فترة (للتقارير): عدد أيام الحضور والغياب لكل موظف
   */
  getAttendanceSummary({ from = null, to = null } = {}) {
    const todayStr = toLocalDate();
    const f = from || todayStr.slice(0, 8) + '01';
    const t = to || todayStr;
    return this.dbConn.all(`
      SELECT a.employee_id,
             e.name AS employee_name,
             SUM(CASE WHEN a.status = 'PRESENT' THEN 1 ELSE 0 END) AS present_days,
             SUM(CASE WHEN a.status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_days
      FROM employee_attendance a
      JOIN employees e ON a.employee_id = e.id
      WHERE a.work_date >= ? AND a.work_date <= ?
      GROUP BY a.employee_id
      ORDER BY e.name COLLATE NOCASE ASC
    `, [f, t]);
  }

  /**
   * كشف رواتب موظف لشهر معين: راتب ثابت + عمولة (إيجار/مبيعات/كلاهما) − خصومات الغياب − السلف المتبقية
   */
  getEmployeePayroll(employeeId, { month = null } = {}) {
    const emp = this.dbConn.get('SELECT * FROM employees WHERE id = ?', [employeeId]);
    if (!emp) throw new Error('الموظف غير موجود.');

    const monthStr = month && /^\d{4}-\d{2}$/.test(month) ? month : toLocalDate().slice(0, 7);

    // إجماليات الإيجار المنسوبة للموظف (الحجوزات غير الملغاة)
    const rental = this.dbConn.get(`
      SELECT COUNT(*) AS cnt, COALESCE(SUM(final_amount), 0) AS total
      FROM bookings
      WHERE employee_id = ? AND status != 'CANCELLED'
        AND strftime('%Y-%m', created_at) = ?
    `, [employeeId, monthStr]) || { cnt: 0, total: 0 };

    // إجماليات المبيعات المنسوبة للموظف
    const sales = this.dbConn.get(`
      SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS total
      FROM sales
      WHERE employee_id = ? AND strftime('%Y-%m', created_at) = ?
    `, [employeeId, monthStr]) || { cnt: 0, total: 0 };

    const cType = String(emp.commission_type || 'NONE').toUpperCase();
    const pct = Number(emp.commission_percent) || 0;
    let commissionBase = 0;
    let commissionBaseLabel = '';
    if (cType === 'RENTAL' || cType === 'BOTH') { commissionBase += Number(rental.total); commissionBaseLabel = 'إيجار'; }
    if (cType === 'SALE' || cType === 'BOTH') { commissionBase += Number(sales.total); commissionBaseLabel = commissionBaseLabel ? 'إيجار + مبيعات' : 'مبيعات'; }
    const commission = commissionBase * (pct / 100);

    // الحضور والغياب خلال الشهر
    const att = this.dbConn.get(`
      SELECT
        SUM(CASE WHEN status = 'PRESENT' THEN 1 ELSE 0 END) AS present_days,
        SUM(CASE WHEN status = 'ABSENT' THEN 1 ELSE 0 END) AS absent_days
      FROM employee_attendance
      WHERE employee_id = ? AND strftime('%Y-%m', work_date) = ?
    `, [employeeId, monthStr]) || { present_days: 0, absent_days: 0 };
    const absentDays = Number(att.absent_days) || 0;
    const absenceDeductionTotal = absentDays * (Number(emp.absence_deduction) || 0);

    // السلف المتبقية
    const adv = this.dbConn.get(`
      SELECT COALESCE(SUM(amount - paid_amount), 0) AS remaining
      FROM employee_advances
      WHERE employee_id = ? AND status = 'OPEN'
    `, [employeeId]) || { remaining: 0 };

    const salaryFixed = Number(emp.salary_fixed) || 0;
    const netSalary = salaryFixed + commission - absenceDeductionTotal;

    return {
      employee: emp,
      month: monthStr,
      rental: { count: Number(rental.cnt) || 0, total: Number(rental.total) || 0 },
      sales: { count: Number(sales.cnt) || 0, total: Number(sales.total) || 0 },
      commission: { type: cType, percent: pct, base: commissionBase, baseLabel: commissionBaseLabel, amount: commission },
      attendance: { presentDays: Number(att.present_days) || 0, absentDays },
      absenceDeduction: { perDay: Number(emp.absence_deduction) || 0, total: absenceDeductionTotal },
      advancesRemaining: Number(adv.remaining) || 0,
      salaryFixed,
      netSalary
    };
  }
}

const financeEngineService = new FinanceEngineService();

module.exports = {
  FinanceEngineService,
  financeEngineService
};
