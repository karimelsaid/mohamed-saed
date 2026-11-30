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
          INSERT INTO warehouses (code, name, location, is_default, is_active)
          VALUES ('MAIN', 'المخزن الرئيسي', 'الفرع الرئيسي', 1, 1)
        `).run();
        logger.info('Seeded default warehouse: MAIN');
      }

      // 2. Ensure default owner account exists
      const ownerRow = db.prepare('SELECT COUNT(*) as count FROM owner_account').get();
      if (!ownerRow || ownerRow.count === 0) {
        db.prepare(`
          INSERT INTO owner_account (username, password_hash, pin_code, full_name, phone)
          VALUES ('admin', 'admin', '1234', 'محمد السعيد', '01000000000')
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
          db.prepare('INSERT INTO settings (key, value, description) VALUES (?, ?, ?)').run(key, val, desc);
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

        const cashTxCols = db.prepare("PRAGMA table_info(cash_transactions)").all().map(c => c.name);
        if (!cashTxCols.includes('operation_type')) {
          db.exec("ALTER TABLE cash_transactions ADD COLUMN operation_type TEXT DEFAULT 'RENTAL';");
          logger.info('Added column operation_type to cash_transactions table');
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

