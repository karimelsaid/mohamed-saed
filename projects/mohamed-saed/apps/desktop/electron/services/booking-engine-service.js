const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { AdminService, adminService: defaultAdminService } = require('./admin-service');
const { logger } = require('../logging/logger');
const { toLocalDateTime, toLocalDateCompact } = require('../utils/local-time');

class BookingEngineService {
  constructor(dbConn = dbConnection, adminSvc = null) {
    this.dbConn = dbConn;
    this.adminService = adminSvc || new AdminService(dbConn);
  }

  // =========================================================================
  // 1. CUSTOMER MANAGEMENT (إدارة العملاء والقياسات)
  // =========================================================================

  getCustomers(search = '', limit = 50, offset = 0) {
    let sql = `
      SELECT c.*,
             (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id) as total_bookings,
             (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id AND b.status IN ('CONFIRMED', 'DELIVERED', 'PREPARED')) as active_bookings
      FROM customers c
      WHERE 1=1
    `;
    const params = [];

    if (search) {
      sql += ' AND (c.name LIKE ? OR c.phone LIKE ? OR c.code LIKE ?)';
      const term = `%${search.trim()}%`;
      params.push(term, term, term);
    }

    sql += ' ORDER BY c.id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return this.dbConn.all(sql, params);
  }

  getCustomerDetails(customerId) {
    const customer = this.dbConn.get('SELECT * FROM customers WHERE id = ?', [customerId]);
    if (!customer) return null;

    const bookings = this.dbConn.all(`
      SELECT b.*,
             (SELECT COUNT(*) FROM booking_items bi WHERE bi.booking_id = b.id) as item_count
      FROM bookings b
      WHERE b.customer_id = ?
      ORDER BY b.id DESC
    `, [customerId]);

    const notes = this.dbConn.all('SELECT * FROM customer_notes WHERE customer_id = ? ORDER BY id DESC', [customerId]);

    return { ...customer, bookings, notes };
  }

  createCustomer({ name, phone, alt_phone = '', national_id = '', address = '', chest_size = null, waist_size = null, sleeve_length = null, trouser_length = null, shoe_size = null, notes = '' }) {
    if (!name || !phone) throw new Error('اسم العميل ورقم الهاتف حقول إلزامية.');

    let cleanPhone = String(phone).replace(/\D/g, '');
    if (cleanPhone.startsWith('0020') && cleanPhone.length === 14) {
      cleanPhone = cleanPhone.slice(4);
    } else if (cleanPhone.startsWith('20') && cleanPhone.length === 12) {
      cleanPhone = cleanPhone.slice(2);
    }
    if (cleanPhone.length === 10 && cleanPhone.startsWith('1')) {
      cleanPhone = '0' + cleanPhone;
    }

    if (cleanPhone.length !== 11 || !cleanPhone.startsWith('01')) {
      throw new Error('رقم الهاتف غير صالح. يجب أن يتكون من 11 رقمًا ويبدأ بـ 01 (أو +20).');
    }

    const db = this.dbConn.getDb();
    const existing = db.prepare('SELECT id, code, name, phone FROM customers WHERE phone = ?').get(cleanPhone);
    if (existing) {
      // لا نعيد كتابة اسم سجل العميل — نفس الرقم قد يُستخدم بأسماء مختلفة
      // في معاملات منفصلة، والاسم البديل يُحفظ على مستوى الحجز/البيع (customer_alias / sales.customer_name)
      logger.info(`Customer with phone [${cleanPhone}] already exists: ${existing.name} (#${existing.id}). Returning existing record.`);
      return { id: existing.id, code: existing.code, name: existing.name, phone: cleanPhone, is_existing: true };
    }

    const lastCust = db.prepare('SELECT id FROM customers ORDER BY id DESC LIMIT 1').get();
    const nextNum = (lastCust ? lastCust.id : 0) + 1;
    const code = `CUST-${String(nextNum).padStart(4, '0')}`;
    const stmt = db.prepare(`
      INSERT INTO customers (code, name, phone, alt_phone, national_id, address, chest_size, waist_size, sleeve_length, trouser_length, shoe_size, notes, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
    `);

    const res = stmt.run(code, name.trim(), cleanPhone, alt_phone.trim(), national_id.trim(), address.trim(), chest_size, waist_size, sleeve_length, trouser_length, shoe_size, notes.trim());
    logger.info(`Created Customer: ${name} (${code})`);
    return { id: res.lastInsertRowid, code, name: name.trim(), phone: cleanPhone };
  }

  updateCustomer(customerId, data) {
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      UPDATE customers
      SET name = COALESCE(?, name),
          alt_phone = COALESCE(?, alt_phone),
          address = COALESCE(?, address),
          chest_size = COALESCE(?, chest_size),
          waist_size = COALESCE(?, waist_size),
          trouser_length = COALESCE(?, trouser_length),
          shoe_size = COALESCE(?, shoe_size),
          notes = COALESCE(?, notes),
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `);

    stmt.run(data.name || null, data.alt_phone || null, data.address || null, data.chest_size || null, data.waist_size || null, data.trouser_length || null, data.shoe_size || null, data.notes || null, customerId);
    logger.info(`Updated customer #${customerId}`);
    return true;
  }

  // =========================================================================
  // 2. AVAILABILITY CHECKER WITH BUFFER DAYS (فحص التوفر وفترة الأمان)
  // =========================================================================

  checkUnitAvailability(unitId, pickupDate, returnDueDate, excludeBookingId = null) {
    if (!unitId || !pickupDate) {
      return { unitId: Number(unitId) || null, isAvailable: true, conflictingBooking: null, nextAvailableDate: null };
    }

    const cleanPickup = String(pickupDate).trim().slice(0, 10);
    let cleanReturn = returnDueDate ? String(returnDueDate).trim().slice(0, 10) : '';
    if (!cleanReturn || cleanReturn < cleanPickup) {
      const d = new Date(cleanPickup);
      d.setDate(d.getDate() + 3);
      cleanReturn = d.toISOString().slice(0, 10);
    }

    const db = this.dbConn.getDb();

    // Query overlapping active bookings:
    // A collision occurs if the requested range [cleanPickup, cleanReturn] overlaps with any active booking's range [b.pickup_date, b.return_due_date]
    // Condition: date(b.pickup_date) <= date(cleanReturn) AND date(b.return_due_date) >= date(cleanPickup)
    const sql = `
      SELECT b.id, b.booking_number, b.pickup_date, b.return_due_date, b.status
      FROM booking_items bi
      JOIN bookings b ON bi.booking_id = b.id
      WHERE bi.suit_unit_id = ?
        AND (? IS NULL OR b.id != ?)
        AND b.status NOT IN ('CANCELLED', 'COMPLETED', 'RETURNED')
        AND (date(b.pickup_date) <= date(?) AND date(b.return_due_date) >= date(?))
      ORDER BY date(b.return_due_date) DESC
      LIMIT 1
    `;

    const safeExcludeId = (excludeBookingId !== undefined && excludeBookingId !== null && excludeBookingId !== '') ? Number(excludeBookingId) : null;
    const row = db.prepare(sql).get(Number(unitId), safeExcludeId, safeExcludeId, cleanReturn, cleanPickup);

    const isAvailable = !row;
    let nextAvailableDate = null;
    if (row && row.return_due_date) {
      const d = new Date(row.return_due_date);
      d.setDate(d.getDate() + 1);
      nextAvailableDate = d.toISOString().slice(0, 10);
    }

    return {
      unitId: Number(unitId),
      isAvailable,
      conflictingBooking: row || null,
      nextAvailableDate
    };
  }

  // =========================================================================
  // 3. BOOKING ENGINE: LIFECYCLE, HANDOVER, RETURNS & SETTLEMENTS
  // =========================================================================

  getBookings(filters = {}) {
    let sql = `
      SELECT b.*, COALESCE(b.customer_alias, c.name) as customer_name, c.phone as customer_phone,
             (SELECT COUNT(*) FROM booking_items bi WHERE bi.booking_id = b.id AND COALESCE(bi.is_sale, 0) = 0) as items_count,
             (SELECT GROUP_CONCAT(CASE WHEN COALESCE(bi.is_sale, 0) = 1 THEN '🛍️ ' ELSE '' END || COALESCE(m.name, up.name, p.name, bi.item_type, 'صنف') || CASE WHEN COALESCE(bi.quantity, 1) > 1 THEN ' ×' || bi.quantity ELSE '' END, '، ') FROM booking_items bi LEFT JOIN suit_units u ON bi.suit_unit_id = u.id LEFT JOIN suit_models m ON u.suit_model_id = m.id LEFT JOIN product_variants upv ON u.product_variant_id = upv.id LEFT JOIN products up ON upv.product_id = up.id LEFT JOIN product_variants pv ON bi.product_variant_id = pv.id LEFT JOIN products p ON pv.product_id = p.id WHERE bi.booking_id = b.id) as items_summary,
             (SELECT s.id FROM sales s WHERE s.booking_id = b.id LIMIT 1) as linked_sale_id,
             (SELECT s.sale_number FROM sales s WHERE s.booking_id = b.id LIMIT 1) as linked_sale_number,
             (SELECT COALESCE(SUM(s.total_amount), 0) FROM sales s WHERE s.booking_id = b.id) as linked_sale_amount,
             (SELECT COALESCE(SUM(s.paid_amount), 0) FROM sales s WHERE s.booking_id = b.id) as linked_sale_paid
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE 1=1
    `;
    const params = [];

    if (filters.status) {
      sql += ' AND b.status = ?';
      params.push(filters.status);
    }
    if (filters.customerId) {
      sql += ' AND b.customer_id = ?';
      params.push(filters.customerId);
    }
    if (filters.search) {
      sql += ' AND (b.booking_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR b.customer_alias LIKE ?)';
      const term = `%${filters.search.trim()}%`;
      params.push(term, term, term, term);
    }
    if (filters.pickupDate) {
      sql += ' AND b.pickup_date = ?';
      params.push(filters.pickupDate);
    }
    if (filters.returnDueDate) {
      sql += ' AND b.return_due_date = ?';
      params.push(filters.returnDueDate);
    }

    sql += ' ORDER BY b.id DESC LIMIT ?';
    params.push(filters.limit || 1000);

    return this.dbConn.all(sql, params);
  }

