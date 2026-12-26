const { app, BrowserWindow, ipcMain, shell, dialog, nativeImage } = require('electron');
const path = require('path');
const { logger } = require('../logging/logger');
const { ipcRouter } = require('../ipc/ipc-router');
const { adminService } = require('../services/admin-service');
const { settingsService } = require('../services/settings-service');
const { inventoryEngineService } = require('../services/inventory-engine-service');
const { bookingEngineService } = require('../services/booking-engine-service');
const { posSalesService } = require('../services/pos-sales-service');
const { financeEngineService } = require('../services/finance-engine-service');
const { tasksNotificationsService } = require('../services/tasks-notifications-service');
const { reportsEngineService } = require('../services/reports-engine-service');
const { printingService } = require('../services/printing-service');
const { backupEngineService } = require('../services/backup-engine-service');
const { googleDriveService } = require('../services/google-drive-service');
const { updateEngineService } = require('../services/update-engine-service');
const { whatsappDirectService } = require('../services/whatsapp-direct-service');
const { storeBrandingService } = require('../services/store-branding-service');
const { dbConnection } = require('../database/connection');
const { toLocalDateTime } = require('../utils/local-time');

let mainWindow = null;

// Enforce single instance lock
const gotTheLock = app && app.requestSingleInstanceLock ? app.requestSingleInstanceLock() : true;
if (!gotTheLock) {
  logger.warn('Another instance of Suit Store System is already running. Quitting.');
  if (app) app.quit();
} else {
  if (app) {
    app.on('second-instance', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.show();
        mainWindow.focus();
      } else {
        createWindow();
      }
    });
  }
}

function applyStoreBranding() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const profile = settingsService.getStoreProfile();
    const storeName = (profile?.storeName || '').trim();
    if (storeName) mainWindow.setTitle(storeName);
    const logo = (profile?.logo || '').trim();
    if (logo.startsWith('data:image/')) {
      const img = nativeImage.createFromDataURL(logo);
      if (!img.isEmpty()) mainWindow.setIcon(img);
    }
  } catch (err) {
    logger.warn(`Failed to apply store branding: ${err.message}`);
  }
}

function getAppVersion() {
  if (app && typeof app.getVersion === 'function') {
    const v = app.getVersion();
    if (v && v !== '1.0.0') return v;
  }
  try {
    const pkgPath = path.resolve(__dirname, '..', '..', '..', 'package.json');
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      if (pkg.version) return pkg.version;
    }
  } catch (_) {}
  return '1.0.9';
}

