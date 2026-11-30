import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { InvoiceStatus, PaymentMethod, TransactionType } from '../../../generated/prisma/enums.js';

export class InvoiceItemDto {
  @IsString()
  @Length(1, 300)
  descriptionAr!: string;

  @IsString()
  @Length(1, 300)
  descriptionEn!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100_000)
  quantity?: number;

  /** Integer minor units (for example piastres). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  unitPriceMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class CreateInvoiceDto {
  @IsUUID()
  clientId!: string;

  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  notesAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  notesEn?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  /** Discount in integer minor units; cannot exceed the subtotal. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  discountMinor?: number;

  /** Tax rate in basis points (0-10000). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  taxRateBps?: number;

  @IsOptional()
  @IsDateString()
  issueDate?: string | null;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items!: InvoiceItemDto[];
}

export class UpdateInvoiceDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  titleAr?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  titleEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  notesAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  notesEn?: string | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  discountMinor?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  taxRateBps?: number;

  @IsOptional()
  @IsDateString()
  issueDate?: string | null;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => InvoiceItemDto)
  items?: InvoiceItemDto[];
}

export class ListInvoicesQueryDto {
  @IsOptional()
  @IsEnum(InvoiceStatus)
  status?: InvoiceStatus;

  @IsOptional()
  @IsUUID()
  clientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class RecordTransactionDto {
  @IsEnum(TransactionType)
  type!: TransactionType;

  @IsOptional()
  @IsEnum(PaymentMethod)
  method?: PaymentMethod;

  /**
   * Positive for payments and refunds. Adjustments accept a signed value so a
   * credit correction can reduce the collected amount.
   */
  @IsOptional()
  @IsInt()
  @Min(-Number.MAX_SAFE_INTEGER)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMinor?: number;

  @IsOptional()
  @IsDateString()
  occurredAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  reference?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  note?: string | null;

  /** Required for REVERSAL; the amount is copied from the original payment. */
  @IsOptional()
  @IsUUID()
  reversesTransactionId?: string;
}

export class CreateExpenseCategoryDto {
  @IsString()
  @Length(1, 120)
  nameAr!: string;

  @IsString()
  @Length(1, 120)
  nameEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string | null;
}

export class UpdateExpenseCategoryDto {
  @IsOptional()
  @IsString()
  @Length(1, 120)
  nameAr?: string;

  @IsOptional()
  @IsString()
  @Length(1, 120)
  nameEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20)
  color?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateExpenseDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsString()
  @Length(1, 300)
  description!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  vendor?: string | null;

  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMinor!: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  @IsDateString()
  incurredAt!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5_000)
  notes?: string | null;
}

export class UpdateExpenseDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsString()
  @Length(1, 300)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  vendor?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(Number.MAX_SAFE_INTEGER)
  amountMinor?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  @IsOptional()
  @IsDateString()
  incurredAt?: string;

  @IsOptional()
  @IsString()
  @MaxLength(5_000)
  notes?: string | null;
}

export class ListExpensesQueryDto {
  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;
}

export class FinanceRangeQueryDto {
  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class FinanceMonthlyQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2000)
  @Max(2100)
  year?: number;
}
