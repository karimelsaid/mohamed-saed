import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service.js';
import { FinanceReportsService } from '../finance/finance-reports.service.js';

const MAX_RANGE_DAYS = 366;
const OPEN_TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'BLOCKED'] as const;

@Injectable()
export class AnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly finance: FinanceReportsService,
  ) {}

  async summary(fromInput?: string, toInput?: string) {
    const { from, to } = resolveRange(fromInput, toInput);
    const now = new Date();

    const [
      finance,
      leadStatusGroups,
      leadSourceGroups,
      leadDates,
      transactions,
      expenses,
      deliveryGroups,
      openTasks,
      overdueTasks,
      completedTasks,
      articleGroups,
      publishedInRange,
      media,
    ] = await Promise.all([
      this.finance.summary(from.toISOString(), to.toISOString()),
      this.prisma.lead.groupBy({
        by: ['status'],
        where: { createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      this.prisma.lead.groupBy({
        by: ['source'],
        where: { createdAt: { gte: from, lte: to } },
        _count: { _all: true },
      }),
      this.prisma.lead.findMany({
        where: { createdAt: { gte: from, lte: to } },
        select: { createdAt: true },
      }),
      this.prisma.transaction.findMany({
        where: { occurredAt: { gte: from, lte: to } },
        select: { amountMinor: true, occurredAt: true },
      }),
      this.prisma.expense.findMany({
        where: { deletedAt: null, incurredAt: { gte: from, lte: to } },
        select: { amountMinor: true, incurredAt: true },
      }),
      this.prisma.deliveryProject.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.task.count({
        where: { deletedAt: null, status: { in: [...OPEN_TASK_STATUSES] } },
      }),
      this.prisma.task.count({
        where: {
          deletedAt: null,
          status: { in: [...OPEN_TASK_STATUSES] },
          dueAt: { not: null, lt: now },
        },
      }),
      this.prisma.task.count({
        where: { deletedAt: null, completedAt: { gte: from, lte: to } },
      }),
      this.prisma.article.groupBy({
        by: ['status'],
        where: { deletedAt: null },
        _count: { _all: true },
      }),
      this.prisma.article.count({
        where: { deletedAt: null, publishedAt: { gte: from, lte: to } },
      }),
      this.prisma.media.count({ where: { deletedAt: null } }),
    ]);

    const leadCount = (status: string) =>
      leadStatusGroups.find((group) => group.status === status)?._count._all ?? 0;

    const leadsInRange = leadStatusGroups.reduce((total, group) => total + group._count._all, 0);
    const wonInRange = leadCount('WON');
    const series = buildSeries(from, to, leadDates, transactions, expenses);

    return {
      range: { from, to },
      currency: 'EGP',
      leads: {
        total: leadsInRange,
        new: leadCount('NEW'),
        contacted: leadCount('CONTACTED'),
        qualified: leadCount('QUALIFIED'),
        won: wonInRange,
        lost: leadCount('LOST'),
        conversionRate:
          leadsInRange === 0 ? 0 : Math.round((wonInRange / leadsInRange) * 1_000) / 10,
        bySource: leadSourceGroups
          .map((group) => ({ source: group.source, count: group._count._all }))
          .sort((a, b) => b.count - a.count),
        open: leadCount('NEW') + leadCount('CONTACTED') + leadCount('QUALIFIED'),
      },
      finance: {
        collectedMinor: finance.collectedMinor,
        expensesMinor: finance.expensesMinor,
        netMinor: finance.netMinor,
        outstandingMinor: finance.outstandingMinor,
        overdueMinor: finance.overdueMinor,
        invoices: finance.invoices,
        openInvoices: finance.openInvoices,
        overdueInvoices: finance.overdueInvoices,
        transactionsCount: finance.transactionsCount,
        expensesCount: finance.expensesCount,
      },
      delivery: {
        total: deliveryGroups.reduce((total, group) => total + group._count._all, 0),
        active:
          (deliveryGroups.find((group) => group.status === 'ACTIVE')?._count._all ?? 0) +
          (deliveryGroups.find((group) => group.status === 'ON_HOLD')?._count._all ?? 0),
        completed: deliveryGroups.find((group) => group.status === 'COMPLETED')?._count._all ?? 0,
      },
      tasks: {
        open: openTasks,
        overdue: overdueTasks,
        completedInRange: completedTasks,
      },
      content: {
        articles: articleGroups.reduce((total, group) => total + group._count._all, 0),
        published: articleGroups.find((group) => group.status === 'PUBLISHED')?._count._all ?? 0,
        drafts: articleGroups.find((group) => group.status === 'DRAFT')?._count._all ?? 0,
        scheduled: articleGroups.find((group) => group.status === 'SCHEDULED')?._count._all ?? 0,
        publishedInRange,
        media,
      },
      series,
    };
  }

  async exportCsv(fromInput?: string, toInput?: string) {
    const summary = await this.summary(fromInput, toInput);
    const rows: string[][] = [
      ['section', 'metric', 'value'],
      ['range', 'from', summary.range.from.toISOString()],
      ['range', 'to', summary.range.to.toISOString()],
      ['leads', 'total', String(summary.leads.total)],
      ['leads', 'new', String(summary.leads.new)],
      ['leads', 'contacted', String(summary.leads.contacted)],
      ['leads', 'qualified', String(summary.leads.qualified)],
      ['leads', 'won', String(summary.leads.won)],
      ['leads', 'lost', String(summary.leads.lost)],
      ['leads', 'conversion_rate_percent', String(summary.leads.conversionRate)],
      ['leads', 'open', String(summary.leads.open)],
      ...summary.leads.bySource.map((row) => ['leads', `source_${row.source}`, String(row.count)]),
      ['finance', 'collected_minor', summary.finance.collectedMinor.toString()],
      ['finance', 'expenses_minor', summary.finance.expensesMinor.toString()],
      ['finance', 'net_minor', summary.finance.netMinor.toString()],
      ['finance', 'outstanding_minor', summary.finance.outstandingMinor.toString()],
      ['finance', 'overdue_minor', summary.finance.overdueMinor.toString()],
      ['finance', 'invoices', String(summary.finance.invoices)],
      ['finance', 'open_invoices', String(summary.finance.openInvoices)],
      ['finance', 'overdue_invoices', String(summary.finance.overdueInvoices)],
      ['delivery', 'total', String(summary.delivery.total)],
      ['delivery', 'active', String(summary.delivery.active)],
      ['delivery', 'completed', String(summary.delivery.completed)],
      ['tasks', 'open', String(summary.tasks.open)],
      ['tasks', 'overdue', String(summary.tasks.overdue)],
      ['tasks', 'completed_in_range', String(summary.tasks.completedInRange)],
      ['content', 'articles', String(summary.content.articles)],
      ['content', 'published', String(summary.content.published)],
      ['content', 'drafts', String(summary.content.drafts)],
      ['content', 'scheduled', String(summary.content.scheduled)],
      ['content', 'published_in_range', String(summary.content.publishedInRange)],
      ['content', 'media', String(summary.content.media)],
      ...summary.series.map((row) => [
        'series',
        row.date,
        `${row.leads},${row.collectedMinor},${row.expensesMinor}`,
      ]),
    ];

    return { rows, summary };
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

  const days = Math.ceil((to.getTime() - from.getTime()) / 86_400_000) + 1;

  if (days > MAX_RANGE_DAYS) {
    throw new BadRequestException(`range cannot exceed ${MAX_RANGE_DAYS} days`);
  }

  return { from, to };
}

function buildSeries(
  from: Date,
  to: Date,
  leads: Array<{ createdAt: Date }>,
  transactions: Array<{ amountMinor: bigint; occurredAt: Date }>,
  expenses: Array<{ amountMinor: bigint; incurredAt: Date }>,
) {
  const buckets = new Map<
    string,
    { date: string; leads: number; collectedMinor: bigint; expensesMinor: bigint }
  >();
  const cursor = new Date(Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate()));

  while (cursor.getTime() <= to.getTime()) {
    const key = cursor.toISOString().slice(0, 10);
    buckets.set(key, { date: key, leads: 0, collectedMinor: 0n, expensesMinor: 0n });
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }

  for (const lead of leads) {
    const bucket = buckets.get(lead.createdAt.toISOString().slice(0, 10));

    if (bucket) {
      bucket.leads += 1;
    }
  }

  for (const transaction of transactions) {
    const bucket = buckets.get(transaction.occurredAt.toISOString().slice(0, 10));

    if (bucket) {
      bucket.collectedMinor += transaction.amountMinor;
    }
  }

  for (const expense of expenses) {
    const bucket = buckets.get(expense.incurredAt.toISOString().slice(0, 10));

    if (bucket) {
      bucket.expensesMinor += expense.amountMinor;
    }
  }

  return [...buckets.values()];
}
