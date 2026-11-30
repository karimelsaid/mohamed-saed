import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { computeDocumentTotals } from '../../common/utils/document-totals.js';
import { nextDocumentNumber } from '../../common/utils/document-sequence.js';
import { Prisma } from '../../generated/prisma/client.js';
import { InvoiceStatus, PaymentMethod, TransactionType } from '../../generated/prisma/enums.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  CreateInvoiceDto,
  ListInvoicesQueryDto,
  RecordTransactionDto,
  UpdateInvoiceDto,
} from './dto/finance.dto.js';

const TIMELINE_LIMIT = 100;
const OVERDUE_BATCH = 200;

const INVOICE_LIST_INCLUDE = {
  client: { select: { id: true, name: true, company: true, email: true } },
  _count: { select: { items: true, transactions: true } },
} satisfies Prisma.InvoiceInclude;

const INVOICE_DETAIL_INCLUDE = {
  client: {
    select: { id: true, name: true, company: true, email: true, phone: true },
  },
  createdBy: { select: { id: true, name: true } },
  items: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] },
  transactions: {
    orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
    include: {
      createdBy: { select: { id: true, name: true } },
      reversesTransaction: { select: { id: true, amountMinor: true } },
    },
  },
} satisfies Prisma.InvoiceInclude;

@Injectable()
export class InvoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async list(query: ListInvoicesQueryDto) {
    await this.markOverdue();

    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();

