const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { FinanceRepository } = require('../database/repositories/finance-repo');
const { InventoryEngineService } = require('./inventory-engine-service');
const { logger } = require('../logging/logger');
const { toLocalDateCompact } = require('../utils/local-time');

class PosSalesService {
  constructor(dbConn = dbConnection, inventorySvc = null, financeRepo = null) {
    this.dbConn = dbConn;
    this.inventoryService = inventorySvc || new InventoryEngineService(dbConn);
    this.financeRepo = financeRepo || new FinanceRepository(dbConn);
    this._ensureTables();
  }

  _ensureTables() {
    try {
      const db = this.dbConn.getDb();
      db.exec(`
        CREATE TABLE IF NOT EXISTS sale_return_items (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          return_id INTEGER NOT NULL REFERENCES sales_returns(id) ON DELETE CASCADE,
          sale_item_id INTEGER NOT NULL REFERENCES sale_items(id),
          quantity INTEGER NOT NULL DEFAULT 1,
          refund_amount REAL NOT NULL,
          condition TEXT NOT NULL DEFAULT 'GOOD',
          created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
        );
      `);
    } catch (err) {
      logger.error('Failed to ensure sale_return_items table:', err);
    }
  }

  // =========================================================================
  // 1. POS CATALOG & BARCODE LOOKUP (كتالوج المنتجات وقارئ الباركود)
  // =========================================================================

  /**
   * جلب الأصناف المتاحة للبيع المباشر (أحذية، إكسسوارات، بدل بيع) مع أرصدتها
   */
  getSellableCatalog(opts = {}) {
    if (typeof opts === 'string') opts = { categoryType: opts };
    let { categoryType = null, search = '' } = opts || {};
    if (typeof search !== 'string') search = '';
    const normCat = categoryType ? String(categoryType).trim().toUpperCase() : null;
    const isAll = !normCat || normCat === 'ALL';

    let sql = `
      SELECT pv.id as variant_id,
             p.id as product_id,
             p.code as product_code,
             p.name as product_name,
             p.unit_type as unit_type,
             c.name as category_name,
             c.type as category_type,
             s.name as size_name,
             col.name as color_name,
             pv.sku,
             pv.barcode,
             COALESCE(NULLIF(pv.sale_price, 0), p.sale_price + pv.additional_price, p.sale_price, 0) as unit_price,
             COALESCE(NULLIF(pv.cost_price, 0), p.cost_price, 0) as cost_price,
             COALESCE(b.quantity_on_hand, 0) as quantity_on_hand,
             COALESCE(b.quantity_reserved, 0) as quantity_reserved,
             (COALESCE(b.quantity_on_hand, 0) - COALESCE(b.quantity_reserved, 0)) as available_quantity,
             COALESCE(b.warehouse_id, 1) as warehouse_id,
             'VARIANT' as item_type
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      JOIN categories c ON p.category_id = c.id
      LEFT JOIN sizes s ON pv.size_id = s.id
      LEFT JOIN colors col ON pv.color_id = col.id
      LEFT JOIN (
        SELECT product_variant_id,
               SUM(COALESCE(quantity_on_hand, 0)) as quantity_on_hand,
               SUM(COALESCE(quantity_reserved, 0)) as quantity_reserved,
               MIN(warehouse_id) as warehouse_id
        FROM stock_balances
        GROUP BY product_variant_id
      ) b ON b.product_variant_id = pv.id
      WHERE p.is_active = 1 AND pv.is_active = 1
        AND COALESCE(c.operation_type, 'RENTAL') = 'SALE'
    `;
    const params = [];

    if (!isAll) {
      sql += ' AND (c.type = ? OR c.code = ? OR c.name = ? OR c.id = ?)';
      params.push(String(categoryType), String(categoryType), String(categoryType), Number(categoryType) || -1);
    }

    if (search) {
      sql += ' AND (p.name LIKE ? OR p.code LIKE ? OR pv.sku LIKE ? OR pv.barcode LIKE ?)';
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }

    sql += ' ORDER BY p.name ASC, pv.id ASC';
    const variants = this.dbConn.all(sql, params);

    // Also fetch available suit units designated for sale (only if their category is a SALE category)
    let suitsSql = `
      SELECT u.id as suit_unit_id,
             m.id as model_id,
             m.code as model_code,
             COALESCE(m.name, pr.name, 'قطعة') as model_name,
             c.name as category_name,
             c.type as category_type,
             s.name as size_name,
             col.name as color_name,
             u.unit_barcode as barcode,
             u.unit_barcode as sku,
             COALESCE(u.purchase_cost, m.cost_price, 0) as cost_price,
             COALESCE(NULLIF(u.sale_price, 0), NULLIF(m.sale_price, 0), NULLIF(u.rental_price, 0) * 2, NULLIF(m.rental_price, 0) * 2, u.rental_price, m.rental_price, upv.sale_price, pr.sale_price, 0) as unit_price,
             1 as quantity_on_hand,
             0 as quantity_reserved,
             1 as available_quantity,
             u.warehouse_id,
             'PIECE' as unit_type,
             'SUIT_UNIT' as item_type
      FROM suit_units u
      LEFT JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
      LEFT JOIN products pr ON upv.product_id = pr.id
      JOIN categories c ON COALESCE(m.category_id, pr.category_id) = c.id
      LEFT JOIN sizes s ON u.size_id = s.id
      LEFT JOIN colors col ON COALESCE(u.color_id, m.color_id, upv.color_id) = col.id
      WHERE u.status = 'AVAILABLE'
        AND COALESCE(c.operation_type, 'RENTAL') = 'SALE'
        AND (COALESCE(u.sale_price, m.sale_price, upv.sale_price, pr.sale_price, 0) > 0 OR COALESCE(u.rental_price, m.rental_price, upv.rental_price, pr.rental_price, 0) > 0)
    `;
    const suitParams = [];
    if (!isAll) {
      suitsSql += ' AND (c.type = ? OR c.code = ? OR c.name = ? OR c.id = ?)';
      suitParams.push(String(categoryType), String(categoryType), String(categoryType), Number(categoryType) || -1);
    }
    if (search) {
      suitsSql += ' AND (m.name LIKE ? OR m.code LIKE ? OR u.unit_barcode LIKE ?)';
      const sTerm = `%${search.trim()}%`;
      suitParams.push(sTerm, sTerm, sTerm);
    }
    suitsSql += ' ORDER BY m.name ASC LIMIT 50';

    const suitUnits = this.dbConn.all(suitsSql, suitParams);
    return [...variants, ...suitUnits];
  }

