import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { BillingPeriod } from '../../../generated/prisma/enums.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class PricingFeatureDto {
  @IsString()
  @Length(1, 200)
  labelAr!: string;

  @IsString()
  @Length(1, 200)
  labelEn!: string;

  @IsOptional()
  @IsBoolean()
  isIncluded?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class CreatePricingPlanDto {
  @IsString()
  @Length(2, 140)
  @Matches(SLUG_PATTERN, { message: 'slug must be lowercase kebab-case' })
  slug!: string;

  @IsString()
  @Length(2, 180)
  nameAr!: string;

  @IsString()
  @Length(2, 180)
  nameEn!: string;

  @IsString()
  @Length(2, 400)
  descriptionAr!: string;

  @IsString()
  @Length(2, 400)
  descriptionEn!: string;

  /** Integer minor units (for example piastres). Omit or send null for custom pricing. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  priceMinor?: number | null;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  @IsOptional()
  @IsEnum(BillingPeriod)
  billingPeriod?: BillingPeriod;

  @IsOptional()
  @IsBoolean()
  isFeatured?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @ValidateNested({ each: true })
  @Type(() => PricingFeatureDto)
  features?: PricingFeatureDto[];
}

export class UpdatePricingPlanDto extends PartialType(CreatePricingPlanDto) {}