    const where: Prisma.InvoiceWhereInput = {
      deletedAt: null,
      ...(query.status ? { status: query.status } : {}),
      ...(query.clientId ? { clientId: query.clientId } : {}),
      ...(search
        ? {
            OR: [
              { number: { contains: search, mode: 'insensitive' } },
              { titleAr: { contains: search, mode: 'insensitive' } },
              { titleEn: { contains: search, mode: 'insensitive' } },
              { client: { name: { contains: search, mode: 'insensitive' } } },
              { client: { company: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [total, rows] = await Promise.all([
      this.prisma.invoice.count({ where }),
      this.prisma.invoice.findMany({
        where,
        include: INVOICE_LIST_INCLUDE,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);

    const paidByInvoice = await this.paidByInvoice(rows.map((row) => row.id));

    const items = rows.map(({ _count, ...invoice }) => {
      const paidMinor = paidByInvoice.get(invoice.id) ?? 0n;

      return {
        ...invoice,
        itemsCount: _count.items,
        transactionsCount: _count.transactions,
        paidMinor,
        balanceMinor: balanceFor(invoice.status, invoice.totalMinor, paidMinor),
      };
    });

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
    };
  }

  async getById(id: string) {
    await this.markOverdue();

    const [invoice, activity] = await Promise.all([
      this.prisma.invoice.findFirst({
        where: { id, deletedAt: null },
        include: INVOICE_DETAIL_INCLUDE,
      }),
      this.prisma.activityLog.findMany({
        where: { entityType: 'Invoice', entityId: id },
        orderBy: { createdAt: 'desc' },
        take: TIMELINE_LIMIT,
        include: { actor: { select: { id: true, name: true } } },
      }),
    ]);

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    const paidMinor = sumTransactions(invoice.transactions);

    return {
      ...invoice,
      paidMinor,
      balanceMinor: balanceFor(invoice.status, invoice.totalMinor, paidMinor),
      timeline: activity.map((entry) => ({
        id: entry.id,
        action: entry.action,
        metadata: entry.metadata,
        actor: entry.actor,
        createdAt: entry.createdAt,
      })),
    };
  }

  async create(dto: CreateInvoiceDto, actorId: string) {
    await this.requireClient(dto.clientId);

    const totals = computeDocumentTotals(dto.items, dto.discountMinor ?? 0, dto.taxRateBps ?? 0);
    const issueDate = parseOptionalDate(dto.issueDate, 'issueDate');
    const dueDate = parseOptionalDate(dto.dueDate, 'dueDate');
    assertDateOrder(issueDate, dueDate);

    const invoice = await this.prisma.$transaction(async (tx) => {
      const number = await nextDocumentNumber(tx, 'invoice', 'INV');

      const created = await tx.invoice.create({
        data: {
          number,
          clientId: dto.clientId,
          titleAr: dto.titleAr,
          titleEn: dto.titleEn,
          notesAr: dto.notesAr ?? null,
          notesEn: dto.notesEn ?? null,
          currency: dto.currency ?? 'EGP',
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxRateBps: totals.taxRateBps,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          issueDate,
          dueDate,
          createdById: actorId,
          items: { create: totals.items },
        },
        include: INVOICE_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'invoice.created',
          entityType: 'Invoice',
          entityId: created.id,
          actorId,
          metadata: {
            number: created.number,
            totalMinor: created.totalMinor.toString(),
            currency: created.currency,
          },
        },
      });

      return created;
    });

    return this.getById(invoice.id);
  }

  async update(id: string, dto: UpdateInvoiceDto, actorId: string) {
    const existing = await this.requireInvoice(id);

    if (existing.status !== 'DRAFT') {
      throw new ConflictException('Only draft invoices can be edited');
    }

    const items =
      dto.items ??
      existing.items.map((item) => ({
        descriptionAr: item.descriptionAr,
        descriptionEn: item.descriptionEn,
        quantity: item.quantity,
        unitPriceMinor: Number(item.unitPriceMinor),
        sortOrder: item.sortOrder,
      }));

    const totals = computeDocumentTotals(
      items,
      dto.discountMinor ?? Number(existing.discountMinor),
      dto.taxRateBps ?? existing.taxRateBps,
    );

    const issueDate =
      dto.issueDate === undefined
        ? existing.issueDate
        : parseOptionalDate(dto.issueDate, 'issueDate');
    const dueDate =
      dto.dueDate === undefined ? existing.dueDate : parseOptionalDate(dto.dueDate, 'dueDate');
    assertDateOrder(issueDate, dueDate);

    const invoice = await this.prisma.$transaction(async (tx) => {
      if (dto.items) {
        await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
      }

      const updated = await tx.invoice.update({
        where: { id },
        data: {
          ...(dto.titleAr !== undefined ? { titleAr: dto.titleAr } : {}),
          ...(dto.titleEn !== undefined ? { titleEn: dto.titleEn } : {}),
          ...(dto.notesAr !== undefined ? { notesAr: dto.notesAr } : {}),
          ...(dto.notesEn !== undefined ? { notesEn: dto.notesEn } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          issueDate,
          dueDate,
          subtotalMinor: totals.subtotalMinor,
          discountMinor: totals.discountMinor,
          taxRateBps: totals.taxRateBps,
          taxMinor: totals.taxMinor,
          totalMinor: totals.totalMinor,
          ...(dto.items ? { items: { create: totals.items } } : {}),
        },
        include: INVOICE_DETAIL_INCLUDE,
      });

      await tx.activityLog.create({
        data: {
          action: 'invoice.updated',
          entityType: 'Invoice',
          entityId: id,
          actorId,
          metadata: {
            number: updated.number,
            totalMinor: updated.totalMinor.toString(),
            itemsReplaced: Boolean(dto.items),
          },
        },
      });

      return updated;
    });

    return this.getById(invoice.id);
  }

  async issue(id: string, actorId: string) {
    const existing = await this.requireInvoice(id);

    if (existing.status !== 'DRAFT') {
      throw new ConflictException('Only draft invoices can be issued');
    }

    const now = new Date();
    const issueDate = existing.issueDate ?? now;
    const status = deriveStatus({
      totalMinor: existing.totalMinor,
      paidMinor: 0n,
      dueDate: existing.dueDate,
      currentStatus: 'ISSUED',
      now,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id },
        data: {
          status,
          issueDate,
          issuedAt: now,
          paidAt: status === 'PAID' ? now : null,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'invoice.issued',
          entityType: 'Invoice',
          entityId: id,
          actorId,
          metadata: {
            number: existing.number,
            totalMinor: existing.totalMinor.toString(),
            dueDate: existing.dueDate?.toISOString() ?? null,
          },
        },
      });

      if (status === 'OVERDUE') {
        await tx.activityLog.create({
          data: {
            action: 'invoice.overdue',
            entityType: 'Invoice',
            entityId: id,
            actorId,
            metadata: { number: existing.number },
          },
        });
      }
    });

    return this.getById(id);
  }

  async voidInvoice(id: string, actorId: string) {
    const existing = await this.requireInvoice(id);

    if (existing.status === 'VOID') {
      throw new ConflictException('This invoice is already void');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id },
        data: { status: 'VOID', voidedAt: new Date(), paidAt: null },
      });

      await tx.activityLog.create({
        data: {
          action: 'invoice.voided',
          entityType: 'Invoice',
          entityId: id,
          actorId,
          metadata: { number: existing.number, previousStatus: existing.status },
        },
      });
    });

    return this.getById(id);
  }

