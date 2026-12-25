const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { logger } = require('../logging/logger');

class InventoryEngineService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
  }

  // =========================================================================
  // 1. INDIVIDUAL INVENTORY: SUIT MODELS & UNIQUE UNITS (المخزون الفردي للبدل)
  // =========================================================================

  getSuitModels(onlyActive = true, categoryType = null, categoryId = null) {
    const params = [];
    let sql = `
      SELECT m.*, c.name as category_name, col.name as color_name, col.hex_code,
             (SELECT COUNT(*) FROM suit_units u WHERE u.suit_model_id = m.id AND u.status != 'RETIRED') as total_units,
             (SELECT COUNT(*) FROM suit_units u WHERE u.suit_model_id = m.id AND u.status = 'AVAILABLE') as available_units,
             (SELECT GROUP_CONCAT(s_name || ' (' || cnt || ')', ' | ')
              FROM (
                SELECT s2.name as s_name, COUNT(*) as cnt
                FROM suit_units u2
                JOIN sizes s2 ON u2.size_id = s2.id
                WHERE u2.suit_model_id = m.id AND u2.status != 'RETIRED'
                GROUP BY s2.id
                ORDER BY s2.sort_order ASC
              )
             ) as sizes_detail
      FROM suit_models m
      JOIN categories c ON m.category_id = c.id
      LEFT JOIN colors col ON m.color_id = col.id
      WHERE (m.product_id IS NULL)
      ${onlyActive ? 'AND m.is_active = 1' : ''}
      ${categoryType ? 'AND UPPER(c.type) = UPPER(?)' : ''}
      ${categoryId ? 'AND m.category_id = ?' : ''}
      ORDER BY m.id DESC
    `;
    if (categoryType) params.push(String(categoryType));
    if (categoryId) params.push(Number(categoryId));
    return this.dbConn.all(sql, params);
  }

  createSuitModel({ code, name, category_id = null, category_name = '', brand = '', color_id = null, color_name = '', sale_price = 0, rental_price = 0, cost_price = 0, security_deposit = 0, description = '' }) {
    if (!code || !name) throw new Error('كود الموديل واسم البدلة مطلوبان.');
    if (!cost_price || Number(cost_price) <= 0) {
      throw new Error('سعر التكلفة إجباري ومطلوب لحساب الأرباح والخسائر.');
    }
    const db = this.dbConn.getDb();

    // Resolve category_id from category_name if needed
    let resolvedCatId = category_id ? Number(category_id) : null;
    if (resolvedCatId) {
      const catExists = db.prepare('SELECT id FROM categories WHERE id = ? AND is_active = 1 LIMIT 1').get(resolvedCatId);
      if (!catExists) resolvedCatId = null;
    }
    if (!resolvedCatId && category_name) {
      const catRow = db.prepare('SELECT id FROM categories WHERE (name = ? OR code = ?) AND is_active = 1 LIMIT 1').get(category_name.trim(), category_name.trim());
      if (catRow) resolvedCatId = catRow.id;
    }
    if (!resolvedCatId) {
      const fallback = db.prepare('SELECT id FROM categories WHERE is_active = 1 ORDER BY id ASC LIMIT 1').get();
      if (!fallback) throw new Error('لا توجد أقسام نشطة — أضف قسماً من الإعدادات أولاً.');
      resolvedCatId = fallback.id;
    }

    // Resolve color_id from color_name if needed
    let resolvedColorId = color_id ? Number(color_id) : null;
    if (!resolvedColorId && color_name && String(color_name).trim()) {
      const cName = String(color_name).trim();
      const existingCol = db.prepare('SELECT id FROM colors WHERE name = ? LIMIT 1').get(cName);
      if (existingCol) {
        resolvedColorId = existingCol.id;
        db.prepare('UPDATE colors SET is_active = 1 WHERE id = ?').run(resolvedColorId);
      } else {
        const cRes = db.prepare('INSERT INTO colors (name, hex_code, is_active) VALUES (?, ?, 1)').run(cName, '#1e293b');
        resolvedColorId = cRes.lastInsertRowid;
      }
    }

    const stmt = db.prepare(`
      INSERT INTO suit_models (category_id, code, name, brand, color_id, sale_price, rental_price, cost_price, security_deposit, description, is_active, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now', 'localtime'))
    `);
    const res = stmt.run(resolvedCatId, code.trim().toUpperCase(), name.trim(), brand.trim(), resolvedColorId, Number(sale_price) || 0, Number(rental_price) || 0, Number(cost_price) || 0, Number(security_deposit) || 0, description.trim());
    logger.info(`Created Suit Model: ${name} (${code}) with color_id=${resolvedColorId}`);
    return { id: res.lastInsertRowid, code, name, color_id: resolvedColorId, rental_price, sale_price, cost_price, security_deposit };
  }

  updateSuitModel(id, payload) {
    const { code, name, category_id, rental_price, security_deposit, sale_price, cost_price, description, color_id } = payload;
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      UPDATE suit_models
      SET code = COALESCE(?, code),
          name = COALESCE(?, name),
          category_id = COALESCE(?, category_id),
          rental_price = COALESCE(?, rental_price),
          security_deposit = COALESCE(?, security_deposit),
          sale_price = COALESCE(?, sale_price),
          cost_price = COALESCE(?, cost_price),
          description = COALESCE(?, description),
          color_id = COALESCE(?, color_id)
      WHERE id = ?
    `);
    stmt.run(
      code ? code.trim().toUpperCase() : null,
      name ? name.trim() : null,
      category_id || null,
      rental_price !== undefined && rental_price !== null ? Number(rental_price) : null,
      security_deposit !== undefined && security_deposit !== null ? Number(security_deposit) : null,
      sale_price !== undefined && sale_price !== null ? Number(sale_price) : null,
      cost_price !== undefined && cost_price !== null ? Number(cost_price) : null,
      description !== undefined ? description : null,
      color_id || null,
      Number(id)
    );
    logger.info(`Updated Suit Model ID: ${id}`);
    return true;
  }

  deleteSuitModel(id) {
    const db = this.dbConn.getDb();
    const activeUnits = db.prepare("SELECT COUNT(*) as count FROM suit_units WHERE suit_model_id = ? AND status IN ('BOOKED', 'IN_USE')").get(Number(id));
    if (activeUnits && activeUnits.count > 0) {
      throw new Error(`لا يمكن حذف الموديل لأن لديه (${activeUnits.count}) قطع محجوزة أو مسلّمة لعملاء حالياً.`);
    }
    return TransactionHelper.runInTransaction(db, (tDb) => {
      tDb.prepare("UPDATE suit_units SET status = 'RETIRED' WHERE suit_model_id = ?").run(Number(id));
      tDb.prepare("UPDATE suit_models SET is_active = 0 WHERE id = ?").run(Number(id));
      logger.info(`Soft-deleted Suit Model ID: ${id}`);
      return true;
    });
  }

  /**
   * تعديل إجمالي كمية القطع لموديل البدلة إما إجمالياً أو لكل مقاس على حدة
   * مع إعطاء الأولوية للقطع غير المحجوزة عند الإنقاص
   */
  adjustSuitModelQuantity({ modelId, targetTotal, sizeAdjustments = null, warehouseId = null, sizeId = null }) {
    const mId = Number(modelId);
    if (!mId) {
      throw new Error('يرجى تحديد موديل البدلة.');
    }

    const db = this.dbConn.getDb();
    const model = db.prepare('SELECT * FROM suit_models WHERE id = ?').get(mId);
    if (!model) throw new Error('موديل البدلة غير موجود.');

    const defWarehouse = warehouseId || db.prepare("SELECT id FROM warehouses WHERE is_default = 1 LIMIT 1").get()?.id || 1;
    const suitUnitCols = db.prepare("PRAGMA table_info(suit_units)").all().map(c => c.name);
    const hasRentalPrice = suitUnitCols.includes('rental_price');
    const hasSalePrice = suitUnitCols.includes('sale_price');
    const hasColorId = suitUnitCols.includes('color_id');

    // 1. إذا تم تمرير تعديلات المقاسات التفصيلية sizeAdjustments
    if (Array.isArray(sizeAdjustments) && sizeAdjustments.length > 0) {
      return TransactionHelper.runInTransaction(db, (tDb) => {
        let totalAdded = 0;
        let totalRemoved = 0;

        for (const adj of sizeAdjustments) {
          const sId = Number(adj.sizeId);
          const targetQty = Number(adj.targetQty);
          const wId = adj.warehouseId ? Number(adj.warehouseId) : defWarehouse;

          if (!sId || isNaN(targetQty) || targetQty < 0) continue;

          // جلب وحدات هذا المقاس الحالية للموديل
          const sizeUnits = tDb.prepare(`
            SELECT id, unit_barcode, status, rental_count, size_id, warehouse_id, color_id
            FROM suit_units
            WHERE suit_model_id = ? AND size_id = ? AND status != 'RETIRED'
            ORDER BY 
              CASE 
                WHEN status = 'AVAILABLE' THEN 1
                WHEN status IN ('IN_CLEANING', 'IN_MAINTENANCE') THEN 2
                WHEN status = 'DAMAGED' THEN 3
                ELSE 4 
              END ASC,
              rental_count ASC,
              id DESC
          `).all(mId, sId);

          const currentCount = sizeUnits.length;
          if (targetQty === currentCount) continue;

          if (targetQty < currentCount) {
            const toRemove = currentCount - targetQty;
            const removable = sizeUnits.filter(u => u.status !== 'BOOKED' && u.status !== 'IN_USE');
            if (removable.length < toRemove) {
              const sizeRow = tDb.prepare("SELECT name FROM sizes WHERE id = ?").get(sId);
              const sizeName = sizeRow ? sizeRow.name : sId;
              const bookedCount = currentCount - removable.length;
              throw new Error(`لا يمكن إنقاص كمية المقاس (${sizeName}) إلى ${targetQty}، لوجود ${bookedCount} قطعة محجوزة أو مسلّمة لعملاء.`);
            }

            const unitsToDelete = removable.slice(0, toRemove);
            for (const u of unitsToDelete) {
              const usedInBooking = tDb.prepare("SELECT COUNT(*) as count FROM booking_items WHERE suit_unit_id = ?").get(u.id);
              const usedInSale = tDb.prepare("SELECT COUNT(*) as count FROM sale_items WHERE suit_unit_id = ?").get(u.id);
              const hasHistory = (usedInBooking && usedInBooking.count > 0) || (usedInSale && usedInSale.count > 0);

              if (hasHistory) {
                tDb.prepare("UPDATE suit_units SET status = 'RETIRED', updated_at = datetime('now', 'localtime') WHERE id = ?").run(u.id);
              } else {
                tDb.prepare("DELETE FROM unit_status_history WHERE suit_unit_id = ?").run(u.id);
                tDb.prepare("DELETE FROM maintenance_records WHERE suit_unit_id = ?").run(u.id);
                tDb.prepare("DELETE FROM tasks WHERE suit_unit_id = ?").run(u.id);
                tDb.prepare("DELETE FROM suit_units WHERE id = ?").run(u.id);
              }
            }
            totalRemoved += toRemove;
          } else {
            // targetQty > currentCount -> إضافة
            const toAdd = targetQty - currentCount;
            const timestamp = Date.now().toString().slice(-6);
            for (let i = 1; i <= toAdd; i++) {
              const barcode = `ST-${model.code || 'MDL'}-S${sId}-${timestamp}-${i}`;
              if (hasRentalPrice && hasSalePrice && hasColorId) {
                tDb.prepare(`
                  INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, rental_price, sale_price, color_id, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
                `).run(mId, sId, wId, barcode, model.cost_price || 0, model.rental_price || 0, model.sale_price || 0, model.color_id || null);
              } else {
                tDb.prepare(`
                  INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, created_at, updated_at)
                  VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
                `).run(mId, sId, wId, barcode, model.cost_price || 0);
              }
            }
            totalAdded += toAdd;
          }
        }

        const remainingTotal = tDb.prepare("SELECT COUNT(*) as count FROM suit_units WHERE suit_model_id = ? AND status != 'RETIRED'").get(mId)?.count || 0;
        return {
          success: true,
          totalAdded,
          totalRemoved,
          newTotal: remainingTotal,
          message: `تم تحديث كميات المقاسات بنجاح (+${totalAdded} / -${totalRemoved}). الإجمالي الحالي: ${remainingTotal} قطعة.`
        };
      });
    }

    // 2. إذا تم تمرير targetTotal الإجمالي العام
    const target = Number(targetTotal);
    if (isNaN(target) || target < 0) {
      throw new Error('يرجى تحديد الكمية المطلوبة بشكل صالح.');
    }

    // جلب جميع القطع الحية للموديل مرتبة بالأولوية (المتاح أولاً ثم الصيانة ثم التالف)
    const units = db.prepare(`
      SELECT id, unit_barcode, status, rental_count, size_id, warehouse_id, color_id
      FROM suit_units
      WHERE suit_model_id = ? AND status != 'RETIRED'
      ORDER BY 
        CASE 
          WHEN status = 'AVAILABLE' THEN 1
          WHEN status IN ('IN_CLEANING', 'IN_MAINTENANCE') THEN 2
          WHEN status = 'DAMAGED' THEN 3
          ELSE 4 
        END ASC,
        rental_count ASC,
        id DESC
    `).all(mId);

    const currentTotal = units.length;
    if (target === currentTotal) {
      return { success: true, count: currentTotal, message: 'الكمية مطابقة بالفعل للكمية الحالية.' };
    }

    if (target < currentTotal) {
      const toRemove = currentTotal - target;
      // استثناء القطع المحجوزة أو المسلّمة لعملاء
      const removableUnits = units.filter(u => u.status !== 'BOOKED' && u.status !== 'IN_USE');
      if (removableUnits.length < toRemove) {
        const bookedCount = currentTotal - removableUnits.length;
        throw new Error(`لا يمكن إنقاص الكمية إلى ${target}، نظراً لوجود ${bookedCount} قطعة محجوزة أو مسلّمة لعملاء حالياً.`);
      }

      const unitsToDelete = removableUnits.slice(0, toRemove);
      return TransactionHelper.runInTransaction(db, (tDb) => {
        for (const u of unitsToDelete) {
          const usedInBooking = tDb.prepare("SELECT COUNT(*) as count FROM booking_items WHERE suit_unit_id = ?").get(u.id);
          const usedInSale = tDb.prepare("SELECT COUNT(*) as count FROM sale_items WHERE suit_unit_id = ?").get(u.id);
          const hasHistory = (usedInBooking && usedInBooking.count > 0) || (usedInSale && usedInSale.count > 0);

          if (hasHistory) {
            tDb.prepare("UPDATE suit_units SET status = 'RETIRED', updated_at = datetime('now', 'localtime') WHERE id = ?").run(u.id);
          } else {
            tDb.prepare("DELETE FROM unit_status_history WHERE suit_unit_id = ?").run(u.id);
            tDb.prepare("DELETE FROM maintenance_records WHERE suit_unit_id = ?").run(u.id);
            tDb.prepare("DELETE FROM tasks WHERE suit_unit_id = ?").run(u.id);
            tDb.prepare("DELETE FROM suit_units WHERE id = ?").run(u.id);
          }
        }
        return {
          success: true,
          previousTotal: currentTotal,
          newTotal: target,
          removedCount: toRemove,
          message: `تم إنقاص كمية الموديل بنجاح بحذف ${toRemove} قطعة مع إعطاء الأولوية للقطع غير المحجوزة.`
        };
      });
    } else {
      // target > currentTotal -> إضافة قطع جديدة
      const toAdd = target - currentTotal;
      const defSize = sizeId || db.prepare("SELECT id FROM sizes WHERE category_type = 'SUIT' AND is_active = 1 LIMIT 1").get()?.id || 1;

      return TransactionHelper.runInTransaction(db, (tDb) => {
        const timestamp = Date.now().toString().slice(-6);
        for (let i = 1; i <= toAdd; i++) {
          const barcode = `ST-${model.code || 'MDL'}-${timestamp}-${i}`;
          if (hasRentalPrice && hasSalePrice && hasColorId) {
            tDb.prepare(`
              INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, rental_price, sale_price, color_id, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
            `).run(mId, defSize, defWarehouse, barcode, model.cost_price || 0, model.rental_price || 0, model.sale_price || 0, model.color_id || null);
          } else {
            tDb.prepare(`
              INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
            `).run(mId, defSize, defWarehouse, barcode, model.cost_price || 0);
          }
        }
        return {
          success: true,
          previousTotal: currentTotal,
          newTotal: target,
          addedCount: toAdd,
          message: `تم زيادة كمية الموديل بإضافة ${toAdd} قطعة جديدة بنجاح.`
        };
      });
    }
  }

  getSuitUnits(filters = {}) {
    let sql = `
      SELECT u.*, COALESCE(m.name, pr.name, 'قطعة') as model_name, m.code as model_code,
             u.product_variant_id, upv.sku as variant_sku, upv.product_id as product_id,
             COALESCE(u.rental_price, m.rental_price, upv.rental_price, pr.rental_price) as rental_price,
             COALESCE(u.sale_price, m.sale_price, upv.sale_price, pr.sale_price) as sale_price,
             COALESCE(u.purchase_cost, m.cost_price, upv.cost_price, pr.cost_price) as purchase_cost,
             COALESCE(m.cost_price, pr.cost_price) as model_cost_price,
             m.security_deposit,
             COALESCE(m.category_id, pr.category_id) as category_id, cat.name as category_name, cat.type as category_type,
             s.name as size_name, s.code as size_code, w.name as warehouse_name,
             col.name as color_name,
             (SELECT b.booking_number FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED') ORDER BY b.id DESC LIMIT 1) as active_booking_number,
             (SELECT COALESCE(b.customer_alias, c.name) FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id JOIN customers c ON b.customer_id = c.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED') ORDER BY b.id DESC LIMIT 1) as active_customer_name,
             (SELECT b.status FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED', 'RETURNED') ORDER BY b.return_due_date DESC LIMIT 1) as active_booking_status,
             (SELECT b.return_due_date FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED', 'RETURNED') ORDER BY b.return_due_date DESC LIMIT 1) as active_return_due_date,
             (SELECT b.pickup_date FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED', 'RETURNED') ORDER BY b.return_due_date DESC LIMIT 1) as active_pickup_date
      FROM suit_units u
      LEFT JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
      LEFT JOIN products pr ON upv.product_id = pr.id
      LEFT JOIN categories cat ON COALESCE(m.category_id, pr.category_id) = cat.id
      LEFT JOIN sizes s ON u.size_id = s.id
      LEFT JOIN warehouses w ON u.warehouse_id = w.id
      LEFT JOIN colors col ON COALESCE(u.color_id, m.color_id, upv.color_id) = col.id
      WHERE 1=1
    `;
    const params = [];

    if (filters.modelId) {
      sql += ' AND u.suit_model_id = ?';
      params.push(filters.modelId);
    }
    if (filters.variantId) {
      sql += ' AND u.product_variant_id = ?';
      params.push(Number(filters.variantId));
    }
    if (filters.productId) {
      sql += ' AND upv.product_id = ?';
      params.push(Number(filters.productId));
    }
    if (filters.status && filters.status !== 'ALL') {
      if (filters.status === 'BOOKED') {
        sql += " AND (u.status IN ('BOOKED', 'IN_USE') OR (SELECT 1 FROM booking_items bi JOIN bookings b ON bi.booking_id = b.id WHERE bi.suit_unit_id = u.id AND b.status NOT IN ('CANCELLED', 'COMPLETED')) IS NOT NULL)";
      } else if (filters.status === 'BOOKED_ONLY') {
        sql += " AND u.status = 'BOOKED'";
      } else {
        sql += ' AND u.status = ?';
        params.push(filters.status);
      }
    } else if (!filters.includeRetired) {
      sql += " AND u.status != 'RETIRED'";
    }
    if (filters.warehouseId) {
      sql += ' AND u.warehouse_id = ?';
      params.push(filters.warehouseId);
    }
    if (filters.categoryType) {
      sql += ' AND UPPER(cat.type) = UPPER(?)';
      params.push(String(filters.categoryType));
    }
    if (filters.categoryId) {
      sql += ' AND COALESCE(m.category_id, pr.category_id) = ?';
      params.push(Number(filters.categoryId));
    }
    if (filters.suitOnly) {
      sql += ' AND u.product_variant_id IS NULL';
    }
    if (filters.search) {
      sql += ' AND (u.unit_barcode LIKE ? OR m.name LIKE ? OR pr.name LIKE ? OR upv.sku LIKE ? OR u.serial_number LIKE ?)';
      const term = `%${filters.search}%`;
      params.push(term, term, term, term, term);
    }

    sql += ' ORDER BY u.id DESC';
    if (filters.limit) {
      sql += ' LIMIT ?';
      params.push(filters.limit);
    }

    return this.dbConn.all(sql, params);
  }

  createSuitUnit({ suit_model_id, size_id, warehouse_id = 1, unit_barcode = null, serial_number = null, purchase_cost = 0, color_id = null, notes = '' }) {
    if (!suit_model_id || !size_id) throw new Error('موديل البدلة والمقاس مطلوبان لإنشاء الوحدة.');

    // Auto generate barcode if not provided: SUIT-<model_id>-<size_id>-<random>
    const barcode = unit_barcode ? unit_barcode.trim() : `ST-${suit_model_id}-${size_id}-${Date.now().toString().slice(-5)}`;
    const db = this.dbConn.getDb();

    return TransactionHelper.runInTransaction(db, (tDb) => {
      // Check duplicate barcode
      const existing = tDb.prepare('SELECT id FROM suit_units WHERE unit_barcode = ?').get(barcode);
      if (existing) {
        throw new Error(`الباركود [${barcode}] مستخدم بالفعل لوحدة أخرى. يجب أن يكون فريداً.`);
      }

      let finalCost = Number(purchase_cost) || 0;
      if (finalCost <= 0) {
        const m = tDb.prepare('SELECT cost_price FROM suit_models WHERE id = ?').get(suit_model_id);
        if (m && m.cost_price > 0) finalCost = m.cost_price;
      }

      if (color_id) {
        tDb.prepare('UPDATE suit_models SET color_id = ? WHERE id = ? AND (color_id IS NULL OR color_id = 0)').run(Number(color_id), Number(suit_model_id));
      }

      const suitUnitCols = tDb.prepare("PRAGMA table_info(suit_units)").all().map(c => c.name);
      const hasUnitColor = suitUnitCols.includes('color_id');

      const stmt = hasUnitColor
        ? tDb.prepare(`
            INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, serial_number, status, rental_count, purchase_cost, color_id, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
          `)
        : tDb.prepare(`
            INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, serial_number, status, rental_count, purchase_cost, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
          `);

      const params = hasUnitColor
        ? [suit_model_id, size_id, warehouse_id, barcode, serial_number, finalCost, color_id ? Number(color_id) : null, notes]
        : [suit_model_id, size_id, warehouse_id, barcode, serial_number, finalCost, notes];

      const res = stmt.run(...params);
      const unitId = res.lastInsertRowid;

      // Log initial status
      tDb.prepare(`
        INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, created_at)
        VALUES (?, NULL, 'AVAILABLE', 'إضافة البدلة للمخزن لأول مرة', datetime('now', 'localtime'))
      `).run(unitId);

      logger.info(`Created Suit Unit ID ${unitId} with barcode [${barcode}]`);
      return { id: unitId, barcode, status: 'AVAILABLE' };
    });
  }

  createSuitUnitsBatch({ suit_model_id, warehouse_id = 1, purchase_cost = 0, color_id = null, color_ids = [], sizeQuantities = [] }) {
    if (!suit_model_id) throw new Error('موديل البدلة مطلوب.');
    if (!sizeQuantities || sizeQuantities.length === 0) {
      throw new Error('يرجى تحديد المقاسات والكميات.');
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      let finalCost = Number(purchase_cost) || 0;
      if (finalCost <= 0) {
        const m = tDb.prepare('SELECT cost_price FROM suit_models WHERE id = ?').get(suit_model_id);
        if (m && m.cost_price > 0) finalCost = m.cost_price;
      }

      const m = tDb.prepare('SELECT code, color_id FROM suit_models WHERE id = ?').get(suit_model_id);
      const modelCode = m ? m.code : 'SUIT';

      const finalColorIds = (Array.isArray(color_ids) && color_ids.length > 0)
        ? color_ids.map(Number).filter(Boolean)
        : (color_id ? [Number(color_id)] : (m?.color_id ? [Number(m.color_id)] : [null]));

      if (finalColorIds.length > 0 && finalColorIds[0]) {
        tDb.prepare('UPDATE suit_models SET color_id = ? WHERE id = ?').run(finalColorIds[0], suit_model_id);
      }

      const suitUnitCols = tDb.prepare("PRAGMA table_info(suit_units)").all().map(c => c.name);
      const hasUnitColor = suitUnitCols.includes('color_id');

      const insertStmt = hasUnitColor
        ? tDb.prepare(`
            INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, rental_price, sale_price, color_id, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, ?, ?, 'إضافة دفعة بالمقاسات', datetime('now', 'localtime'), datetime('now', 'localtime'))
          `)
        : tDb.prepare(`
            INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, status, rental_count, purchase_cost, rental_price, sale_price, notes, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'AVAILABLE', 0, ?, ?, ?, 'إضافة دفعة بالمقاسات', datetime('now', 'localtime'), datetime('now', 'localtime'))
          `);

      const histStmt = tDb.prepare(`
        INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, created_at)
        VALUES (?, NULL, 'AVAILABLE', 'إضافة البدلة للمخزن لأول مرة', datetime('now', 'localtime'))
      `);

      let totalCreated = 0;
      const createdUnits = [];

      for (const curColorId of finalColorIds) {
        for (const item of sizeQuantities) {
          const sizeId = Number(item.size_id);
          const qty = Number(item.quantity) || 0;
          if (!sizeId || qty <= 0) continue;

          const itemCost = (item.purchase_cost !== undefined && item.purchase_cost !== null && Number(item.purchase_cost) > 0)
            ? Number(item.purchase_cost)
            : (item.cost !== undefined && item.cost !== null && Number(item.cost) > 0 ? Number(item.cost) : finalCost);
          const itemRental = (item.rental_price !== undefined && item.rental_price !== null && Number(item.rental_price) > 0)
            ? Number(item.rental_price)
            : null;
          const itemSale = (item.sale_price !== undefined && item.sale_price !== null && Number(item.sale_price) > 0)
            ? Number(item.sale_price)
            : null;

          for (let i = 0; i < qty; i++) {
            const randSuffix = Math.floor(1000 + Math.random() * 9000);
            const barcode = `ST-${modelCode}-${sizeId}${curColorId ? `-${curColorId}` : ''}-${Date.now().toString().slice(-4)}${randSuffix}`;
            const params = hasUnitColor
              ? [suit_model_id, sizeId, warehouse_id, barcode, itemCost, itemRental, itemSale, curColorId || null]
              : [suit_model_id, sizeId, warehouse_id, barcode, itemCost, itemRental, itemSale];
            const res = insertStmt.run(...params);
            const unitId = res.lastInsertRowid;
            histStmt.run(unitId);
            createdUnits.push({ id: unitId, barcode, size_id: sizeId, color_id: curColorId });
            totalCreated++;
          }
        }
      }

      logger.info(`Batch created ${totalCreated} Suit Units for model #${suit_model_id}`);
      return { success: true, count: totalCreated, units: createdUnits };
    });
  }

  // =========================================================================
  // 2b. INDIVIDUAL UNITS FOR QUANTITY PRODUCTS (وحدات فردية للمنتجات)
  // =========================================================================

  /**
   * Find or auto-create the hidden suit_model that represents a quantity product.
   * The model carries product_id so it stays hidden from suit-model lists while
   * its units flow through the standard suit_units machinery (booking, POS, returns).
   */
  ensureProductSuitModel(product) {
    const db = this.dbConn.getDb();
    const existing = db.prepare('SELECT id FROM suit_models WHERE product_id = ? LIMIT 1').get(Number(product.id));
    if (existing) return existing.id;

    const code = `PRD-${product.code || product.id}`;
    const res = db.prepare(`
      INSERT INTO suit_models (category_id, code, name, brand, color_id, sale_price, rental_price, cost_price, security_deposit, description, product_id, is_active, created_at)
      VALUES (?, ?, ?, '', NULL, ?, ?, ?, 0, ?, ?, 1, datetime('now', 'localtime'))
    `).run(
      Number(product.category_id),
      code,
      product.name,
      Number(product.sale_price) || 0,
      Number(product.rental_price) || 0,
      Number(product.cost_price) || 0,
      `وحدات فردية للمنتج ${product.code || product.id}`,
      Number(product.id)
    );
    return res.lastInsertRowid;
  }

  /**
   * Resolve a size_id for unit creation. Uses the variant's own size when present,
   * otherwise falls back to a generic "مقاس موحد" size for the product's category type.
   */
  resolveGenericSizeId(categoryType) {
    const db = this.dbConn.getDb();
    const cType = String(categoryType || 'GENERAL').toUpperCase();
    let size = db.prepare("SELECT id FROM sizes WHERE category_type = ? AND code = 'OS' LIMIT 1").get(cType);
    if (!size) {
      const res = db.prepare("INSERT INTO sizes (category_type, code, name, sort_order, is_active) VALUES (?, 'OS', 'مقاس موحد', 999, 1)").run(cType);
      size = { id: res.lastInsertRowid };
    }
    return size.id;
  }

  /**
   * Convert bulk stock of a product variant into N individually-tracked units.
   * Decrements stock_balances.quantity_on_hand so pieces are not double-counted,
   * then creates suit_units rows (linked via product_variant_id) usable for
   * rental bookings and POS sales exactly like suit units.
   */
  createProductUnits({ variant_id, count, warehouse_id = null, notes = '' }) {
    const qty = Number(count) || 0;
    if (!variant_id) throw new Error('المتغير (variant) مطلوب لتوليد الوحدات.');
    if (qty <= 0) throw new Error('عدد الوحدات يجب أن يكون أكبر من صفر.');

    const db = this.dbConn.getDb();
    const variant = db.prepare(`
      SELECT pv.*, p.id as product_id, p.name as product_name, p.code as product_code,
             p.category_id, p.cost_price as product_cost_price, p.rental_price as product_rental_price,
             p.sale_price as product_sale_price, p.unit_type,
             c.name as category_name, c.type as category_type
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE pv.id = ? AND pv.is_active = 1 AND p.is_active = 1
    `).get(Number(variant_id));
    if (!variant) throw new Error('المتغير المحدد غير موجود أو غير فعال.');

    // Resolve warehouse: prefer requested, else the variant's stocked warehouse with most availability
    let targetWh = warehouse_id ? Number(warehouse_id) : null;
    if (!targetWh) {
      const bal = db.prepare(`
        SELECT warehouse_id FROM stock_balances
        WHERE product_variant_id = ? AND (quantity_on_hand - quantity_reserved) >= ?
        ORDER BY (quantity_on_hand - quantity_reserved) DESC LIMIT 1
      `).get(Number(variant_id), qty);
      if (bal) targetWh = bal.warehouse_id;
    }
    if (!targetWh) {
      const anyWh = db.prepare('SELECT warehouse_id FROM stock_balances WHERE product_variant_id = ? LIMIT 1').get(Number(variant_id));
      targetWh = anyWh ? anyWh.warehouse_id : 1;
    }

    return TransactionHelper.runInTransaction(db, (tDb) => {
      const balance = tDb.prepare('SELECT * FROM stock_balances WHERE warehouse_id = ? AND product_variant_id = ?').get(targetWh, Number(variant_id));
      const onHand = balance ? Number(balance.quantity_on_hand) || 0 : 0;
      const reserved = balance ? Number(balance.quantity_reserved) || 0 : 0;
      const available = onHand - reserved;
      if (available < qty) {
        throw new Error(`الكمية المتاحة في المخزن [${available}] غير كافية لتوليد ${qty} وحدة فردية. أضف رصيداً أولاً أو قلل العدد.`);
      }

      const modelId = this.ensureProductSuitModel({
        id: variant.product_id,
        code: variant.product_code,
        name: variant.product_name,
        category_id: variant.category_id,
        sale_price: variant.product_sale_price,
        rental_price: variant.product_rental_price,
        cost_price: variant.product_cost_price
      });

      const sizeId = variant.size_id ? Number(variant.size_id) : this.resolveGenericSizeId(variant.category_type);
      const colorId = variant.color_id ? Number(variant.color_id) : null;
      const unitCost = Number(variant.cost_price) || Number(variant.product_cost_price) || 0;
      const unitRental = variant.rental_price !== null && variant.rental_price !== undefined ? Number(variant.rental_price) : (Number(variant.product_rental_price) || null);
      const unitSale = variant.sale_price !== null && variant.sale_price !== undefined ? Number(variant.sale_price) : (Number(variant.product_sale_price) || null);
      const skuBase = variant.sku || variant.barcode || `V${variant.id}`;

      // Convert bulk qty -> unit-tracked pieces
      if (balance) {
        tDb.prepare(`
          UPDATE stock_balances SET quantity_on_hand = MAX(0, quantity_on_hand - ?), updated_at = datetime('now', 'localtime')
          WHERE warehouse_id = ? AND product_variant_id = ?
        `).run(qty, targetWh, Number(variant_id));
      }
      tDb.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, notes, created_at)
        VALUES (?, ?, 'UNIT_SPLIT', ?, 'UNIT', ?, datetime('now', 'localtime'))
      `).run(targetWh, Number(variant_id), -qty, `تحويل ${qty} قطعة إلى وحدات فردية — ${variant.product_name}`);

      const histSql = `
        INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, created_at)
        VALUES (?, NULL, 'AVAILABLE', 'تحويل قطعة من الرصيد الكمي إلى وحدة فردية', datetime('now', 'localtime'))
      `;

      const created = [];
      for (let i = 0; i < qty; i++) {
        let barcode = '';
        let tries = 0;
        do {
          barcode = `UNT-${skuBase}-${Date.now().toString().slice(-5)}${Math.floor(Math.random() * 900 + 100)}`;
          tries++;
        } while (tries < 10 && tDb.prepare('SELECT id FROM suit_units WHERE unit_barcode = ?').get(barcode));

        const res = tDb.prepare(`
          INSERT INTO suit_units (suit_model_id, size_id, warehouse_id, unit_barcode, serial_number, status, rental_count, purchase_cost, rental_price, sale_price, color_id, product_variant_id, notes, created_at, updated_at)
          VALUES (?, ?, ?, ?, NULL, 'AVAILABLE', 0, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
        `).run(modelId, sizeId, targetWh, barcode, unitCost, unitRental, unitSale, colorId, Number(variant_id), notes || `وحدة فردية — ${variant.product_name}`);

        const unitId = res.lastInsertRowid;
        tDb.prepare(histSql).run(unitId);
        created.push({ id: unitId, barcode });
      }

      logger.info(`Created ${qty} individual units for variant #${variant_id} (${variant.product_name}) in warehouse #${targetWh}`);
      return { success: true, count: qty, units: created, model_id: modelId, warehouse_id: targetWh };
    });
  }

  updateSuitUnit(id, payload) {
    const { size_id, warehouse_id, unit_barcode, purchase_cost, rental_price, sale_price, notes } = payload;
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      UPDATE suit_units
      SET size_id = COALESCE(?, size_id),
          warehouse_id = COALESCE(?, warehouse_id),
          unit_barcode = COALESCE(?, unit_barcode),
          purchase_cost = COALESCE(?, purchase_cost),
          rental_price = COALESCE(?, rental_price),
          sale_price = COALESCE(?, sale_price),
          notes = COALESCE(?, notes)
      WHERE id = ?
    `);
    stmt.run(
      size_id ? Number(size_id) : null,
      warehouse_id ? Number(warehouse_id) : null,
      unit_barcode ? unit_barcode.trim() : null,
      purchase_cost !== undefined && purchase_cost !== null ? Number(purchase_cost) : null,
      rental_price !== undefined && rental_price !== null ? Number(rental_price) : null,
      sale_price !== undefined && sale_price !== null ? Number(sale_price) : null,
      notes !== undefined ? notes : null,
      Number(id)
    );
    logger.info(`Updated Suit Unit ID: ${id}`);
    return true;
  }

  deleteSuitUnit(id) {
    const targetId = Number(id);
    const db = this.dbConn.getDb();
    const unit = db.prepare("SELECT status FROM suit_units WHERE id = ?").get(targetId);
    if (!unit) throw new Error('قطعة البدلة غير موجودة.');
    if (unit.status === 'BOOKED' || unit.status === 'IN_USE') {
      throw new Error('لا يمكن حذف قطعة مؤجرة أو محجوزة لعميل حالياً.');
    }

    return TransactionHelper.runInTransaction(db, (tDb) => {
      const usedInBooking = tDb.prepare("SELECT COUNT(*) as count FROM booking_items WHERE suit_unit_id = ?").get(targetId);
      const usedInSale = tDb.prepare("SELECT COUNT(*) as count FROM sale_items WHERE suit_unit_id = ?").get(targetId);
      const hasHistory = (usedInBooking && usedInBooking.count > 0) || (usedInSale && usedInSale.count > 0);

      if (hasHistory) {
        tDb.prepare("UPDATE suit_units SET status = 'RETIRED', updated_at = datetime('now', 'localtime') WHERE id = ?").run(targetId);
      } else {
        tDb.prepare("DELETE FROM unit_status_history WHERE suit_unit_id = ?").run(targetId);
        tDb.prepare("DELETE FROM maintenance_records WHERE suit_unit_id = ?").run(targetId);
        tDb.prepare("DELETE FROM tasks WHERE suit_unit_id = ?").run(targetId);
        tDb.prepare("DELETE FROM suit_units WHERE id = ?").run(targetId);
      }
      logger.info(`Deleted Suit Unit ID: ${targetId}`);
      return true;
    });
  }

  updateUnitStatus(unitId, newStatus, reason = '', refType = null, refId = null) {
    const validStatuses = ['AVAILABLE', 'BOOKED', 'IN_USE', 'IN_CLEANING', 'IN_MAINTENANCE', 'DAMAGED', 'RETIRED'];
    if (!validStatuses.includes(newStatus)) {
      throw new Error(`حالة غير صالحة: ${newStatus}`);
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const current = tDb.prepare('SELECT status FROM suit_units WHERE id = ?').get(unitId);
      if (!current) throw new Error(`الوحدة رقم #${unitId} غير موجودة.`);

      if (current.status === newStatus) return true; // No change

      tDb.prepare(`
        UPDATE suit_units
        SET status = ?, updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(newStatus, unitId);

      tDb.prepare(`
        INSERT INTO unit_status_history (suit_unit_id, old_status, new_status, reason, reference_type, reference_id, created_at)
        VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
      `).run(unitId, current.status, newStatus, reason, refType, refId);

      logger.info(`Updated Suit Unit #${unitId} status: ${current.status} -> ${newStatus} (${reason})`);
      return true;
    });
  }

  getUnitHistory(unitId) {
    const db = this.dbConn.getDb();
    const unit = db.prepare(`
      SELECT u.id, u.unit_barcode, u.status, u.rental_count,
             m.name as model_name, m.code as model_code,
             s.name as size_name,
             w.name as warehouse_name
      FROM suit_units u
      JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN sizes s ON u.size_id = s.id
      LEFT JOIN warehouses w ON u.warehouse_id = w.id
      WHERE u.id = ?
    `).get(unitId);

    // Get all rental bookings for this unit with customer details
    const bookings = db.prepare(`
      SELECT 
        b.id as booking_id,
        b.booking_number,
        b.status as booking_status,
        b.created_at as booked_at,
        b.pickup_date,
        b.return_due_date,
        b.actual_return_date,
        b.event_date,
        bi.id as item_id,
        bi.rental_price,
        bi.status as item_status,
        c.id as customer_id,
        COALESCE(b.customer_alias, c.name) as customer_name,
        c.phone as customer_phone
      FROM booking_items bi
      JOIN bookings b ON bi.booking_id = b.id
      JOIN customers c ON b.customer_id = c.id
      WHERE bi.suit_unit_id = ?
      ORDER BY b.id DESC
    `).all(unitId);

    // Get any sales for this unit (if sold)
    const sales = db.prepare(`
      SELECT 
        s.id as sale_id,
        s.sale_number,
        s.created_at as sale_date,
        si.id as item_id,
        si.unit_price,
        si.quantity,
        c.id as customer_id,
        c.name as customer_name,
        c.phone as customer_phone
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN customers c ON s.customer_id = c.id
      WHERE si.suit_unit_id = ?
      ORDER BY s.id DESC
    `).all(unitId);

    const customerIds = new Set();
    bookings.forEach(b => { if (b.customer_id) customerIds.add(b.customer_id); });
    sales.forEach(s => { if (s.customer_id) customerIds.add(s.customer_id); });

    return {
      unit,
      usages: bookings,
      sales,
      totalUsageCount: bookings.length,
      uniqueCustomersCount: customerIds.size
    };
  }

  getProductHistory(productId) {
    const db = this.dbConn.getDb();
    const product = db.prepare(`
      SELECT p.id, p.code, p.name, p.sale_price, p.rental_price,
             c.name as category_name, c.type as category_type
      FROM products p
      LEFT JOIN categories c ON p.category_id = c.id
      WHERE p.id = ?
    `).get(productId);

    // Get all rental bookings for variants of this product
    const bookings = db.prepare(`
      SELECT 
        b.id as booking_id,
        b.booking_number,
        b.status as booking_status,
        b.created_at as booked_at,
        b.pickup_date,
        b.return_due_date,
        b.actual_return_date,
        b.event_date,
        bi.id as item_id,
        bi.rental_price,
        bi.status as item_status,
        bi.item_type,
        c.id as customer_id,
        COALESCE(b.customer_alias, c.name) as customer_name,
        c.phone as customer_phone,
        sz.name as size_name,
        pv.sku,
        pv.barcode
      FROM booking_items bi
      JOIN bookings b ON bi.booking_id = b.id
      JOIN customers c ON b.customer_id = c.id
      JOIN product_variants pv ON bi.product_variant_id = pv.id
      LEFT JOIN sizes sz ON pv.size_id = sz.id
      WHERE pv.product_id = ?
      ORDER BY b.id DESC
    `).all(productId);

    // Get sales for this product
    const sales = db.prepare(`
      SELECT 
        s.id as sale_id,
        s.sale_number,
        s.created_at as sale_date,
        si.id as item_id,
        si.unit_price,
        si.quantity,
        c.id as customer_id,
        c.name as customer_name,
        c.phone as customer_phone,
        sz.name as size_name
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      LEFT JOIN customers c ON s.customer_id = c.id
      JOIN product_variants pv ON si.product_variant_id = pv.id
      LEFT JOIN sizes sz ON pv.size_id = sz.id
      WHERE pv.product_id = ?
      ORDER BY s.id DESC
    `).all(productId);

    const customerIds = new Set();
    bookings.forEach(b => { if (b.customer_id) customerIds.add(b.customer_id); });
    sales.forEach(s => { if (s.customer_id) customerIds.add(s.customer_id); });

    return {
      product,
      usages: bookings,
      sales,
      totalUsageCount: bookings.length,
      uniqueCustomersCount: customerIds.size
    };
  }

  // --- Cleaning & Laundry Lifecycle ---


  // =========================================================================
  // 2. QUANTITY INVENTORY: SHOES & ACCESSORIES (المخزون الكمي للأحذية والإكسسوار)
  // =========================================================================

  getQuantityProducts(filter = null) {
    let sql = `
      SELECT p.*, c.name as category_name, c.type as category_type, c.code as category_code,
             COALESCE(SUM(b.quantity_on_hand), 0) as total_quantity,
             COALESCE(SUM(b.quantity_reserved), 0) as reserved_quantity,
             (COALESCE(SUM(b.quantity_on_hand), 0) - COALESCE(SUM(b.quantity_reserved), 0)) as available_quantity,
             GROUP_CONCAT(DISTINCT s.name) as sizes_summary,
             (SELECT GROUP_CONCAT(s_name || ' (' || total_qty || ')', ' | ')
              FROM (
                SELECT s2.name as s_name, COALESCE(SUM(b2.quantity_on_hand), 0) as total_qty
                FROM product_variants pv2
                JOIN sizes s2 ON pv2.size_id = s2.id
                LEFT JOIN stock_balances b2 ON b2.product_variant_id = pv2.id
                WHERE pv2.product_id = p.id AND pv2.is_active = 1
                GROUP BY s2.id
                ORDER BY s2.sort_order ASC
              )
             ) as sizes_detail,
             (SELECT GROUP_CONCAT(w.name || ': ' || (b3.quantity_on_hand - b3.quantity_reserved), ' | ')
              FROM stock_balances b3
              JOIN warehouses w ON b3.warehouse_id = w.id
              JOIN product_variants pv3 ON b3.product_variant_id = pv3.id
              WHERE pv3.product_id = p.id AND b3.quantity_on_hand > 0
             ) as warehouses_detail,
             MIN(b.warehouse_id) as warehouse_id,
             (SELECT w2.name FROM stock_balances b4 JOIN warehouses w2 ON b4.warehouse_id = w2.id JOIN product_variants pv4 ON b4.product_variant_id = pv4.id WHERE pv4.product_id = p.id LIMIT 1) as warehouse_name,
             MIN(s.name) as size_name,
             MIN(s.code) as size_code,
             MIN(s.id) as size_id,
             GROUP_CONCAT(DISTINCT col.name) as colors_summary,
             MIN(col.name) as color_name,
             MIN(col.id) as color_id
      FROM products p
      JOIN categories c ON p.category_id = c.id
      LEFT JOIN product_variants pv ON pv.product_id = p.id
      LEFT JOIN sizes s ON pv.size_id = s.id
      LEFT JOIN colors col ON pv.color_id = col.id
      LEFT JOIN stock_balances b ON b.product_variant_id = pv.id
      WHERE p.is_active = 1
    `;
    const params = [];
    if (filter) {
      const fVal = (typeof filter === 'object' && filter !== null) ? (filter.categoryType || filter.categoryId || filter.category_id || filter.code) : filter;
      if (fVal) {
        const norm = String(fVal).trim().toUpperCase();
        if (norm === 'ACCESSORIES' || norm === 'ACCESSORY' || norm === 'TIES') {
          sql += " AND (UPPER(c.type) = 'ACCESSORIES' OR UPPER(c.code) = 'ACCESSORIES' OR UPPER(c.code) = 'TIES')";
        } else if (norm === 'SHOES' || norm === 'SHOE') {
          sql += " AND (UPPER(c.type) = 'SHOES' OR UPPER(c.code) = 'SHOES' OR UPPER(c.code) = 'SHOE')";
        } else if (norm === 'SUITS' || norm === 'SUIT') {
          sql += " AND (UPPER(c.type) = 'SUITS' OR UPPER(c.code) = 'SUITS' OR UPPER(c.code) = 'SUIT')";
        } else {
          sql += ' AND (c.type = ? OR c.code = ? OR c.name = ? OR c.id = ?)';
          params.push(String(fVal), String(fVal), String(fVal), Number(fVal) || -1);
        }
      }
      const whId = (typeof filter === 'object' && filter !== null) ? (filter.warehouseId || filter.warehouse_id) : null;
      if (whId) {
        sql += ' AND b.warehouse_id = ?';
        params.push(Number(whId));
      }
      const opType = (typeof filter === 'object' && filter !== null) ? (filter.operationType || filter.operation_type) : null;
      if (opType) {
        sql += " AND UPPER(COALESCE(NULLIF(c.operation_type, ''), NULLIF(p.operation_type, ''), 'RENTAL')) = UPPER(?)";
        params.push(String(opType));
      }
    }
    sql += ' GROUP BY p.id ORDER BY p.id DESC';
    return this.dbConn.all(sql, params);
  }

  createQuantityProduct(payload) {
    let { code, name, category_id, category_type, category_name, size_id, sale_price = 0, rental_price = 0, cost_price = 0, total_quantity = 0, reorder_level = 2, description = '', variants = [], operation_type = null, unit_type = 'PIECE', auto_units = false } = payload;

    const db = this.dbConn.getDb();

    // Resolve category_id if not explicitly provided
    let categoryRecord = null;
    if (!category_id) {
      categoryRecord = db.prepare('SELECT id, operation_type FROM categories WHERE id = ? OR code = ? OR name = ? OR type = ? LIMIT 1')
        .get(category_id || -1, category_type || '', category_name || '', category_type || '');
      if (categoryRecord) {
        category_id = categoryRecord.id;
      } else {
        const first = db.prepare('SELECT id, operation_type FROM categories LIMIT 1').get();
        category_id = first ? first.id : 1;
        categoryRecord = first;
      }
    } else {
      categoryRecord = db.prepare('SELECT id, operation_type FROM categories WHERE id = ? LIMIT 1').get(Number(category_id));
    }

    // Resolve operation_type
    let resolvedOpType = operation_type ? (String(operation_type).toUpperCase() === 'SALE' ? 'SALE' : 'RENTAL') : null;
    if (!resolvedOpType && categoryRecord && categoryRecord.operation_type) {
      resolvedOpType = categoryRecord.operation_type;
    }
    if (!resolvedOpType) resolvedOpType = 'RENTAL';

    const resolvedUnitType = unit_type ? String(unit_type).trim().toUpperCase() : 'PIECE';

    if (!code) {
      const baseCount = (db.prepare('SELECT COUNT(*) as c FROM products').get()?.c || 0);
      let seq = baseCount + 1;
      let candidate;
      do {
        candidate = `PRD-${String(seq).padStart(4, '0')}`;
        seq++;
      } while (db.prepare('SELECT id FROM products WHERE code = ?').get(candidate));
      code = candidate;
    }

    if (!name) throw new Error('اسم الصنف مطلوب.');

    // If variants are provided, derive cost_price, sale_price and rental_price from variants if needed
    if (variants && variants.length > 0) {
      const vWithCost = variants.find(v => Number(v.cost_price) > 0);
      if ((!cost_price || Number(cost_price) <= 0) && vWithCost) {
        cost_price = Number(vWithCost.cost_price);
      }
      const vWithSale = variants.find(v => Number(v.sale_price) > 0);
      if ((!sale_price || Number(sale_price) <= 0) && vWithSale) {
        sale_price = Number(vWithSale.sale_price);
      }
      const vWithRental = variants.find(v => Number(v.rental_price) > 0);
      if ((!rental_price || Number(rental_price) <= 0) && vWithRental) {
        rental_price = Number(vWithRental.rental_price);
      }
    }

    if (!cost_price || Number(cost_price) <= 0) {
      throw new Error('سعر التكلفة إجباري ومطلوب لحساب الأرباح والخسائر.');
    }

    const createdVariantStock = [];
    const createdVariants = [];

    const result = TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Create product
      const pStmt = tDb.prepare(`
        INSERT INTO products (category_id, code, name, description, sale_price, rental_price, cost_price, reorder_level, operation_type, unit_type, is_active, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, datetime('now', 'localtime'))
      `);
      const pRes = pStmt.run(category_id, code.trim().toUpperCase(), name.trim(), description, Number(sale_price) || 0, Number(rental_price) || 0, Number(cost_price) || 0, Number(reorder_level) || 0, resolvedOpType, resolvedUnitType);
      const productId = pRes.lastInsertRowid;

      const targetWarehouse = payload.warehouse_id ? Number(payload.warehouse_id) : 1;

      // 2. Create variants and default balances
      const vStmt = tDb.prepare(`
        INSERT INTO product_variants (product_id, size_id, color_id, sku, barcode, additional_price, cost_price, rental_price, sale_price, is_active)
        VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1)
      `);
      const bStmt = tDb.prepare(`
        INSERT INTO stock_balances (warehouse_id, product_variant_id, quantity_on_hand, quantity_reserved, updated_at)
        VALUES (?, ?, ?, 0, datetime('now', 'localtime'))
      `);

      let effectiveVariants = [];
      if (variants && variants.length > 0) {
        effectiveVariants = variants;
      } else if (size_id) {
        effectiveVariants = [{
          size_id: Number(size_id),
          color_id: payload.color_id || null,
          sku: code,
          barcode: code,
          initial_quantity: total_quantity || 0
        }];
      } else {
        effectiveVariants = [{
          size_id: null,
          color_id: payload.color_id ? Number(payload.color_id) : null,
          sku: code,
          barcode: code,
          initial_quantity: total_quantity || 0
        }];
      }

      for (let idx = 0; idx < effectiveVariants.length; idx++) {
        const v = effectiveVariants[idx];
        const sizePart = v.size_id ? String(v.size_id) : (idx > 0 ? String(idx + 1) : 'U');
        const colorPart = v.color_id ? `-C${v.color_id}` : '';
        const vSuffix = `${sizePart}${colorPart}`;
        const sku = v.sku || `${code}-${vSuffix}`;
        const barcode = v.barcode || sku;
        const vCost = (v.cost_price !== undefined && v.cost_price !== null && Number(v.cost_price) > 0) ? Number(v.cost_price) : null;
        const vRental = (v.rental_price !== undefined && v.rental_price !== null && Number(v.rental_price) > 0) ? Number(v.rental_price) : null;
        const vSale = (v.sale_price !== undefined && v.sale_price !== null && Number(v.sale_price) > 0) ? Number(v.sale_price) : null;
        const vRes = vStmt.run(productId, v.size_id || null, v.color_id || null, sku, barcode, vCost, vRental, vSale);
        const variantId = vRes.lastInsertRowid;
        createdVariants.push({ variant_id: variantId, size_id: v.size_id || null, color_id: v.color_id || null, sku, barcode, warehouse_id: targetWarehouse, initial_quantity: Number(v.initial_quantity) || 0 });

        const initialQty = Number(v.initial_quantity) || 0;
        bStmt.run(targetWarehouse, variantId, initialQty);
        if (initialQty > 0) createdVariantStock.push({ variantId, qty: initialQty, warehouseId: targetWarehouse });

        if (initialQty > 0) {
          tDb.prepare(`
            INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, notes, created_at)
            VALUES (?, ?, 'PURCHASE', ?, 'INITIAL_STOCK', 'رصيد افتتاحي للصنف', datetime('now', 'localtime'))
          `).run(targetWarehouse, variantId, initialQty);
        }
      }

      const totalCreatedQty = effectiveVariants.reduce((sum, v) => sum + (Number(v.initial_quantity) || 0), 0);
      logger.info(`Created Quantity Product: ${name} (${code}) with ${effectiveVariants.length} size variants, total: ${totalCreatedQty}`);
      return { id: productId, code, name, total_quantity: totalCreatedQty, variants: createdVariants };
    });

    // Optional: convert the initial bulk stock into individually-tracked units (like suit pieces)
    // Individual units are a rental-only feature — never auto-generate them for SALE products.
    let unitsCreated = 0;
    if (auto_units && resolvedOpType !== 'SALE' && createdVariantStock.length > 0) {
      for (const vs of createdVariantStock) {
        try {
          const uRes = this.createProductUnits({ variant_id: vs.variantId, count: vs.qty, warehouse_id: vs.warehouseId });
          unitsCreated += (uRes && uRes.count) || 0;
        } catch (uErr) {
          logger.warn(`Auto unit generation failed for variant #${vs.variantId}: ${uErr.message}`);
        }
      }
      if (unitsCreated > 0) {
        logger.info(`Auto-generated ${unitsCreated} individual units for product ${code} (${name})`);
        result.units_created = unitsCreated;
      }
    }

    return result;
  }

  updateQuantityProduct(id, payload) {
    const { code, name, category_id, sale_price, rental_price, cost_price, reorder_level, description, operation_type, unit_type } = payload;
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      UPDATE products
      SET code = COALESCE(?, code),
          name = COALESCE(?, name),
          category_id = COALESCE(?, category_id),
          sale_price = COALESCE(?, sale_price),
          rental_price = COALESCE(?, rental_price),
          cost_price = COALESCE(?, cost_price),
          reorder_level = COALESCE(?, reorder_level),
          description = COALESCE(?, description),
          operation_type = COALESCE(?, operation_type),
          unit_type = COALESCE(?, unit_type)
      WHERE id = ?
    `);
    stmt.run(
      code ? code.trim().toUpperCase() : null,
      name ? name.trim() : null,
      category_id || null,
      sale_price !== undefined && sale_price !== null ? Number(sale_price) : null,
      rental_price !== undefined && rental_price !== null ? Number(rental_price) : null,
      cost_price !== undefined && cost_price !== null ? Number(cost_price) : null,
      reorder_level !== undefined && reorder_level !== null ? Number(reorder_level) : null,
      description !== undefined ? description : null,
      operation_type ? (String(operation_type).toUpperCase() === 'SALE' ? 'SALE' : 'RENTAL') : null,
      unit_type ? String(unit_type).trim().toUpperCase() : null,
      Number(id)
    );
    if (payload.size_id !== undefined) {
      db.prepare(`UPDATE product_variants SET size_id = ? WHERE product_id = ?`).run(
        payload.size_id ? Number(payload.size_id) : null,
        Number(id)
      );
    }
    if (payload.color_id !== undefined) {
      db.prepare(`UPDATE product_variants SET color_id = ? WHERE product_id = ?`).run(
        payload.color_id ? Number(payload.color_id) : null,
        Number(id)
      );
    }
    // أسعار/تكلفة المنتج هي المرجع — امسح القيم القديمة للمتغيرات لتورث القيم المحدّثة تلقائياً
    db.prepare(`UPDATE product_variants SET cost_price = NULL, sale_price = NULL, rental_price = NULL WHERE product_id = ?`).run(Number(id));
    logger.info(`Updated Quantity Product ID: ${id}`);
    return true;
  }

  deleteQuantityProduct(id) {
    const db = this.dbConn.getDb();
    const res = db.prepare(`
      SELECT SUM(sb.quantity_reserved) as reserved
      FROM stock_balances sb
      JOIN product_variants pv ON sb.product_variant_id = pv.id
      WHERE pv.product_id = ?
    `).get(Number(id));
    if (res && res.reserved > 0) {
      throw new Error('لا يمكن حذف هذا الصنف لوجود كميات محجوزة منه في حجوزات نشطة.');
    }
    db.prepare("UPDATE products SET is_active = 0 WHERE id = ?").run(Number(id));
    logger.info(`Soft-deleted Quantity Product ID: ${id}`);
    return true;
  }

  getProductVariants(productId = null) {
    const db = this.dbConn.getDb();
    let sql = `
      SELECT pv.id as variant_id, pv.id, pv.product_id, pv.size_id, pv.color_id, pv.sku, pv.barcode,
             s.name as size_name, s.code as size_code,
             col.name as color_name,
             p.name as product_name, p.code as product_code, p.category_id,
             COALESCE(pv.rental_price, p.rental_price) as rental_price,
             COALESCE(pv.sale_price, p.sale_price) as sale_price,
             COALESCE(pv.cost_price, p.cost_price) as cost_price,
             c.name as category_name, c.type as category_type,
             sb.warehouse_id, w.name as warehouse_name,
             COALESCE(sb.quantity_on_hand, 0) as quantity_on_hand,
             COALESCE(sb.quantity_reserved, 0) as quantity_reserved,
             (COALESCE(sb.quantity_on_hand, 0) - COALESCE(sb.quantity_reserved, 0)) as available_quantity
      FROM product_variants pv
      JOIN products p ON pv.product_id = p.id
      LEFT JOIN categories c ON p.category_id = c.id
      LEFT JOIN sizes s ON pv.size_id = s.id
      LEFT JOIN colors col ON pv.color_id = col.id
      LEFT JOIN stock_balances sb ON sb.product_variant_id = pv.id
      LEFT JOIN warehouses w ON sb.warehouse_id = w.id
      WHERE pv.is_active = 1
    `;
    const params = [];
    if (productId) {
      sql += ' AND pv.product_id = ?';
      params.push(productId);
    }
    sql += ' ORDER BY p.name ASC, s.sort_order ASC, pv.id ASC';
    return db.prepare(sql).all(...params);
  }

  // =========================================================================
  // 3. STOCK ADJUSTMENTS & TRANSFERS WITH ZERO NEGATIVE INVENTORY
  // =========================================================================

  adjustStock(variantId, warehouseId, deltaQty, reason = 'تسوية جرد', notes = '') {
    if (deltaQty === 0) return true;

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      let targetVariantId = variantId;
      const vExists = tDb.prepare('SELECT id FROM product_variants WHERE id = ?').get(variantId);
      if (!vExists) {
        const pv = tDb.prepare('SELECT id FROM product_variants WHERE product_id = ? ORDER BY id ASC LIMIT 1').get(variantId);
        if (pv) targetVariantId = pv.id;
      }

      // 1. Get or create stock balance row
      let balance = tDb.prepare('SELECT * FROM stock_balances WHERE warehouse_id = ? AND product_variant_id = ?').get(warehouseId, targetVariantId);

      if (!balance) {
        tDb.prepare('INSERT INTO stock_balances (warehouse_id, product_variant_id, quantity_on_hand, quantity_reserved, updated_at) VALUES (?, ?, 0, 0, datetime(\'now\', \'localtime\'))').run(warehouseId, targetVariantId);
        balance = { quantity_on_hand: 0, quantity_reserved: 0 };
      }

      const newOnHand = balance.quantity_on_hand + deltaQty;
      const newAvailable = newOnHand - balance.quantity_reserved;

      // RULE: No negative available stock!
      if (newOnHand < 0 || newAvailable < 0) {
        throw new Error(`خطأ في تسوية المخزون: لا يمكن صرف كمية [${Math.abs(deltaQty)}] لأن الرصيد الحالي [${balance.quantity_on_hand}] غير كافٍ. ممنوع الرصيد بالسالب.`);
      }

      // 2. Update stock balance
      tDb.prepare(`
        UPDATE stock_balances
        SET quantity_on_hand = ?, updated_at = datetime('now', 'localtime')
        WHERE warehouse_id = ? AND product_variant_id = ?
      `).run(newOnHand, warehouseId, targetVariantId);

      // 3. Write immutable stock movement ledger entry
      const movType = deltaQty > 0 ? 'ADJUSTMENT' : 'ADJUSTMENT_OUT';
      tDb.prepare(`
        INSERT INTO stock_movements (warehouse_id, product_variant_id, movement_type, quantity, reference_type, notes, created_at)
        VALUES (?, ?, ?, ?, 'ADJUSTMENT', ?, datetime('now', 'localtime'))
      `).run(warehouseId, targetVariantId, movType, deltaQty, `${reason} - ${notes}`);

      logger.info(`Stock adjusted for variant #${targetVariantId} in wh #${warehouseId}: delta=${deltaQty}, newBalance=${newOnHand}`);
      return { variantId: targetVariantId, warehouseId, newOnHand, newAvailable };
    });
  }

  transferStock(variantId, fromWarehouseId, toWarehouseId, quantity, notes = '') {
    if (fromWarehouseId === toWarehouseId) {
      throw new Error('لا يمكن التحويل لنفس المخزن.');
    }
    if (quantity <= 0) {
      throw new Error('كمية التحويل يجب أن تكون أكبر من الصفر.');
    }

    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      // 1. Deduct from source warehouse (with negative check)
      this.adjustStock(variantId, fromWarehouseId, -quantity, 'تحويل مخزني صادر', `تحويل إلى مخزن #${toWarehouseId} - ${notes}`);

      // 2. Add to destination warehouse
      this.adjustStock(variantId, toWarehouseId, quantity, 'تحويل مخزني وارد', `استلام من مخزن #${fromWarehouseId} - ${notes}`);

      logger.info(`Transferred ${quantity} units of variant #${variantId} from wh #${fromWarehouseId} to #${toWarehouseId}`);
      return true;
    });
  }

  getStockLedger(filters = {}) {
    let sql = `
      SELECT sm.*, w.name as warehouse_name, pv.sku, p.name as product_name
      FROM stock_movements sm
      JOIN warehouses w ON sm.warehouse_id = w.id
      JOIN product_variants pv ON sm.product_variant_id = pv.id
      JOIN products p ON pv.product_id = p.id
      WHERE 1=1
    `;
    const params = [];
    if (filters.variantId) {
      sql += ' AND sm.product_variant_id = ?';
      params.push(filters.variantId);
    }
    if (filters.warehouseId) {
      sql += ' AND sm.warehouse_id = ?';
      params.push(filters.warehouseId);
    }
    sql += ' ORDER BY sm.id DESC LIMIT ?';
    params.push(filters.limit || 50);

    return this.dbConn.all(sql, params);
  }
}

const inventoryEngineService = new InventoryEngineService();
module.exports = { inventoryEngineService, InventoryEngineService };

