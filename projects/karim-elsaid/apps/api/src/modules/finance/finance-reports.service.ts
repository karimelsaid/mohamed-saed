import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';

@Injectable()
export class FinanceReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Cash collected is derived from the transaction ledger, never from invoice
   * totals. Outstanding and overdue are point-in-time balances of live invoices.
   */
  async summary(fromInput?: string, toInput?: string) {
    const { from, to } = resolveRange(fromInput, toInput);
    const now = new Date();

    const [invoices, periodTransactions, expenseAggregate] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { deletedAt: null, status: { notIn: ['DRAFT', 'VOID'] } },
        select: { id: true, totalMinor: true, dueDate: true },
      }),
      this.prisma.transaction.findMany({
        where: { occurredAt: { gte: from, lte: to } },
        select: { amountMinor: true },
      }),
      this.prisma.expense.aggregate({
        where: { deletedAt: null, incurredAt: { gte: from, lte: to } },
        _sum: { amountMinor: true },
        _count: { _all: true },
      }),
    ]);

    const paidByInvoice = await this.paidByInvoice(invoices.map((invoice) => invoice.id));

    let outstandingMinor = 0n;
    let overdueMinor = 0n;
    let openInvoices = 0;
    let overdueInvoices = 0;

    for (const invoice of invoices) {
      const paid = paidByInvoice.get(invoice.id) ?? 0n;
      const balance = invoice.totalMinor - paid;

      if (balance <= 0n) {
        continue;
      }

      outstandingMinor += balance;
      openInvoices += 1;

      if (invoice.dueDate && invoice.dueDate.getTime() < now.getTime()) {
        overdueMinor += balance;
        overdueInvoices += 1;
      }
    }

    const collectedMinor = periodTransactions.reduce(
      (total, transaction) => total + transaction.amountMinor,
      0n,
    );
    const expensesMinor = expenseAggregate._sum.amountMinor ?? 0n;

    return {
      from,
      to,
      currency: 'EGP',
      collectedMinor,
      expensesMinor,
      netMinor: collectedMinor - expensesMinor,
      outstandingMinor,
      overdueMinor,
      openInvoices,
      overdueInvoices,
      invoices: invoices.length,
      transactionsCount: periodTransactions.length,
      expensesCount: expenseAggregate._count._all,
    };
  }

  async monthly(yearInput?: number) {
    const year = yearInput ?? new Date().getFullYear();

    if (!Number.isInteger(year) || year < 2000 || year > 2100) {
      throw new BadRequestException('year must be between 2000 and 2100');
    }

    const from = new Date(Date.UTC(year, 0, 1, 0, 0, 0));
    const to = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));

    const [transactions, expenses] = await Promise.all([
      this.prisma.transaction.findMany({
        where: { occurredAt: { gte: from, lte: to } },
        select: { amountMinor: true, occurredAt: true },
      }),
      this.prisma.expense.findMany({
        where: { deletedAt: null, incurredAt: { gte: from, lte: to } },
        select: { amountMinor: true, incurredAt: true },
      }),
    ]);

    const buckets = Array.from({ length: 12 }, (_, index) => ({
      month: `${year}-${String(index + 1).padStart(2, '0')}`,
      collectedMinor: 0n,
      expensesMinor: 0n,
    }));

    for (const transaction of transactions) {
      buckets[transaction.occurredAt.getUTCMonth()].collectedMinor += transaction.amountMinor;
    }

    for (const expense of expenses) {
      buckets[expense.incurredAt.getUTCMonth()].expensesMinor += expense.amountMinor;
    }

    return {
      year,
      currency: 'EGP',
      months: buckets.map((bucket) => ({
        month: bucket.month,
        collectedMinor: bucket.collectedMinor,
        expensesMinor: bucket.expensesMinor,
        netMinor: bucket.collectedMinor - bucket.expensesMinor,
      })),
    };
  }

  private async paidByInvoice(ids: string[]) {
    if (ids.length === 0) {
      return new Map<string, bigint>();
    }

    const rows = await this.prisma.transaction.groupBy({
      by: ['invoiceId'],
      where: { invoiceId: { in: ids } },
      _sum: { amountMinor: true },
    });

    return new Map(rows.map((row) => [row.invoiceId, row._sum.amountMinor ?? 0n]));
  }
}

function resolveRange(fromInput?: string, toInput?: string) {
  const now = new Date();
  const defaultFrom = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const from = fromInput ? new Date(fromInput) : defaultFrom;
  const to = toInput ? new Date(toInput) : now;

  if (Number.isNaN(from.getTime())) {
    throw new BadRequestException('from must be a valid date');
  }

  if (Number.isNaN(to.getTime())) {
    throw new BadRequestException('to must be a valid date');
  }

  if (from.getTime() > to.getTime()) {
    throw new BadRequestException('from cannot be later than to');
  }

  return { from, to };
}