  async remove(id: string, actorId: string) {
    const existing = await this.requireInvoice(id);

    if (existing.status !== 'DRAFT') {
      throw new ConflictException('Issued invoices cannot be deleted; void them instead');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id }, data: { deletedAt: new Date() } });

      await tx.activityLog.create({
        data: {
          action: 'invoice.deleted',
          entityType: 'Invoice',
          entityId: id,
          actorId,
          metadata: { number: existing.number },
        },
      });
    });

    return { id, deleted: true };
  }

  async recordTransaction(
    id: string,
    dto: RecordTransactionDto,
    actorId: string,
    idempotencyKey?: string,
  ) {
    const key = idempotencyKey?.trim();

    if (key !== undefined && key !== '') {
      if (key.length < 8 || key.length > 120) {
        throw new BadRequestException('Idempotency-Key must be between 8 and 120 characters');
      }
    }

    const normalizedKey = key ? key : undefined;

    if (normalizedKey) {
      const existing = await this.prisma.transaction.findUnique({
        where: { idempotencyKey: normalizedKey },
        select: { id: true, invoiceId: true },
      });

      if (existing) {
        if (existing.invoiceId !== id) {
          throw new ConflictException('This idempotency key was used for another invoice');
        }

        return this.getById(id);
      }
    }

    const invoice = await this.requireInvoice(id);

    if (invoice.status === 'DRAFT') {
      throw new ConflictException('Issue the invoice before recording transactions');
    }

    if (invoice.status === 'VOID') {
      throw new ConflictException('Voided invoices cannot receive transactions');
    }

    const paidMinor = await this.currentPaid(id);
    const { amountMinor, method, reversesTransactionId } = await this.resolveTransaction(
      invoice.id,
      dto,
      paidMinor,
      invoice.totalMinor,
    );

    const newPaid = paidMinor + amountMinor;

    if (newPaid < 0n) {
      throw new BadRequestException('This transaction would make the paid amount negative');
    }

    if (newPaid > invoice.totalMinor) {
      throw new BadRequestException('The transaction exceeds the invoice balance');
    }

    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();

    if (Number.isNaN(occurredAt.getTime())) {
      throw new BadRequestException('occurredAt must be a valid date');
    }

    const now = new Date();
    const status = deriveStatus({
      totalMinor: invoice.totalMinor,
      paidMinor: newPaid,
      dueDate: invoice.dueDate,
      currentStatus: invoice.status,
      now,
    });

    try {
      await this.prisma.$transaction(async (tx) => {
        const transaction = await tx.transaction.create({
          data: {
            invoiceId: id,
            type: dto.type,
            method,
            amountMinor,
            currency: invoice.currency,
            occurredAt,
            reference: dto.reference?.trim() || null,
            note: dto.note?.trim() || null,
            reversesTransactionId,
            idempotencyKey: normalizedKey ?? null,
            createdById: actorId,
          },
        });

        await tx.invoice.update({
          where: { id },
          data: {
            status,
            paidAt: status === 'PAID' ? (invoice.paidAt ?? now) : null,
          },
        });

        await tx.activityLog.create({
          data: {
            action: transactionAction(dto.type),
            entityType: 'Invoice',
            entityId: id,
            actorId,
            metadata: {
              number: invoice.number,
              transactionId: transaction.id,
              type: transaction.type,
              amountMinor: transaction.amountMinor.toString(),
              currency: transaction.currency,
              method: transaction.method,
              reference: transaction.reference,
              reversesTransactionId: transaction.reversesTransactionId,
            },
          },
        });
      });
    } catch (error) {
      // A concurrent request with the same idempotency key hit the unique
      // constraint. Returning the stored result keeps retries safe.
      if (normalizedKey && isUniqueConstraintError(error)) {
        return this.getById(id);
      }

      throw error;
    }

    if (invoice.status !== 'PAID' && status === 'PAID') {
      await this.notifications.notify({
        type: 'INVOICE_PAID',
        titleAr: 'تم سداد فاتورة بالكامل',
        titleEn: 'Invoice fully paid',
        bodyAr: `${invoice.number} — ${invoice.titleAr}`,
        bodyEn: `${invoice.number} — ${invoice.titleEn}`,
        link: `/admin/invoices/${id}`,
        metadata: { invoiceId: id, number: invoice.number },
      });
    }

    return this.getById(id);
  }

  // ---------------------------------------------------------------- helpers

  private async resolveTransaction(
    invoiceId: string,
    dto: RecordTransactionDto,
    paidMinor: bigint,
    totalMinor: bigint,
  ): Promise<{
    amountMinor: bigint;
    method: PaymentMethod | null;
    reversesTransactionId: string | null;
  }> {
    const amount = dto.amountMinor;

    if (dto.type === 'REVERSAL') {
      if (!dto.reversesTransactionId) {
        throw new BadRequestException('reversesTransactionId is required for a reversal');
      }

      const original = await this.prisma.transaction.findFirst({
        where: {
          id: dto.reversesTransactionId,
          invoiceId,
          type: 'PAYMENT',
        },
        include: { reversedBy: { select: { id: true } } },
      });

      if (!original) {
        throw new NotFoundException('The payment to reverse was not found on this invoice');
      }

      if (original.reversedBy) {
        throw new ConflictException('This payment has already been reversed');
      }

      return {
        amountMinor: -original.amountMinor,
        method: original.method,
        reversesTransactionId: original.id,
      };
    }

    if (amount === undefined || amount === null) {
      throw new BadRequestException('amountMinor is required');
    }

    if (amount === 0) {
      throw new BadRequestException('amountMinor cannot be zero');
    }

    if (dto.type === 'ADJUSTMENT') {
      return {
        amountMinor: BigInt(amount),
        method: dto.method ?? null,
        reversesTransactionId: null,
      };
    }

    if (amount < 0) {
      throw new BadRequestException('amountMinor must be positive');
    }

    if (dto.type === 'PAYMENT' && paidMinor >= totalMinor) {
      throw new ConflictException('This invoice is already fully paid');
    }

    return {
      amountMinor: dto.type === 'PAYMENT' ? BigInt(amount) : -BigInt(amount),
      method: dto.method ?? null,
      reversesTransactionId: null,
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

  private async currentPaid(invoiceId: string) {
    const result = await this.prisma.transaction.aggregate({
      where: { invoiceId },
      _sum: { amountMinor: true },
    });

    return result._sum.amountMinor ?? 0n;
  }

  private async requireInvoice(id: string) {
    const invoice = await this.prisma.invoice.findFirst({
      where: { id, deletedAt: null },
      include: { items: { orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }] } },
    });

    if (!invoice) {
      throw new NotFoundException('Invoice not found');
    }

    return invoice;
  }

  private async requireClient(id: string) {
    const client = await this.prisma.client.findFirst({
      where: { id, deletedAt: null },
      select: { id: true },
    });

    if (!client) {
      throw new NotFoundException('Client not found');
    }
  }

  private async markOverdue() {
    const stale = await this.prisma.invoice.findMany({
      where: {
        deletedAt: null,
        status: { in: ['ISSUED', 'PARTIALLY_PAID'] },
        dueDate: { not: null, lt: new Date() },
      },
      select: { id: true, number: true },
      take: OVERDUE_BATCH,
    });

    if (!stale.length) {
      return;
    }

    await this.prisma.$transaction(async (tx) => {
      for (const invoice of stale) {
        const result = await tx.invoice.updateMany({
          where: { id: invoice.id, status: { in: ['ISSUED', 'PARTIALLY_PAID'] } },
          data: { status: 'OVERDUE' },
        });

        if (result.count > 0) {
          await tx.activityLog.create({
            data: {
              action: 'invoice.overdue',
              entityType: 'Invoice',
              entityId: invoice.id,
              actorId: null,
              metadata: { number: invoice.number },
            },
          });
        }
      }
    });
  }
}

