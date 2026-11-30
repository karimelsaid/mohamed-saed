import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {
  CreateExpenseCategoryDto,
  CreateExpenseDto,
  ListExpensesQueryDto,
  UpdateExpenseCategoryDto,
  UpdateExpenseDto,
} from './dto/finance.dto.js';

@Injectable()
export class ExpensesService {
  constructor(private readonly prisma: PrismaService) {}

  async listCategories() {
    return this.prisma.expenseCategory.findMany({
      where: { deletedAt: null },
      orderBy: [{ isActive: 'desc' }, { nameEn: 'asc' }],
    });
  }

  async createCategory(dto: CreateExpenseCategoryDto, actorId: string) {
    return this.prisma.$transaction(async (tx) => {
      const category = await tx.expenseCategory.create({
        data: {
          nameAr: dto.nameAr.trim(),
          nameEn: dto.nameEn.trim(),
          color: dto.color?.trim() || null,
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'expense_category.created',
          entityType: 'ExpenseCategory',
          entityId: category.id,
          actorId,
          metadata: { nameEn: category.nameEn },
        },
      });

      return category;
    });
  }

  async updateCategory(id: string, dto: UpdateExpenseCategoryDto, actorId: string) {
    const existing = await this.requireCategory(id);

    return this.prisma.$transaction(async (tx) => {
      const category = await tx.expenseCategory.update({
        where: { id },
        data: {
          ...(dto.nameAr !== undefined ? { nameAr: dto.nameAr.trim() } : {}),
          ...(dto.nameEn !== undefined ? { nameEn: dto.nameEn.trim() } : {}),
          ...(dto.color !== undefined ? { color: dto.color?.trim() || null } : {}),
          ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'expense_category.updated',
          entityType: 'ExpenseCategory',
          entityId: id,
          actorId,
          metadata: { before: existing.nameEn, after: category.nameEn },
        },
      });

      return category;
    });
  }

  async removeCategory(id: string, actorId: string) {
    const existing = await this.requireCategory(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.expenseCategory.update({
        where: { id },
        data: { deletedAt: new Date(), isActive: false },
      });

      await tx.activityLog.create({
        data: {
          action: 'expense_category.deleted',
          entityType: 'ExpenseCategory',
          entityId: id,
          actorId,
          metadata: { nameEn: existing.nameEn },
        },
      });
    });

    return { id, deleted: true };
  }

  async list(query: ListExpensesQueryDto) {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 20;
    const search = query.search?.trim();
    const from = query.from ? new Date(query.from) : null;
    const to = query.to ? new Date(query.to) : null;

    if (from && Number.isNaN(from.getTime())) {
      throw new BadRequestException('from must be a valid date');
    }

    if (to && Number.isNaN(to.getTime())) {
      throw new BadRequestException('to must be a valid date');
    }

    const where: Prisma.ExpenseWhereInput = {
      deletedAt: null,
      ...(query.categoryId ? { categoryId: query.categoryId } : {}),
      ...(from || to
        ? {
            incurredAt: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { description: { contains: search, mode: 'insensitive' } },
              { vendor: { contains: search, mode: 'insensitive' } },
            ],
          }
        : {}),
    };

    const [total, rows, aggregate] = await Promise.all([
      this.prisma.expense.count({ where }),
      this.prisma.expense.findMany({
        where,
        include: {
          category: { select: { id: true, nameAr: true, nameEn: true, color: true } },
          createdBy: { select: { id: true, name: true } },
        },
        orderBy: [{ incurredAt: 'desc' }, { createdAt: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.expense.aggregate({ where, _sum: { amountMinor: true } }),
    ]);

    return {
      items: rows,
      page,
      pageSize,
      total,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      totalMinor: aggregate._sum.amountMinor ?? 0n,
    };
  }

  async create(dto: CreateExpenseDto, actorId: string) {
    if (dto.categoryId) {
      await this.requireCategory(dto.categoryId);
    }

    const incurredAt = parseDate(dto.incurredAt, 'incurredAt');

    return this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.create({
        data: {
          categoryId: dto.categoryId ?? null,
          description: dto.description.trim(),
          vendor: dto.vendor?.trim() || null,
          amountMinor: BigInt(dto.amountMinor),
          currency: dto.currency ?? 'EGP',
          incurredAt,
          notes: dto.notes?.trim() || null,
          createdById: actorId,
        },
        include: {
          category: { select: { id: true, nameAr: true, nameEn: true, color: true } },
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'expense.created',
          entityType: 'Expense',
          entityId: expense.id,
          actorId,
          metadata: {
            description: expense.description,
            amountMinor: expense.amountMinor.toString(),
            currency: expense.currency,
            categoryId: expense.categoryId,
          },
        },
      });

      return expense;
    });
  }

  async update(id: string, dto: UpdateExpenseDto, actorId: string) {
    const existing = await this.requireExpense(id);

    if (dto.categoryId) {
      await this.requireCategory(dto.categoryId);
    }

    return this.prisma.$transaction(async (tx) => {
      const expense = await tx.expense.update({
        where: { id },
        data: {
          ...(dto.categoryId !== undefined ? { categoryId: dto.categoryId } : {}),
          ...(dto.description !== undefined ? { description: dto.description.trim() } : {}),
          ...(dto.vendor !== undefined ? { vendor: dto.vendor?.trim() || null } : {}),
          ...(dto.amountMinor !== undefined ? { amountMinor: BigInt(dto.amountMinor) } : {}),
          ...(dto.currency !== undefined ? { currency: dto.currency } : {}),
          ...(dto.incurredAt !== undefined
            ? { incurredAt: parseDate(dto.incurredAt, 'incurredAt') }
            : {}),
          ...(dto.notes !== undefined ? { notes: dto.notes?.trim() || null } : {}),
        },
        include: {
          category: { select: { id: true, nameAr: true, nameEn: true, color: true } },
        },
      });

      await tx.activityLog.create({
        data: {
          action: 'expense.updated',
          entityType: 'Expense',
          entityId: id,
          actorId,
          metadata: {
            before: { amountMinor: existing.amountMinor.toString() },
            after: { amountMinor: expense.amountMinor.toString() },
          },
        },
      });

      return expense;
    });
  }

  async remove(id: string, actorId: string) {
    const existing = await this.requireExpense(id);

    await this.prisma.$transaction(async (tx) => {
      await tx.expense.update({ where: { id }, data: { deletedAt: new Date() } });

      await tx.activityLog.create({
        data: {
          action: 'expense.deleted',
          entityType: 'Expense',
          entityId: id,
          actorId,
          metadata: { description: existing.description },
        },
      });
    });

    return { id, deleted: true };
  }

  private async requireExpense(id: string) {
    const expense = await this.prisma.expense.findFirst({ where: { id, deletedAt: null } });

    if (!expense) {
      throw new NotFoundException('Expense not found');
    }

    return expense;
  }

  private async requireCategory(id: string) {
    const category = await this.prisma.expenseCategory.findFirst({
      where: { id, deletedAt: null },
    });

    if (!category) {
      throw new NotFoundException('Expense category not found');
    }

    return category;
  }
}

function parseDate(value: string, field: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    throw new BadRequestException(`${field} must be a valid date`);
  }

  return date;
}