function registerCoreHandlers() {
  // App info
  ipcRouter.register('app:get-info', async () => {
    let storeName = '';
    try { storeName = (settingsService.getStoreProfile()?.storeName || '').trim(); } catch (_) {}
    return {
      appName: storeName || 'نظام إدارة محلات بدل ',
      version: getAppVersion(),
      electronVersion: process.versions.electron || 'standalone',
      nodeVersion: process.versions.node,
      platform: process.platform,
      arch: process.arch,
      isPackaged: app.isPackaged
    };
  });

  // System health
  ipcRouter.register('app:get-system-health', async () => {
    return {
      status: 'HEALTHY',
      uptimeSeconds: Math.floor(process.uptime()),
      memoryUsageMB: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      time: toLocalDateTime()
    };
  });

  // Settings & Administration Handlers
  ipcRouter.register('settings:get', async () => {
    return {
      store: settingsService.getStoreProfile(),
      printers: settingsService.getPrinterSettings(),
      security: settingsService.getSecuritySettings(),
      whatsapp: settingsService.getWhatsAppSettings(),
      shortcuts: settingsService.getKeyboardShortcuts(),
      navOrder: settingsService.getNavOrder(),
      navInventoryOrder: settingsService.getNavInventoryOrder(),
      appVersion: getAppVersion()
    };
  });

  ipcRouter.register('settings:update', async (payload) => {
    if (payload?.store) settingsService.updateStoreProfile(payload.store);
    if (payload?.printers) settingsService.updatePrinterSettings(payload.printers);
    if (payload?.pin) settingsService.setPin(payload.pin);
    if (payload?.protectedPages) settingsService.setProtectedPages(payload.protectedPages);
    if (payload?.whatsapp) settingsService.updateWhatsAppSettings(payload.whatsapp);
    if (payload?.shortcuts) settingsService.updateKeyboardShortcuts(payload.shortcuts);
    if (payload?.navOrder !== undefined) settingsService.setNavOrder(payload.navOrder);
    if (payload?.navInventoryOrder !== undefined) settingsService.setNavInventoryOrder(payload.navInventoryOrder);
    if (payload?.store) {
      applyStoreBranding();
      storeBrandingService.syncShortcuts();
    }
    return { success: true };
  });

  ipcRouter.register('app:verify-pin', async (payload) => {
    return { valid: settingsService.verifyPin(payload?.pin) };
  });

  ipcRouter.register('security:verify-master-code', async (payload) => {
    return { valid: settingsService.verifyMasterCode(payload?.code) };
  });

  ipcRouter.register('security:request-master-code-change', async (payload) => {
    const { otp, phone } = settingsService.requestMasterCodeChange(payload?.newCode);
    await whatsappDirectService.sendMessage({
      phone,
      message: `🔐 رمز التحقق لتغيير الرقم السري الرئيسي لنظام (محمد السعيد):\n\n${otp}\n\nصالح لمدة 5 دقائق فقط. إذا لم تطلب هذا التغيير تجاهل الرسالة.`
    });
    return { success: true, phone };
  });

  ipcRouter.register('security:confirm-master-code-change', async (payload) => {
    return settingsService.confirmMasterCodeChange(payload?.otp);
  });

  ipcRouter.register('admin:get-categories', async (payload) => {
    const onlyActive = payload?.includeInactive ? false : true;
    return adminService.getCategories(onlyActive);
  });

  ipcRouter.register('admin:create-category', async (payload) => {
    return adminService.createCategory(payload);
  });

  ipcRouter.register('admin:update-category', async (payload) => {
    return adminService.updateCategory(payload.id, payload);
  });

  ipcRouter.register('admin:delete-category', async (payload) => {
    const id = payload?.id !== undefined ? payload.id : payload;
    return adminService.deleteCategory(id);
  });

  ipcRouter.register('admin:get-warehouses', async () => {
    return adminService.getWarehouses();
  });

  ipcRouter.register('admin:create-warehouse', async (payload) => {
    return adminService.createWarehouse(payload);
  });

  ipcRouter.register('admin:update-warehouse', async (payload) => {
    return adminService.updateWarehouse(payload.id, payload);
  });

  ipcRouter.register('admin:delete-warehouse', async (payload) => {
    const id = payload?.id !== undefined ? payload.id : payload;
    return adminService.deleteWarehouse(id);
  });

  ipcRouter.register('admin:set-default-warehouse', async (payload) => {
    return adminService.setDefaultWarehouse(payload.id);
  });

  ipcRouter.register('admin:get-sizes', async (payload) => {
    const categoryType = typeof payload === 'string' ? payload : (payload?.categoryType || payload?.category_type || payload?.code || payload?.type);
    return adminService.getSizes(categoryType);
  });

  ipcRouter.register('admin:create-size', async (payload) => {
    return adminService.createSize(payload);
  });

  ipcRouter.register('admin:update-size', async (payload) => {
    return adminService.updateSize(payload.id, payload);
  });

  ipcRouter.register('admin:delete-size', async (payload) => {
    const id = payload?.id !== undefined ? payload.id : payload;
    return adminService.deleteSize(id);
  });

  ipcRouter.register('admin:get-colors', async () => {
    return adminService.getColors();
  });

  ipcRouter.register('admin:create-color', async (payload) => {
    return adminService.createColor(payload);
  });

  ipcRouter.register('admin:update-color', async (payload) => {
    return adminService.updateColor(payload.id, payload);
  });

  ipcRouter.register('admin:delete-color', async (payload) => {
    const id = payload?.id !== undefined ? payload.id : payload;
    return adminService.deleteColor(id);
  });

  ipcRouter.register('admin:get-policies', async () => {
    return adminService.getRentalPolicies();
  });

  
  ipcRouter.register('admin:get-expense-categories', async (payload) => {
    return adminService.getExpenseCategories(payload?.onlyActive);
  });
  ipcRouter.register('admin:create-expense-category', async (payload) => {
    return adminService.createExpenseCategory(payload);
  });
  ipcRouter.register('admin:update-expense-category', async (payload) => {
    return adminService.updateExpenseCategory(payload?.id, payload);
  });
  ipcRouter.register('admin:delete-expense-category', async (payload) => {
    return adminService.deleteExpenseCategory(payload?.id);
  });

  ipcRouter.register('admin:update-policies', async (payload) => {
    return adminService.updateRentalPolicies(payload);
  });

  // Inventory Engine Handlers (Phase 6)
  ipcRouter.register('inventory:get-suit-models', async (payload) => {
    return inventoryEngineService.getSuitModels(payload?.onlyActive, payload?.categoryType, payload?.categoryId);
  });

  ipcRouter.register('inventory:create-suit-model', async (payload) => {
    return inventoryEngineService.createSuitModel(payload);
  });

  ipcRouter.register('inventory:update-suit-model', async (payload) => {
    return inventoryEngineService.updateSuitModel(payload.id, payload);
  });

  ipcRouter.register('inventory:adjust-model-quantity', async (payload) => {
    return inventoryEngineService.adjustSuitModelQuantity(payload);
  });

  ipcRouter.register('inventory:adjust-suit-model-quantity', async (payload) => {
    return inventoryEngineService.adjustSuitModelQuantity(payload);
  });

  ipcRouter.register('inventory:delete-suit-model', async (payload) => {
    return inventoryEngineService.deleteSuitModel(payload.id);
  });

  ipcRouter.register('inventory:get-suit-units', async (payload) => {
    return inventoryEngineService.getSuitUnits(payload);
  });

  ipcRouter.register('inventory:create-suit-unit', async (payload) => {
    return inventoryEngineService.createSuitUnit(payload);
  });

  ipcRouter.register('inventory:create-suit-units-batch', async (payload) => {
    return inventoryEngineService.createSuitUnitsBatch(payload);
  });

  ipcRouter.register('inventory:update-suit-unit', async (payload) => {
    return inventoryEngineService.updateSuitUnit(payload.id, payload);
  });

  ipcRouter.register('inventory:delete-suit-unit', async (payload) => {
    const id = payload?.id !== undefined ? payload.id : (payload?.unitId !== undefined ? payload.unitId : payload);
    return inventoryEngineService.deleteSuitUnit(id);
  });

  ipcRouter.register('inventory:update-unit-status', async (payload) => {
    return inventoryEngineService.updateUnitStatus(payload.unitId, payload.newStatus, payload.reason, payload.refType, payload.refId);
  });

  ipcRouter.register('inventory:get-unit-history', async (payload) => {
    if (payload?.productId) {
      return inventoryEngineService.getProductHistory(payload.productId);
    }
    const unitId = payload?.unitId || (typeof payload === 'number' ? payload : null);
    return inventoryEngineService.getUnitHistory(unitId);
  });

  ipcRouter.register('inventory:get-product-history', async (payload) => {
    const prodId = payload?.productId || payload?.id || (typeof payload === 'number' ? payload : null);
    return inventoryEngineService.getProductHistory(prodId);
  });



  ipcRouter.register('inventory:get-quantity-products', async (payload) => {
    return inventoryEngineService.getQuantityProducts(payload?.categoryType);
  });

  ipcRouter.register('inventory:create-quantity-product', async (payload) => {
    return inventoryEngineService.createQuantityProduct(payload);
  });

  ipcRouter.register('inventory:update-quantity-product', async (payload) => {
    return inventoryEngineService.updateQuantityProduct(payload.id, payload);
  });

  ipcRouter.register('inventory:delete-quantity-product', async (payload) => {
    return inventoryEngineService.deleteQuantityProduct(payload.id);
  });

  ipcRouter.register('inventory:get-product-variants', async (payload) => {
    return inventoryEngineService.getProductVariants(payload?.productId || null);
  });

  ipcRouter.register('inventory:create-product-units', async (payload) => {
    return inventoryEngineService.createProductUnits(payload);
  });

  ipcRouter.register('inventory:adjust-stock', async (payload) => {
    return inventoryEngineService.adjustStock(payload.variantId, payload.warehouseId, payload.deltaQty, payload.reason, payload.notes);
  });

  ipcRouter.register('inventory:transfer-stock', async (payload) => {
    return inventoryEngineService.transferStock(payload.variantId, payload.fromWarehouseId, payload.toWarehouseId, payload.quantity, payload.notes);
  });

  ipcRouter.register('inventory:get-stock-ledger', async (payload) => {
    return inventoryEngineService.getStockLedger(payload);
  });

  // Customer Management Handlers (Phase 7)
  ipcRouter.register('customers:get-list', async (payload) => {
    return bookingEngineService.getCustomers(payload?.search, payload?.limit, payload?.offset);
  });

  ipcRouter.register('customers:create', async (payload) => {
    return bookingEngineService.createCustomer(payload);
  });

  ipcRouter.register('customers:update', async (payload) => {
    return bookingEngineService.updateCustomer(payload.id, payload);
  });

  ipcRouter.register('customers:get-details', async (payload) => {
    const id = payload?.id || payload?.customerId || payload;
    return bookingEngineService.getCustomerDetails(id);
  });

  // Booking Engine Handlers (Phase 7)
  ipcRouter.register('booking:check-availability', async (payload) => {
    return bookingEngineService.checkUnitAvailability(payload.unitId, payload.pickupDate, payload.returnDueDate, payload.excludeBookingId || null);
  });

  ipcRouter.register('booking:create', async (payload) => {
    return bookingEngineService.createBooking(payload);
  });

  ipcRouter.register('booking:update', async (payload) => {
    return bookingEngineService.updateBooking(payload.bookingId || payload.id, payload);
  });

  ipcRouter.register('booking:get-list', async (payload) => {
    return bookingEngineService.getBookings(payload);
  });

  ipcRouter.register('booking:get-details', async (payload) => {
    const id = payload?.bookingId || payload?.id || payload;
    return bookingEngineService.getBookingDetails(id);
  });

  ipcRouter.register('booking:mark-prepared', async (payload) => {
    return bookingEngineService.markPrepared(payload.bookingId, payload.notes);
  });

  ipcRouter.register('booking:handover', async (payload) => {
    return bookingEngineService.handoverBooking(payload.bookingId, payload.depositPaidAmount, payload.remainderPaidAmount, payload.paymentMethod);
  });

  ipcRouter.register('booking:return', async (payload) => {
    return bookingEngineService.returnAndSettleBooking(payload.bookingId, payload.actualReturnDate, payload.damageFee, payload.inspectionNotes, payload.remainingPaid, payload.paymentMethod);
  });

  ipcRouter.register('booking:cancel', async (payload) => {
    return bookingEngineService.cancelBooking(payload.bookingId, payload.reason, payload.refundAdvance);
  });

  ipcRouter.register('booking:delete', async (payload) => {
    return bookingEngineService.deleteCancelledBooking(payload.bookingId);
  });

  // POS & Direct Sales Handlers (Phase 8)
  ipcRouter.register('sales:get-catalog', async (payload) => {
    return posSalesService.getSellableCatalog(payload);
  });

  ipcRouter.register('sales:lookup-barcode', async (payload) => {
    return posSalesService.lookupBarcode(payload.barcode || payload.code);
  });

  ipcRouter.register('sales:create-direct-sale', async (payload) => {
    return posSalesService.createDirectSale(payload);
  });

  ipcRouter.register('sales:update', async (payload) => {
    return posSalesService.updateDirectSale(payload || {});
  });

  ipcRouter.register('sales:get-list', async (payload) => {
    return posSalesService.getSales(payload);
  });

  ipcRouter.register('sales:get-details', async (payload) => {
    const id = payload?.id ?? payload?.saleId ?? payload;
    return posSalesService.getSaleDetails(id);
  });

  ipcRouter.register('sales:process-return', async (payload) => {
    return posSalesService.processSaleReturn(payload);
  });

  // Financial Engine & Cash Handlers (Phase 9)
  ipcRouter.register('finance:get-transactions', async (payload) => {
    return financeEngineService.getCashTransactions(payload);
  });
  ipcRouter.register('finance:get-cash-session', async (payload) => {
    return financeEngineService.getActiveCashSession(payload);
  });

  ipcRouter.register('finance:open-cash-session', async (payload) => {
    return financeEngineService.openCashSession(payload);
  });

  ipcRouter.register('finance:close-cash-session', async (payload) => {
    return financeEngineService.closeCashSession(payload);
  });

  ipcRouter.register('finance:get-sessions-list', async (payload) => {
    return financeEngineService.getSessionsList(payload);
  });

  ipcRouter.register('finance:record-expense', async (payload) => {
    return financeEngineService.recordExpense(payload);
  });

  ipcRouter.register('finance:get-expenses', async (payload) => {
    return financeEngineService.getExpenses(payload);
  });

  ipcRouter.register('finance:get-expense-categories', async () => {
    return financeEngineService.getExpenseCategories();
  });

  ipcRouter.register('finance:create-expense-category', async (payload) => {
    return financeEngineService.createExpenseCategory(payload);
  });

  ipcRouter.register('finance:record-cash-adjustment', async (payload) => {
    return financeEngineService.recordCashAdjustment(payload);
  });

  ipcRouter.register('finance:get-escrow-deposits', async () => {
    return financeEngineService.getEscrowDepositsSummary();
  });

  ipcRouter.register('finance:get-summary', async (payload) => {
    return financeEngineService.getFinancialSummary(payload);
  });

  // Employee Advances (سلف الموظفين)
  ipcRouter.register('finance:get-employees', async (payload) => {
    return financeEngineService.getEmployees(payload);
  });

  ipcRouter.register('finance:create-employee', async (payload) => {
    return financeEngineService.createEmployee(payload || {});
  });

  ipcRouter.register('finance:get-advances', async (payload) => {
    return financeEngineService.getAdvances(payload || {});
  });

  ipcRouter.register('finance:record-advance', async (payload) => {
    return financeEngineService.recordAdvance(payload || {});
  });

  ipcRouter.register('finance:repay-advance', async (payload) => {
    return financeEngineService.repayAdvance(payload || {});
  });

  ipcRouter.register('finance:get-employee-statement', async (payload) => {
    return financeEngineService.getEmployeeStatement((payload || {}).employeeId || (payload || {}).id);
  });

  ipcRouter.register('finance:settle-employee-advances', async (payload) => {
    return financeEngineService.settleEmployeeAdvances(payload || {});
  });

  // HR: Payroll / Commission / Attendance
  ipcRouter.register('finance:update-employee', async (payload) => {
    return financeEngineService.updateEmployee((payload || {}).employeeId || (payload || {}).id, payload || {});
  });
  ipcRouter.register('finance:set-attendance', async (payload) => {
    return financeEngineService.setAttendance(payload || {});
  });
  ipcRouter.register('finance:get-attendance', async (payload) => {
    return financeEngineService.getAttendance(payload || {});
  });
  ipcRouter.register('finance:get-attendance-summary', async (payload) => {
    return financeEngineService.getAttendanceSummary(payload || {});
  });
  ipcRouter.register('finance:get-employee-payroll', async (payload) => {
    return financeEngineService.getEmployeePayroll((payload || {}).employeeId || (payload || {}).id, payload || {});
  });

  // Payments Handlers
  ipcRouter.register('payments:get-list', async (payload) => {
    let sql = `
      SELECT p.*,
             COALESCE(b.customer_alias, c.name, cb.name, 'عميل') AS customer_name,
             COALESCE(c.phone, cb.phone, '-') AS customer_phone,
             b.booking_number,
             s.sale_number
      FROM payments p
      LEFT JOIN customers c ON p.customer_id = c.id
      LEFT JOIN bookings b ON (p.reference_type = 'BOOKING' AND p.reference_id = b.id)
      LEFT JOIN sales s ON (p.reference_type = 'SALE' AND p.reference_id = s.id)
      LEFT JOIN customers cb ON b.customer_id = cb.id
      WHERE 1=1
    `;
    const params = [];
    if (payload?.payment_type) {
      sql += ' AND p.payment_type = ?';
      params.push(payload.payment_type);
    }
    sql += ' ORDER BY p.id DESC LIMIT ?';
    params.push(payload?.limit || 100);
    const data = dbConnection.all(sql, params);
    return data;
  });

  ipcRouter.register('payments:collect-debt', async (payload) => {
    return bookingEngineService.collectDebt(payload);
  });

  // Tasks & Notifications Handlers (Phase 10)
  ipcRouter.register('tasks:get-list', async (payload) => {
    return tasksNotificationsService.getTasks(payload);
  });

  ipcRouter.register('tasks:create', async (payload) => {
    return tasksNotificationsService.createTask(payload);
  });

  ipcRouter.register('tasks:complete', async (payload) => {
    return tasksNotificationsService.completeTask(payload.taskId);
  });

  ipcRouter.register('tasks:generate-from-bookings', async () => {
    return tasksNotificationsService.generateTasksFromBookings();
  });

  ipcRouter.register('tasks:get-alerts', async () => {
    return tasksNotificationsService.getAlerts();
  });

  ipcRouter.register('tasks:get-returns-due', async () => {
    return tasksNotificationsService.getReturnsDue();
  });

  ipcRouter.register('notifications:get-list', async (payload) => {
    return tasksNotificationsService.getNotifications(payload);
  });

  ipcRouter.register('notifications:create', async (payload) => {
    return tasksNotificationsService.createNotification(payload);
  });

  ipcRouter.register('notifications:delete', async (payload) => {
    return tasksNotificationsService.deleteNotification(payload?.notificationId);
  });

  ipcRouter.register('notifications:clear-all', async () => {
    return tasksNotificationsService.clearAllNotifications();
  });

  ipcRouter.register('notifications:mark-read', async (payload) => {
    return tasksNotificationsService.markNotificationRead(payload.notificationId);
  });

  ipcRouter.register('whatsapp:get-templates', async () => {
    return tasksNotificationsService.getWhatsAppTemplates();
  });

  ipcRouter.register('whatsapp:update-templates', async (payload) => {
    return tasksNotificationsService.updateWhatsAppTemplates(payload);
  });

  ipcRouter.register('whatsapp:generate-link', async (payload) => {
    return tasksNotificationsService.generateWhatsAppLink(payload);
  });

  ipcRouter.register('whatsapp:get-status', async () => {
    return whatsappDirectService.getStatus();
  });

  ipcRouter.register('whatsapp:open-pairing', async () => {
    return whatsappDirectService.openPairingWindow();
  });

  ipcRouter.register('whatsapp:hide-pairing', async () => {
    return whatsappDirectService.hideWindow();
  });

  ipcRouter.register('whatsapp:disconnect', async () => {
    return whatsappDirectService.disconnect();
  });

  ipcRouter.register('whatsapp:send-direct', async (payload) => {
    return whatsappDirectService.sendMessage(payload);
  });

  ipcRouter.register('whatsapp:run-auto-alerts', async (payload) => {
    return tasksNotificationsService.runAutoAlerts(whatsappDirectService, settingsService, { manual: !!(payload && payload.manual) });
  });

  ipcRouter.register('whatsapp:get-logs', async (payload) => {
    return whatsappDirectService.getLogs(payload || {});
  });

  ipcRouter.register('whatsapp:retry-failed', async () => {
    return whatsappDirectService.retryFailedLogs();
  });

  ipcRouter.register('whatsapp:resend-log', async (payload) => {
    return whatsappDirectService.resendLog(payload?.id ?? payload?.logId);
  });

  ipcRouter.register('whatsapp:delete-log', async (payload) => {
    return whatsappDirectService.deleteLog(payload?.id ?? payload?.logId);
  });

  ipcRouter.register('whatsapp:clear-logs', async () => {
    return whatsappDirectService.clearLogs();
  });

  // Reports Engine Handlers (Phase 11)
  ipcRouter.register('reports:get-profit-loss', async (payload) => {
    return reportsEngineService.getProfitAndLoss(payload);
  });

  ipcRouter.register('reports:get-stock-summary', async () => {
    return reportsEngineService.getStockSummary();
  });

  ipcRouter.register('reports:get-occupancy', async () => {
    return reportsEngineService.getRentalOccupancy();
  });

  ipcRouter.register('reports:get-top-customers', async (payload) => {
    return reportsEngineService.getTopCustomers(payload);
  });

  ipcRouter.register('reports:get-low-stock', async () => {
    return reportsEngineService.getLowStockAlerts();
  });

  // Printing Handlers (Phase 12)
  ipcRouter.register('print:invoice', async (payload) => {
    const html = printingService.generateInvoiceA4(payload?.invoiceData || payload);
    const pageSize = payload?.pageSize || printingService.getPrintPageSize('invoice');
    if (payload?.autoPrint) {
      const cs = printingService.getCopySettings();
      return printingService.printDocument({
        html,
        printerName: payload.printerName,
        silent: payload.silent,
        pageSize,
        copies: payload.copies || cs.copies,
        copyDelayMs: payload.copyDelayMs || cs.delayMs
      });
    }
    return { success: true, html, pageSize };
  });

  ipcRouter.register('print:receipt', async (payload) => {
    const pageSize = payload?.pageSize || printingService.getPrintPageSize('receipt');
    const html = printingService.generateThermalReceipt80mm({ ...(payload?.receiptData || payload), paperSize: pageSize });
    if (payload?.autoPrint) {
      const cs = printingService.getCopySettings();
      return printingService.printDocument({
        html,
        printerName: payload.printerName,
        silent: payload.silent,
        pageSize,
        copies: payload.copies || cs.copies,
        copyDelayMs: payload.copyDelayMs || cs.delayMs
      });
    }
    return { success: true, html, pageSize };
  });

  ipcRouter.register('print:rental-contract', async (payload) => {
    const html = printingService.generateRentalContractA4(payload?.contractData || payload);
    const pageSize = payload?.pageSize || printingService.getPrintPageSize('contract');
    if (payload?.autoPrint) {
      const cs = printingService.getCopySettings();
      return printingService.printDocument({
        html,
        printerName: payload.printerName,
        silent: payload.silent,
        pageSize,
        copies: payload.copies || cs.copies,
        copyDelayMs: payload.copyDelayMs || cs.delayMs
      });
    }
    return { success: true, html, pageSize };
  });

  ipcRouter.register('print:get-templates', async () => {
    return printingService.getPrintTemplateSettings();
  });

  ipcRouter.register('print:update-templates', async (payload) => {
    return printingService.updatePrintTemplateSettings(payload);
  });

  ipcRouter.register('print:get-visual', async () => {
    return printingService.getVisualTemplateSettings();
  });

  ipcRouter.register('print:update-visual', async (payload) => {
    return printingService.updateVisualTemplateSettings(payload);
  });

  ipcRouter.register('print:preview-template', async (payload) => {
    return printingService.previewPrintTemplate(payload || {});
  });

  ipcRouter.register('print:get-printers', async () => {
    return printingService.getPrinters();
  });

  ipcRouter.register('print:document', async (payload) => {
    const cs = printingService.getCopySettings();
    return printingService.printDocument({
      html: payload?.html,
      printerName: payload?.printerName || null,
      silent: payload?.silent !== false,
      pageSize: payload?.pageSize || 'A4',
      copies: payload?.copies || cs.copies,
      copyDelayMs: payload?.copyDelayMs || cs.delayMs
    });
  });

  // Backup & Restore Handlers (Phase 13)
  ipcRouter.register('backup:create-local', async (payload) => {
    return backupEngineService.createLocalBackup(payload);
  });

  ipcRouter.register('backup:restore-local', async (payload) => {
    return backupEngineService.restoreFromBackup(payload);
  });

  ipcRouter.register('backup:verify', async (payload) => {
    return backupEngineService.verifyBackupIntegrity(payload?.filePath);
  });

  ipcRouter.register('backup:sync-google-drive', async (payload) => {
    return backupEngineService.syncGoogleDrive(payload);
  });

  ipcRouter.register('backup:gdrive-list-backups', async () => {
    return backupEngineService.listGoogleDriveBackups();
  });

  ipcRouter.register('backup:gdrive-restore', async (payload) => {
    return backupEngineService.restoreFromGoogleDrive(payload);
  });

  ipcRouter.register('backup:get-gdrive-history', async (payload) => {
    const limit = payload?.limit || 10;
    return backupEngineService.getGoogleDriveSyncHistory(limit);
  });

  ipcRouter.register('app:open-external-url', async (payload) => {
    const targetUrl = payload?.url;
    if (targetUrl && shell && shell.openExternal) {
      await shell.openExternal(targetUrl);
      return { success: true };
    }
    return { success: false };
  });

  ipcRouter.register('backup:open-gdrive-url', async (payload) => {
    const targetUrl = payload?.url || 'https://drive.google.com/drive/my-drive';
    if (shell && shell.openExternal) {
      await shell.openExternal(targetUrl);
      return { success: true };
    }
    return { success: false };
  });

  ipcRouter.register('backup:gdrive-get-status', async () => {
    return googleDriveService.getStatus();
  });

  ipcRouter.register('backup:gdrive-start-auth', async () => {
    const authUrl = googleDriveService.getAuthUrl();
    if (shell && shell.openExternal) {
      shell.openExternal(authUrl).catch(err => {
        logger.warn(`Failed to open Google auth URL externally: ${err.message}`);
      });
    }
    // شغّلflow في الخلفية — الواجهة بتتابع عبر gdrive-get-status
    googleDriveService.startOAuthFlow()
      .then(res => logger.info(`Google Drive auth flow finished: ${JSON.stringify(res)}`))
      .catch(err => logger.warn(`Google Drive auth flow ended: ${err.message}`));
    return { started: true };
  });

  ipcRouter.register('backup:gdrive-disconnect', async () => {
    return googleDriveService.disconnect();
  });

  ipcRouter.register('backup:test-gdrive-upload', async () => {
    return googleDriveService.testConnection();
  });

  ipcRouter.register('backup:connect-gdrive', async () => {
    const authUrl = googleDriveService.getAuthUrl();
    if (shell && shell.openExternal) {
      shell.openExternal(authUrl).catch(err => {
        logger.warn(`Failed to open Google auth URL externally: ${err.message}`);
      });
    }
    googleDriveService.startOAuthFlow()
      .then(res => logger.info(`Google Drive auth flow finished: ${JSON.stringify(res)}`))
      .catch(err => logger.warn(`Google Drive auth flow ended: ${err.message}`));
    return { started: true };
  });

  ipcRouter.register('backup:get-info', async () => {
    return backupEngineService.getBackupInfo();
  });

  ipcRouter.register('backup:open-folder', async () => {
    const dir = backupEngineService.getDefaultBackupDir();
    if (shell && shell.openPath) {
      const err = await shell.openPath(dir);
      if (err) {
        throw new Error(`فشل فتح المجلد: ${err}`);
      }
      return { success: true, path: dir };
    }
    return { success: false, path: dir };
  });

  ipcRouter.register('backup:select-file', async () => {
    const backupDir = backupEngineService.getDefaultBackupDir();
    if (dialog && mainWindow) {
      const result = await dialog.showOpenDialog(mainWindow, {
        title: 'اختر ملف النسخة الاحتياطية (.db)',
        defaultPath: backupDir,
        filters: [
          { name: 'SQLite Backup Files', extensions: ['db', 'sqlite', 'sqlite3'] },
          { name: 'All Files', extensions: ['*'] }
        ],
        properties: ['openFile']
      });
      if (!result.canceled && result.filePaths && result.filePaths.length > 0) {
        return { success: true, filePath: result.filePaths[0] };
      }
    }
    return { success: false, canceled: true };
  });

  ipcRouter.register('system:reset-database', async () => {
    return backupEngineService.resetDatabase();
  });

  // Auto Update Engine Handlers
  ipcRouter.register('update:check', async (payload) => {
    return updateEngineService.checkForUpdates(payload);
  });

  ipcRouter.register('update:download', async (payload) => {
    return updateEngineService.downloadUpdate(payload);
  });

  ipcRouter.register('update:apply', async (payload) => {
    return updateEngineService.applyUpdateAndRestart(payload);
  });

  ipcRouter.register('update:get-status', async () => {
    return updateEngineService.getStatus();
  });

  ipcRouter.attachToElectronIpc(ipcMain);
}