function deriveStatus(input: {
  totalMinor: bigint;
  paidMinor: bigint;
  dueDate: Date | null;
  currentStatus: InvoiceStatus;
  now: Date;
}): InvoiceStatus {
  if (input.currentStatus === 'VOID' || input.currentStatus === 'DRAFT') {
    return input.currentStatus;
  }

  if (input.paidMinor >= input.totalMinor) {
    return 'PAID';
  }

  if (input.dueDate && input.dueDate.getTime() < input.now.getTime()) {
    return 'OVERDUE';
  }

  return input.paidMinor > 0n ? 'PARTIALLY_PAID' : 'ISSUED';
}

function sumTransactions(transactions: { amountMinor: bigint }[]): bigint {
  return transactions.reduce((total, transaction) => total + transaction.amountMinor, 0n);
}

/**
 * A void invoice is no longer owed, so its reported balance is always zero even
 * when historical payments or refunds remain in the ledger.
 */
function balanceFor(status: InvoiceStatus, totalMinor: bigint, paidMinor: bigint): bigint {
  return status === 'VOID' ? 0n : totalMinor - paidMinor;
}

function parseOptionalDate(value: string | null | undefined, field: string) {
  if (value === undefined || value === null || value === '') {
    return null;
  }

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }

  return date;
}

function assertDateOrder(issueDate: Date | null, dueDate: Date | null) {
  if (issueDate && dueDate && dueDate.getTime() < issueDate.getTime()) {
    throw new BadRequestException('dueDate cannot be earlier than issueDate');
  }
}

function transactionAction(type: TransactionType) {
  switch (type) {
    case 'PAYMENT':
      return 'invoice.payment_recorded';
    case 'REFUND':
      return 'invoice.refund_recorded';
    case 'REVERSAL':
      return 'invoice.reversal_recorded';
    case 'ADJUSTMENT':
      return 'invoice.adjustment_recorded';
  }
}

function isUniqueConstraintError(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}