  getBookingDetails(bookingId) {
    const booking = this.dbConn.get(`
      SELECT b.*, COALESCE(b.customer_alias, c.name) as customer_name, c.phone as customer_phone, c.alt_phone, c.address,
             c.chest_size, c.waist_size, c.trouser_length, c.shoe_size
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE b.id = ?
    `, [bookingId]);

    if (!booking) return null;

    const items = this.dbConn.all(`
      SELECT bi.*, 
             COALESCE(u.unit_barcode, pv.barcode, pv.sku, '') as unit_barcode,
             u.serial_number,
             COALESCE(u.warehouse_id, psb.warehouse_id, 1) as warehouse_id,
             COALESCE(m.name, up.name, p.name, bi.item_type) as model_name,
             COALESCE(m.category_id, up.category_id, p.category_id, 1) as category_id,
             COALESCE(cat.name, upcat.name, pcat.name, bi.item_type) as category_name,
             COALESCE(w.name, pw.name, 'المخزن الرئيسي') as warehouse_name,
             COALESCE(s.name, ups.name, ps.name, '—') as size_name,
             COALESCE(col.name, pcol.name, '—') as color_name
      FROM booking_items bi
      LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
      LEFT JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN categories cat ON m.category_id = cat.id
      LEFT JOIN warehouses w ON u.warehouse_id = w.id
      LEFT JOIN sizes s ON u.size_id = s.id
      LEFT JOIN colors col ON COALESCE(u.color_id, m.color_id) = col.id
      LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
      LEFT JOIN products up ON upv.product_id = up.id
      LEFT JOIN categories upcat ON up.category_id = upcat.id
      LEFT JOIN sizes ups ON upv.size_id = ups.id
      LEFT JOIN product_variants pv ON bi.product_variant_id = pv.id
      LEFT JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories pcat ON p.category_id = pcat.id
      LEFT JOIN sizes ps ON pv.size_id = ps.id
      LEFT JOIN colors pcol ON pv.color_id = pcol.id
      LEFT JOIN stock_balances psb ON psb.product_variant_id = pv.id
      LEFT JOIN warehouses pw ON psb.warehouse_id = pw.id
      WHERE bi.booking_id = ?
    `, [bookingId]);

    const payments = this.dbConn.all(`
      SELECT * FROM payments WHERE reference_type = 'BOOKING' AND reference_id = ? ORDER BY id ASC
    `, [bookingId]);

    const history = this.dbConn.all(`
      SELECT * FROM booking_status_history WHERE booking_id = ? ORDER BY id ASC
    `, [bookingId]);

    let linkedSale = null;
    try {
      const saleRow = this.dbConn.get(`SELECT * FROM sales WHERE booking_id = ? LIMIT 1`, [bookingId]);
      if (saleRow) {
        const saleItems = this.dbConn.all(`
          SELECT si.*,
                 COALESCE(p.name, up.name, m.name, 'صنف بيع') as model_name,
                 COALESCE(p.name, up.name, m.name, 'صنف بيع') as product_name,
                 COALESCE(c.name, upcat.name, mcat.name, 'مبيعات') as category_name,
                 COALESCE(pv.barcode, pv.sku, p.code, u.unit_barcode, upv.sku, m.code, '') as unit_barcode,
                 COALESCE(s.name, su_s.name, ups.name, '—') as size_name,
                 COALESCE(col.name, su_col.name, '—') as color_name,
                 COALESCE(w.name, pw.name, 'مخزن البيع') as warehouse_name
          FROM sale_items si
          LEFT JOIN product_variants pv ON si.product_variant_id = pv.id
          LEFT JOIN products p ON pv.product_id = p.id
          LEFT JOIN categories c ON p.category_id = c.id
          LEFT JOIN sizes s ON pv.size_id = s.id
          LEFT JOIN colors col ON pv.color_id = col.id
          LEFT JOIN (SELECT product_variant_id, MIN(warehouse_id) as warehouse_id FROM stock_balances GROUP BY product_variant_id) sb ON sb.product_variant_id = pv.id
          LEFT JOIN warehouses pw ON sb.warehouse_id = pw.id
          LEFT JOIN suit_units u ON si.suit_unit_id = u.id
          LEFT JOIN suit_models m ON u.suit_model_id = m.id
          LEFT JOIN categories mcat ON m.category_id = mcat.id
          LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
          LEFT JOIN products up ON upv.product_id = up.id
          LEFT JOIN categories upcat ON up.category_id = upcat.id
          LEFT JOIN sizes ups ON upv.size_id = ups.id
          LEFT JOIN sizes su_s ON u.size_id = su_s.id
          LEFT JOIN colors su_col ON COALESCE(u.color_id, m.color_id, upv.color_id) = su_col.id
          LEFT JOIN warehouses w ON u.warehouse_id = w.id
          WHERE si.sale_id = ?
        `, [saleRow.id]);
        linkedSale = { ...saleRow, items: saleItems };
      }
    } catch (e) {
      logger.warn(`Failed to fetch linkedSale for booking #${bookingId}: ${e.message}`);
    }

    return { ...booking, items, payments, history, linkedSale };
  }

  // يتحقق أن الخصم لا يُسقط هامش الربح عن الحد الأدنى المضبوط في سياسات التأجير
  _assertDiscountWithinProfitMargin(tDb, saleItems, rentalSubtotal, saleSubtotal, rentalDiscount, saleDiscount) {
    const polRow = tDb.prepare("SELECT value FROM settings WHERE key = 'rental_policy_minProfitMargin'").get();
    const minProfitPct = polRow ? (Number(polRow.value) || 0) : 0;
    if (minProfitPct <= 0) return; // غير مفعّل

    // تكلفة المبيعات فقط (الإيجار لا يستهلك القطعة)
    let saleCost = 0;
    for (const it of saleItems) {
      const qty = Number(it.quantity) || 1;
      const variantId = it.product_variant_id || it.variant_id || null;
      const unitId = it.suit_unit_id || it.unit_id || null;
      let cost = 0;
      if (variantId) {
        cost = tDb.prepare('SELECT COALESCE(cost_price, 0) AS c FROM product_variants WHERE id = ?').get(variantId)?.c || 0;
      } else if (unitId) {
        cost = tDb.prepare('SELECT COALESCE(purchase_cost, 0) AS c FROM suit_units WHERE id = ?').get(unitId)?.c || 0;
      }
      saleCost += cost * qty;
    }

    const p = minProfitPct / 100;
    const maxRentalDiscount = Math.max(0, Math.round(rentalSubtotal * (1 - p)));
    const maxSaleDiscount = Math.max(0, Math.round(saleSubtotal * (1 - p) - saleCost));

    const violations = [];
    if (rentalDiscount > maxRentalDiscount) {
      violations.push(`الإيجار: خصم ${rentalDiscount} ج.م يتجاوز الحد الأقصى المسموح ${maxRentalDiscount} ج.م`);
    }
    if (saleDiscount > maxSaleDiscount) {
      violations.push(`المبيعات: خصم ${saleDiscount} ج.م يتجاوز الحد الأقصى المسموح ${maxSaleDiscount} ج.م`);
    }
    if (violations.length > 0) {
      throw new Error(`الخصم يتجاوز الحد المسموح به! الحد الأدنى للربح المعتمد ${minProfitPct}% — ${violations.join(' | ')}. يرجى تقليل الخصم وحفظ العقد مرة أخرى.`);
    }
  }

