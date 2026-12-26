const { dbConnection } = require('../database/connection');
const { TransactionHelper } = require('../database/transaction-helper');
const { logger } = require('../logging/logger');
const { toLocalDate, toLocalDateTime } = require('../utils/local-time');

class TasksNotificationsService {
  constructor(dbConn = dbConnection) {
    this.dbConn = dbConn;
  }

  // =========================================================================
  // 1. TASK MANAGEMENT (إدارة ومتابعة المهام التشغيلية)
  // =========================================================================

  /**
   * جلب المهام مع الفلترة حسب التاريخ والأولوية
   */
  getTasks({ filter = 'ALL', limit = 50, offset = 0 } = {}) {
    let sql = `
      SELECT t.*,
             b.booking_number,
             c.id as customer_id,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone,
             u.unit_barcode,
             COALESCE(m.name, up.name, 'قطعة') as suit_name,
             (SELECT MAX(created_at) FROM notification_logs nl 
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT') as last_sent_at,
             (SELECT COUNT(*) FROM notification_logs nl 
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT' AND date(nl.created_at) = date('now', 'localtime')) as sent_today_count
      FROM tasks t
      LEFT JOIN bookings b ON t.booking_id = b.id
      LEFT JOIN customers c ON b.customer_id = c.id
      LEFT JOIN suit_units u ON t.suit_unit_id = u.id
      LEFT JOIN suit_models m ON u.suit_model_id = m.id
      LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
      LEFT JOIN products up ON upv.product_id = up.id
      WHERE 1=1
    `;
    const params = [];

    const todayStr = toLocalDate();

    if (filter === 'TODAY') {
      sql += " AND date(t.due_date) = date(?) AND t.status != 'COMPLETED'";
      params.push(todayStr);
    } else if (filter === 'UPCOMING') {
      sql += " AND date(t.due_date) > date(?) AND t.status != 'COMPLETED'";
      params.push(todayStr);
    } else if (filter === 'OVERDUE') {
      sql += " AND date(t.due_date) < date(?) AND t.status != 'COMPLETED'";
      params.push(todayStr);
    } else if (filter === 'COMPLETED') {
      sql += " AND t.status = 'COMPLETED'";
    } else if (filter === 'PENDING') {
      sql += " AND t.status IN ('PENDING', 'IN_PROGRESS')";
    }

    sql += `
      ORDER BY
        CASE t.priority
          WHEN 'URGENT' THEN 1
          WHEN 'HIGH' THEN 2
          WHEN 'NORMAL' THEN 3
          WHEN 'LOW' THEN 4
          ELSE 5
        END ASC,
        t.due_date ASC,
        t.id DESC
      LIMIT ? OFFSET ?
    `;
    params.push(limit, offset);

    return this.dbConn.all(sql, params);
  }

  /**
   * إنشاء مهمة يدوية جديدة
   */
  createTask({
    title,
    description = '',
    task_type = 'SUIT_PREPARATION',
    priority = 'NORMAL',
    due_date,
    booking_id = null,
    suit_unit_id = null
  }) {
    if (!title || !title.trim()) throw new Error('عنوان المهمة مطلوب.');
    if (!due_date) throw new Error('تاريخ استحقاق المهمة مطلوب.');

    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO tasks (title, description, task_type, priority, due_date, booking_id, suit_unit_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'PENDING', datetime('now', 'localtime'))
    `);
    const res = stmt.run(title.trim(), description.trim(), task_type, priority, due_date, booking_id || null, suit_unit_id || null);

    logger.info(`Created Task #${res.lastInsertRowid}: ${title} (Due: ${due_date})`);
    return {
      id: res.lastInsertRowid,
      title: title.trim(),
      task_type,
      priority,
      due_date,
      status: 'PENDING'
    };
  }