function createWindow() {
  logger.info('Initializing Main Application Window...');

  const appIconPath = process.platform === 'win32'
    ? path.join(__dirname, '..', '..', '..', 'build-resources', 'icon.ico')
    : path.join(__dirname, '..', '..', '..', 'build-resources', 'icon.png');

  mainWindow = new BrowserWindow({
    width: 1366,
    height: 768,
    minWidth: 1024,
    minHeight: 680,
    title: 'نظام إدارة محلات بيع وتأجير بدل ',
    icon: appIconPath,
    show: false,
    backgroundColor: '#121824',
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true
    }
  });

  mainWindow.once('ready-to-show', () => {
    mainWindow.maximize();
    mainWindow.show();
    mainWindow.focus();
    logger.info('Main Application Window shown successfully.');
  });

  // Security: Intercept new window requests and open securely in system browser
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    logger.warn(`Blocked in-app window creation for URL: ${url}`);
    if (url.startsWith('https://') || url.startsWith('http://') || url.startsWith('mailto:') || url.startsWith('whatsapp:') || url.startsWith('tel:')) {
      shell.openExternal(url).catch(err => {
        logger.error('Failed to open external URL:', { url, error: err.message });
      });
    }
    return { action: 'deny' };
  });

  // Security: Prevent malicious or external navigation within main frame
  mainWindow.webContents.on('will-navigate', (event, navigationUrl) => {
    const isAllowed = navigationUrl.startsWith('file://') || navigationUrl.startsWith('http://localhost:3000');
    if (!isAllowed) {
      event.preventDefault();
      logger.warn(`Blocked unauthorized navigation to: ${navigationUrl}`);
      shell.openExternal(navigationUrl).catch(err => {
        logger.error('Failed to open external navigation URL:', { url: navigationUrl, error: err.message });
      });
    }
  });

  // Load renderer
  const rendererPath = path.join(__dirname, '..', '..', 'renderer', 'index.html');
  mainWindow.loadFile(rendererPath).catch(err => {
    logger.error('Failed to load renderer HTML:', { error: err.message });
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
    logger.info('Main window closed. Cleaning up and exiting application...');
    try {
      whatsappDirectService.cleanup();
    } catch (_) {}
    app.quit();
  });

  applyStoreBranding();
  storeBrandingService.syncShortcuts();
}

