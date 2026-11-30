import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { AdminExpensesController } from './admin-expenses.controller.js';
import { AdminFinanceController } from './admin-finance.controller.js';
import { AdminInvoicesController } from './admin-invoices.controller.js';
import { ExpensesService } from './expenses.service.js';
import { FinanceReportsService } from './finance-reports.service.js';
import { InvoicesService } from './invoices.service.js';

@Module({
  imports: [NotificationsModule],
  controllers: [AdminFinanceController, AdminInvoicesController, AdminExpensesController],
  providers: [InvoicesService, ExpensesService, FinanceReportsService],
  exports: [InvoicesService, ExpensesService, FinanceReportsService],
})
export class FinanceModule {}