  /**
   * البحث الفوري عبر الباركود أو الـ SKU للإضافة السريعة للسلة
   */
  lookupBarcode(codeOrBarcode) {
    if (!codeOrBarcode) return null;
    const clean = String(codeOrBarcode).trim();

    // 1. Search in Product Variants (only for SALE categories)
    const variant = this.dbConn.get(`
      SELECT pv.id as variant_id,
             p.id as product_id,
             p.code as product_code,
             p.name as product_name,
             p.unit_type as unit_type,
             c.name as category_name,
             s.name as size_name,
             col.name as color_name,
             pv.sku,
             pv.barcode,
             COALESCE(NULLIF(pv.sale_price, 0), p.sale_price + pv.additional_price, p.sale_price, 0) as unit_price,
             COALESCE(NULLIF(pv.cost_price, 0), p.cost_price, 0) as cost_price,
             COALESCE(b.quantity_on_hand, 0) as quantity_on_hand,
             (COALESCE(b.quantity_on_hand, 0) - COALESCE(b.quantity_reserved, 0)) as available_quantity,
             COALESCE(b.warehouse_id, 1) as warehouse_id,
             'VARIANT' as item_type
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      JOIN categories c ON p.category_id = c.id
      LEFT JOIN sizes s ON pv.size_id = s.id
      LEFT JOIN colors col ON pv.color_id = col.id
      LEFT JOIN (
        SELECT product_variant_id,
               SUM(COALESCE(quantity_on_hand, 0)) as quantity_on_hand,
               SUM(COALESCE(quantity_reserved, 0)) as quantity_reserved,
               MIN(warehouse_id) as warehouse_id
        FROM stock_balances
        GROUP BY product_variant_id
      ) b ON b.product_variant_id = pv.id
      WHERE (pv.barcode = ? OR pv.sku = ? OR p.code = ?)
        AND p.is_active = 1 AND pv.is_active = 1
        AND COALESCE(c.operation_type, 'RENTAL') = 'SALE'
      LIMIT 1
    `, [clean, clean, clean]);

    if (variant) return variant;

    // 2. Search in Suit Units (only for SALE categories)
    const suitUnit = this.dbConn.get(`
      SELECT u.id as suit_unit_id,
             m.id as model_id,
             m.code as model_code,
             COALESCE(m.name, pr.name, 'قطعة') as model_name,
             c.name as category_name,
             c.type as category_type,
             s.name as size_name,
             col.name as color_name,
             u.unit_barcode as barcode,
             u.unit_barcode as sku,
             COALESCE(NULLIF(u.sale_price, 0), NULLIF(m.sale_price, 0), NULLIF(upv.sale_price, 0), NULLIF(pr.sale_price, 0), u.rental_price, m.rental_price, 0) as unit_price,
             1 as quantity_on_hand,
             (CASE WHEN u.status = 'AVAILABLE' THEN 1 ELSE 0 END) as available_quantity,
             u.warehouse_id,
             u.status,
             'PIECE' as unit_type,
             'SUIT_UNIT' as item_type
      FROM suit_units u
      LEFT JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
      LEFT JOIN products pr ON upv.product_id = pr.id
      JOIN categories c ON COALESCE(m.category_id, pr.category_id) = c.id
      LEFT JOIN sizes s ON u.size_id = s.id
      LEFT JOIN colors col ON COALESCE(u.color_id, m.color_id, upv.color_id) = col.id
      WHERE u.unit_barcode = ?
        AND COALESCE(c.operation_type, 'RENTAL') = 'SALE'
      LIMIT 1
    `, [clean]);

    if (suitUnit) return suitUnit;

    return null;
  }

  // =========================================================================
  // 2. CREATE DIRECT SALE WITH ZERO NEGATIVE STOCK & CASH SESSION LINKING
  // =========================================================================