  createBooking({
    customer_id,
    event_date,
    pickup_date,
    return_due_date,
    items = [], // [{ suit_unit_id, rental_price, deposit_price, tailoring_notes }]
    discount_amount = 0,
    sale_discount_amount = 0,
    paid_advance = 0,
    sale_payment = 0,
    payment_method = 'CASH',
    notes = '',
    customer_alias = null,
    customer_name = null,
    employee_id = null
  }) {
    if (pickup_date && (!return_due_date || !String(return_due_date).trim())) {
      try {
        const db = this.dbConn.getDb();
        const row = db.prepare("SELECT value FROM settings WHERE key = 'rental_policy_defaultRentalDays'").get();
        const days = row && !isNaN(Number(row.value)) ? Number(row.value) : 3;
        const d = new Date(pickup_date);
        d.setDate(d.getDate() + days);
        return_due_date = d.toISOString().slice(0, 10);
      } catch (e) {
        const d = new Date(pickup_date);
        d.setDate(d.getDate() + 3);
        return_due_date = d.toISOString().slice(0, 10);
      }
    }

    if (!customer_id || !pickup_date || !return_due_date) {
      throw new Error('العميل وتاريخ الاستلام وتاريخ الإرجاع حقول إلزامية.');
    }
    if (items.length === 0) {
      throw new Error('يجب اختيار قطعة واحدة على الأقل للحجز.');
    }
    if (new Date(return_due_date) < new Date(pickup_date)) {
      throw new Error('تاريخ الإرجاع يجب أن يلي تاريخ الاستلام.');
    }

    const db = this.dbConn.getDb();

    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Separate Rental Items vs Sale Items
      const rentalItems = [];
      const saleItems = [];
      for (const it of items) {
        const isSale = it.is_sale || it.operation_type === 'SALE' || it.item_type === 'SALE' ? 1 : 0;
        if (isSale) saleItems.push(it);
        else rentalItems.push(it);
      }

      // Strict Availability & Collision Verification for rental suit units
      for (const item of rentalItems) {
        if (item.suit_unit_id) {
          const avail = this.checkUnitAvailability(item.suit_unit_id, pickup_date, return_due_date);
          if (!avail.isAvailable) {
            throw new Error(`تعارض زمني: البدلة رقم #${item.suit_unit_id} محجوزة بالفعل خلال هذه الفترة في حجز #${avail.conflictingBooking.booking_number}.`);
          }
        }
      }

      // 2. Calculate Separate Totals for Rental and Sale
      let rentalSubtotal = 0;
      let totalDeposit = 0;
      for (const it of rentalItems) {
        const qty = Number(it.quantity) || 1;
        const price = Number(it.rental_price) || 0;
        rentalSubtotal += price * qty;
        totalDeposit += Number(it.deposit_price !== undefined ? it.deposit_price : it.security_deposit) || 0;
      }

      let saleSubtotal = 0;
      for (const it of saleItems) {
        const qty = Number(it.quantity) || 1;
        const price = Number(it.sale_price !== undefined && it.sale_price !== null ? it.sale_price : (it.unit_price || it.rental_price)) || 0;
        saleSubtotal += price * qty;
      }

      // خصم الإيجار وخصم المبيعات كلٌّ في سجله؛ لو أحد القسمين غير موجود ينضم خصمه للآخر
      const discountNum = Math.max(0, Number(discount_amount) || 0);
      const saleDiscountNum = Math.max(0, Number(sale_discount_amount === undefined || sale_discount_amount === null ? 0 : sale_discount_amount) || 0);
      let rentalDiscountReq = discountNum;
      let saleDiscountReq = saleDiscountNum;
      if (rentalItems.length === 0) { saleDiscountReq += rentalDiscountReq; rentalDiscountReq = 0; }
      if (saleItems.length === 0) { rentalDiscountReq += saleDiscountReq; saleDiscountReq = 0; }
      const rentalDiscount = Math.min(rentalSubtotal, rentalDiscountReq);
      const saleDiscount = Math.min(saleSubtotal, saleDiscountReq);

      const rentalFinal = Math.max(0, rentalSubtotal - rentalDiscount);
      const saleFinal = Math.max(0, saleSubtotal - saleDiscount);
      const combinedFinal = rentalFinal + saleFinal;

      this._assertDiscountWithinProfitMargin(tDb, saleItems, rentalSubtotal, saleSubtotal, rentalDiscount, saleDiscount);

      const paidAdvanceNum = Math.max(0, Number(paid_advance) || 0);
      const salePayNum = Math.max(0, Number(sale_payment) || 0);

      // Dedicated pools: عربون covers rental first, دفعة المشتريات covers sale first;
      // any leftover from one pool spills into the other.
      let rentalPaid = Math.min(rentalFinal, paidAdvanceNum);
      let salePaid = Math.min(saleFinal, salePayNum);
      salePaid = Math.min(saleFinal, salePaid + Math.max(0, paidAdvanceNum - rentalPaid));
      rentalPaid = Math.min(rentalFinal, rentalPaid + Math.max(0, salePayNum - salePaid));

      const cleanMethod = String(payment_method || 'CASH').trim().toUpperCase();

      // اسم العميل المعروض في هذه المعاملة: الاسم البديل (alias) له الأولوية ثم الاسم المُدخل
      const displayCustName = (customer_alias && String(customer_alias).trim())
        || (customer_name && String(customer_name).trim())
        || null;

      let activeSes = null;
      const ensureCashSession = () => {
        if (activeSes) return activeSes;
        activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
        if (!activeSes) {
          const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
          const autoRes = tDb.prepare(`
            INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
            VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
          `).run(sessionCode);
          activeSes = { id: autoRes.lastInsertRowid };
          logger.info(`Auto-opened cash session #${activeSes.id} (${sessionCode})`);
        }
        return activeSes;
      };

      // 3. Insert Rental Booking (ONLY if there are rental items)
      let bookingId = null;
      let bookingNumber = null;

      if (rentalItems.length > 0) {
        bookingNumber = `BK-${Date.now().toString().slice(-6)}`;
        const bStmt = tDb.prepare(`
          INSERT INTO bookings (
            booking_number, customer_id, customer_alias, employee_id, event_date, pickup_date, return_due_date,
            total_rental_amount, total_deposit_amount, discount_amount, final_amount, paid_amount,
            deposit_paid, deposit_refunded, status, notes, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 'CONFIRMED', ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
        `);

        const bRes = bStmt.run(
          bookingNumber, customer_id, customer_alias ? String(customer_alias).trim() : null,
          employee_id ? Number(employee_id) : null,
          event_date, pickup_date, return_due_date,
          rentalSubtotal, totalDeposit, rentalDiscount, rentalFinal, rentalPaid, notes
        );
        bookingId = bRes.lastInsertRowid;

        const itStmt = tDb.prepare(`
          INSERT INTO booking_items (booking_id, suit_unit_id, product_variant_id, item_type, rental_price, deposit_price, tailoring_notes, status, is_sale, sale_price, unit_type, quantity, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'BOOKED', 0, NULL, ?, ?, datetime('now', 'localtime'))
        `);

        for (const it of rentalItems) {
          const itemDeposit = Number(it.deposit_price !== undefined ? it.deposit_price : it.security_deposit) || 0;
          const itemType = it.item_type || it.category_name || 'SUIT';
          const unitId = it.suit_unit_id || it.unit_id || null;
          const variantId = it.product_variant_id || it.variant_id || null;
          const rentalPrice = Number(it.rental_price) || 0;
          const unitType = it.unit_type || 'PIECE';
          const qty = Number(it.quantity) || 1;

          itStmt.run(bookingId, unitId, variantId, itemType, rentalPrice, itemDeposit, it.tailoring_notes || null, unitType, qty);

          if (unitId) {
            const currentUnit = tDb.prepare("SELECT status FROM suit_units WHERE id = ?").get(unitId);
            const currentStat = currentUnit ? currentUnit.status : 'AVAILABLE';
            const targetStatus = ['RENTED', 'IN_USE'].includes(currentStat) ? currentStat : 'BOOKED';
            tDb.prepare("UPDATE suit_units SET status = ? WHERE id = ?").run(targetStatus, unitId);
            tDb.prepare(`
              INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
              VALUES (?, ?, ?, 'تأكيد حجز العميل', 'BOOKING', ?, datetime('now', 'localtime'))
            `).run(unitId, currentStat, targetStatus, bookingId);
          } else if (variantId) {
            tDb.prepare("UPDATE stock_balances SET quantity_reserved = quantity_reserved + ? WHERE product_variant_id = ?").run(qty, variantId);
          }
        }

        if (rentalPaid > 0) {
          const ses = ensureCashSession();
          const payNum = `PAY-ADV-${Date.now().toString().slice(-5)}`;
          tDb.prepare(`
            INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
            VALUES (?, ?, ?, 'BOOKING', ?, 'RENTAL_ADVANCE', ?, ?, datetime('now', 'localtime'))
          `).run(payNum, ses.id, customer_id, bookingId, rentalPaid, cleanMethod);

          const category = cleanMethod === 'CASH' ? 'RENTAL' : cleanMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'BOOKING', ?, 'RENTAL', ?, datetime('now', 'localtime'))
          `).run(ses.id, category, rentalPaid, bookingId, `عربون حجز #${bookingNumber} (${cleanMethod})`);
        }

        tDb.prepare(`
          INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
          VALUES (?, NULL, 'CONFIRMED', 'تم إنشاء الحجز وسداد العربون', datetime('now', 'localtime'))
        `).run(bookingId);
      }

      // 4. Insert Sale Record (ONLY if there are sale items -> goes directly to Sales Ledger!)
      let saleId = null;
      let saleNumber = null;

      if (saleItems.length > 0) {
        const ses = ensureCashSession();
        const datePart = toLocalDateCompact();
        saleNumber = `SALE-${datePart}-${Date.now().toString().slice(-4)}`;

        const saleRes = tDb.prepare(`
          INSERT INTO sales (
            sale_number, customer_id, customer_name, subtotal, discount, tax, total_amount, paid_amount,
            change_amount, payment_method, cash_session_id, booking_id, employee_id, created_at
          )
          VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(
          saleNumber, customer_id || null, displayCustName, saleSubtotal, saleDiscount,
          saleFinal, salePaid, cleanMethod, ses.id, bookingId || null,
          employee_id ? Number(employee_id) : null
        );
        saleId = saleRes.lastInsertRowid;

        const saleItemStmt = tDb.prepare(`
          INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, booking_id)
          VALUES (?, ?, ?, ?, ?, 0, ?, ?)
        `);

        const invNumber = `INV-S-${datePart}-${Date.now().toString().slice(-4)}`;
        const invRes = tDb.prepare(`
          INSERT INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
          VALUES (?, 'SALE', ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(invNumber, saleId, customer_id || null, saleSubtotal, saleDiscount, saleFinal, salePaid, Math.max(0, saleFinal - salePaid));
        const invoiceId = invRes.lastInsertRowid;

        const invItemStmt = tDb.prepare(`
          INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, total_price)
          VALUES (?, ?, ?, ?, ?)
        `);

        for (const it of saleItems) {
          const unitId = it.suit_unit_id || it.unit_id || null;
          const variantId = it.product_variant_id || it.variant_id || null;
          const qty = Number(it.quantity) || 1;
          const unitPrice = Number(it.sale_price !== undefined && it.sale_price !== null ? it.sale_price : (it.unit_price || it.rental_price)) || 0;
          const lineTotal = unitPrice * qty;

          saleItemStmt.run(saleId, variantId, unitId, qty, unitPrice, lineTotal, bookingId || null);

          const desc = it.model_name || it.product_name || (variantId ? `صنف كود #${variantId}` : `بدلة وحدة #${unitId}`);
          invItemStmt.run(invoiceId, desc, qty, unitPrice, lineTotal);

          if (variantId) {
            let targetWh = it.warehouse_id || 1;
            const prefBal = tDb.prepare("SELECT warehouse_id, (quantity_on_hand - quantity_reserved) as avail FROM stock_balances WHERE warehouse_id = ? AND product_variant_id = ?").get(targetWh, variantId);
            if (!prefBal || prefBal.avail < qty) {
              const anyBal = tDb.prepare("SELECT warehouse_id FROM stock_balances WHERE product_variant_id = ? ORDER BY (quantity_on_hand - quantity_reserved) DESC LIMIT 1").get(variantId);
              if (anyBal) targetWh = anyBal.warehouse_id;
            }

            tDb.prepare(`
              UPDATE stock_balances
              SET quantity_on_hand = MAX(0, quantity_on_hand - ?),
                  updated_at = datetime('now', 'localtime')
              WHERE warehouse_id = ? AND product_variant_id = ?
            `).run(qty, targetWh, variantId);

            tDb.prepare(`
              INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes)
              VALUES (?, ?, 'SALE', ?, 'SALE', ?, ?)
            `).run(targetWh, variantId, -qty, saleId, bookingNumber ? `مبيعات مرتبطة بحجز #${bookingNumber} (${saleNumber})` : `مبيعات فاتورة #${saleNumber}`);
          } else if (unitId) {
            tDb.prepare("UPDATE suit_units SET status = 'SOLD', updated_at = datetime('now', 'localtime') WHERE id = ?").run(unitId);
            tDb.prepare(`
              INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id)
              VALUES (?, 'AVAILABLE', 'SOLD', 'بيع مباشر للبدلة', 'SALE', ?)
            `).run(unitId, saleId);
          }
        }

        if (salePaid > 0) {
          const payNumS = `PAY-S-${Date.now().toString().slice(-7)}`;
          tDb.prepare(`
            INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
            VALUES (?, ?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
          `).run(payNumS, ses.id, customer_id || null, saleId, salePaid, cleanMethod);

          const categoryS = cleanMethod === 'CASH' ? 'SALE' : cleanMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'SALE', ?, 'SALE', ?, datetime('now', 'localtime'))
          `).run(ses.id, categoryS, salePaid, saleId, bookingNumber ? `سداد مبيعات مرتبطة بحجز #${bookingNumber} (${saleNumber})` : `مبيعات فاتورة #${saleNumber}`);
        }
      }

