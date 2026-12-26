const { DatabaseSync } = require('node:sqlite');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { logger } = require('../logging/logger');

class DatabaseConnection {
  constructor(dbPath = null) {
    this.customPath = dbPath;
    this.db = null;
  }

  resolveDatabasePath() {
    if (this.customPath) return this.customPath;
    if (process.env.SUIT_STORE_DB_PATH) return process.env.SUIT_STORE_DB_PATH;

    const baseDir = process.env.APPDATA || path.join(os.homedir(), '.suit-store');
    const dataDir = path.join(baseDir, 'SuitStore', 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    return path.join(dataDir, 'suit-store.db');
  }

  connect() {
    if (this.db) return this.db;

    const dbPath = this.resolveDatabasePath();
    logger.info(`Opening SQLite Database at: ${dbPath}`);

    this.db = new DatabaseSync(dbPath);

    // Apply critical PRAGMAs
    this.db.exec('PRAGMA busy_timeout = 5000;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec('PRAGMA temp_store = MEMORY;');

    logger.info('SQLite PRAGMAs configured: foreign_keys=ON, journal_mode=WAL');

    // Run schema migrations and seed base lookup data automatically on first connection
    this.ensureInitialized();

    return this.db;
  }

  ensureInitialized() {
    try {
      const { MigrationRunner } = require('./migration-runner');
      const runner = new MigrationRunner(this);
      runner.runPendingMigrations();
      this.seedDefaultsIfNeeded();
    } catch (err) {
      logger.error('CRITICAL: Failed to ensure database initialization:', { error: err.message, stack: err.stack });
    }
  }

  seedDefaultsIfNeeded() {
    try {
      const db = this.db;
      if (!db) return;

      // 1. Ensure default warehouse exists
      const whRow = db.prepare('SELECT COUNT(*) as count FROM warehouses').get();
      if (!whRow || whRow.count === 0) {
        db.prepare(`
          INSERT INTO warehouses (code, name, location, is_default, is_active, created_at)
          VALUES ('MAIN', 'المخزن الرئيسي', 'الفرع الرئيسي', 1, 1, datetime('now', 'localtime'))
        `).run();
        logger.info('Seeded default warehouse: MAIN');
      }

      // 2. Ensure default owner account exists
      const ownerRow = db.prepare('SELECT COUNT(*) as count FROM owner_account').get();
      if (!ownerRow || ownerRow.count === 0) {
        db.prepare(`
          INSERT INTO owner_account (username, password_hash, pin_code, full_name, phone, created_at)
          VALUES ('admin', 'admin', '1234', 'محمد السعيد', '01000000000', datetime('now', 'localtime'))
        `).run();
        logger.info('Seeded default owner account');
      }

      // 3. Ensure store profile settings exist
      const defaultStoreSettings = [
        ['store_storeName', 'محمد السعيد', 'Store Name'],
        ['store_phone', '01000000000', 'Store Phone'],
        ['store_address', 'القاهرة، مصر', 'Store Address'],
        ['store_currency', 'EGP', 'Currency'],
        ['store_invoiceFooter', 'شكرًا لتعاملكم مع محمد السعيد. يرجى الحفاظ على البدلة وإرجاعها في الموعد المحدد.', 'Invoice Footer'],
        ['security_pin', '1234', 'Security PIN Code'],
        ['store_logoPosition', 'right', 'Logo Position']
      ];

      for (const [key, val, desc] of defaultStoreSettings) {
        const row = db.prepare('SELECT key FROM settings WHERE key = ?').get(key);
        if (!row) {
          db.prepare("INSERT INTO settings (key, value, description, updated_at) VALUES (?, ?, ?, datetime('now', 'localtime'))").run(key, val, desc);
        }
      }

      // 4. Seed default logo if not set
      const logoRow = db.prepare("SELECT value FROM settings WHERE key = 'store_logo'").get();
      if (!logoRow || !logoRow.value || !logoRow.value.trim()) {
        try {
          const logoPath = path.join(__dirname, '..', '..', 'renderer', 'logo.png');
          if (fs.existsSync(logoPath)) {
            const buf = fs.readFileSync(logoPath);
            const base64 = 'data:image/png;base64,' + buf.toString('base64');
            db.prepare("INSERT OR REPLACE INTO settings (key, value, description) VALUES ('store_logo', ?, 'Store Logo')").run(base64);
            logger.info('Seeded default store logo');
          }
        } catch (_) {}
      }

      // 5. Ensure suit_units has custom rental_price and sale_price columns
      try {
        const suitUnitCols = db.prepare("PRAGMA table_info(suit_units)").all().map(c => c.name);
        if (!suitUnitCols.includes('rental_price')) {
          db.exec("ALTER TABLE suit_units ADD COLUMN rental_price REAL DEFAULT NULL;");
          logger.info('Added column rental_price to suit_units table');
        }
        if (!suitUnitCols.includes('sale_price')) {
          db.exec("ALTER TABLE suit_units ADD COLUMN sale_price REAL DEFAULT NULL;");
          logger.info('Added column sale_price to suit_units table');
        }
        if (!suitUnitCols.includes('color_id')) {
          db.exec("ALTER TABLE suit_units ADD COLUMN color_id INTEGER DEFAULT NULL REFERENCES colors(id);");
          logger.info('Added column color_id to suit_units table');
        }

        const variantCols = db.prepare("PRAGMA table_info(product_variants)").all().map(c => c.name);
        if (!variantCols.includes('cost_price')) {
          db.exec("ALTER TABLE product_variants ADD COLUMN cost_price REAL DEFAULT NULL;");
          logger.info('Added column cost_price to product_variants table');
        }
        if (!variantCols.includes('rental_price')) {
          db.exec("ALTER TABLE product_variants ADD COLUMN rental_price REAL DEFAULT NULL;");
          logger.info('Added column rental_price to product_variants table');
        }
        if (!variantCols.includes('sale_price')) {
          db.exec("ALTER TABLE product_variants ADD COLUMN sale_price REAL DEFAULT NULL;");
          logger.info('Added column sale_price to product_variants table');
        }

        // 6. Ensure Sale vs Rental columns for categories, warehouses, products, bookings, sales, transactions
        const catCols = db.prepare("PRAGMA table_info(categories)").all().map(c => c.name);
        if (!catCols.includes('operation_type')) {
          db.exec("ALTER TABLE categories ADD COLUMN operation_type TEXT DEFAULT 'RENTAL';");
          logger.info('Added column operation_type to categories table');
        }

        const whCols = db.prepare("PRAGMA table_info(warehouses)").all().map(c => c.name);
        if (!whCols.includes('operation_type')) {
          db.exec("ALTER TABLE warehouses ADD COLUMN operation_type TEXT DEFAULT 'RENTAL';");
          logger.info('Added column operation_type to warehouses table');
        }

        const prodCols = db.prepare("PRAGMA table_info(products)").all().map(c => c.name);
        if (!prodCols.includes('operation_type')) {
          db.exec("ALTER TABLE products ADD COLUMN operation_type TEXT DEFAULT 'RENTAL';");
          logger.info('Added column operation_type to products table');
        }
        if (!prodCols.includes('unit_type')) {
          db.exec("ALTER TABLE products ADD COLUMN unit_type TEXT DEFAULT 'PIECE';");
          logger.info('Added column unit_type to products table');
        }

        const bItemCols = db.prepare("PRAGMA table_info(booking_items)").all().map(c => c.name);
        if (!bItemCols.includes('is_sale')) {
          db.exec("ALTER TABLE booking_items ADD COLUMN is_sale INTEGER DEFAULT 0;");
          logger.info('Added column is_sale to booking_items table');
        }
        if (!bItemCols.includes('sale_price')) {
          db.exec("ALTER TABLE booking_items ADD COLUMN sale_price REAL DEFAULT NULL;");
          logger.info('Added column sale_price to booking_items table');
        }
        if (!bItemCols.includes('unit_type')) {
          db.exec("ALTER TABLE booking_items ADD COLUMN unit_type TEXT DEFAULT 'PIECE';");
          logger.info('Added column unit_type to booking_items table');
        }

        const sItemCols = db.prepare("PRAGMA table_info(sale_items)").all().map(c => c.name);
        if (!sItemCols.includes('is_rental')) {
          db.exec("ALTER TABLE sale_items ADD COLUMN is_rental INTEGER DEFAULT 0;");
          logger.info('Added column is_rental to sale_items table');
        }
        if (!sItemCols.includes('booking_id')) {
          db.exec("ALTER TABLE sale_items ADD COLUMN booking_id INTEGER DEFAULT NULL;");
          logger.info('Added column booking_id to sale_items table');
        }
        if (!sItemCols.includes('warehouse_id')) {
          db.exec("ALTER TABLE sale_items ADD COLUMN warehouse_id INTEGER DEFAULT NULL;");
          logger.info('Added column warehouse_id to sale_items table');
        }

        const nLogCols = db.prepare("PRAGMA table_info(notification_logs)").all().map(c => c.name);
        if (!nLogCols.includes('error_message')) {
          db.exec("ALTER TABLE notification_logs ADD COLUMN error_message TEXT DEFAULT NULL;");
          logger.info('Added column error_message to notification_logs table');
        }
        if (!nLogCols.includes('is_hidden')) {
          db.exec("ALTER TABLE notification_logs ADD COLUMN is_hidden INTEGER DEFAULT 0;");
          logger.info('Added column is_hidden to notification_logs table');
        }
        if (!nLogCols.includes('booking_id')) {
          db.exec("ALTER TABLE notification_logs ADD COLUMN booking_id INTEGER DEFAULT NULL;");
          logger.info('Added column booking_id to notification_logs table');
        }
        if (!nLogCols.includes('template_key')) {
          db.exec("ALTER TABLE notification_logs ADD COLUMN template_key TEXT DEFAULT NULL;");
          logger.info('Added column template_key to notification_logs table');
        }
        // إشعارات الواتساب لها قائمتها الخاصة — إزالة أي نسخ سابقة من مركز الإشعارات
        try {
          db.exec("DELETE FROM notifications WHERE reference_type = 'WHATSAPP';");
        } catch (_) {}

        const cashTxCols = db.prepare("PRAGMA table_info(cash_transactions)").all().map(c => c.name);
        if (!cashTxCols.includes('operation_type')) {
          db.exec("ALTER TABLE cash_transactions ADD COLUMN operation_type TEXT DEFAULT 'RENTAL';");
          logger.info('Added column operation_type to cash_transactions table');
        }

        const salesCols = db.prepare("PRAGMA table_info(sales)").all().map(c => c.name);
        if (!salesCols.includes('booking_id')) {
          db.exec("ALTER TABLE sales ADD COLUMN booking_id INTEGER DEFAULT NULL;");
          logger.info('Added column booking_id to sales table');
        }
        if (!salesCols.includes('customer_name')) {
          db.exec("ALTER TABLE sales ADD COLUMN customer_name TEXT DEFAULT NULL;");
          logger.info('Added column customer_name to sales table');
        }
        if (!salesCols.includes('employee_id')) {
          db.exec("ALTER TABLE sales ADD COLUMN employee_id INTEGER DEFAULT NULL REFERENCES employees(id);");
          logger.info('Added column employee_id to sales table');
        }

        const bColsEmp = db.prepare("PRAGMA table_info(bookings)").all().map(c => c.name);
        if (!bColsEmp.includes('employee_id')) {
          db.exec("ALTER TABLE bookings ADD COLUMN employee_id INTEGER DEFAULT NULL REFERENCES employees(id);");
          logger.info('Added column employee_id to bookings table');
        }

        const empCols = db.prepare("PRAGMA table_info(employees)").all().map(c => c.name);
        if (empCols.length > 0 && !empCols.includes('salary_fixed')) {
          db.exec("ALTER TABLE employees ADD COLUMN salary_fixed REAL NOT NULL DEFAULT 0;");
          db.exec("ALTER TABLE employees ADD COLUMN commission_type TEXT NOT NULL DEFAULT 'NONE';"); // 'NONE' | 'RENTAL' | 'SALE' | 'BOTH'
          db.exec("ALTER TABLE employees ADD COLUMN commission_percent REAL NOT NULL DEFAULT 0;");
          db.exec("ALTER TABLE employees ADD COLUMN absence_deduction REAL NOT NULL DEFAULT 0;");
          logger.info('Added payroll columns to employees table');
        }

        db.exec(`
          CREATE TABLE IF NOT EXISTS employee_attendance (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            employee_id INTEGER NOT NULL REFERENCES employees(id),
            work_date TEXT NOT NULL,
            status TEXT NOT NULL DEFAULT 'PRESENT', -- 'PRESENT' | 'ABSENT'
            notes TEXT,
            created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
            UNIQUE(employee_id, work_date)
          );
          CREATE INDEX IF NOT EXISTS idx_emp_attendance_date ON employee_attendance(work_date);
        `);

        const bItemCols2 = db.prepare("PRAGMA table_info(booking_items)").all().map(c => c.name);
        if (!bItemCols2.includes('quantity')) {
          db.exec("ALTER TABLE booking_items ADD COLUMN quantity INTEGER DEFAULT 1;");
          logger.info('Added column quantity to booking_items table');
        }

        // 8. Individual unit tracking for quantity products:
        // suit_models.product_id links an auto-generated model to its product;
        // suit_units.product_variant_id records which variant each physical piece belongs to.
        const smCols = db.prepare("PRAGMA table_info(suit_models)").all().map(c => c.name);
        if (!smCols.includes('product_id')) {
          db.exec("ALTER TABLE suit_models ADD COLUMN product_id INTEGER DEFAULT NULL REFERENCES products(id);");
          logger.info('Added column product_id to suit_models table');
        }
        const suCols = db.prepare("PRAGMA table_info(suit_units)").all().map(c => c.name);
        if (!suCols.includes('product_variant_id')) {
          db.exec("ALTER TABLE suit_units ADD COLUMN product_variant_id INTEGER DEFAULT NULL REFERENCES product_variants(id);");
          logger.info('Added column product_variant_id to suit_units table');
        }

        // 7. One-time idempotent migration: separate legacy sale items out of booking_items into sales/sale_items
        const legacySaleBookings = db.prepare("SELECT DISTINCT booking_id FROM booking_items WHERE is_sale = 1").all();
        if (legacySaleBookings.length > 0) {
          db.exec('BEGIN TRANSACTION');
          try {
            for (const row of legacySaleBookings) {
              const bId = row.booking_id;
              const b = db.prepare("SELECT * FROM bookings WHERE id = ?").get(bId);
              if (!b) continue;
              const allItems = db.prepare("SELECT * FROM booking_items WHERE booking_id = ?").all(bId);
              const saleItems = allItems.filter(it => Number(it.is_sale) === 1);
              const rentalItems = allItems.filter(it => Number(it.is_sale) !== 1);
              if (saleItems.length === 0) continue;

              const existingPay = db.prepare("SELECT cash_session_id, payment_method FROM payments WHERE reference_type = 'BOOKING' AND reference_id = ? LIMIT 1").get(bId);
              const fallbackSes = db.prepare("SELECT id FROM cash_sessions ORDER BY id DESC LIMIT 1").get();
              const sesId = existingPay?.cash_session_id || fallbackSes?.id || null;
              const payMethod = existingPay?.payment_method || 'CASH';

              const saleSubtotal = saleItems.reduce((sum, it) => {
                const qty = Number(it.quantity) || 1;
                const unitP = Number(it.sale_price !== null && it.sale_price !== undefined ? it.sale_price : it.rental_price) || 0;
                return sum + (unitP * qty);
              }, 0);

              if (rentalItems.length > 0) {
                // Mixed booking: extract sales into a linked sales record
                const alreadyLinked = db.prepare("SELECT id FROM sales WHERE booking_id = ?").get(bId);
                if (!alreadyLinked) {
                  const saleNum = `SALE-${b.booking_number || bId}`;
                  const salePaid = Math.min(saleSubtotal, Number(b.paid_amount) || 0);
                  const sRes = db.prepare(`
                    INSERT INTO sales (sale_number, customer_id, subtotal, discount, tax, total_amount, paid_amount, change_amount, payment_method, cash_session_id, booking_id, created_at)
                    VALUES (?, ?, ?, 0, 0, ?, ?, 0, ?, ?, ?, ?)
                  `).run(saleNum, b.customer_id, saleSubtotal, saleSubtotal, salePaid, payMethod, sesId, bId, b.created_at);
                  const saleId = sRes.lastInsertRowid;

                  for (const si of saleItems) {
                    const qty = Number(si.quantity) || 1;
                    const unitP = Number(si.sale_price !== null && si.sale_price !== undefined ? si.sale_price : si.rental_price) || 0;
                    db.prepare(`
                      INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, booking_id)
                      VALUES (?, ?, ?, ?, ?, 0, ?, ?)
                    `).run(saleId, si.product_variant_id || null, si.suit_unit_id || null, qty, unitP, unitP * qty, bId);
                  }

                  const invNum = `INV-S-MIG-${bId}`;
                  db.prepare(`
                    INSERT OR IGNORE INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
                    VALUES (?, 'SALE', ?, ?, ?, 0, ?, ?, ?, ?)
                  `).run(invNum, saleId, b.customer_id, saleSubtotal, saleSubtotal, salePaid, Math.max(0, saleSubtotal - salePaid), b.created_at);

                  const rentalSubtotal = rentalItems.reduce((sum, it) => sum + (Number(it.rental_price) || 0), 0);
                  const rentalDiscount = Math.min(rentalSubtotal, Number(b.discount_amount) || 0);
                  const rentalFinal = Math.max(0, rentalSubtotal - rentalDiscount);
                  const rentalPaid = Math.max(0, (Number(b.paid_amount) || 0) - salePaid);
                  db.prepare(`
                    UPDATE bookings
                    SET total_rental_amount = ?, discount_amount = ?, final_amount = ?, paid_amount = ?
                    WHERE id = ?
                  `).run(rentalSubtotal, rentalDiscount, rentalFinal, rentalPaid, bId);
                }
                db.prepare("DELETE FROM booking_items WHERE booking_id = ? AND is_sale = 1").run(bId);
              } else {
                // Sale-only booking: convert to pure sales record and remove booking record
                const saleNum = `SALE-${b.booking_number || bId}`;
                const saleDiscount = Math.min(saleSubtotal, Number(b.discount_amount) || 0);
                const saleFinal = Math.max(0, saleSubtotal - saleDiscount);
                const salePaid = Math.min(saleFinal, Number(b.paid_amount) || 0);
                const sRes = db.prepare(`
                  INSERT INTO sales (sale_number, customer_id, subtotal, discount, tax, total_amount, paid_amount, change_amount, payment_method, cash_session_id, booking_id, created_at)
                  VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?, ?, NULL, ?)
                `).run(saleNum, b.customer_id, saleSubtotal, saleDiscount, saleFinal, salePaid, payMethod, sesId, b.created_at);
                const saleId = sRes.lastInsertRowid;

                for (const si of saleItems) {
                  const qty = Number(si.quantity) || 1;
                  const unitP = Number(si.sale_price !== null && si.sale_price !== undefined ? si.sale_price : si.rental_price) || 0;
                  db.prepare(`
                    INSERT INTO sale_items (sale_id, product_variant_id, suit_unit_id, quantity, unit_price, discount, total_price, booking_id)
                    VALUES (?, ?, ?, ?, ?, 0, ?, NULL)
                  `).run(saleId, si.product_variant_id || null, si.suit_unit_id || null, qty, unitP, unitP * qty);
                }

                const invNum = `INV-S-MIG-${bId}`;
                db.prepare(`
                  INSERT OR IGNORE INTO invoices (invoice_number, invoice_type, reference_id, customer_id, subtotal, discount, total, paid, due, created_at)
                  VALUES (?, 'SALE', ?, ?, ?, ?, ?, ?, ?, ?)
                `).run(invNum, saleId, b.customer_id, saleSubtotal, saleDiscount, saleFinal, salePaid, Math.max(0, saleFinal - salePaid), b.created_at);

                db.prepare("UPDATE payments SET reference_type = 'SALE', reference_id = ?, payment_type = 'SALE' WHERE reference_type = 'BOOKING' AND reference_id = ?").run(saleId, bId);
                db.prepare("UPDATE cash_transactions SET reference_type = 'SALE', reference_id = ?, category = 'SALE', operation_type = 'SALE' WHERE reference_type = 'BOOKING' AND reference_id = ?").run(saleId, bId);
                db.prepare("DELETE FROM tasks WHERE booking_id = ?").run(bId);
                db.prepare("DELETE FROM rental_contracts WHERE booking_id = ?").run(bId);
                db.prepare("DELETE FROM booking_status_history WHERE booking_id = ?").run(bId);
                db.prepare("DELETE FROM booking_items WHERE booking_id = ?").run(bId);
                db.prepare("DELETE FROM bookings WHERE id = ?").run(bId);
              }
            }
            db.exec('COMMIT');
            logger.info(`Migrated ${legacySaleBookings.length} legacy sale-in-booking record(s) into sales ledger.`);
          } catch (migErr) {
            db.exec('ROLLBACK');
            logger.warn(`Non-fatal error migrating legacy sale bookings: ${migErr.message}`);
          }
        }
      } catch (alterErr) {
        logger.warn(`Non-fatal error updating schema: ${alterErr.message}`);
      }
    } catch (seedErr) {
      logger.warn(`Non-fatal error seeding default data: ${seedErr.message}`);
    }
  }

  getDb() {
    if (!this.db) {
      return this.connect();
    }
    return this.db;
  }

  run(sql, params = []) {
    const stmt = this.getDb().prepare(sql);
    return stmt.run(...params);
  }

  get(sql, params = []) {
    const stmt = this.getDb().prepare(sql);
    return stmt.get(...params);
  }

  all(sql, params = []) {
    const stmt = this.getDb().prepare(sql);
    return stmt.all(...params);
  }

  exec(sql) {
    return this.getDb().exec(sql);
  }

  close() {
    if (this.db) {
      logger.info('Closing SQLite Database connection...');
      this.db.close();
      this.db = null;
    }
  }
}

const dbConnection = new DatabaseConnection();

module.exports = { dbConnection, DatabaseConnection };