  /**
   * إنشاء عملية بيع مباشر مع التحقق الصارم من المخزون الذري وتسجيل الدفعة والفاتورة
   */
  createDirectSale({
    customer_id = null,
    items = [],
    discount = 0,
    tax = 0,
    paid_amount = 0,
    payment_method = 'CASH',
    cashier_name = null,
    employee_id = null,
    warehouse_id = 1,
    notes = ''
  }) {
    if (!items || items.length === 0) {
      throw new Error('لا يمكن إتمام البيع: سلة المشتريات فارغة.');
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Verify and link active cash session
      let cashSession = this.financeRepo.getActiveCashSession();
      if (!cashSession) {
        // Auto-create a default daily cash session if none is open
        const sessionRes = this.financeRepo.openCashSession(0, `SES-AUTO-${Date.now().toString().slice(-6)}`);
        cashSession = { id: sessionRes.id, session_code: sessionRes.sessionCode };
        logger.info(`Auto-opened cash session #${cashSession.id} for POS sale`);
      }

      // 2. Validate line items and stock availability (Zero Negative Stock)
      let calculatedSubtotal = 0;
      const validatedItems = [];

      for (const item of items) {
        const qty = Number(item.quantity) || 1;
        if (qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من الصفر.');

        if (item.product_variant_id) {
          // Verify item does not belong to a rental category
          const catCheck = tDb.prepare(`
            SELECT c.operation_type
            FROM product_variants pv
            JOIN products p ON pv.product_id = p.id
            JOIN categories c ON p.category_id = c.id
            WHERE pv.id = ?
          `).get(item.product_variant_id);
          if (catCheck && catCheck.operation_type === 'RENTAL') {
            throw new Error('لا يمكن بيع هذا الصنف عبر نقطة البيع لأنه يتبع قسماً مخصصاً للإيجار.');
          }

          // Check stock balance
          let bal = tDb.prepare(`
            SELECT warehouse_id, quantity_on_hand, quantity_reserved
            FROM stock_balances
            WHERE warehouse_id = ? AND product_variant_id = ?
          `).get(warehouse_id, item.product_variant_id);

          // If not available in default warehouse, check if any warehouse has available stock
          if (!bal || (bal.quantity_on_hand - bal.quantity_reserved) < qty) {
            const anyBal = tDb.prepare(`
              SELECT warehouse_id, quantity_on_hand, quantity_reserved
              FROM stock_balances
              WHERE product_variant_id = ? AND (quantity_on_hand - quantity_reserved) >= ?
              ORDER BY (quantity_on_hand - quantity_reserved) DESC LIMIT 1
            `).get(item.product_variant_id, qty);
            if (anyBal) bal = anyBal;
          }

          const onHand = bal ? bal.quantity_on_hand : 0;
          const reserved = bal ? bal.quantity_reserved : 0;
          const available = onHand - reserved;
          const targetWh = bal ? bal.warehouse_id : warehouse_id;

          if (available < qty) {
            throw new Error(`عجز في المخزون: لا توجد كمية كافية للبيع. الرصيد المتاح [${available}] والمطلوب [${qty}]. يمنع الرصيد السالب.`);
          }

          const unitPrice = Number(item.unit_price) || 0;
          const itemDiscount = Number(item.discount) || 0;
          const rawLine = unitPrice * qty;
          const lineBase = (qty % 1 !== 0)
            ? Math.round(rawLine / 5) * 5
            : (rawLine % 1 !== 0 ? Math.ceil(rawLine) : rawLine);
          const lineTotal = Math.max(0, lineBase - itemDiscount);
          calculatedSubtotal += lineTotal;

          validatedItems.push({
            product_variant_id: item.product_variant_id,
            warehouse_id: targetWh,
            suit_unit_id: null,
            quantity: qty,
            unit_price: unitPrice,
            discount: itemDiscount,
            total_price: lineTotal
          });
        } else if (item.suit_unit_id) {
          // Verify suit does not belong to a rental category
          const suitCatCheck = tDb.prepare(`
            SELECT c.operation_type
            FROM suit_units u
            LEFT JOIN suit_models m ON u.suit_model_id = m.id
            LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
            LEFT JOIN products pr ON upv.product_id = pr.id
            JOIN categories c ON COALESCE(m.category_id, pr.category_id) = c.id
            WHERE u.id = ?
          `).get(item.suit_unit_id);
          if (suitCatCheck && suitCatCheck.operation_type === 'RENTAL') {
            throw new Error('لا يمكن بيع هذه البدلة عبر نقطة البيع لأنها تتبع قسماً مخصصاً للإيجار.');
          }

          // Individual suit unit sale
          const unit = tDb.prepare('SELECT id, status FROM suit_units WHERE id = ?').get(item.suit_unit_id);
          if (!unit || unit.status !== 'AVAILABLE') {
            throw new Error(`البدلة رقم #${item.suit_unit_id} غير متاحة للبيع (حالتها الحالية: ${unit ? unit.status : 'غير موجودة'}).`);
          }

          const unitPrice = Number(item.unit_price) || 0;
          const itemDiscount = Number(item.discount) || 0;
          const lineTotal = Math.max(0, unitPrice - itemDiscount);
          calculatedSubtotal += lineTotal;

          validatedItems.push({
            product_variant_id: null,
            suit_unit_id: item.suit_unit_id,
            quantity: 1,
            unit_price: unitPrice,
            discount: itemDiscount,
            total_price: lineTotal
          });
        } else {
          throw new Error('بيانات الصنف غير صحيحة: يجب تحديد صنف أو بدلة.');
        }
      }

      // 3. Totals calculation
      const overallDiscount = Math.max(0, Number(discount) || 0);
      const taxAmount = Math.max(0, Number(tax) || 0);
      const discountedBase = Math.max(0, calculatedSubtotal - overallDiscount);
      const roundedBase = overallDiscount > 0 ? Math.ceil(discountedBase / 5) * 5 : discountedBase;
      const finalTotal = Math.max(0, roundedBase + taxAmount);
      const paidRaw = (paid_amount === undefined || paid_amount === null || paid_amount === '')
        ? finalTotal
        : Math.max(0, Number(paid_amount) || 0);
      let paid, change, debtAmount = 0;
      if (paidRaw >= finalTotal) {
        paid = paidRaw;
        change = paidRaw - finalTotal;
      } else {
        debtAmount = finalTotal - paidRaw;
        paid = paidRaw;
        change = 0;
        if (!customer_id) {
          throw new Error('المبلغ المستلم أقل من إجمالي الفاتورة — يجب تحديد عميل لتسجيل الباقي كدين على حسابه.');
        }
      }

      // 4. Generate unique sale number
      const saleNumber = `SALE-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;

      // لقطة اسم العميل وقت المعاملة — تظل ثابتة حتى لو اتغير الاسم في سجل العملاء
      let saleCustName = null;
      if (customer_id) {
        const cr = tDb.prepare('SELECT name FROM customers WHERE id = ?').get(customer_id);
        saleCustName = cr?.name ? String(cr.name).trim() : null;
      }

      // 5. Insert Sale Header
      const saleRes = tDb.prepare(`
        INSERT INTO sales (
          sale_number, customer_id, customer_name, subtotal, discount, tax, total_amount, paid_amount,
          change_amount, payment_method, cash_session_id, cashier_name, employee_id, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(
        saleNumber, customer_id || null, saleCustName, calculatedSubtotal, overallDiscount,
        taxAmount, finalTotal, paid, change, payment_method, cashSession.id,
        cashier_name ? String(cashier_name).trim() : null,
        employee_id ? Number(employee_id) : null
      );
      const saleId = saleRes.lastInsertRowid;

      // 6. Insert Line Items and Deduct Stock Atomically
      const itemStmt = tDb.prepare(`
        INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, warehouse_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);

      for (const vi of validatedItems) {
        itemStmt.run(saleId, vi.product_variant_id, vi.suit_unit_id, vi.quantity, vi.unit_price, vi.discount, vi.total_price, vi.warehouse_id || warehouse_id || null);

        if (vi.product_variant_id) {
          // Deduct from stock_balances
          const deductWh = vi.warehouse_id || warehouse_id;
          tDb.prepare(`
            UPDATE stock_balances
            SET quantity_on_hand = quantity_on_hand - ?,
                updated_at = datetime('now', 'localtime')
            WHERE warehouse_id = ? AND product_variant_id = ?
          `).run(vi.quantity, deductWh, vi.product_variant_id);

          // Record in stock_movements ledger
          tDb.prepare(`
            INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
            VALUES (?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
          `).run(deductWh, vi.product_variant_id, -vi.quantity, saleId, `مبيعات فاتورة #${saleNumber}`);
        } else if (vi.suit_unit_id) {
          // Mark suit unit as SOLD
          tDb.prepare(`
            UPDATE suit_units
            SET status = 'SOLD', updated_at = datetime('now', 'localtime')
            WHERE id = ?
          `).run(vi.suit_unit_id);

          // Record in unit status history
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'AVAILABLE', 'SOLD', 'بيع مباشر للبدلة', 'SALE', ?, datetime('now', 'localtime'))
          `).run(vi.suit_unit_id, saleId);
        }
      }

      // 7. Generate Invoice
      const invoiceNumber = `INV-S-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;
      const invRes = tDb.prepare(`
        INSERT INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
        VALUES (?, 'SALE', ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(invoiceNumber, saleId, customer_id || null, calculatedSubtotal, overallDiscount, finalTotal, paid, debtAmount);
      const invoiceId = invRes.lastInsertRowid;

      // Invoice line items
      const invItemStmt = tDb.prepare(`
        INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, total_price)
        VALUES (?, ?, ?, ?, ?)
      `);
      for (const vi of validatedItems) {
        const desc = vi.product_variant_id ? `صنف كود #${vi.product_variant_id}` : `بدلة وحدة #${vi.suit_unit_id}`;
        invItemStmt.run(invoiceId, desc, vi.quantity, vi.unit_price, vi.total_price);
      }

      // 8. Record Payment & Cash Transaction
      if (paid > 0) {
        const paymentNumber = `PAY-S-${Date.now().toString().slice(-8)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, ?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
        `).run(paymentNumber, cashSession.id, customer_id || null, saleId, paid, payment_method);
      }

      // 8b. Record unpaid remainder as customer debt
      if (debtAmount > 0) {
        const debtNum = `DEBT-S-${Date.now().toString().slice(-5)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, NULL, ?, 'SALE', ?, 'CUSTOMER_DEBT', ?, 'DEBT', datetime('now', 'localtime'))
        `).run(debtNum, customer_id, saleId, debtAmount);
        logger.info(`Recorded SALE customer debt: ${debtNum}, amount: ${debtAmount} EGP, sale: #${saleNumber}, customer: #${customer_id}`);
      }

      if (payment_method === 'CASH' && paid > 0) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
          VALUES (?, 'IN', 'SALE', ?, 'SALE', ?, 'SALE', ?, datetime('now', 'localtime'))
        `).run(cashSession.id, paid, saleId, `مبيعات نقدية فاتورة #${saleNumber}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?,
              calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(paid, paid, cashSession.id);
      }

      logger.info(`Sale created successfully: #${saleNumber} for amount: ${finalTotal} EGP`);
      return {
        success: true,
        saleId,
        saleNumber,
        invoiceNumber,
        subtotal: calculatedSubtotal,
        discount: overallDiscount,
        totalAmount: finalTotal,
        paidAmount: paid,
        changeAmount: change,
        debtAmount,
        paymentMethod: payment_method,
        cashierName: cashier_name ? String(cashier_name).trim() : null
      };
    });
  }

  /**
   * تعديل فاتورة بيع مباشر — يعيد بناء الأصناف والمخزون والدفعات والفاتورة المرتبطة
   * داخل transaction واحدة حتى لا يحدث أي تضارب في الأرصدة.
   */
  updateDirectSale({
    sale_id,
    customer_id = null,
    items = [],
    discount = 0,
    tax = 0,
    paid_amount,
    payment_method = 'CASH',
    cashier_name = null,
    employee_id = undefined
  }) {
    if (!sale_id) throw new Error('معرف الفاتورة مطلوب.');
    if (!items || items.length === 0) throw new Error('لا يمكن حفظ فاتورة بدون أصناف.');

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const sale = tDb.prepare('SELECT * FROM sales WHERE id = ?').get(sale_id);
      if (!sale) throw new Error(`فاتورة البيع #${sale_id} غير موجودة.`);
      if (sale.booking_id) {
        throw new Error('لا يمكن تعديل فاتورة مرتبطة بعقد حجز — عدّلها من شاشة الحجز.');
      }
      const returnCount = tDb.prepare('SELECT COUNT(*) AS c FROM sales_returns WHERE sale_id = ?').get(sale_id).c;
      if (returnCount > 0) {
        throw new Error('لا يمكن تعديل فاتورة عليها مرتجعات مسجلة — أنشئ مرتجعاً عكسياً أولاً.');
      }

      // =========================================================================
      // 1) استرجاع المخزون والأصناف القديمة
      // =========================================================================
      const oldItems = tDb.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(sale_id);
      for (const oi of oldItems) {
        if (oi.product_variant_id) {
          let wh = oi.warehouse_id;
          if (!wh) {
            const mv = tDb.prepare(`
              SELECT warehouse_id FROM stock_movements
              WHERE reference_type = 'SALE' AND reference_id = ? AND product_variant_id = ? AND movement_type = 'SALE'
              ORDER BY id DESC LIMIT 1
            `).get(sale_id, oi.product_variant_id);
            wh = mv ? mv.warehouse_id : 1;
          }
          tDb.prepare(`
            INSERT OR IGNORE INTO stock_balances (warehouse_id, product_variant_id, quantity_on_hand, quantity_reserved, updated_at)
            VALUES (?, ?, 0, 0, datetime('now', 'localtime'))
          `).run(wh, oi.product_variant_id);
          tDb.prepare(`
            UPDATE stock_balances
            SET quantity_on_hand = quantity_on_hand + ?, updated_at = datetime('now', 'localtime')
            WHERE warehouse_id = ? AND product_variant_id = ?
          `).run(oi.quantity, wh, oi.product_variant_id);
          tDb.prepare(`
            INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
            VALUES (?, ?, 'SALE_EDIT_RESTORE', ?, 'SALE_EDIT', ?, ?, datetime('now', 'localtime'))
          `).run(wh, oi.product_variant_id, oi.quantity, sale_id, `استرجاع مخزون لتعديل فاتورة #${sale.sale_number}`);
        } else if (oi.suit_unit_id) {
          tDb.prepare(`UPDATE suit_units SET status = 'AVAILABLE', updated_at = datetime('now', 'localtime') WHERE id = ? AND status = 'SOLD'`).run(oi.suit_unit_id);
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'SOLD', 'AVAILABLE', 'استرجاع بدلة لتعديل فاتورة', 'SALE_EDIT', ?, datetime('now', 'localtime'))
          `).run(oi.suit_unit_id, sale_id);
        }
      }
      tDb.prepare('DELETE FROM sale_items WHERE sale_id = ?').run(sale_id);

      // =========================================================================
      // 2) عكس أثر الدفعة القديمة على جلسة الكاش
      // =========================================================================
      const oldCashIn = (sale.payment_method === 'CASH' ? Number(sale.paid_amount) || 0 : 0);
      if (oldCashIn > 0 && sale.cash_session_id) {
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = MAX(0, total_cash_in - ?),
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(oldCashIn, oldCashIn, sale.cash_session_id);
      }
      tDb.prepare(`DELETE FROM cash_transactions WHERE reference_type = 'SALE' AND reference_id = ?`).run(sale_id);
      tDb.prepare(`DELETE FROM payments WHERE reference_type = 'SALE' AND reference_id = ?`).run(sale_id);

      // =========================================================================
      // 3) التحقق من الأصناف الجديدة وخصم المخزون
      // =========================================================================
      let calculatedSubtotal = 0;
      const validatedItems = [];
      const warehouse_id = 1; // المخزن الافتراضي (المحل) — نفس منطق إنشاء البيع

      for (const item of items) {
        const qty = Number(item.quantity) || 1;
        if (qty <= 0) throw new Error('الكمية يجب أن تكون أكبر من الصفر.');

        if (item.product_variant_id) {
          const catCheck = tDb.prepare(`
            SELECT c.operation_type
            FROM product_variants pv
            JOIN products p ON pv.product_id = p.id
            JOIN categories c ON p.category_id = c.id
            WHERE pv.id = ?
          `).get(item.product_variant_id);
          if (catCheck && catCheck.operation_type === 'RENTAL') {
            throw new Error('لا يمكن بيع هذا الصنف — يتبع قسماً مخصصاً للإيجار.');
          }

          let bal = tDb.prepare(`
            SELECT warehouse_id, quantity_on_hand, quantity_reserved
            FROM stock_balances
            WHERE warehouse_id = ? AND product_variant_id = ?
          `).get(warehouse_id, item.product_variant_id);
          if (!bal || (bal.quantity_on_hand - bal.quantity_reserved) < qty) {
            const anyBal = tDb.prepare(`
              SELECT warehouse_id, quantity_on_hand, quantity_reserved
              FROM stock_balances
              WHERE product_variant_id = ? AND (quantity_on_hand - quantity_reserved) >= ?
              ORDER BY (quantity_on_hand - quantity_reserved) DESC LIMIT 1
            `).get(item.product_variant_id, qty);
            if (anyBal) bal = anyBal;
          }
          const onHand = bal ? bal.quantity_on_hand : 0;
          const reserved = bal ? bal.quantity_reserved : 0;
          const available = onHand - reserved;
          const targetWh = bal ? bal.warehouse_id : warehouse_id;
          if (available < qty) {
            throw new Error(`عجز في المخزون: المتاح [${available}] والمطلوب [${qty}].`);
          }

          const unitPrice = Number(item.unit_price) || 0;
          const itemDiscount = Number(item.discount) || 0;
          const rawLine = unitPrice * qty;
          const lineBase = (qty % 1 !== 0)
            ? Math.round(rawLine / 5) * 5
            : (rawLine % 1 !== 0 ? Math.ceil(rawLine) : rawLine);
          const lineTotal = Math.max(0, lineBase - itemDiscount);
          calculatedSubtotal += lineTotal;

          validatedItems.push({ product_variant_id: item.product_variant_id, warehouse_id: targetWh, suit_unit_id: null, quantity: qty, unit_price: unitPrice, discount: itemDiscount, total_price: lineTotal });
        } else if (item.suit_unit_id) {
          const suitCatCheck = tDb.prepare(`
            SELECT c.operation_type
            FROM suit_units u
            LEFT JOIN suit_models m ON u.suit_model_id = m.id
            LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
            LEFT JOIN products pr ON upv.product_id = pr.id
            JOIN categories c ON COALESCE(m.category_id, pr.category_id) = c.id
            WHERE u.id = ?
          `).get(item.suit_unit_id);
          if (suitCatCheck && suitCatCheck.operation_type === 'RENTAL') {
            throw new Error('لا يمكن بيع هذه البدلة — تتبع قسماً مخصصاً للإيجار.');
          }
          const unit = tDb.prepare('SELECT id, status FROM suit_units WHERE id = ?').get(item.suit_unit_id);
          if (!unit || unit.status !== 'AVAILABLE') {
            throw new Error(`البدلة رقم #${item.suit_unit_id} غير متاحة (${unit ? unit.status : 'غير موجودة'}).`);
          }
          const unitPrice = Number(item.unit_price) || 0;
          const itemDiscount = Number(item.discount) || 0;
          const lineTotal = Math.max(0, unitPrice - itemDiscount);
          calculatedSubtotal += lineTotal;
          validatedItems.push({ product_variant_id: null, suit_unit_id: item.suit_unit_id, quantity: 1, unit_price: unitPrice, discount: itemDiscount, total_price: lineTotal });
        } else {
          throw new Error('بيانات الصنف غير صحيحة: يجب تحديد صنف أو بدلة.');
        }
      }

      // =========================================================================
      // 4) الإجماليات والدفعات (نفس منطق الإنشاء)
      // =========================================================================
      const overallDiscount = Math.max(0, Number(discount) || 0);
      const taxAmount = Math.max(0, Number(tax) || 0);
      const discountedBase = Math.max(0, calculatedSubtotal - overallDiscount);
      const roundedBase = overallDiscount > 0 ? Math.ceil(discountedBase / 5) * 5 : discountedBase;
      const finalTotal = Math.max(0, roundedBase + taxAmount);
      const paidRaw = (paid_amount === undefined || paid_amount === null || paid_amount === '')
        ? finalTotal
        : Math.max(0, Number(paid_amount) || 0);
      let paid, change, debtAmount = 0;
      const newCustId = customer_id || null;
      if (paidRaw >= finalTotal) {
        paid = paidRaw;
        change = paidRaw - finalTotal;
      } else {
        debtAmount = finalTotal - paidRaw;
        paid = paidRaw;
        change = 0;
        if (!newCustId) {
          // فاتورة نقدية بدون عميل: لا يمكن تسجيل دين — فرق الزيادة يُعتبر محصّلاً الآن
          paid = finalTotal;
          debtAmount = 0;
        }
      }

      // تحديث رأس الفاتورة
      let updCustName = null;
      if (newCustId) {
        const cr = tDb.prepare('SELECT name FROM customers WHERE id = ?').get(newCustId);
        updCustName = cr?.name ? String(cr.name).trim() : null;
      }
      tDb.prepare(`
        UPDATE sales SET
          customer_id = ?, customer_name = ?, subtotal = ?, discount = ?, tax = ?, total_amount = ?,
          paid_amount = ?, change_amount = ?, payment_method = ?, cashier_name = ?,
          employee_id = COALESCE(?, employee_id)
        WHERE id = ?
      `).run(newCustId, updCustName, calculatedSubtotal, overallDiscount, taxAmount, finalTotal, paid, change, payment_method, cashier_name ? String(cashier_name).trim() : null,
        employee_id === undefined ? null : (employee_id ? Number(employee_id) : null), sale_id);

      // =========================================================================
      // 5) إدراج الأصناف الجديدة وخصم المخزون
      // =========================================================================
      const itemStmt = tDb.prepare(`
        INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, warehouse_id)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const vi of validatedItems) {
        itemStmt.run(sale_id, vi.product_variant_id, vi.suit_unit_id, vi.quantity, vi.unit_price, vi.discount, vi.total_price, vi.warehouse_id || warehouse_id || null);
        if (vi.product_variant_id) {
          const deductWh = vi.warehouse_id || warehouse_id;
          tDb.prepare(`
            UPDATE stock_balances
            SET quantity_on_hand = quantity_on_hand - ?, updated_at = datetime('now', 'localtime')
            WHERE warehouse_id = ? AND product_variant_id = ?
          `).run(vi.quantity, deductWh, vi.product_variant_id);
          tDb.prepare(`
            INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
            VALUES (?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
          `).run(deductWh, vi.product_variant_id, -vi.quantity, sale_id, `مبيعات فاتورة #${sale.sale_number} (تعديل)`);
        } else if (vi.suit_unit_id) {
          tDb.prepare(`UPDATE suit_units SET status = 'SOLD', updated_at = datetime('now', 'localtime') WHERE id = ?`).run(vi.suit_unit_id);
          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'AVAILABLE', 'SOLD', 'بيع مباشر للبدلة (تعديل فاتورة)', 'SALE', ?, datetime('now', 'localtime'))
          `).run(vi.suit_unit_id, sale_id);
        }
      }

      // =========================================================================
      // 6) تحديث الفاتورة المرتبطة + الدفعات + الكاش
      // =========================================================================
      const invRow = tDb.prepare(`
        SELECT id FROM invoices WHERE invoice_type = 'SALE' AND reference_id = ? LIMIT 1
      `).get(sale_id);
      if (invRow) {
        tDb.prepare(`
          UPDATE invoices SET customer_id = ?, subtotal = ?, discount = ?, total = ?, paid = ?, due = ?
          WHERE id = ?
        `).run(newCustId, calculatedSubtotal, overallDiscount, finalTotal, paid, debtAmount, invRow.id);
        tDb.prepare('DELETE FROM invoice_items WHERE invoice_id = ?').run(invRow.id);
        const invItemStmt = tDb.prepare(`
          INSERT INTO invoice_items (invoice_id, description, quantity, unit_price, total_price)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const vi of validatedItems) {
          const desc = vi.product_variant_id ? `صنف كود #${vi.product_variant_id}` : `بدلة وحدة #${vi.suit_unit_id}`;
          invItemStmt.run(invRow.id, desc, vi.quantity, vi.unit_price, vi.total_price);
        }
      }

      const cashSession = sale.cash_session_id
        ? { id: sale.cash_session_id }
        : this.financeRepo.getActiveCashSession();

      if (paid > 0) {
        const paymentNumber = `PAY-S-${Date.now().toString().slice(-8)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, ?, ?, 'SALE', ?, 'SALE', ?, ?, datetime('now', 'localtime'))
        `).run(paymentNumber, cashSession?.id || null, newCustId, sale_id, paid, payment_method);
      }
      if (debtAmount > 0) {
        const debtNum = `DEBT-S-${Date.now().toString().slice(-5)}`;
        tDb.prepare(`
          INSERT INTO payments (payment_number, cash_session_id, customer_id, reference_type, reference_id, payment_type, amount, payment_method, created_at)
          VALUES (?, NULL, ?, 'SALE', ?, 'CUSTOMER_DEBT', ?, 'DEBT', datetime('now', 'localtime'))
        `).run(debtNum, newCustId, sale_id, debtAmount);
        logger.info(`Updated SALE customer debt after edit: ${debtNum}, amount: ${debtAmount} EGP, sale: #${sale.sale_number}`);
      }

      if (payment_method === 'CASH' && paid > 0 && cashSession?.id) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, operation_type, notes, created_at)
          VALUES (?, 'IN', 'SALE', ?, 'SALE', ?, 'SALE', ?, datetime('now', 'localtime'))
        `).run(cashSession.id, paid, sale_id, `مبيعات نقدية فاتورة #${sale.sale_number} (تعديل)`);
        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_in = total_cash_in + ?, calculated_balance = calculated_balance + ?
          WHERE id = ?
        `).run(paid, paid, cashSession.id);
      }

      logger.info(`Sale updated successfully: #${sale.sale_number} (id=${sale_id})`);
      return {
        success: true,
        saleId: sale_id,
        saleNumber: sale.sale_number,
        subtotal: calculatedSubtotal,
        discount: overallDiscount,
        totalAmount: finalTotal,
        paidAmount: paid,
        changeAmount: change,
        debtAmount,
        paymentMethod: payment_method,
        cashierName: cashier_name ? String(cashier_name).trim() : null
      };
    });
  }

  // =========================================================================
  // 3. SALES RETURNS & REFUNDS (نظام المرتجعات والإشعارات الدائنة)
  // =========================================================================

  /**
   * معالجة مرتجع مبيعات (كامل أو جزئي) وإعادة القطع الصالحة للمخزون
   */
  processSaleReturn({
    sale_id,
    items = [], // [{ sale_item_id, return_quantity, condition: 'GOOD'|'DAMAGED', notes }]
    reason = 'مرتجع مبيعات بطلب العميل',
    refund_amount = null
  }) {
    if (!sale_id) throw new Error('معرف الفاتورة الأصلية مطلوب.');
    if (!items || items.length === 0) throw new Error('يرجى تحديد الأصناف المراد إرجاعها.');

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Get original sale
      const sale = tDb.prepare('SELECT * FROM sales WHERE id = ?').get(sale_id);
      if (!sale) throw new Error(`عملية البيع رقم [${sale_id}] غير موجودة.`);

      // 2. Fetch original items and previously returned quantities
      let totalCalculatedRefund = 0;
      const validatedReturns = [];

      for (const retItem of items) {
        const originalItem = tDb.prepare('SELECT * FROM sale_items WHERE id = ? AND sale_id = ?').get(retItem.sale_item_id, sale_id);
        if (!originalItem) {
          throw new Error(`بند المبيعات #${retItem.sale_item_id} غير تابع لهذه الفاتورة.`);
        }

        // Check how much has already been returned
        const alreadyReturned = tDb.prepare(`
          SELECT COALESCE(SUM(quantity), 0) as qty
          FROM sale_return_items
          WHERE sale_item_id = ?
        `).get(retItem.sale_item_id).qty;

        const maxReturnable = originalItem.quantity - alreadyReturned;
        const returnQty = Number(retItem.return_quantity) || 1;

        if (returnQty <= 0 || returnQty > maxReturnable) {
          throw new Error(`الكمية المرتجعة [${returnQty}] تتجاوز الكمية المتبقية القابلة للإرجاع [${maxReturnable}].`);
        }

        const unitRefund = (originalItem.total_price / originalItem.quantity) * returnQty;
        totalCalculatedRefund += unitRefund;

        validatedReturns.push({
          sale_item_id: originalItem.id,
          product_variant_id: originalItem.product_variant_id,
          suit_unit_id: originalItem.suit_unit_id,
          warehouse_id: originalItem.warehouse_id || null,
          quantity: returnQty,
          refund_amount: unitRefund,
          condition: retItem.condition || 'GOOD'
        });
      }

      const finalRefund = refund_amount !== null ? Number(refund_amount) : totalCalculatedRefund;
      const cashSession = this.financeRepo.getActiveCashSession() || { id: sale.cash_session_id };

      // 3. Create Return Record
      const returnNumber = `RET-${toLocalDateCompact()}-${Date.now().toString().slice(-4)}`;
      const retRes = tDb.prepare(`
        INSERT INTO sales_returns (return_number, sale_id, total_refund, reason, cash_session_id, created_at)
        VALUES (?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(returnNumber, sale_id, finalRefund, reason, cashSession.id || null);
      const returnId = retRes.lastInsertRowid;

      // 4. Insert Return Items & Adjust Stock back
      const retItemStmt = tDb.prepare(`
        INSERT INTO sale_return_items (return_id, sale_item_id, quantity, refund_amount, condition)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const vr of validatedReturns) {
        retItemStmt.run(returnId, vr.sale_item_id, vr.quantity, vr.refund_amount, vr.condition);

        if (vr.product_variant_id) {
          // Resolve the warehouse the stock was originally deducted from:
          // prefer the warehouse stored on the sale item, then the SALE stock movement, then warehouse 1.
          let retWh = vr.warehouse_id;
          if (!retWh) {
            const mv = tDb.prepare(`
              SELECT warehouse_id FROM stock_movements
              WHERE reference_type = 'SALE' AND reference_id = ? AND product_variant_id = ? AND movement_type = 'SALE'
              ORDER BY id DESC LIMIT 1
            `).get(sale_id, vr.product_variant_id);
            retWh = mv ? mv.warehouse_id : 1;
          }

          if (vr.condition === 'GOOD') {
            // Ensure a balance row exists, then restore quantity in the original warehouse
            tDb.prepare(`
              INSERT OR IGNORE INTO stock_balances (warehouse_id, product_variant_id, quantity_on_hand, quantity_reserved, updated_at)
              VALUES (?, ?, 0, 0, datetime('now', 'localtime'))
            `).run(retWh, vr.product_variant_id);

            tDb.prepare(`
              UPDATE stock_balances
              SET quantity_on_hand = quantity_on_hand + ?,
                  updated_at = datetime('now', 'localtime')
              WHERE warehouse_id = ? AND product_variant_id = ?
            `).run(vr.quantity, retWh, vr.product_variant_id);

            tDb.prepare(`
              INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
              VALUES (?, ?, 'SALE_RETURN', ?, 'SALE_RETURN', ?, ?, datetime('now', 'localtime'))
            `).run(retWh, vr.product_variant_id, vr.quantity, returnId, `مرتجع مبيعات إشعار #${returnNumber}`);
          } else {
            // Damaged goods movement
            tDb.prepare(`
              INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, reference_id, notes, created_at)
              VALUES (?, ?, 'DAMAGE', ?, 'SALE_RETURN_DAMAGED', ?, ?, datetime('now', 'localtime'))
            `).run(retWh, vr.product_variant_id, -vr.quantity, returnId, `مرتجع مبيعات تالف #${returnNumber}`);
          }
        } else if (vr.suit_unit_id) {
          const newStatus = vr.condition === 'GOOD' ? 'AVAILABLE' : 'DAMAGED';
          tDb.prepare('UPDATE suit_units SET status = ?, updated_at = datetime(\'now\', \'localtime\') WHERE id = ?').run(newStatus, vr.suit_unit_id);

          tDb.prepare(`
            INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
            VALUES (?, 'SOLD', ?, 'مرتجع بيع بدلة', 'SALE_RETURN', ?, datetime('now', 'localtime'))
          `).run(vr.suit_unit_id, newStatus, returnId);
        }
      }

      // 5. Create Return Invoice (Credit Note)
      const invNumber = `INV-RET-${Date.now().toString().slice(-8)}`;
      tDb.prepare(`
        INSERT INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
        VALUES (?, 'RETURN', ?, ?, ?, 0, ?, ?, 0, datetime('now', 'localtime'))
      `).run(invNumber, returnId, sale.customer_id, finalRefund, -finalRefund, -finalRefund);

      // 6. Record Cash Refund Outflow
      if (finalRefund > 0 && cashSession && cashSession.id) {
        tDb.prepare(`
          INSERT INTO cash_transactions (cash_session_id, transaction_type, category, amount, reference_type, reference_id, notes, created_at)
          VALUES (?, 'OUT', 'SALE', ?, 'SALE_RETURN', ?, ?, datetime('now', 'localtime'))
        `).run(cashSession.id, finalRefund, returnId, `رد قيمة مرتجع مبيعات #${returnNumber}`);

        tDb.prepare(`
          UPDATE cash_sessions
          SET total_cash_out = total_cash_out + ?,
              calculated_balance = calculated_balance - ?
          WHERE id = ?
        `).run(finalRefund, finalRefund, cashSession.id);
      }

      logger.info(`Sale Return processed: #${returnNumber} with refund: ${finalRefund} EGP`);
      return {
        success: true,
        returnId,
        returnNumber,
        totalRefund: finalRefund
      };
    });
  }

  // =========================================================================
  // 4. SALES QUERIES & DETAILS (استعلامات المبيعات وسجل الفواتير)
  // =========================================================================

  getSales({ search = '', limit = 50, offset = 0 } = {}) {
    let sql = `
      SELECT s.*,
             COALESCE(NULLIF(s.customer_name, ''), c.name) as customer_name,
             c.phone as customer_phone,
             b.booking_number as linked_booking_number,
             b.final_amount as linked_booking_amount,
             b.paid_amount as linked_booking_paid,
             b.total_deposit_amount as linked_booking_deposit,
             b.pickup_date as linked_pickup_date,
             b.return_due_date as linked_return_date,
             (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) as item_count,
             (SELECT GROUP_CONCAT(COALESCE(p.name, up.name, m.name, 'صنف') || CASE WHEN si.quantity > 1 THEN ' (×' || si.quantity || ')' ELSE '' END)
              FROM sale_items si
              LEFT JOIN product_variants pv ON si.product_variant_id = pv.id
              LEFT JOIN products p ON pv.product_id = p.id
              LEFT JOIN suit_units u ON si.suit_unit_id = u.id
              LEFT JOIN suit_models m ON u.suit_model_id = m.id
              LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
              LEFT JOIN products up ON upv.product_id = up.id
              WHERE si.sale_id = s.id) as items_summary,
             (SELECT COUNT(*) FROM sales_returns sr WHERE sr.sale_id = s.id) as return_count,
             (SELECT COALESCE(SUM(total_refund), 0) FROM sales_returns sr WHERE sr.sale_id = s.id) as total_refunded
      FROM sales s
      LEFT JOIN customers c ON s.customer_id = c.id
      LEFT JOIN bookings b ON s.booking_id = b.id
      WHERE 1=1
    `;
    const params = [];

    if (search) {
      sql += ' AND (s.sale_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR b.booking_number LIKE ?)';
      const term = `%${search.trim()}%`;
      params.push(term, term, term, term);
    }

    sql += ' ORDER BY s.id DESC LIMIT ? OFFSET ?';
    params.push(limit, offset);

    return this.dbConn.all(sql, params);
  }

  getSaleDetails(saleId) {
    const sale = this.dbConn.get(`
      SELECT s.*, COALESCE(NULLIF(s.customer_name, ''), c.name) as customer_name, c.phone as customer_phone, c.address as customer_address, c.national_id as customer_national_id
      FROM sales s
      LEFT JOIN customers c ON s.customer_id = c.id
      WHERE s.id = ?
    `, [saleId]);

    if (!sale) return null;

    const items = this.dbConn.all(`
      SELECT si.*,
             COALESCE(p.name, up.name, m.name, 'صنف بيع') as item_name,
             COALESCE(p.code, up.code, m.code, '') as item_code,
             COALESCE(pv.barcode, pv.sku, u.unit_barcode, p.code, upv.sku, m.code, '') as barcode,
             COALESCE(s.name, su_s.name, ups.name, '—') as size_name,
             COALESCE(col.name, su_col.name, '—') as color_name,
             COALESCE(c.name, upcat.name, mcat.name, 'مبيعات') as category_name,
             COALESCE(w.name, pw.name, 'مخزن البيع') as warehouse_name,
             (SELECT COALESCE(SUM(sri.quantity), 0) FROM sale_return_items sri WHERE sri.sale_item_id = si.id) as returned_quantity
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
    `, [saleId]);

    const returns = this.dbConn.all(`
      SELECT sr.*,
             (SELECT COUNT(*) FROM sale_return_items sri WHERE sri.return_id = sr.id) as item_count
      FROM sales_returns sr
      WHERE sr.sale_id = ?
      ORDER BY sr.id DESC
    `, [saleId]);

    const invoice = this.dbConn.get(`
      SELECT * FROM invoices WHERE reference_id = ? AND invoice_type = 'SALE' LIMIT 1
    `, [saleId]);

    let linkedBooking = null;
    if (sale.booking_id) {
      try {
        const bRow = this.dbConn.get(`
          SELECT b.*, COALESCE(b.customer_alias, c.name) as customer_name, c.phone as customer_phone, c.address as customer_address, c.national_id as customer_national_id
          FROM bookings b
          LEFT JOIN customers c ON b.customer_id = c.id
          WHERE b.id = ?
        `, [sale.booking_id]);
        if (bRow) {
          const bItems = this.dbConn.all(`
            SELECT bi.*,
                   COALESCE(u.unit_barcode, pv.barcode, pv.sku, '') as unit_barcode,
                   COALESCE(m.name, up.name, p.name, bi.item_type) as model_name,
                   COALESCE(cat.name, upcat.name, pcat.name, bi.item_type) as category_name,
                   COALESCE(w.name, 'المخزن الرئيسي') as warehouse_name,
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
            WHERE bi.booking_id = ? AND COALESCE(bi.is_sale, 0) = 0
          `, [bRow.id]);
          linkedBooking = { ...bRow, items: bItems };
        }
      } catch (e) {
        logger.warn(`Failed to load linkedBooking for sale #${saleId}: ${e.message}`);
      }
    }

    return { ...sale, items, returns, invoice, linkedBooking };
  }
}

const posSalesService = new PosSalesService();

module.exports = {
  PosSalesService,
  posSalesService
};

