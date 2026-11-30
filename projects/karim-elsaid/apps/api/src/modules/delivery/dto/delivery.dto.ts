import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { DeliveryStatus, MilestoneStatus } from '../../../generated/prisma/enums.js';

export class ListDeliveryProjectsQueryDto {
  @IsOptional()
  @IsEnum(DeliveryStatus)
  status?: DeliveryStatus;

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

export class UpdateDeliveryProjectDto {
  @IsOptional()
  @IsString()
  @Length(2, 200)
  nameAr?: string;

  @IsOptional()
  @IsString()
  @Length(2, 200)
  nameEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  descriptionEn?: string | null;

  @IsOptional()
  @IsEnum(DeliveryStatus)
  status?: DeliveryStatus;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  budgetMinor?: number | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  @IsOptional()
  @IsDateString()
  startAt?: string | null;

  @IsOptional()
  @IsDateString()
  dueAt?: string | null;

  @IsOptional()
  @IsDateString()
  completedAt?: string | null;
}

export class CreateMilestoneDto {
  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @IsOptional()
  @IsEnum(MilestoneStatus)
  status?: MilestoneStatus;

  @IsOptional()
  @IsDateString()
  dueAt?: string | null;

  @IsOptional()
  @IsDateString()
  completedAt?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateMilestoneDto extends PartialType(CreateMilestoneDto) {}

export class CreateProjectFileDto {
  @IsString()
  @Length(2, 200)
  labelAr!: string;

  @IsString()
  @Length(2, 200)
  labelEn!: string;

  @IsUrl({ require_tld: false })
  @MaxLength(500)
  url!: string;
}