  /**
   * تعليم المهمة كمكتملة
   */
  completeTask(taskId) {
    if (!taskId) throw new Error('معرف المهمة مطلوب.');
    const db = this.dbConn.getDb();
    const res = db.prepare(`
      UPDATE tasks
      SET status = 'COMPLETED',
          completed_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(taskId);

    if (res.changes === 0) throw new Error('المهمة غير موجودة.');
    logger.info(`Task #${taskId} marked as COMPLETED.`);
    return { success: true, taskId, status: 'COMPLETED' };
  }

  /**
   * التوليد التلقائي لمهام الحجوزات التشغيلية
   */
  generateTasksFromBookings() {
    const db = this.dbConn.getDb();
    return TransactionHelper.runInTransaction(db, (tDb) => {
      let createdCount = 0;
      const todayStr = toLocalDate();

      // 1. Fetch active bookings (CONFIRMED, PREPARED, DELIVERED)
      const activeBookings = tDb.prepare(`
        SELECT b.*, COALESCE(b.customer_alias, c.name) as customer_name, c.phone as customer_phone
        FROM bookings b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.status IN ('CONFIRMED', 'FITTING_SCHEDULED', 'PREPARED', 'DELIVERED')
      `).all();

      const existingTasksStmt = tDb.prepare('SELECT id FROM tasks WHERE booking_id = ? AND task_type = ?');
      const insertTaskStmt = tDb.prepare(`
        INSERT INTO tasks (title, description, task_type, priority, due_date, booking_id, status, created_at)
        VALUES (?, ?, ?, ?, ?, ?, 'PENDING', datetime('now', 'localtime'))
      `);

      for (const b of activeBookings) {
        // No fitting tasks - removed

        // B. Suit Preparation Task (Before Pickup)
        if (['CONFIRMED', 'FITTING_SCHEDULED'].includes(b.status)) {
          const hasPrep = existingTasksStmt.get(b.id, 'SUIT_PREPARATION');
          if (!hasPrep) {
            insertTaskStmt.run(
              `كي وتجهيز البدلة للاستلام - حجز #${b.booking_number}`,
              `تجهيز وكي وإعداد الإكسسوارات للعميل ${b.customer_name} قبل موعد الاستلام في ${b.pickup_date}`,
              'SUIT_PREPARATION',
              'HIGH',
              b.pickup_date,
              b.id
            );
            createdCount++;
          }
        }

        // C. Overdue Followup Task (if past return date)
        if (['DELIVERED', 'CONFIRMED', 'PREPARED'].includes(b.status) && b.return_due_date < todayStr) {
          const hasLate = existingTasksStmt.get(b.id, 'RETURN_FOLLOWUP');
          if (!hasLate) {
            insertTaskStmt.run(
              `⚠️ متابعة متأخرات إرجاع - حجز #${b.booking_number}`,
              `العميل ${b.customer_name} تجاوز تاريخ الإرجاع المستحق (${b.return_due_date}). يرجى التواصل فوراً بالواتساب أو الهاتف.`,
              'RETURN_FOLLOWUP',
              'URGENT',
              todayStr,
              b.id
            );
            createdCount++;
          }
        }

        // D. Return Reminder Task (Due today or tomorrow)
        const tomorrowDate = new Date();
        tomorrowDate.setDate(tomorrowDate.getDate() + 1);
        const tomorrowStr = toLocalDate(tomorrowDate);

        if (['DELIVERED', 'CONFIRMED', 'PREPARED'].includes(b.status) && (b.return_due_date === todayStr || b.return_due_date === tomorrowStr)) {
          const hasReminder = existingTasksStmt.get(b.id, 'RETURN_REMINDER');
          if (!hasReminder) {
            const isToday = b.return_due_date === todayStr;
            insertTaskStmt.run(
              `📦 تذكير واستلام إرجاع البدلة ${isToday ? '(اليوم)' : '(غداً)'} - حجز #${b.booking_number}`,
              `العميل: ${b.customer_name} • هاتف: ${b.customer_phone} • موعد الإرجاع: ${b.return_due_date}`,
              'RETURN_REMINDER',
              'HIGH',
              b.return_due_date,
              b.id
            );
            createdCount++;
          }
        }
      }

      logger.info(`Generated ${createdCount} automated operational tasks from bookings.`);
      return { success: true, createdCount };
    });
  }

  /**
   * جلب المنتجات والبدل المستحقة للإرجاع والمتأخرة
   */
  getReturnsDue() {
    const todayStr = toLocalDate();
    const sql = `
      SELECT b.id as booking_id,
             b.booking_number,
             b.status,
             b.pickup_date,
             b.return_due_date,
             b.deposit_paid,
             b.total_deposit_amount,
             b.final_amount,
             c.id as customer_id,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone,
             (SELECT GROUP_CONCAT(COALESCE(m.name, up.name, 'بدلة') || ' (' || COALESCE(s.name, '-') || ') [' || COALESCE(u.unit_barcode, '-') || ']')
              FROM booking_items bi
              LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
              LEFT JOIN suit_models m ON u.suit_model_id = m.id
              LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
              LEFT JOIN products up ON upv.product_id = up.id
              LEFT JOIN sizes s ON u.size_id = s.id
              WHERE bi.booking_id = b.id) as items_summary,
             CAST(ROUND(julianday(date(?)) - julianday(date(b.return_due_date))) AS INTEGER) as days_overdue,
             (SELECT MAX(created_at) FROM notification_logs nl 
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT') as last_sent_at,
             (SELECT COUNT(*) FROM notification_logs nl 
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT' AND date(nl.created_at) = date(?)) as sent_today_count
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE b.status IN ('DELIVERED', 'CONFIRMED', 'PREPARED')
      ORDER BY
        CASE
          WHEN date(b.return_due_date) < date(?) THEN 1
          WHEN date(b.return_due_date) = date(?) THEN 2
          ELSE 3
        END ASC,
        b.return_due_date ASC,
        b.id DESC
    `;
    const rows = this.dbConn.all(sql, [todayStr, todayStr, todayStr, todayStr]);
    return rows.map(r => ({
      ...r,
      is_overdue: r.days_overdue > 0,
      is_today: r.days_overdue === 0,
      is_upcoming: r.days_overdue < 0
    }));
  }

  getPickupsDueToday() {
    const todayStr = toLocalDate();
    const sql = `
      SELECT b.id as booking_id,
             b.booking_number,
             b.status,
             b.pickup_date,
             b.return_due_date,
             b.deposit_paid,
             b.final_amount,
             c.id as customer_id,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone,
             (SELECT GROUP_CONCAT(COALESCE(m.name, up.name, 'بدلة') || ' (' || COALESCE(s.name, '-') || ')')
              FROM booking_items bi
              LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
              LEFT JOIN suit_models m ON u.suit_model_id = m.id
              LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
              LEFT JOIN products up ON upv.product_id = up.id
              LEFT JOIN sizes s ON u.size_id = s.id
              WHERE bi.booking_id = b.id) as items_summary,
             (SELECT COUNT(*) FROM notification_logs nl 
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT' AND date(nl.created_at) = date(?)) as sent_today_count
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE b.status = 'CONFIRMED'
        AND date(b.pickup_date) = date(?)
      ORDER BY b.id DESC
    `;
    return this.dbConn.all(sql, [todayStr, todayStr]);
  }

  /**
   * حجوزات تأخر تجهيزها: موعد الاستلام مرّ والبدلة لم تُجهّز/تُسلّم بعد
   */
  getPreparationDelayed() {
    const todayStr = toLocalDate();
    const sql = `
      SELECT b.id as booking_id,
             b.booking_number,
             b.status,
             b.pickup_date,
             b.return_due_date,
             b.deposit_paid,
             b.final_amount,
             c.id as customer_id,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone,
             (SELECT GROUP_CONCAT(COALESCE(m.name, up.name, 'بدلة') || ' (' || COALESCE(s.name, '-') || ')')
              FROM booking_items bi
              LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
              LEFT JOIN suit_models m ON u.suit_model_id = m.id
              LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
              LEFT JOIN products up ON upv.product_id = up.id
              LEFT JOIN sizes s ON u.size_id = s.id
              WHERE bi.booking_id = b.id) as items_summary,
             CAST(ROUND(julianday(date(?)) - julianday(date(b.pickup_date))) AS INTEGER) as days_late,
             (SELECT COUNT(*) FROM notification_logs nl
              WHERE (nl.customer_id = c.id OR (c.phone IS NOT NULL AND nl.phone LIKE '%' || SUBSTR(REPLACE(REPLACE(c.phone, '+', ''), ' ', ''), -9)))
              AND nl.sent_status = 'SENT' AND date(nl.created_at) = date(?)) as sent_today_count
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      WHERE b.status IN ('PENDING', 'CONFIRMED')
        AND date(b.pickup_date) < date(?)
      ORDER BY b.pickup_date ASC, b.id DESC
    `;
    return this.dbConn.all(sql, [todayStr, todayStr, todayStr]);
  }

  // =========================================================================
  // 2. IN-APP ALERTS & NOTIFICATIONS (نظام التنبيهات الذكي)
  // =========================================================================

  getAlerts() {
    const todayStr = toLocalDate();

    // 1. Overdue Bookings Count
    const overdueCount = this.dbConn.get(`
      SELECT COUNT(*) as count
      FROM bookings
      WHERE status = 'DELIVERED' AND date(return_due_date) < date(?)
    `, [todayStr]).count;

    // 2. Today's Pickups
    const todayPickupsCount = this.dbConn.get(`
      SELECT COUNT(*) as count
      FROM bookings
      WHERE date(pickup_date) = date(?) AND status IN ('CONFIRMED', 'PREPARED')
    `, [todayStr]).count;

    // 3. Today's Returns Due
    const todayReturnsCount = this.dbConn.get(`
      SELECT COUNT(*) as count
      FROM bookings
      WHERE date(return_due_date) = date(?) AND status = 'DELIVERED'
    `, [todayStr]).count;

    // 4. Today's Fittings (Not used)
    const todayFittingsCount = 0;



    // 5. Unread in-app notifications
    const unreadCount = this.dbConn.get(`
      SELECT COUNT(*) as count FROM notifications WHERE is_read = 0
    `).count;

    const alertsList = [];
    if (overdueCount > 0) {
      alertsList.push({
        type: 'OVERDUE',
        level: 'DANGER',
        title: 'بدل متأخرة عن الإرجاع',
        message: `يوجد ${overdueCount} بدلة تجاوزت موعد الإرجاع وتحتسب غرامات تأخير يومية.`,
        action: 'bookings'
      });
    }
    if (todayPickupsCount > 0) {
      alertsList.push({
        type: 'PICKUP',
        level: 'WARNING',
        title: 'تسليمات اليوم',
        message: `يوجد ${todayPickupsCount} عملاء بانتظار استلام بدلهم اليوم.`,
        action: 'bookings'
      });
    }
    if (todayReturnsCount > 0) {
      alertsList.push({
        type: 'RETURN',
        level: 'INFO',
        title: 'استلامات متوقعة اليوم',
        message: `من المتوقع إرجاع ${todayReturnsCount} بدلة اليوم لفحصها ورد التأمين.`,
        action: 'bookings'
      });
    }
    if (todayFittingsCount > 0) {
      alertsList.push({
        type: 'FITTING',
        level: 'INFO',
        title: 'مواعيد بروفات اليوم',
        message: `يوجد ${todayFittingsCount} بروفات وتعديلات خياط مجدولة لليوم.`,
        action: 'tasks'
      });
    }

    const returnsDue = this.getReturnsDue();

    return {
      overdueCount,
      todayPickupsCount,
      todayReturnsCount,
      todayFittingsCount,
      unreadNotificationsCount: unreadCount,
      alertsList,
      returnsDue
    };
  }


  /**
   * مزامنة وتوليد التنبيهات التشغيلية التلقائية في جدول الإشعارات (متأخرات، تسليمات اليوم، الحجوزات الحديثة)
   */
  syncOperationalNotifications() {
    try {
      const db = this.dbConn.getDb();

      // التأكد من وجود جدول لتسجيل الإشعارات المحذوفة نهائياً لمنع إعادة توليدها
      db.exec(`
        CREATE TABLE IF NOT EXISTS dismissed_notifications (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          reference_type TEXT,
          reference_id TEXT,
          created_at DATETIME DEFAULT (datetime('now', 'localtime'))
        );
        CREATE INDEX IF NOT EXISTS idx_dismissed_ref ON dismissed_notifications(reference_type, reference_id);
      `);

      const todayStr = toLocalDate();

      // 1. مزامنة البدل المتأخرة عن الإرجاع
      const overdueBookings = this.dbConn.all(`
        SELECT b.id, b.booking_number, b.return_due_date, COALESCE(b.customer_alias, c.name) as customer_name
        FROM bookings b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.status = 'DELIVERED' AND date(b.return_due_date) < date(?)
        ORDER BY b.return_due_date ASC LIMIT 5
      `, [todayStr]);

      for (const ob of overdueBookings) {
        // التحقق إن كان المستخدم قد حذف هذا الإشعار مسبقاً
        const isDismissed = db.prepare(`SELECT 1 FROM dismissed_notifications WHERE reference_type = 'OVERDUE' AND reference_id = ?`).get(String(ob.id));
        if (isDismissed) continue;

        const exists = db.prepare(`
          SELECT id FROM notifications 
          WHERE reference_type = 'OVERDUE' AND reference_id = ? AND date(created_at) = date(?)
        `).get(ob.id, todayStr);

        if (!exists) {
          db.prepare(`
            INSERT INTO notifications (title, message, alert_level, is_read, reference_type, reference_id, created_at)
            VALUES (?, ?, 'DANGER', 0, 'OVERDUE', ?, datetime('now', 'localtime'))
          `).run(
            `🚨 بدلة متأخرة عن الإرجاع: عقد #${ob.booking_number}`,
            `العميل ${ob.customer_name} تجاوز موعد إرجاع البدلة المقرر بتاريخ ${ob.return_due_date}.`,
            ob.id
          );
        }
      }

      // 2. مزامنة تسليمات اليوم المستحقة
      const todayPickups = this.getPickupsDueToday();
      for (const tp of (todayPickups || []).slice(0, 5)) {
        // التحقق إن كان المستخدم قد حذف هذا الإشعار مسبقاً
        const isDismissed = db.prepare(`SELECT 1 FROM dismissed_notifications WHERE reference_type = 'PICKUP' AND reference_id = ?`).get(String(tp.booking_id));
        if (isDismissed) continue;

        const exists = db.prepare(`
          SELECT id FROM notifications 
          WHERE reference_type = 'PICKUP' AND reference_id = ? AND date(created_at) = date(?)
        `).get(tp.booking_id, todayStr);

        if (!exists) {
          db.prepare(`
            INSERT INTO notifications (title, message, alert_level, is_read, reference_type, reference_id, created_at)
            VALUES (?, ?, 'WARNING', 0, 'PICKUP', ?, datetime('now', 'localtime'))
          `).run(
            `📦 موعد تسليم بدلة اليوم: عقد #${tp.booking_number}`,
            `موعد تسليم بدلة للعميل ${tp.customer_name} اليوم (${tp.items_summary || 'بدلة فاخرة'}).`,
            tp.booking_id
          );
        }
      }
    } catch (e) {
      logger.warn('Failed to sync operational notifications: ' + e.message);
    }
  }

  getNotifications({ unreadOnly = false, limit = 50 } = {}) {
    this.syncOperationalNotifications();
    let sql = 'SELECT * FROM notifications WHERE 1=1';
    if (unreadOnly) sql += ' AND is_read = 0';
    sql += ' ORDER BY id DESC LIMIT ?';
    return this.dbConn.all(sql, [limit]);
  }

  createNotification({ title, message = '', alert_level = 'INFO', reference_type = null, reference_id = null }) {
    if (!title || !title.trim()) throw new Error('عنوان الإشعار مطلوب.');
    const db = this.dbConn.getDb();
    const stmt = db.prepare(`
      INSERT INTO notifications (title, message, alert_level, is_read, reference_type, reference_id, created_at)
      VALUES (?, ?, ?, 0, ?, ?, datetime('now', 'localtime'))
    `);
    const res = stmt.run(title.trim(), message || '', alert_level, reference_type, reference_id);
    return {
      id: res.lastInsertRowid,
      title: title.trim(),
      message,
      alert_level,
      is_read: 0,
      reference_type,
      reference_id,
      created_at: toLocalDateTime()
    };
  }

  deleteNotification(notificationId) {
    if (!notificationId) throw new Error('معرف الإشعار مطلوب للحذف.');
    const db = this.dbConn.getDb();
    const notif = db.prepare('SELECT reference_type, reference_id FROM notifications WHERE id = ?').get(notificationId);
    if (notif && notif.reference_type && notif.reference_id) {
      try {
        db.prepare('INSERT INTO dismissed_notifications (reference_type, reference_id) VALUES (?, ?)').run(String(notif.reference_type), String(notif.reference_id));
      } catch (_) {}
    }
    db.prepare('DELETE FROM notifications WHERE id = ?').run(notificationId);
    return { success: true, notificationId };
  }

  clearAllNotifications() {
    const db = this.dbConn.getDb();
    try {
      db.prepare(`
        INSERT INTO dismissed_notifications (reference_type, reference_id)
        SELECT reference_type, reference_id FROM notifications
        WHERE reference_type IS NOT NULL AND reference_id IS NOT NULL
      `).run();
    } catch (_) {}
    db.prepare('DELETE FROM notifications').run();
    return { success: true };
  }

  markNotificationRead(notificationId) {
    const db = this.dbConn.getDb();
    if (notificationId === 'ALL') {
      db.prepare('UPDATE notifications SET is_read = 1').run();
      return { success: true, markedAll: true };
    }
    db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(notificationId);
    return { success: true, notificationId };
  }

  // =========================================================================
  // 3. WHATSAPP TEMPLATES & CLICK-TO-CHAT ENGINE (محرك رسائل الواتساب)
  // =========================================================================

  /**
   * بناء كل متغيرات القوالب من بيانات الحجز/البيع/العميل في قاعدة البيانات.
   * يضمن أن أي placeholder مثل {return_date} أو {items} يُستبدل دائماً بقيمة حقيقية.
   */
  buildWhatsAppParams({ booking_id = null, sale_id = null, customer_id = null } = {}) {
    const params = {};
    const todayStr = toLocalDate();
    try {
      if (booking_id) {
        const b = this.dbConn.get(`
          SELECT b.id, b.booking_number, b.customer_id, b.pickup_date, b.return_due_date,
                 b.final_amount, b.paid_amount, b.total_rental_amount, b.discount_amount,
                 b.total_deposit_amount, b.deposit_paid,
                 COALESCE(b.customer_alias, c.name) as customer_name, c.phone as customer_phone
          FROM bookings b
          LEFT JOIN customers c ON c.id = b.customer_id
          WHERE b.id = ?
        `, [booking_id]);

        if (b) {
          const finalAmount = Number(b.final_amount) || 0;
          const paidAmount = Number(b.paid_amount) || 0;
          const returnDue = b.return_due_date || '';
          let daysLate = 0;
          if (returnDue) {
            const diff = Math.round((new Date(todayStr + 'T00:00:00') - new Date(String(returnDue).slice(0, 10) + 'T00:00:00')) / 86400000);
            daysLate = Math.max(0, diff);
          }

          Object.assign(params, {
            customer_id: b.customer_id || customer_id || null,
            customer_name: b.customer_name || '',
            customer_phone: b.customer_phone || '',
            booking_number: b.booking_number || '',
            pickup_date: b.pickup_date || '',
            return_due_date: returnDue,
            return_date: returnDue,
            event_date: returnDue || todayStr,
            date: returnDue || todayStr,
            days_late: daysLate,
            daysLate,
            final_amount: finalAmount,
            paid_amount: paidAmount,
            remaining: Math.max(0, finalAmount - paidAmount),
            deposit: Number(b.total_deposit_amount) || 0,
            deposit_paid: Number(b.deposit_paid) || 0,
            amount: finalAmount
          });

          // الأصناف المؤجرة + أصناف البيع المرحّلة داخل الحجز — كل صنف في سطر
          const bItems = this.dbConn.all(`
            SELECT bi.item_type, bi.is_sale, bi.quantity,
                   COALESCE(m.name, up.name, p.name, bi.item_type, 'صنف') as model_name,
                   COALESCE(s.name, ps.name, ups.name, '') as size_name,
                   COALESCE(col.name, pcol.name, '') as color_name
            FROM booking_items bi
            LEFT JOIN suit_units u ON bi.suit_unit_id = u.id
            LEFT JOIN suit_models m ON u.suit_model_id = m.id
            LEFT JOIN sizes s ON u.size_id = s.id
            LEFT JOIN colors col ON COALESCE(u.color_id, m.color_id) = col.id
            LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
            LEFT JOIN products up ON upv.product_id = up.id
            LEFT JOIN sizes ups ON upv.size_id = ups.id
            LEFT JOIN product_variants pv ON bi.product_variant_id = pv.id
            LEFT JOIN products p ON pv.product_id = p.id
            LEFT JOIN sizes ps ON pv.size_id = ps.id
            LEFT JOIN colors pcol ON pv.color_id = pcol.id
            WHERE bi.booking_id = ?
          `, [booking_id]);

          const itemLabel = (it) => {
            const name = String(it.model_name || 'صنف').trim();
            let size = String(it.size_name || '').trim();
            const color = String(it.color_name || '').trim();
            const parts = [name];
            if (size && size !== '—' && size !== '-') {
              if (!size.startsWith('مقاس')) size = `مقاس ${size}`;
              parts.push(size);
            }
            if (color && color !== '—' && color !== '-') parts.push(color);
            return parts.join(' - ');
          };

          const rentalLines = (bItems || []).filter(it => !Number(it.is_sale)).map(it => `• إيجار: ${itemLabel(it)}`);
          const stagedSaleLines = (bItems || []).filter(it => Number(it.is_sale)).map(it => {
            const qty = Number(it.quantity) || 1;
            return `• بيع: ${itemLabel(it)}${qty > 1 ? ` (×${qty})` : ''}`;
          });

          // الفاتورة المدمجة مع الحجز (بيع مستقل مرتبط)
          const saleRow = this.dbConn.get(`SELECT * FROM sales WHERE booking_id = ? LIMIT 1`, [booking_id]);
          let linkedSaleLines = [];
          let saleSubtotal = 0, saleDiscount = 0, saleTotalAmt = 0, salePaidAmt = 0;
          if (saleRow) {
            params.sale_number = saleRow.sale_number || '';
            params.invoice_number = saleRow.sale_number || '';
            saleSubtotal = Number(saleRow.subtotal) || 0;
            saleDiscount = Number(saleRow.discount) || 0;
            saleTotalAmt = Number(saleRow.total_amount) || 0;
            salePaidAmt = Number(saleRow.paid_amount) || 0;
            params.sale_total = saleTotalAmt;
            params.sale_remaining = Math.max(0, saleTotalAmt - salePaidAmt);

            const saleItems = this.dbConn.all(`
              SELECT si.quantity,
                     COALESCE(p.name, up.name, m.name, 'صنف بيع') as model_name,
                     COALESCE(s.name, su_s.name, ups.name, '') as size_name,
                     COALESCE(col.name, su_col.name, '') as color_name
              FROM sale_items si
              LEFT JOIN product_variants pv ON si.product_variant_id = pv.id
              LEFT JOIN products p ON pv.product_id = p.id
              LEFT JOIN sizes s ON pv.size_id = s.id
              LEFT JOIN colors col ON pv.color_id = col.id
              LEFT JOIN suit_units u ON si.suit_unit_id = u.id
              LEFT JOIN suit_models m ON u.suit_model_id = m.id
              LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
              LEFT JOIN products up ON upv.product_id = up.id
              LEFT JOIN sizes ups ON upv.size_id = ups.id
              LEFT JOIN sizes su_s ON u.size_id = su_s.id
              LEFT JOIN colors su_col ON COALESCE(u.color_id, m.color_id, upv.color_id) = su_col.id
              WHERE si.sale_id = ?
            `, [saleRow.id]);
            linkedSaleLines = (saleItems || []).map(it => {
              const qty = Number(it.quantity) || 1;
              return `• بيع: ${itemLabel(it)}${qty > 1 ? ` (×${qty})` : ''}`;
            });
          }

          const saleLines = linkedSaleLines.length ? linkedSaleLines : stagedSaleLines;
          params.rental_items = rentalLines.join('\n');
          params.sale_items = saleLines.join('\n');
          params.items = [...rentalLines, ...saleLines].join('\n');

          // ملخص مالي موحّد كالفاتورة: إجمالي قبل الخصم / خصم / صافي / مدفوع / باقي
          const rentalSubtotal = Number(b.total_rental_amount) || 0;
          const rentalDiscount = Number(b.discount_amount) || 0;
          const netTotal = finalAmount + saleTotalAmt;
          const totalPaid = paidAmount + salePaidAmt;
          params.rental_total = finalAmount;
          params.subtotal = rentalSubtotal + saleSubtotal;
          params.discount = rentalDiscount + saleDiscount;
          params.final_amount = netTotal;
          params.paid_amount = totalPaid;
          params.remaining = Math.max(0, netTotal - totalPaid);
          params.amount = netTotal;
        }
      } else if (sale_id) {
        const s = this.dbConn.get(`
          SELECT s.id, s.sale_number, s.customer_id, s.booking_id,
                 s.subtotal, s.discount, s.total_amount, s.paid_amount,
                 c.name as customer_name, c.phone as customer_phone
          FROM sales s
          LEFT JOIN customers c ON c.id = s.customer_id
          WHERE s.id = ?
        `, [sale_id]);
        if (s) {
          const total = Number(s.total_amount) || 0;
          const paid = Number(s.paid_amount) || 0;
          const saleItems = this.dbConn.all(`
            SELECT si.quantity,
                   COALESCE(p.name, up.name, m.name, 'صنف بيع') as model_name,
                   COALESCE(s.name, su_s.name, ups.name, '') as size_name,
                   COALESCE(col.name, su_col.name, '') as color_name
            FROM sale_items si
            LEFT JOIN product_variants pv ON si.product_variant_id = pv.id
            LEFT JOIN products p ON pv.product_id = p.id
            LEFT JOIN sizes s ON pv.size_id = s.id
            LEFT JOIN colors col ON pv.color_id = col.id
            LEFT JOIN suit_units u ON si.suit_unit_id = u.id
            LEFT JOIN suit_models m ON u.suit_model_id = m.id
            LEFT JOIN product_variants upv ON u.product_variant_id = upv.id
            LEFT JOIN products up ON upv.product_id = up.id
            LEFT JOIN sizes ups ON upv.size_id = ups.id
            LEFT JOIN sizes su_s ON u.size_id = su_s.id
            LEFT JOIN colors su_col ON COALESCE(u.color_id, m.color_id, upv.color_id) = su_col.id
            WHERE si.sale_id = ?
          `, [sale_id]);

          const itemLabel = (it) => {
            const name = String(it.model_name || 'صنف').trim();
            let size = String(it.size_name || '').trim();
            const color = String(it.color_name || '').trim();
            const parts = [name];
            if (size && size !== '—' && size !== '-') {
              if (!size.startsWith('مقاس')) size = `مقاس ${size}`;
              parts.push(size);
            }
            if (color && color !== '—' && color !== '-') parts.push(color);
            return parts.join(' - ');
          };
          const saleLines = (saleItems || []).map(it => {
            const qty = Number(it.quantity) || 1;
            return `• بيع: ${itemLabel(it)}${qty > 1 ? ` (×${qty})` : ''}`;
          });

          Object.assign(params, {
            customer_id: s.customer_id || customer_id || null,
            customer_name: s.customer_name || '',
            customer_phone: s.customer_phone || '',
            sale_number: s.sale_number || '',
            invoice_number: s.sale_number || '',
            sale_total: total,
            sale_remaining: Math.max(0, total - paid),
            subtotal: Number(s.subtotal) || total,
            discount: Number(s.discount) || 0,
            amount: total,
            final_amount: total,
            paid_amount: paid,
            remaining: Math.max(0, total - paid),
            date: todayStr,
            pickup_date: todayStr,
            sale_items: saleLines.join('\n'),
            items: saleLines.join('\n')
          });

          // بيع مدمج مع حجز — أجلب بيانات الحجز أيضاً
          if (s.booking_id) {
            const bp = this.buildWhatsAppParams({ booking_id: s.booking_id });
            for (const [k, v] of Object.entries(bp)) {
              if (v !== undefined && v !== null && v !== '') params[k] = v;
            }
            params.sale_number = s.sale_number || params.sale_number || '';
            params.invoice_number = s.sale_number || params.invoice_number || '';
            params.sale_total = total;
            params.sale_items = saleLines.join('\n');
            params.items = [...(params.rental_items ? params.rental_items.split('\n').filter(Boolean) : []), ...saleLines].join('\n');
          }
        }
      }

      if (customer_id && !params.customer_name) {
        const c = this.dbConn.get('SELECT name, phone FROM customers WHERE id = ?', [customer_id]);
        if (c) {
          params.customer_name = c.name || '';
          params.customer_phone = c.phone || '';
          params.customer_id = customer_id;
        }
      }
    } catch (e) {
      logger.warn(`buildWhatsAppParams failed: ${e.message}`);
    }
    return params;
  }

  /**
   * استبدال متغيرات {placeholder} داخل نص قالب — أي متغير بلا قيمة يُحذف نهائياً
   */
  _renderWhatsAppText(template, params = {}) {
    let msg = String(template || '');
    const merged = { ...params };
    // Aliases لضمان عمل كل الصيغ مهما كان القالب
    if (merged.return_date === undefined) merged.return_date = merged.return_due_date ?? '';
    if (merged.return_due_date === undefined) merged.return_due_date = merged.return_date ?? '';
    if (merged.date === undefined) merged.date = merged.return_due_date || merged.pickup_date || toLocalDate();
    if (merged.days_late === undefined) merged.days_late = merged.daysLate ?? 0;
    if (!merged.customer_name) merged.customer_name = 'العميل العزيز';
    if (merged.name === undefined) merged.name = merged.customer_name;

    for (const [key, val] of Object.entries(merged)) {
      if (val === undefined || val === null) continue;
      msg = msg.replaceAll(`{${key}}`, String(val));
    }
    return msg.replace(/\{[a-zA-Z_][a-zA-Z0-9_]*\}/g, '');
  }

  getWhatsAppTemplates(storeName = 'محمد السعيد') {
    let customTpls = {};
    try {
      const db = this.dbConn.getDb();
      const rows = db.prepare("SELECT key, value FROM settings WHERE key LIKE 'wa_tpl_%'").all();
      for (const r of rows) {
        customTpls[r.key.replace('wa_tpl_', '')] = r.value;
      }
    } catch (e) {
      logger.warn('Could not read custom WhatsApp templates from DB:', e);
    }

    return {
      BOOKING_CONFIRMATION: {
        key: 'BOOKING_CONFIRMATION',
        title: 'تأكيد الحجز الجديد',
        template: customTpls.BOOKING_CONFIRMATION || `مرحباً أستاذ {customer_name} 👔✨\nنتشرف بخدمتكم في محل [${storeName}]، ونفيدكم بتأكيد حجزكم بنجاح:\n\n📋 رقم الحجز: #{booking_number}\n📦 الأصناف:\n{items}\n📅 موعد الاستلام: {pickup_date}\n📅 موعد الإرجاع: {return_due_date}\n\n🧾 القيمة المالية:\n• الإجمالي قبل الخصم: {subtotal} ج.م\n• الخصم: {discount} ج.م\n• الصافي بعد الخصم: {final_amount} ج.م\n• المدفوع / العربون: {paid_amount} ج.م\n• الباقي المستحق: {remaining} ج.م\n• مبلغ التأمين المسترد: {deposit} ج.م\n\nنتمنى لكم مناسبة سعيدة وتألقاً مميزاً دائماً! 🌟`
      },
      PICKUP_HANDOVER: {
        key: 'PICKUP_HANDOVER',
        title: 'تسليم واستلام البدلة',
        template: customTpls.PICKUP_HANDOVER || `أهلاً بحضرتك أستاذ {customer_name} 🤝🤵\nتم تسليم البدلة وملحقاتها (ومشترياتكم إن وجدت) لحضرتكم بنجاح من محل [${storeName}].\n\n📦 الأصناف المستلمة:\n{items}\n\n🧾 القيمة المالية:\n• الإجمالي قبل الخصم: {subtotal} ج.م\n• الخصم: {discount} ج.م\n• الصافي: {final_amount} ج.م\n• المدفوع: {paid_amount} ج.م\n• الباقي: {remaining} ج.م\n\n📅 موعد إعادة البدلة: {return_due_date} — تأمين محفوظ: {deposit} ج.م (يُسترد بالكامل عند الإرجاع)\n\nنتمنى لك إطلالة متميزة ومناسبة سعيدة تليق بك! 🎉`
      },
      RETURN_REMINDER: {
        key: 'RETURN_REMINDER',
        title: 'تذكير بموعد إرجاع البدلة',
        template: customTpls.RETURN_REMINDER || `مرحباً أستاذ {customer_name} ⏰👔\nنود تذكيركم بموعد إعادة البدلة الخاصة بالحجز #{booking_number} والمحدد له تاريخ ({return_due_date}).\n\n📦 الأصناف المطلوب إرجاعها:\n{items}\n\n⚠️ نرجو الالتزام بالموعد المحدد تفادياً لغرامات التأخير وحرصاً على مواعيد الحجوزات التالية.\nشاكرين لحضرتك دوام التعاون والالتزام، ونسعد بزيارتك دائماً! 🤝`
      },
      POST_RETURN_THANKS: {
        key: 'POST_RETURN_THANKS',
        title: 'شكر وطلب تقييم بعد الإرجاع',
        template: customTpls.POST_RETURN_THANKS || `شكراً جزيلاً لزيارتكم أستاذ {customer_name} 🌟\nتم استلام البدلة المرتجعة للحجز #{booking_number} ورد التأمين كاملاً.\n\n📦 الأصناف التي تم إرجاعها:\n{items}\n\nسعدنا بأن نكون جزءاً من مناسبتكم السعيدة، ونتطلع لتشريفكم لنا دائماً!\nدمتم بكامل الأناقة والتألق ✨👔`
      },
      READY_FOR_PICKUP: {
        key: 'READY_FOR_PICKUP',
        title: 'تنبيه جاهزية البدلة للاستلام',
        template: customTpls.READY_FOR_PICKUP || `مرحباً {customer_name} 👔، نود إعلامك بأن البدلة وملحقاتها أصبحت جاهزة تماماً للاستلام اليوم ({pickup_date}) في محل [${storeName}].\n\n📦 الأصناف الجاهزة:\n{items}\n\nيرجى إحضار إيصال الحجز عند الحضور. نتشرف بزيارتك!`
      },
      OVERDUE_ALERT: {
        key: 'OVERDUE_ALERT',
        title: 'تنبيه عاجل لمتأخرات الإرجاع',
        template: customTpls.OVERDUE_ALERT || `⚠️ تنبيه عاجل لتأخير الإرجاع | [${storeName}]\nأستاذ {customer_name} المحترم،\nنحيطكم علماً بأن موعد إرجاع البدلة للحجز #{booking_number} قد تجاوز التاريخ المحدد ({return_due_date}) بـ ({days_late}) يوم.\n\n📦 الأصناف المتأخرة:\n{items}\n\nيرجى التكرم بتسليم البدلة فوراً تفادياً لاحتساب غرامات التأخير اليومية.\nشاكرين تفهمكم وتعاونكم السريع.`
      },
      FITTING_REMINDER: {
        key: 'FITTING_REMINDER',
        title: 'تذكير بموعد البروفة',
        template: customTpls.FITTING_REMINDER || `مرحباً {customer_name}، نذكرك بميعاد بروفة البدلة الخاصة بكم في محل [${storeName}] بتاريخ {date}. نسعد بتشريفكم!`
      },
      PREPARATION_DELAY: {
        key: 'PREPARATION_DELAY',
        title: 'تنبيه تأخير تجهيز البدلة',
        template: customTpls.PREPARATION_DELAY || `نعتذر عن التأخير أستاذ {customer_name} 🙏\nنود إبلاغكم بأن تجهيز البدلة الخاصة بالحجز #{booking_number} في محل [${storeName}] قد تأخر عن موعد الاستلام المحدد ({pickup_date}) بمقدار ({days_late}) يوم.\n\n📦 الأصناف قيد التجهيز:\n{items}\n\nنؤكد لكم أن فريقنا يعمل على إنجازها في أقرب وقت ممكن، وسنقوم بإشعاركم فور جهوزيتها للاستلام.\nشاكرين صبركم وتفهمكم، ونتشرف بخدمتكم!`
      },
      INVOICE_THANKS: {
        key: 'INVOICE_THANKS',
        title: 'إيصال الفاتورة وشكر العميل',
        template: customTpls.INVOICE_THANKS || `شكراً لاختياركم [${storeName}] {customer_name}! تم إصدار فاتورتكم رقم {invoice_number} بإجمالي {amount} ج.م.\n\n🧾 الأصناف:\n{items}\n\nنتمنى لكم مناسبة سعيدة وتألق دائم!`
      }
    };
  }

  updateWhatsAppTemplates(templatesObj) {
    if (!templatesObj || typeof templatesObj !== 'object') {
      throw new Error('بيانات القوالب غير صالحة.');
    }
    const db = this.dbConn.getDb();
    const { TransactionHelper } = require('../database/transaction-helper');
    return TransactionHelper.runInTransaction(db, (tDb) => {
      const upsertStmt = tDb.prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `);
      for (const [key, val] of Object.entries(templatesObj)) {
        if (typeof val === 'string') {
          upsertStmt.run(`wa_tpl_${key}`, val);
        } else if (val && typeof val.template === 'string') {
          upsertStmt.run(`wa_tpl_${key}`, val.template);
        }
      }
      return { success: true, message: 'تم حفظ وتحديث قوالب رسائل الواتساب بنجاح.' };
    });
  }

  /**
   * تشغيل محرك الإرسال التلقائي للرسائل والتنبيهات للعملاء المؤجرين في الخلفية
   */
  async runAutoAlerts(whatsappDirectService, settingsService, { manual = false } = {}) {
    if (!whatsappDirectService || !settingsService) {
      return { success: false, error: 'الخدمات المطلوبة غير متوفرة.' };
    }

    const waSettings = settingsService.getWhatsAppSettings();
    if (!waSettings.autoSendAlerts && !manual) {
      return { success: false, skipped: true, reason: 'الإرسال التلقائي غير مفعل في الإعدادات.' };
    }

    // إعدادات التوقيت: جدولة كل قالب (يوم + ساعة + تأخير) — النافذة العامة احتياطية فقط للقوالب بدون جدولة
    const winStart = Math.min(23, Math.max(0, parseInt(waSettings.sendWindowStart, 10) || 0));
    const winEnd = Math.min(23, Math.max(winStart, parseInt(waSettings.sendWindowEnd, 10) || 23));
    const now = new Date();
    const currentHour = now.getHours();
    const jsDay = now.getDay(); // 0=الأحد .. 6=السبت
    const inWindow = currentHour >= winStart && currentHour <= winEnd;

    // جدول مواعيد القوالب: { KEY: { enabled, day:'DAILY'|0-6, hour:0-23, delayHours, daysBefore, repeatHours } } مخزن كـ JSON
    let tplSchedule = {};
    try {
      if (waSettings.waTplSchedule) tplSchedule = JSON.parse(waSettings.waTplSchedule) || {};
    } catch (_) { tplSchedule = {}; }

    // بوابة إرسال للقوالب المجدولة يومياً: مفعّل + (يدوي يتجاوز الوقت) أو (يوم مطابق + ساعة مطابقة) أو (داخل النافذة العامة)
    const gate = (tplKey, legacyEnabled) => {
      const s = tplSchedule[tplKey];
      const enabled = s ? s.enabled !== false : !!legacyEnabled;
      if (!enabled) return false;
      if (manual) return true;
      if (s && s.hour !== undefined && s.hour !== null && s.hour !== '') {
        const hour24 = Math.min(23, Math.max(0, parseInt(s.hour, 10) || 0));
        const dayOk = !s.day || s.day === 'DAILY' || Number(s.day) === jsDay;
        return dayOk && currentHour === hour24;
      }
      return inWindow;
    };
    // بوابة للقوالب المؤجلة بعد حدث (تأكيد/تسليم/شكر): تتطلب تفعيل صريح + مرور مدة التأخير
    const evGate = (tplKey) => {
      const s = tplSchedule[tplKey];
      if (!s || s.enabled !== true) return false;
      return true;
    };
    const evDelayHours = (tplKey, fallback = 0) => {
      const s = tplSchedule[tplKey];
      const h = s ? parseInt(s.delayHours, 10) : NaN;
      return Number.isFinite(h) && h >= 0 ? Math.min(h, 24 * 60) : fallback;
    };
    const reminderDaysBefore = Math.max(0, parseInt(tplSchedule.RETURN_REMINDER?.daysBefore ?? waSettings.reminderDaysBefore, 10) || 0);
    const overdueRepeatHours = Math.max(0, parseInt(tplSchedule.OVERDUE_ALERT?.repeatHours ?? waSettings.overdueRepeatHours, 10) || 24);
    const hoursSince = (ts) => {
      if (!ts) return Infinity;
      const t = new Date(String(ts).replace(' ', 'T'));
      if (isNaN(t.getTime())) return Infinity;
      return (Date.now() - t.getTime()) / 3600000;
    };
    // هل أُرسل قالب معيّن لهذا الحجز من قبل؟ (منع التكرار بين اليدوي والتلقائي)
    const alreadySentTemplate = (bookingId, tplKey) => {
      if (!bookingId) return false;
      try {
        return !!this.dbConn.get(
          "SELECT id FROM notification_logs WHERE booking_id = ? AND template_key = ? AND sent_status = 'SENT' LIMIT 1",
          [bookingId, tplKey]
        );
      } catch (_) { return false; }
    };
    // جلب حدث حجز (تسليم/إرجاع) مع بيانات العميل — القوالب المؤجلة
    const getBookingEventRows = (statusFilter, historyStatus) => this.dbConn.all(`
      SELECT b.id as booking_id, b.booking_number, b.status, b.pickup_date, b.return_due_date, b.fitting_date,
             b.deposit_paid, b.total_deposit_amount, b.final_amount,
             c.id as customer_id,
             COALESCE(b.customer_alias, c.name) as customer_name,
             c.phone as customer_phone,
             h.created_at as event_at
      FROM bookings b
      JOIN customers c ON b.customer_id = c.id
      JOIN booking_status_history h ON h.booking_id = b.id AND h.new_status = ?
      WHERE b.status = ?
        AND h.id = (SELECT MAX(id) FROM booking_status_history WHERE booking_id = b.id AND new_status = ?)
      ORDER BY h.created_at DESC
    `, [historyStatus, statusFilter, historyStatus]);
    const sendAuto = async (row, tplKey, fallback) => {
      const message = renderAuto(tplKey, fallback, row);
      await whatsappDirectService.sendMessage({
        phone: row.customer_phone,
        message,
        customerId: row.customer_id,
        bookingId: row.booking_id || null,
        templateKey: tplKey
      });
      sentCount++;
      await new Promise(res => setTimeout(res, 2000));
    };

    const status = await whatsappDirectService.getStatus();
    if (!status.isReady) {
      logger.warn('Auto WhatsApp alerts skipped: WhatsApp Web session is not connected.');
      return { success: false, skipped: true, reason: 'واتساب غير متصل. يرجى مسح باركود الربط أولاً.' };
    }

    logger.info('Starting automated background WhatsApp alerts run...');

    // جلب البدل المستحقة والمتأخرة
    const returns = this.getReturnsDue();
    const storeProfile = settingsService.getStoreProfile();
    const storeName = storeProfile.storeName || 'محل البدل';
    const templates = this.getWhatsAppTemplates(storeName);

    const renderAuto = (tplKey, fallbackText, row) => {
      const built = this.buildWhatsAppParams({ booking_id: row.booking_id, customer_id: row.customer_id });
      const merged = {
        store_name: storeName,
        ...built,
        customer_name: row.customer_name || built.customer_name || '',
        customer_phone: row.customer_phone || built.customer_phone || '',
        booking_number: row.booking_number || built.booking_number || '',
        pickup_date: row.pickup_date || built.pickup_date || '',
        return_due_date: row.return_due_date || built.return_due_date || '',
        return_date: row.return_due_date || built.return_due_date || '',
        days_late: row.days_overdue ?? built.days_late ?? 0,
        deposit: row.total_deposit_amount ?? built.deposit ?? 0,
        deposit_paid: row.deposit_paid ?? built.deposit_paid ?? 0,
        final_amount: row.final_amount ?? built.final_amount ?? 0
      };
      const rendered = this._renderWhatsAppText(templates[tplKey]?.template || fallbackText, merged).trim();
      return rendered || fallbackText;
    };

    let sentCount = 0;
    let skippedCount = 0;
    const errors = [];

    for (const r of returns) {
      if (!r.customer_phone) continue;

      let message = null;

      // 1. تنبيه المتأخرات — يتكرر كل overdueRepeatHours ساعة (بدل مرة يومياً فقط)
      if (r.is_overdue && gate('OVERDUE_ALERT', waSettings.autoSendOverdue)) {
        if (hoursSince(r.last_sent_at) < overdueRepeatHours) {
          skippedCount++;
          continue;
        }
        const fallback = `عاجل: مرحباً ${r.customer_name}، نود تذكيركم بأن موعد إرجاع البدلة (حجز #${r.booking_number}) لمحل [${storeName}] قد تجاوز الموعد المحدد (${r.days_overdue} يوم تأخير). يرجى التوجه للمحل لتسليمها وتجنب زيادة غرامات التأخير. شكراً لتعاونكم!`;
        message = renderAuto('OVERDUE_ALERT', fallback, r);
      }
      // 2. تذكير بموعد الإرجاع (خلال فترة reminderDaysBefore قبل الاستحقاق)
      else if (!r.is_overdue && r.days_overdue <= 0 && r.days_overdue >= -reminderDaysBefore && gate('RETURN_REMINDER', waSettings.autoSendReturns)) {
        if (r.sent_today_count > 0) {
          skippedCount++;
          continue;
        }
        const whenText = r.is_today ? 'اليوم' : (r.days_overdue === -1 ? 'غداً' : `بعد ${-r.days_overdue} أيام`);
        const fallback = `مرحباً ${r.customer_name}، نود تذكيركم بموعد إرجاع البدلة (حجز #${r.booking_number}) لمحل [${storeName}] ${whenText} بتاريخ ${r.return_due_date} لضمان استرداد كامل مبلغ التأمين (الأمانات). نسعد بخدمتكم دائماً!`;
        message = renderAuto('RETURN_REMINDER', fallback, r);
      } else {
        continue;
      }

      if (message) {
        try {
          logger.info(`Auto-sending WhatsApp alert to ${r.customer_name} (${r.customer_phone})...`);
          await whatsappDirectService.sendMessage({
            phone: r.customer_phone,
            message,
            customerId: r.customer_id,
            bookingId: r.booking_id || null,
            templateKey: r.is_overdue ? 'OVERDUE_ALERT' : 'RETURN_REMINDER'
          });
          sentCount++;
          // مهلة بسيطة بين كل رسالة والأخرى لتجنب التزاحم
          await new Promise(res => setTimeout(res, 2000));
        } catch (sendErr) {
          logger.error(`Failed to auto-send WhatsApp alert to ${r.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: r.customer_phone, name: r.customer_name, error: sendErr.message });
        }
      }
    }

    // 3. تذكير بموعد استلام البدل (يوم الاستلام)
    if (gate('READY_FOR_PICKUP', waSettings.autoSendPickups)) {
      const pickups = this.getPickupsDueToday();
      for (const p of pickups) {
        if (!p.customer_phone) continue;
        if (p.sent_today_count > 0) {
          skippedCount++;
          continue;
        }

        const pickupFallback = `مرحباً ${p.customer_name}، نود تذكيركم بأن موعد استلام بدلتكم (حجز #${p.booking_number}) لمحل [${storeName}] هو اليوم (${p.pickup_date})! البدلة جاهزة ومجهزة بانتظار تشريفكم. نسعد بخدمتكم دائماً! 🎉`;
        const pickupMsg = renderAuto('READY_FOR_PICKUP', pickupFallback, { ...p, days_overdue: 0 });
        try {
          logger.info(`Auto-sending WhatsApp pickup reminder to ${p.customer_name} (${p.customer_phone})...`);
          await whatsappDirectService.sendMessage({
            phone: p.customer_phone,
            message: pickupMsg,
            customerId: p.customer_id,
            bookingId: p.booking_id || null,
            templateKey: 'READY_FOR_PICKUP'
          });
          sentCount++;
          await new Promise(res => setTimeout(res, 2000));
        } catch (sendErr) {
          logger.error(`Failed to auto-send pickup alert to ${p.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: p.customer_phone, name: p.customer_name, error: sendErr.message });
        }
      }
    }

    // 4. تنبيه تأخير تجهيز البدلة (موعد الاستلام مرّ والطلب لم يُجهّز بعد)
    if (gate('PREPARATION_DELAY', waSettings.autoSendPreparation !== false)) {
      const delayed = this.getPreparationDelayed();
      for (const d of delayed) {
        if (!d.customer_phone) continue;
        if (d.sent_today_count > 0) {
          skippedCount++;
          continue;
        }
        const delayFallback = `نعتذر عن التأخير أستاذ ${d.customer_name} 🙏 — موعد استلام بدلتكم (حجز #${d.booking_number}) كان بتاريخ ${d.pickup_date} وتأخر التجهيز بمقدار ${d.days_late} يوم. نعمل على إنجازها في أقرب وقت وسنخبركم فور جهوزيتها.`;
        const delayMsg = renderAuto('PREPARATION_DELAY', delayFallback, { ...d, days_overdue: d.days_late });
        try {
          logger.info(`Auto-sending preparation delay alert to ${d.customer_name} (${d.customer_phone})...`);
          await whatsappDirectService.sendMessage({
            phone: d.customer_phone,
            message: delayMsg,
            customerId: d.customer_id,
            bookingId: d.booking_id || null,
            templateKey: 'PREPARATION_DELAY'
          });
          sentCount++;
          await new Promise(res => setTimeout(res, 2000));
        } catch (sendErr) {
          logger.error(`Failed to auto-send preparation delay alert to ${d.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: d.customer_phone, name: d.customer_name, error: sendErr.message });
        }
      }
    }

    // 5. تذكير موعد البروفة/القياس (يوم fitting_date — مجدول يومياً مثل باقي القوالب)
    if (gate('FITTING_REMINDER', waSettings.autoSendFittings)) {
      const fittings = this.dbConn.all(`
        SELECT b.id as booking_id, b.booking_number, b.status, b.pickup_date, b.return_due_date, b.fitting_date,
               b.deposit_paid, b.total_deposit_amount, b.final_amount,
               c.id as customer_id,
               COALESCE(b.customer_alias, c.name) as customer_name,
               c.phone as customer_phone
        FROM bookings b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.status NOT IN ('COMPLETED', 'CANCELLED')
          AND date(b.fitting_date) = date('now', 'localtime')
        ORDER BY b.id DESC
      `);
      for (const f of fittings) {
        if (!f.customer_phone) continue;
        if (alreadySentTemplate(f.booking_id, 'FITTING_REMINDER')) { skippedCount++; continue; }
        const fallback = `مرحباً ${f.customer_name}، نذكرك بميعاد بروفة/قياس البدلة (حجز #${f.booking_number}) في محل [${storeName}] اليوم (${f.fitting_date}). نسعد بتشريفكم!`;
        try {
          await sendAuto(f, 'FITTING_REMINDER', fallback);
        } catch (sendErr) {
          logger.error(`Failed to auto-send fitting reminder to ${f.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: f.customer_phone, name: f.customer_name, error: sendErr.message });
        }
      }
    }

    // 6. قوالب مؤجلة بعد حدث — تُرسل تلقائياً بعد مرور مدة التأخير المحددة لكل قالب
    // 6أ. تأكيد الحجز — بعد إنشاء الحجز بـ delayHours (يُستثنى ما أُرسل يدوياً بنفس القالب)
    if (evGate('BOOKING_CONFIRMATION')) {
      const delayH = evDelayHours('BOOKING_CONFIRMATION', 0);
      const confRows = this.dbConn.all(`
        SELECT b.id as booking_id, b.booking_number, b.status, b.pickup_date, b.return_due_date, b.fitting_date,
               b.deposit_paid, b.total_deposit_amount, b.final_amount,
               c.id as customer_id,
               COALESCE(b.customer_alias, c.name) as customer_name,
               c.phone as customer_phone
        FROM bookings b
        JOIN customers c ON b.customer_id = c.id
        WHERE b.status = 'CONFIRMED'
          AND b.created_at <= datetime('now', 'localtime', ?)
          AND b.created_at >= datetime('now', 'localtime', '-7 days')
        ORDER BY b.id DESC
      `, [`-${delayH} hours`]);
      for (const r of confRows) {
        if (!r.customer_phone) continue;
        if (alreadySentTemplate(r.booking_id, 'BOOKING_CONFIRMATION')) { skippedCount++; continue; }
        const fallback = `مرحباً ${r.customer_name}، تم تأكيد حجزكم (رقم #${r.booking_number}) في محل [${storeName}] بنجاح! موعد الاستلام: ${r.pickup_date} — موعد الإرجاع: ${r.return_due_date}. نسعد بخدمتكم!`;
        try {
          await sendAuto(r, 'BOOKING_CONFIRMATION', fallback);
        } catch (sendErr) {
          logger.error(`Failed to auto-send booking confirmation to ${r.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: r.customer_phone, name: r.customer_name, error: sendErr.message });
        }
      }
    }

    // 6ب. رسالة التسليم — بعد تسليم البدلة للعميل بـ delayHours
    if (evGate('PICKUP_HANDOVER')) {
      const delayH = evDelayHours('PICKUP_HANDOVER', 0);
      for (const r of getBookingEventRows('DELIVERED', 'DELIVERED')) {
        if (!r.customer_phone) continue;
        if (hoursSince(r.event_at) < delayH) { skippedCount++; continue; }
        if (alreadySentTemplate(r.booking_id, 'PICKUP_HANDOVER')) { skippedCount++; continue; }
        const fallback = `مرحباً ${r.customer_name}، تم تسليم بدلتكم (حجز #${r.booking_number}) بنجاح من محل [${storeName}]. نتمنى لكم دواماً سعيداً! في أمان الله.`;
        try {
          await sendAuto(r, 'PICKUP_HANDOVER', fallback);
        } catch (sendErr) {
          logger.error(`Failed to auto-send handover message to ${r.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: r.customer_phone, name: r.customer_name, error: sendErr.message });
        }
      }
    }

    // 6ج. رسالة الشكر بعد الإرجاع — بعد إتمام الحجز بـ delayHours
    if (evGate('POST_RETURN_THANKS')) {
      const delayH = evDelayHours('POST_RETURN_THANKS', 24);
      for (const r of getBookingEventRows('COMPLETED', 'COMPLETED')) {
        if (!r.customer_phone) continue;
        if (hoursSince(r.event_at) < delayH) { skippedCount++; continue; }
        if (alreadySentTemplate(r.booking_id, 'POST_RETURN_THANKS')) { skippedCount++; continue; }
        const fallback = `شكراً لتعاملكم معنا ${r.customer_name}! تم استلام بدلتكم (حجز #${r.booking_number}) بنجاح من محل [${storeName}]. نتطلع لخدمتكم مجدداً قريباً. 💙`;
        try {
          await sendAuto(r, 'POST_RETURN_THANKS', fallback);
        } catch (sendErr) {
          logger.error(`Failed to auto-send thanks message to ${r.customer_phone}: ${sendErr.message}`);
          errors.push({ phone: r.customer_phone, name: r.customer_name, error: sendErr.message });
        }
      }
    }

    logger.info(`Completed auto WhatsApp alerts run: ${sentCount} sent, ${skippedCount} skipped.`);
    return {
      success: true,
      sentCount,
      skippedCount,
      errorsCount: errors.length,
      errors
    };
  }

  /**
   * تطبيع رقم الهاتف المصري (01xxxxxxxxx -> 201xxxxxxxxx) وتوليد رابط Click-to-Chat
   */
  generateWhatsAppLink({ customer_id = null, phone, template_key, params = {}, booking_id = null, sale_id = null }) {
    if (!phone) throw new Error('رقم هاتف العميل مطلوب.');

    // 1. Normalize Egyptian Phone
    let cleanPhone = String(phone).replace(/\D/g, '');
    if (cleanPhone.startsWith('01') && cleanPhone.length === 11) {
      cleanPhone = `20${cleanPhone.slice(1)}`; // +201xxxxxxxxx
    } else if (cleanPhone.startsWith('1') && cleanPhone.length === 10) {
      cleanPhone = `20${cleanPhone}`;
    }

    // 2. Build rich params from DB (booking/sale/customer) — explicit params override
    const builtParams = this.buildWhatsAppParams({ booking_id, sale_id, customer_id: customer_id || params.customer_id || null });
    const mergedParams = { ...builtParams, ...params };
    if (!customer_id && builtParams.customer_id) customer_id = builtParams.customer_id;

    // 3. Render Template (custom_message = النص النهائي الجاهز يُرسل كما هو)
    const templates = this.getWhatsAppTemplates();
    const tplObj = templates[template_key] || {
      template: params.custom_message || 'مرحباً بكم من محل mohamed saed.'
    };

    const sourceText = params.custom_message || tplObj.template;
    const renderedText = this._renderWhatsAppText(sourceText, mergedParams);

    // 3. Generate Link
    const encoded = encodeURIComponent(renderedText);
    const link = `https://wa.me/${cleanPhone}?text=${encoded}`;

    // 4. Log in notification_logs
    try {
      const db = this.dbConn.getDb();
      db.prepare(`
        INSERT INTO notification_logs (customer_id, channel, phone, message_template, sent_status, created_at)
        VALUES (?, 'WHATSAPP', ?, ?, 'GENERATED', datetime('now', 'localtime'))
      `).run(customer_id || null, cleanPhone, renderedText);
    } catch (e) {
      logger.warn('Could not write notification log:', e);
    }

    return {
      phone: cleanPhone,
      message: renderedText,
      link
    };
  }
}

const tasksNotificationsService = new TasksNotificationsService();

module.exports = {
  TasksNotificationsService,
  tasksNotificationsService
};
