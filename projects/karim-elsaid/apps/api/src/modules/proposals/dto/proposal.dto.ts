import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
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
import { ProposalStatus } from '../../../generated/prisma/enums.js';

export class ProposalItemDto {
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

export class CreateProposalDto {
  @IsUUID()
  clientId!: string;

  @IsOptional()
  @IsUUID()
  leadId?: string | null;

  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  summaryAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  summaryEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  termsAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  termsEn?: string | null;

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
  validUntil?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProposalItemDto)
  items!: ProposalItemDto[];
}

export class UpdateProposalDto {
  @IsOptional()
  @IsUUID()
  leadId?: string | null;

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
  summaryAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  summaryEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  termsAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  termsEn?: string | null;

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
  validUntil?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => ProposalItemDto)
  items?: ProposalItemDto[];
}

export class SendProposalDto {
  @IsOptional()
  @IsDateString()
  validUntil?: string;
}

export class ListProposalsQueryDto {
  @IsOptional()
  @IsEnum(ProposalStatus)
  status?: ProposalStatus;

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

export class AcceptProposalDto {
  @IsString()
  @Length(2, 160)
  acceptedByName!: string;
}