if (app) {
  app.whenReady().then(() => {
    logger.info('Electron Application Ready. Initializing Database Schema...');
    try {
      dbConnection.connect();
      logger.info('Database connection established and all tables verified.');
    } catch (dbErr) {
      logger.error('CRITICAL: Database startup initialization failed:', { error: dbErr.message, stack: dbErr.stack });
    }

  logger.info('Registering IPC handlers and creating window...');
  registerCoreHandlers();
  createWindow();

  // Pre-initialize background WhatsApp Web session
  try {
    whatsappDirectService.onReadyCallback = () => {
      logger.info('Notifying renderer that WhatsApp pairing is complete!');
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('whatsapp:paired', { isReady: true });
      }
    };
    whatsappDirectService.getOrCreateWindow();
  } catch (waErr) {
    logger.warn(`Could not pre-initialize background WhatsApp session: ${waErr.message}`);
  }

  // Periodic automated WhatsApp alerts engine (every 30 minutes)
  const autoAlertsTimer = setInterval(() => {
    try {
      tasksNotificationsService.runAutoAlerts(whatsappDirectService, settingsService).catch(err => {
        logger.warn('Periodic auto WhatsApp alerts check failed:', err.message);
      });
    } catch (_) {}
  }, 30 * 60 * 1000);

  // Initial check 45 seconds after launch to allow WhatsApp Web to restore session
  setTimeout(() => {
    try {
      tasksNotificationsService.runAutoAlerts(whatsappDirectService, settingsService).catch(() => {});
    } catch (_) {}
  }, 45 * 1000);

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});
}

if (app) {
  app.on('before-quit', () => {
    try {
      whatsappDirectService.cleanup();
    } catch (_) {}
    try {
      storeBrandingService.scheduleExeRebrand();
    } catch (_) {}
  });
}

if (app) {
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      logger.info('All windows closed. Quitting application.');
      app.quit();
    }
  });
}

process.on('uncaughtException', (err) => {
  logger.error('Uncaught Exception in Main Process:', { error: err.message, stack: err.stack });
});

process.on('unhandledRejection', (reason) => {
  logger.error('Unhandled Promise Rejection in Main Process:', { reason: String(reason) });
});

module.exports = { createWindow, registerCoreHandlers };