      // 5. Update cash drawer once for total cash collected
      const totalCollected = rentalPaid + salePaid;
      if (totalCollected > 0 && cleanMethod === 'CASH' && activeSes) {
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(totalCollected, totalCollected, activeSes.id);
        logger.info(`Updated cash session balance: +${totalCollected} EGP for session #${activeSes.id}`);
      }

      logger.info(`Created Transaction: booking=${bookingNumber || 'NONE'} (${bookingId}), sale=${saleNumber || 'NONE'} (${saleId}) for Customer #${customer_id}`);
      return {
        bookingId,
        bookingNumber: bookingNumber || saleNumber,
        saleId,
        saleNumber,
        isSaleOnly: rentalItems.length === 0,
        isMerged: rentalItems.length > 0 && saleItems.length > 0,
        finalAmount: combinedFinal,
        paidAmount: totalCollected,
        remainingAmount: Math.max(0, combinedFinal - totalCollected),
        totalDeposit
      };
    });
  }

  updateBooking(bookingId, {
    customer_id,
    event_date,
    pickup_date,
    return_due_date,
    items = [], // [{ suit_unit_id, rental_price, deposit_price, tailoring_notes }]
    discount_amount = 0,
    sale_discount_amount = 0,
    paid_advance = null,
    sale_payment = 0,
    payment_method = undefined,
    notes = '',
    customer_alias = undefined,
    customer_name = null,
    employee_id = undefined
  }) {
    if (!bookingId) throw new Error('معرف الحجز مطلوب للتعديل.');

    if (pickup_date && (!return_due_date || !String(return_due_date).trim())) {
      try {
        const db = this.dbConn.getDb();
        const row = db.prepare("SELECT value FROM settings WHERE key = 'rental_policy_defaultRentalDays'").get();
        const days = row && !isNaN(Number(row.value)) ? Number(row.value) : 3;
        const d = new Date(pickup_date);
        d.setDate(d.getDate() + days);
        return_due_date = d.toISOString().slice(0, 10);
      } catch (e) {
        const d = new Date(pickup_date);
        d.setDate(d.getDate() + 3);
        return_due_date = d.toISOString().slice(0, 10);
      }
    }

    if (!pickup_date || !return_due_date) {
      throw new Error('تاريخ الاستلام وتاريخ الإرجاع حقول إلزامية.');
    }
    if (items.length === 0) {
      throw new Error('يجب اختيار قطعة واحدة على الأقل للحجز.');
    }
    if (new Date(return_due_date) < new Date(pickup_date)) {
      throw new Error('تاريخ الإرجاع يجب أن يلي تاريخ الاستلام.');
    }

    const db = this.dbConn.getDb();

    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Fetch existing booking & verify status
      const existing = tDb.prepare("SELECT * FROM bookings WHERE id = ?").get(bookingId);
      if (!existing) {
        throw new Error(`الحجز رقم #${bookingId} غير موجود.`);
      }

      // Check if booking has already been delivered / completed / cancelled
      if (['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(existing.status)) {
        throw new Error('لا يمكن تعديل الحجز بعد تسليم البدلة للعميل أو اكتمال/إلغاء الحجز.');
      }

      const rentalItems = [];
      const saleItems = [];
      for (const it of items) {
        const isSale = it.is_sale || it.operation_type === 'SALE' || it.item_type === 'SALE' ? 1 : 0;
        if (isSale) saleItems.push(it);
        else rentalItems.push(it);
      }

      // 2. Strict Availability & Collision Verification (excluding this booking)
      for (const item of rentalItems) {
        if (item.suit_unit_id) {
          const avail = this.checkUnitAvailability(item.suit_unit_id, pickup_date, return_due_date, bookingId);
          if (!avail.isAvailable) {
            throw new Error(`تعارض زمني: القطعة رقم #${item.suit_unit_id} محجوزة بالفعل في حجز آخر #${avail.conflictingBooking.booking_number}.`);
          }
        }
      }

      // 3. Handle previously booked units and stock (release units no longer in the booking)
      const prevItems = tDb.prepare("SELECT suit_unit_id, product_variant_id FROM booking_items WHERE booking_id = ?").all(bookingId);
      const prevUnitIds = prevItems.map(p => p.suit_unit_id).filter(Boolean);
      const newUnitIds = rentalItems.map(it => it.suit_unit_id || it.unit_id).filter(Boolean);

      const unitsToRelease = prevUnitIds.filter(uid => !newUnitIds.includes(uid));
      for (const uid of unitsToRelease) {
        tDb.prepare("UPDATE suit_units SET status = 'AVAILABLE' WHERE id = ?").run(uid);
        tDb.prepare(`
          INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
          VALUES (?, 'BOOKED', 'AVAILABLE', 'تعديل حجز وإزالة القطعة منه', 'BOOKING', ?, datetime('now', 'localtime'))
        `).run(uid, bookingId);
      }
      for (const pi of prevItems) {
        if (pi.product_variant_id) {
          tDb.prepare("UPDATE stock_balances SET quantity_reserved = MAX(0, quantity_reserved - 1) WHERE product_variant_id = ?").run(pi.product_variant_id);
        }
      }

      // 4. Calculate Totals (rental only on bookings record)
      let totalRental = 0;
      let totalDeposit = 0;
      for (const it of rentalItems) {
        totalRental += Number(it.rental_price) || 0;
        totalDeposit += Number(it.deposit_price !== undefined ? it.deposit_price : it.security_deposit) || 0;
      }

      // خصم الإيجار وخصم المبيعات كلٌّ في سجله (نفس قاعدة الإنشاء)
      const discountNum = Math.max(0, Number(discount_amount) || 0);
      const saleDiscountNum = Math.max(0, Number(sale_discount_amount === undefined || sale_discount_amount === null ? 0 : sale_discount_amount) || 0);
      let rentalDiscountReq = discountNum;
      let saleDiscountReq = saleDiscountNum;
      if (rentalItems.length === 0) { saleDiscountReq += rentalDiscountReq; rentalDiscountReq = 0; }
      if (saleItems.length === 0) { rentalDiscountReq += saleDiscountReq; saleDiscountReq = 0; }

      let saleSubtotal = 0;
      for (const it of saleItems) {
        const qty = Number(it.quantity) || 1;
        const price = Number(it.sale_price !== undefined && it.sale_price !== null ? it.sale_price : (it.unit_price || it.rental_price)) || 0;
        saleSubtotal += price * qty;
      }
      const rentalDiscount = Math.min(totalRental, rentalDiscountReq);
      const saleDiscount = Math.min(saleSubtotal, saleDiscountReq);
      const finalAmount = Math.max(0, totalRental - rentalDiscount);
      const saleFinal = Math.max(0, saleSubtotal - saleDiscount);
      const salePayNum = Math.max(0, Number(sale_payment) || 0);
      const salePaid = Math.min(saleFinal, salePayNum);

      this._assertDiscountWithinProfitMargin(tDb, saleItems, totalRental, saleSubtotal, rentalDiscount, saleDiscount);

      // Handle advance payments if specified
      let newPaidAmount = existing.paid_amount;
      const cleanMethod = String(payment_method || 'CASH').trim().toUpperCase();

      if (paid_advance !== null && paid_advance !== undefined) {
        const targetAdvance = Number(paid_advance) || 0;
        const additionalPaid = targetAdvance - existing.paid_amount;

        if (additionalPaid > 0) {
          // Additional advance payment received
          let activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
          if (!activeSes) {
            const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
            const autoRes = tDb.prepare(`
              INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
              VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
            `).run(sessionCode);
            activeSes = { id: autoRes.lastInsertRowid };
          }

          const payNum = `PAY-ADV-MOD-${Date.now().toString().slice(-5)}`;
          tDb.prepare(`
            INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
            VALUES (?, ?, ?, 'BOOKING', ?, 'RENTAL_ADVANCE', ?, ?, datetime('now', 'localtime'))
          `).run(payNum, activeSes.id, customer_id || existing.customer_id, bookingId, additionalPaid, cleanMethod);

          const category = cleanMethod === 'CASH' ? 'RENTAL' : cleanMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'BOOKING', ?, ?, datetime('now', 'localtime'))
          `).run(activeSes.id, category, additionalPaid, bookingId, `عربون إضافي بتعديل حجز #${existing.booking_number} (${cleanMethod})`);

          if (cleanMethod === 'CASH') {
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = total_cash_in + ?,
                  calculated_balance = calculated_balance + ?
              WHERE id = ?
            `).run(additionalPaid, additionalPaid, activeSes.id);
          }
          newPaidAmount += additionalPaid;
        }
      }

      // 5. Replace rental booking items
      tDb.prepare("DELETE FROM booking_items WHERE booking_id = ?").run(bookingId);
      const itStmt = tDb.prepare(`
        INSERT INTO booking_items (booking_id, suit_unit_id, product_variant_id, item_type, rental_price, deposit_price, tailoring_notes, status, is_sale, sale_price, unit_type, quantity, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 'BOOKED', 0, NULL, ?, ?, datetime('now', 'localtime'))
      `);

      for (const it of rentalItems) {
        const itemDeposit = Number(it.deposit_price !== undefined ? it.deposit_price : it.security_deposit) || 0;
        const itemType = it.item_type || it.category_name || 'SUIT';
        const unitId = it.suit_unit_id || it.unit_id || null;
        const variantId = it.product_variant_id || it.variant_id || null;
        itStmt.run(bookingId, unitId, variantId, itemType, Number(it.rental_price) || 0, itemDeposit, it.tailoring_notes || null, it.unit_type || 'PIECE', Number(it.quantity) || 1);
        if (unitId) {
          tDb.prepare("UPDATE suit_units SET status = 'BOOKED' WHERE id = ?").run(unitId);
        } else if (variantId) {
          tDb.prepare("UPDATE stock_balances SET quantity_reserved = quantity_reserved + 1 WHERE product_variant_id = ?").run(variantId);
        }
      }

      // اسم العميل المعروض في المعاملة بعد التعديل: alias الفعّال ثم الاسم المُدخل
      const effAlias = customer_alias === undefined ? existing.customer_alias : (customer_alias ? String(customer_alias).trim() : null);
      const effCustName = (effAlias && String(effAlias).trim()) || (customer_name && String(customer_name).trim()) || null;

      // If sale items were passed while editing booking, save them into linked sales record if not already present
      if (saleItems.length > 0) {
        const existingLinkedSale = tDb.prepare("SELECT id FROM sales WHERE booking_id = ? LIMIT 1").get(bookingId);
        if (!existingLinkedSale) {
          let activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
          const datePart = toLocalDateCompact();
          const saleNumber = `SALE-${datePart}-${Date.now().toString().slice(-4)}`;
          const sRes = tDb.prepare(`
            INSERT INTO sales (sale_number, customer_id, customer_name, subtotal, discount, tax, total_amount, paid_amount, change_amount, payment_method, cash_session_id, booking_id, employee_id, created_at)
            VALUES (?, ?, ?, ?, ?, 0, ?, ?, 0, ?, ?, ?, ?, datetime('now', 'localtime'))
          `).run(saleNumber, customer_id || existing.customer_id, effCustName, saleSubtotal, saleDiscount, saleFinal, salePaid, cleanMethod, activeSes?.id || null, bookingId,
            employee_id !== undefined && employee_id ? Number(employee_id) : (existing.employee_id || null));
          const saleId = sRes.lastInsertRowid;

          const invNumber = `INV-S-${datePart}-${Date.now().toString().slice(-4)}`;
          tDb.prepare(`
            INSERT INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
            VALUES (?, 'SALE', ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
          `).run(invNumber, saleId, customer_id || existing.customer_id, saleSubtotal, saleDiscount, saleFinal, salePaid, Math.max(0, saleFinal - salePaid));

          if (salePaid > 0) {
            if (!activeSes) {
              const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
              const autoRes = tDb.prepare(`
                INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
                VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
              `).run(sessionCode);
              activeSes = { id: autoRes.lastInsertRowid };
            }
            const payNumS = `PAY-S-${Date.now().toString().slice(-7)}`;
            tDb.prepare(`
              INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
              VALUES (?, ?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
            `).run(payNumS, activeSes.id, customer_id || existing.customer_id, saleId, salePaid, cleanMethod);

            const categoryS = cleanMethod === 'CASH' ? 'SALE' : cleanMethod;
            tDb.prepare(`
              INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
              VALUES (?, 'IN', ?, ?, 'SALE', ?, 'SALE', ?, datetime('now', 'localtime'))
            `).run(activeSes.id, categoryS, salePaid, saleId, `دفعة مبيعات بتعديل حجز #${existing.booking_number} (${saleNumber})`);

            if (cleanMethod === 'CASH') {
              tDb.prepare(`
                UPDATE cash_sessions
                SET total_cash_in = total_cash_in + ?,
                    calculated_balance = calculated_balance + ?
                WHERE id = ?
              `).run(salePaid, salePaid, activeSes.id);
            }
          }

          const sItStmt = tDb.prepare(`
            INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, booking_id)
            VALUES (?, ?, ?, ?, ?, 0, ?, ?)
          `);
          for (const si of saleItems) {
            const qty = Number(si.quantity) || 1;
            const p = Number(si.sale_price !== undefined && si.sale_price !== null ? si.sale_price : (si.unit_price || si.rental_price)) || 0;
            const variantId = si.product_variant_id || si.variant_id || null;
            const unitId = si.suit_unit_id || si.unit_id || null;
            sItStmt.run(saleId, variantId, unitId, qty, p, p * qty, bookingId);
            if (variantId) {
              let targetWh = si.warehouse_id || 1;
              const prefBal = tDb.prepare("SELECT warehouse_id, (quantity_on_hand - quantity_reserved) as avail FROM stock_balances WHERE warehouse_id = ? AND product_variant_id = ?").get(targetWh, variantId);
              if (!prefBal || prefBal.avail < qty) {
                const anyBal = tDb.prepare("SELECT warehouse_id FROM stock_balances WHERE product_variant_id = ? ORDER BY (quantity_on_hand - quantity_reserved) DESC LIMIT 1").get(variantId);
                if (anyBal) targetWh = anyBal.warehouse_id;
              }
              tDb.prepare("UPDATE stock_balances SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = datetime('now', 'localtime') WHERE warehouse_id = ? AND product_variant_id = ?").run(qty, targetWh, variantId);
            } else if (unitId) {
              tDb.prepare("UPDATE suit_units SET status = 'SOLD', updated_at = datetime('now', 'localtime') WHERE id = ?").run(unitId);
            }
          }
        }
      }

      // 6. Update Booking
      tDb.prepare(`
        UPDATE bookings SET
          customer_id = ?,
          event_date = ?,
          pickup_date = ?,
          return_due_date = ?,
          total_rental_amount = ?,
          total_deposit_amount = ?,
          discount_amount = ?,
          final_amount = ?,
          paid_amount = ?,
          customer_alias = ?,
          notes = ?,
          employee_id = COALESCE(?, employee_id),
          updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(
        customer_id || existing.customer_id,
        event_date || pickup_date,
        pickup_date,
        return_due_date,
        totalRental,
        totalDeposit,
        rentalDiscount,
        finalAmount,
        newPaidAmount,
        customer_alias === undefined ? existing.customer_alias : (customer_alias ? String(customer_alias).trim() : null),
        notes !== undefined ? notes : existing.notes,
        employee_id === undefined ? null : (employee_id ? Number(employee_id) : null),
        bookingId
      );

      // مزامنة الموظف على فاتورة البيع المرتبطة (فقط عند تحديد موظف فعلي)
      if (employee_id) {
        tDb.prepare('UPDATE sales SET employee_id = ? WHERE booking_id = ?').run(Number(employee_id), bookingId);
      }

      // مزامنة اسم العميل المعروض على فاتورة البيع المرتبطة بالحجز
      if (effCustName) {
        tDb.prepare('UPDATE sales SET customer_name = ? WHERE booking_id = ?').run(effCustName, bookingId);
      }

      // 6b. مزامنة طريقة الدفع: تحديث الدفعات + حركات الخزينة + رصيد الدرج
      // عند تغيير طريقة الدفع من نافذة تعديل الحجز (نقدي ↔ إلكتروني)
      // لا تعمل إلا إذا مُرّرت طريقة دفع صراحةً في الطلب
      if (payment_method !== undefined && payment_method !== null && payment_method !== '') try {
        const linkedSale = tDb.prepare('SELECT id FROM sales WHERE booking_id = ? LIMIT 1').get(bookingId);
        const linkedSaleId = linkedSale ? linkedSale.id : null;

        tDb.prepare("UPDATE payments SET payment_method = ? WHERE reference_type = 'BOOKING' AND reference_id = ?").run(cleanMethod, bookingId);
        if (linkedSaleId) {
          tDb.prepare("UPDATE payments SET payment_method = ? WHERE reference_type = 'SALE' AND reference_id = ?").run(cleanMethod, linkedSaleId);
          tDb.prepare('UPDATE sales SET payment_method = ? WHERE id = ?').run(cleanMethod, linkedSaleId);
        }

        const cashLikeCats = new Set(['CASH', 'RENTAL', 'SALE', 'DEPOSIT']);
        const txRows = tDb.prepare(`
          SELECT id, cash_session_id, category, notes, operation_type, reference_type, amount
          FROM cash_transactions
          WHERE (reference_type = 'BOOKING' AND reference_id = ?)
             OR (reference_type = 'SALE' AND reference_id = ?)
        `).all(bookingId, linkedSaleId || -1);

        for (const tx of txRows) {
          const isDepositTx = tx.category === 'DEPOSIT' || /تأمين|أمانات/.test(tx.notes || '');
          let baseCat;
          if (tx.reference_type === 'SALE' || tx.operation_type === 'SALE') baseCat = 'SALE';
          else if (isDepositTx) baseCat = 'DEPOSIT';
          else baseCat = 'RENTAL';
          const newCat = cleanMethod === 'CASH' ? baseCat : cleanMethod;
          const wasDrawerCash = cashLikeCats.has(tx.category);
          const willBeDrawerCash = cleanMethod === 'CASH';

          if (tx.category !== newCat) {
            tDb.prepare('UPDATE cash_transactions SET category = ? WHERE id = ?').run(newCat, tx.id);
          }
          // تسوية رصيد درج النقدية عند الانتقال بين نقدي وغير نقدي
          if (wasDrawerCash !== willBeDrawerCash && tx.cash_session_id) {
            const delta = willBeDrawerCash ? Number(tx.amount) : -Number(tx.amount);
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = total_cash_in + ?,
                  calculated_balance = calculated_balance + ?
              WHERE id = ?
            `).run(delta, delta, tx.cash_session_id);
            logger.info(`Cash session #${tx.cash_session_id} drawer adjusted ${delta > 0 ? '+' : ''}${delta} after payment method change on booking #${bookingId}`);
          }
        }
      } catch (syncErr) {
        logger.warn(`Payment method sync after booking update failed for #${bookingId}: ${syncErr.message}`);
      }

      // 7. Record status history
      tDb.prepare(`
        INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
        VALUES (?, ?, ?, 'تم تعديل بيانات وأصناف الحجز', datetime('now', 'localtime'))
      `).run(bookingId, existing.status, existing.status);

      logger.info(`Updated Booking #${existing.booking_number} (ID: ${bookingId})`);
      return {
        bookingId,
        bookingNumber: existing.booking_number,
        finalAmount,
        paidAmount: newPaidAmount,
        remainingAmount: finalAmount - newPaidAmount,
        totalDeposit
      };
    });
  }

  markPrepared(bookingId, notes = 'تم التجهيز بالمحل') {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      tDb.prepare("UPDATE bookings SET status = 'PREPARED', updated_at = datetime('now', 'localtime') WHERE id = ?").run(bookingId);
      tDb.prepare(`
        INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
        VALUES (?, 'FITTING_SCHEDULED', 'PREPARED', ?, datetime('now', 'localtime'))
      `).run(bookingId, notes);

      logger.info(`Booking #${bookingId} marked as PREPARED`);
      return true;
    });
  }

  handoverBooking(bookingId, depositPaidAmount, remainderPaidAmount = 0, paymentMethod = 'CASH') {
    const db = this.dbConn.getDb();

    return TransactionHelper.runInTransaction(db, (tDb) => {
      const booking = tDb.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking || ['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(booking.status)) {
        throw new Error('الحجز غير متاح للتسليم (مستلم مسبقاً أو ملغي).');
      }

      // 1. Update booking: status to DELIVERED, deposit_paid, paid_amount
      const newPaid = booking.paid_amount + remainderPaidAmount;
      tDb.prepare(`
        UPDATE bookings
        SET status = 'DELIVERED',
            deposit_paid = deposit_paid + ?,
            paid_amount = ?,
            actual_return_date = NULL
        WHERE id = ?
      `).run(depositPaidAmount, newPaid, bookingId);

      let activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!activeSes && (depositPaidAmount > 0 || remainderPaidAmount > 0)) {
        const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
        const autoRes = tDb.prepare(`
          INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
          VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
        `).run(sessionCode);
        activeSes = { id: autoRes.lastInsertRowid };
        logger.info(`Auto-opened cash session #${activeSes.id} (${sessionCode}) for handover payment`);
      }

      // 2. Record Deposit Payment (Amanat)
      if (depositPaidAmount > 0) {
        const depNum = `PAY-DEP-${Date.now().toString().slice(-5)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, ?, ?, 'BOOKING', ?, 'SECURITY_DEPOSIT', ?, ?, datetime('now', 'localtime'))
        `).run(depNum, activeSes ? activeSes.id : null, booking.customer_id, bookingId, depositPaidAmount, paymentMethod);

        if (activeSes) {
          const depCat = paymentMethod === 'CASH' ? 'DEPOSIT' : paymentMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'BOOKING', ?, ?, datetime('now', 'localtime'))
          `).run(activeSes.id, depCat, depositPaidAmount, bookingId, `تحصيل تأمين أمانات حجز #${booking.booking_number} (${paymentMethod})`);

          if (paymentMethod === 'CASH') {
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = total_cash_in + ?,
                  calculated_balance = calculated_balance + ?
              WHERE id = ?
            `).run(depositPaidAmount, depositPaidAmount, activeSes.id);
          }
        }
      }

      // 3. Record remainder rental payment if any
      if (remainderPaidAmount > 0) {
        const remNum = `PAY-REM-${Date.now().toString().slice(-5)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, ?, ?, 'BOOKING', ?, 'RENTAL_REMAINDER', ?, ?, datetime('now', 'localtime'))
        `).run(remNum, activeSes ? activeSes.id : null, booking.customer_id, bookingId, remainderPaidAmount, paymentMethod);

        if (activeSes) {
          const remCat = paymentMethod === 'CASH' ? 'RENTAL' : paymentMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'BOOKING', ?, ?, datetime('now', 'localtime'))
          `).run(activeSes.id, remCat, remainderPaidAmount, bookingId, `سداد باقي إيجار حجز #${booking.booking_number} (${paymentMethod})`);

          if (paymentMethod === 'CASH') {
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = total_cash_in + ?,
                  calculated_balance = calculated_balance + ?
              WHERE id = ?
            `).run(remainderPaidAmount, remainderPaidAmount, activeSes.id);
          }
        }
      }

      // 4. Update suit units to IN_USE
      const items = tDb.prepare('SELECT suit_unit_id FROM booking_items WHERE booking_id = ?').all(bookingId);
      for (const it of items) {
        if (it.suit_unit_id) {
          tDb.prepare("UPDATE suit_units SET status = 'IN_USE', rental_count = rental_count + 1 WHERE id = ?").run(it.suit_unit_id);
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'BOOKED', 'IN_USE', 'تسليم البدلة للعميل واستلام التأمين', 'BOOKING', ?, datetime('now', 'localtime'))
          `).run(it.suit_unit_id, bookingId);
        }
      }

      // 5. History log
      tDb.prepare(`
        INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
        VALUES (?, ?, 'DELIVERED', ?, datetime('now', 'localtime'))
      `).run(bookingId, booking.status, `تم تسليم البدلة للعميل وسداد تأمين: ${depositPaidAmount} ج.م`);

      logger.info(`Booking #${bookingId} handed over to customer successfully.`);
      return { success: true, bookingId, status: 'DELIVERED' };
    });
  }

  returnAndSettleBooking(bookingId, actualReturnDate, damageFee = 0, inspectionNotes = '', remainingPaid = false, paymentMethod = 'CASH') {
    const db = this.dbConn.getDb();
    const policies = this.adminService.getRentalPolicies();
    const applyLateFee = policies.applyLateFee !== false && String(policies.applyLateFee) !== '0';
    const lateFeePerDay = applyLateFee ? (Number(policies.lateFeePerDay) >= 0 ? Number(policies.lateFeePerDay) : 300) : 0;
    const allowGracePeriod = policies.allowGracePeriod !== false && String(policies.allowGracePeriod) !== '0';
    const graceHours = allowGracePeriod ? (Number(policies.allowGracePeriodHours) || 0) : 0;

    return TransactionHelper.runInTransaction(db, (tDb) => {
      const booking = tDb.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking || ['COMPLETED', 'CANCELLED'].includes(booking.status)) {
        throw new Error('الحجز غير متاح للإرجاع (الحجز مكتمل بالفعل أو ملغي).');
      }

      // Calculate days late considering calendar dates and grace period
      const dueStr = String(booking.return_due_date || '').slice(0, 10);
      const retStr = String(actualReturnDate || toLocalDateTime()).slice(0, 10);

      let lateDays = 0;
      if (dueStr && retStr) {
        const [dY, dM, dD] = dueStr.split('-').map(Number);
        const [rY, rM, rD] = retStr.split('-').map(Number);
        const dueMidnight = new Date(dY, dM - 1, dD, 0, 0, 0).getTime();
        const retMidnight = new Date(rY, rM - 1, rD, 0, 0, 0).getTime();
        const calendarDaysLate = Math.round((retMidnight - dueMidnight) / (1000 * 60 * 60 * 24));

        if (calendarDaysLate > 0) {
          if (calendarDaysLate === 1 && allowGracePeriod && graceHours > 0 && String(actualReturnDate).includes('T')) {
            const dueTime = new Date(dY, dM - 1, dD, 23, 59, 59).getTime();
            const retTime = new Date(actualReturnDate).getTime();
            if (retTime <= dueTime + (graceHours * 3600000)) {
              lateDays = 0;
            } else {
              lateDays = calendarDaysLate;
            }
          } else {
            lateDays = calendarDaysLate;
          }
        }
      }

      const lateFeePerDay = Number(policies.lateFeePerDay) > 0 ? Number(policies.lateFeePerDay) : 300;
      const lateFee = lateDays > 0 ? (lateDays * lateFeePerDay) : 0;
      const damageFeeNum = Math.max(0, Number(damageFee) || 0);
      logger.info(`Late fee calculation for booking #${bookingId}: due=${dueStr}, actualReturn=${retStr}, lateDays=${lateDays}, rate=${lateFeePerDay}, fee=${lateFee}`);

      // Calculate remaining rental amount
      const finalAmount = Number(booking.final_amount) || 0;
      const currentPaid = Number(booking.paid_amount) || 0;
      const rentalRemaining = Math.max(0, finalAmount - currentPaid);
      logger.info(`Return settlement for booking #${bookingId}: final_amount=${finalAmount}, currentPaid=${currentPaid}, remaining=${rentalRemaining}, remainingPaid=${remainingPaid}`);

      // Ensure open cash session
      let activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!activeSes) {
        const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
        const autoRes = tDb.prepare(`
          INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
          VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
        `).run(sessionCode);
        activeSes = { id: autoRes.lastInsertRowid };
        logger.info(`Auto-opened cash session #${activeSes.id} (${sessionCode}) for return settlement`);
      }

      let newPaidAmount = currentPaid;
      let recordedDebt = 0;

      // Settle rental remaining (Debt vs Paid Now)
      if (rentalRemaining > 0) {
        if (!remainingPaid) {
          // Record customer debt in payments (NO cash_transactions because customer hasn't paid)
          const debtNum = `DEBT-${Date.now().toString().slice(-5)}`;
          tDb.prepare(`
            INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
            VALUES (?, NULL, ?, 'BOOKING', ?, 'CUSTOMER_DEBT', ?, 'DEBT', datetime('now', 'localtime'))
          `).run(debtNum, booking.customer_id, bookingId, rentalRemaining);
          recordedDebt = rentalRemaining;
          logger.info(`Recorded CUSTOMER_DEBT in payments: ${debtNum}, amount: ${rentalRemaining}, booking: #${bookingId}, customer: #${booking.customer_id}`);
        } else {
          // Customer settled the remaining balance at return
          const cleanRetMethod = String(paymentMethod || 'CASH').trim().toUpperCase();
          const payNum = `PAY-REM-${Date.now().toString().slice(-5)}`;
          tDb.prepare(`
            INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
            VALUES (?, ?, ?, 'BOOKING', ?, 'RENTAL_REMAINDER', ?, ?, datetime('now', 'localtime'))
          `).run(payNum, activeSes.id, booking.customer_id, bookingId, rentalRemaining, cleanRetMethod);

          const retCat = cleanRetMethod === 'CASH' ? 'RENTAL' : cleanRetMethod;
          tDb.prepare(`
            INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
            VALUES (?, 'IN', ?, ?, 'BOOKING', ?, ?, datetime('now', 'localtime'))
          `).run(activeSes.id, retCat, rentalRemaining, bookingId, `تحصيل باقي إيجار عند الإرجاع حجز #${booking.booking_number} (${cleanRetMethod})`);

          if (cleanRetMethod === 'CASH') {
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = total_cash_in + ?,
                  calculated_balance = calculated_balance + ?
              WHERE id = ?
            `).run(rentalRemaining, rentalRemaining, activeSes.id);
          }

          newPaidAmount = currentPaid + rentalRemaining;
          logger.info(`Recorded remaining rental payment at return: amount=${rentalRemaining}, method=${cleanRetMethod}, session #${activeSes.id}`);
        }
      }

      // Settlement of Security Deposit:
      // Refund = Deposit Paid - Damage Fee - Late Fee
      const totalDeductions = damageFeeNum + lateFee;
      const depositPaid = Number(booking.deposit_paid) || 0;
      const refundAmount = Math.max(0, depositPaid - totalDeductions);
      const remainingOwed = Math.max(0, totalDeductions - depositPaid);

      // 1. Update Booking record
      tDb.prepare(`
        UPDATE bookings
        SET status = 'COMPLETED',
            actual_return_date = ?,
            late_fee = ?,
            damage_fee = ?,
            deposit_refunded = ?,
            paid_amount = ?,
            notes = COALESCE(notes || ' | ', '') || ?
        WHERE id = ?
      `).run(actualReturnDate, lateFee, damageFeeNum, refundAmount, newPaidAmount, inspectionNotes, bookingId);

      // 2. Refund cash from drawer if refundAmount > 0
      if (refundAmount > 0 && activeSes) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'OUT', 'DEPOSIT_REFUND', ?, 'BOOKING', ?, ?, datetime('now', 'localtime'))
        `).run(activeSes.id, refundAmount, bookingId, `رد تأمين أمانات حجز #${booking.booking_number}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_out = total_cash_out + ?,
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(refundAmount, refundAmount, activeSes.id);
        logger.info(`Refunded deposit from cash drawer: amount=${refundAmount}, session #${activeSes.id}`);
      }

      // 3. Return Units: always AVAILABLE immediately (no laundry/dry-cleaning step)
      const newStatus = 'AVAILABLE';
      const reason = 'إرجاع البدلة من العميل وإتاحة الإيجار فوراً';

      logger.info(`Suit unit status after return: damageFee=${damageFeeNum}, lateFee=${lateFee}, newStatus=${newStatus}`);

      const items = tDb.prepare('SELECT suit_unit_id, product_variant_id FROM booking_items WHERE booking_id = ?').all(bookingId);
      for (const it of items) {
        if (it.suit_unit_id) {
          const unit = tDb.prepare('SELECT status FROM suit_units WHERE id = ?').get(it.suit_unit_id);
          const oldUnitStatus = unit ? unit.status : (booking.status === 'DELIVERED' ? 'IN_USE' : 'BOOKED');
          // Check if there is another confirmed future booking for this unit
          const nextBooking = tDb.prepare(`
            SELECT b.id FROM booking_items bi
            JOIN bookings b ON bi.booking_id = b.id
            WHERE bi.suit_unit_id = ? AND b.status = 'CONFIRMED'
            ORDER BY b.pickup_date ASC LIMIT 1
          `).get(it.suit_unit_id);
          const targetReturnStatus = nextBooking ? 'BOOKED' : newStatus;
          tDb.prepare("UPDATE suit_units SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?").run(targetReturnStatus, it.suit_unit_id);
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, ?, ?, ?, 'BOOKING', ?, datetime('now', 'localtime'))
          `).run(it.suit_unit_id, oldUnitStatus, targetReturnStatus, reason, bookingId);
        } else if (it.product_variant_id) {
          // إرجاع كمية القطع غير البدل (أحذية / إكسسوارات) إلى المخزن بإلغاء حجزها
          tDb.prepare("UPDATE stock_balances SET quantity_reserved = MAX(0, quantity_reserved - 1) WHERE product_variant_id = ?").run(it.product_variant_id);
        }
      }
      tDb.prepare("UPDATE booking_items SET status = 'RETURNED' WHERE booking_id = ?").run(bookingId);

      // 4. Record status history
      const debtNote = recordedDebt > 0 ? ` | دين على العميل: ${recordedDebt} ج.م` : '';
      tDb.prepare(`
        INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
        VALUES (?, ?, 'COMPLETED', ?, datetime('now', 'localtime'))
      `).run(bookingId, booking.status, `تم استلام البدلة وفحصها وتصفية الحجز: تأخير=${lateDays} أيام (غرامة=${lateFee})، تلفيات=${damageFeeNum}، مسترد=${refundAmount} ج.م${debtNote}`);

      // 5. Mark related tasks as COMPLETED
      tDb.prepare(`
        UPDATE tasks
        SET status = 'COMPLETED', completed_at = datetime('now', 'localtime')
        WHERE booking_id = ? AND status != 'COMPLETED'
      `).run(bookingId);

      logger.info(`Booking #${bookingId} returned and settled: LateDays=${lateDays}, LateFee=${lateFee}, Refund=${refundAmount}, CustomerDebt=${recordedDebt}`);
      return {
        bookingId,
        status: 'COMPLETED',
        lateDays,
        lateFee,
        damageFee: damageFeeNum,
        depositPaid: booking.deposit_paid,
        refundAmount,
        remainingOwed,
        customerDebt: recordedDebt
      };
    });
  }

  cancelBooking(bookingId, reason = 'إلغاء بناء على طلب العميل', refundAdvance = false) {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const booking = tDb.prepare('SELECT * FROM bookings WHERE id = ?').get(bookingId);
      if (!booking || ['DELIVERED', 'COMPLETED', 'CANCELLED'].includes(booking.status)) {
        throw new Error('لا يمكن إلغاء الحجز في حالته الحالية.');
      }

      tDb.prepare("UPDATE bookings SET status = 'CANCELLED', cancellation_reason = ? WHERE id = ?").run(reason, bookingId);

      // Release suit units back to AVAILABLE and decrease quantity_reserved (exclude sold items)
      const items = tDb.prepare('SELECT suit_unit_id, product_variant_id, is_sale FROM booking_items WHERE booking_id = ?').all(bookingId);
      for (const it of items) {
        if (it.is_sale) {
          // Sold items remain deducted permanently
          continue;
        }
        if (it.suit_unit_id) {
          tDb.prepare("UPDATE suit_units SET status = 'AVAILABLE' WHERE id = ?").run(it.suit_unit_id);
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'BOOKED', 'AVAILABLE', 'إلغاء الحجز وإتاحة القطعة', 'BOOKING', ?, datetime('now', 'localtime'))
          `).run(it.suit_unit_id, bookingId);
        } else if (it.product_variant_id) {
          tDb.prepare("UPDATE stock_balances SET quantity_reserved = MAX(0, quantity_reserved - 1) WHERE product_variant_id = ?").run(it.product_variant_id);
        }
      }

      // إذا اختار المستخدم استرداد العربون للعميل -> حذفه من الخزينة وسجل الحركات
      if (refundAdvance) {
        const txs = tDb.prepare("SELECT * FROM cash_transactions WHERE reference_type = 'BOOKING' AND reference_id = ?").all(bookingId);
        for (const tx of txs) {
          if (tx.transaction_type === 'IN' && (tx.category === 'RENTAL' || tx.category === 'CASH')) {
            tDb.prepare(`
              UPDATE cash_sessions
              SET total_cash_in = MAX(0, total_cash_in - ?),
                  calculated_balance = calculated_balance - ?
              WHERE id = ?
            `).run(tx.amount, tx.amount, tx.cash_session_id);
          }
          tDb.prepare("DELETE FROM cash_transactions WHERE id = ?").run(tx.id);
        }
        tDb.prepare("DELETE FROM payments WHERE reference_type = 'BOOKING' AND reference_id = ?").run(bookingId);
        tDb.prepare("UPDATE bookings SET paid_amount = 0 WHERE id = ?").run(bookingId);
        logger.info(`Refunded and deleted advance payments/cash transactions for cancelled booking #${bookingId}`);
      }

      tDb.prepare(`
        INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
        VALUES (?, ?, 'CANCELLED', ?, datetime('now', 'localtime'))
      `).run(bookingId, booking.status, reason + (refundAdvance ? ' (تم استرداد العربون وحذفه من الخزينة)' : ' (لم يتم استرداد العربون وبقي في الخزينة)'));

      logger.info(`Booking #${bookingId} cancelled: ${reason}, refundAdvance=${refundAdvance}`);
      return true;
    });
  }

  /**
   * حذف نهائي لحجز ملغي فقط — يمسح الحجز وعناصره وسداداته وحركات الخزينة المرتبطة
   * مع عكس أثرها على أرصدة جلسات الصندوق. يرفض لو الحجز مرتبط بفاتورة مبيعات.
   */
  deleteCancelledBooking(bookingId) {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const booking = tDb.prepare('SELECT id, booking_number, status FROM bookings WHERE id = ?').get(bookingId);
      if (!booking) {
        throw new Error('الحجز غير موجود.');
      }
      if (booking.status !== 'CANCELLED') {
        throw new Error('لا يمكن الحذف نهائياً إلا للحجوزات الملغية (CANCELLED) فقط.');
      }

      const linkedSale = tDb.prepare('SELECT id, sale_number FROM sales WHERE booking_id = ? LIMIT 1').get(bookingId);
      if (linkedSale) {
        throw new Error(`لا يمكن الحذف نهائياً — الحجز مرتبط بفاتورة مبيعات ${linkedSale.sale_number}. ألغِ أو عدّل الفاتورة أولاً.`);
      }

      // عكس حركات الخزينة المرتبطة ثم حذفها
      const txs = tDb.prepare("SELECT * FROM cash_transactions WHERE reference_type = 'BOOKING' AND reference_id = ?").all(bookingId);
      for (const tx of txs) {
        if (tx.transaction_type === 'IN' && (tx.category === 'RENTAL' || tx.category === 'CASH')) {
          tDb.prepare(`
            UPDATE cash_sessions
            SET total_cash_in = MAX(0, total_cash_in - ?),
                calculated_balance = calculated_balance - ?
            WHERE id = ?
          `).run(tx.amount, tx.amount, tx.cash_session_id);
        }
        tDb.prepare('DELETE FROM cash_transactions WHERE id = ?').run(tx.id);
      }

      // حذف عكسات المالية المرتبطة بمدفوعات الحجز ثم المدفوعات نفسها
      const payIds = tDb.prepare("SELECT id FROM payments WHERE reference_type = 'BOOKING' AND reference_id = ?").all(bookingId).map(r => r.id);
      if (payIds.length > 0) {
        const placeholders = payIds.map(() => '?').join(',');
        tDb.prepare(`DELETE FROM financial_reversals WHERE original_payment_id IN (${placeholders})`).run(...payIds);
      }
      tDb.prepare("DELETE FROM payments WHERE reference_type = 'BOOKING' AND reference_id = ?").run(bookingId);

      // حذف المهام والفواتير الإيجارية المرتبطة
      tDb.prepare('DELETE FROM tasks WHERE booking_id = ?').run(bookingId);
      tDb.prepare("DELETE FROM invoices WHERE invoice_type = 'RENTAL' AND reference_id = ?").run(bookingId);

      // حذف الحجز نفسه — booking_items / booking_status_history / rental_contracts تُحذف تلقائياً (CASCADE)
      tDb.prepare('DELETE FROM bookings WHERE id = ?').run(bookingId);

      logger.info(`Permanently deleted cancelled booking #${bookingId} (${booking.booking_number})`);
      return true;
    });
  }

  /**
   * تحصيل دين عميل مسجل من حجز سابق أو تحصيل باقي حجز مباشر
   */
  collectDebt({
    paymentId = null,
    bookingId = null,
    amount,
    paymentMethod = 'CASH',
    notes = ''
  }) {
    if (!paymentId && !bookingId) {
      throw new Error('يرجى تحديد معرف الدين أو رقم الحجز.');
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Fetch debt record or resolve from booking
      let debt = null;
      if (paymentId) {
        debt = tDb.prepare("SELECT * FROM payments WHERE id = ? AND payment_type = 'CUSTOMER_DEBT'").get(paymentId);
      } else if (bookingId) {
        debt = tDb.prepare("SELECT * FROM payments WHERE reference_id = ? AND payment_type = 'CUSTOMER_DEBT' ORDER BY id DESC LIMIT 1").get(bookingId);
      }

      const refType = debt ? (debt.reference_type || 'BOOKING') : 'BOOKING';
      const bId = debt ? debt.reference_id : Number(bookingId);

      let customerId = null;
      let displayNumber = '';
      let booking = null;

      if (refType === 'SALE') {
        const sale = tDb.prepare('SELECT * FROM sales WHERE id = ?').get(bId);
        if (!sale) {
          throw new Error(`الفاتورة رقم #${bId} غير موجودة.`);
        }
        customerId = sale.customer_id || debt.customer_id;
        displayNumber = sale.sale_number || `SALE-${bId}`;
      } else {
        booking = tDb.prepare('SELECT * FROM bookings WHERE id = ?').get(bId);
        if (!booking) {
          throw new Error(`الحجز رقم #${bId} غير موجود.`);
        }
        customerId = booking.customer_id;
        displayNumber = booking.booking_number || `BK-${bId}`;
      }

      const debtAmount = debt ? (Number(debt.amount) || 0) : Math.max(0, (Number(booking.final_amount) || 0) - (Number(booking.paid_amount) || 0));
      if (debtAmount <= 0) {
        throw new Error('لا يوجد أي متبقي أو دين مستحق للتحصيل.');
      }

      const collectAmount = amount !== undefined && amount !== null && Number(amount) > 0
        ? Math.min(debtAmount, Number(amount))
        : debtAmount;

      if (collectAmount <= 0) {
        throw new Error('مبلغ التحصيل يجب أن يكون أكبر من الصفر.');
      }

      const cleanMethod = String(paymentMethod || 'CASH').trim().toUpperCase();
      const isSale = refType === 'SALE';
      const payType = isSale ? 'SALE' : 'RENTAL_REMAINDER';
      const cashCategory = cleanMethod === 'CASH' ? (isSale ? 'SALE' : 'RENTAL') : cleanMethod;
      const opType = isSale ? 'SALE' : 'RENTAL';

      // 2. Ensure active cash session exists
      let activeSes = tDb.prepare("SELECT id FROM cash_sessions WHERE status = 'OPEN' LIMIT 1").get();
      if (!activeSes) {
        const sessionCode = `SES-AUTO-${Date.now().toString().slice(-6)}`;
        const autoRes = tDb.prepare(`
          INSERT INTO cash_sessions (session_code, status, opening_balance, calculated_balance, total_cash_in, total_cash_out, opened_at)
          VALUES (?, 'OPEN', 0, 0, 0, 0, datetime('now', 'localtime'))
        `).run(sessionCode);
        activeSes = { id: autoRes.lastInsertRowid };
        logger.info(`Auto-opened cash session #${activeSes.id} (${sessionCode}) for debt collection`);
      }

      // 3. Insert collection payment record
      const payNum = `PAY-REM-${Date.now().toString().slice(-5)}`;
      tDb.prepare(`
        INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(payNum, activeSes.id, customerId, refType, bId, payType, collectAmount, cleanMethod);

      // 4. If CASH, update cash_transactions and cash_sessions
      const txNote = `تحصيل دين ${isSale ? 'فاتورة' : 'حجز'} #${displayNumber} (${cleanMethod})${notes ? ' - ' + notes : ''}`;
      tDb.prepare(`
        INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
        VALUES (?, 'IN', ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(activeSes.id, cashCategory, collectAmount, refType, bId, opType, txNote);

      if (cleanMethod === 'CASH') {
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(collectAmount, collectAmount, activeSes.id);
        logger.info(`Updated cash session balance after debt collection: +${collectAmount} EGP for session #${activeSes.id}`);
      } else {
        logger.info(`Debt collected via ${cleanMethod} (${collectAmount} EGP); logged in cash_transactions without altering drawer cash.`);
      }

      // 5. Update sale/booking paid_amount
      if (isSale) {
        tDb.prepare(`
          UPDATE sales
          SET paid_amount = paid_amount + ?
          WHERE id = ?
        `).run(collectAmount, bId);
        tDb.prepare(`
          UPDATE invoices
          SET paid = paid + ?, due = MAX(0, due - ?)
          WHERE invoice_type = 'SALE' AND reference_id = ?
        `).run(collectAmount, collectAmount, bId);
      } else {
        tDb.prepare(`
          UPDATE bookings
          SET paid_amount = paid_amount + ?
          WHERE id = ?
        `).run(collectAmount, bId);

        tDb.prepare(`
          INSERT INTO booking_status_history (booking_id, old_status, new_status, notes, created_at)
          VALUES (?, ?, ?, ?, datetime('now', 'localtime'))
        `).run(bId, booking.status, booking.status, `تم تحصيل دين بقيمة ${collectAmount} ج.م بطريقة ${cleanMethod} (${payNum})`);
      }

      // 6. Update or settle original debt payment record if it exists
      const remainingDebt = debtAmount - collectAmount;
      if (debt) {
        if (remainingDebt <= 0) {
          tDb.prepare(`
            UPDATE payments
            SET payment_type = 'SETTLED_DEBT'
            WHERE id = ?
          `).run(debt.id);
          logger.info(`Debt payment #${debt.id} fully settled (${collectAmount} EGP).`);
        } else {
          tDb.prepare(`
            UPDATE payments
            SET amount = ?
            WHERE id = ?
          `).run(remainingDebt, debt.id);
          logger.info(`Debt payment #${debt.id} partially settled (${collectAmount} EGP collected, ${remainingDebt} EGP remaining).`);
        }
      }

      return {
        paymentId: debt ? debt.id : null,
        bookingId: isSale ? null : bId,
        saleId: isSale ? bId : null,
        collectedAmount: collectAmount,
        remainingDebt,
        paymentMethod: cleanMethod,
        receiptNumber: payNum,
        bookingNumber: displayNumber
      };
    });
  }
}

const bookingEngineService = new BookingEngineService();
module.exports = { bookingEngineService, BookingEngineService };
