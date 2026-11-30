import { Type } from 'class-transformer';
import {
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class SeoDefaultsDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  defaultTitleAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  defaultTitleEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  defaultDescriptionAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  defaultDescriptionEn?: string | null;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  ogImageUrl?: string | null;

  @IsOptional()
  @Matches(/^@?[A-Za-z0-9_]{1,15}$/, {
    message: 'twitterHandle must be a valid handle',
  })
  twitterHandle?: string | null;
}

export class FinanceDefaultsDto {
  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'currency must be an ISO 4217 code' })
  currency?: string;

  /** Tax rate in basis points (0-10000). */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  taxRateBps?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(365)
  paymentTermsDays?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(365)
  proposalValidityDays?: number;

  @IsOptional()
  @Matches(/^[A-Z]{2,10}$/, { message: 'invoicePrefix must be 2-10 uppercase letters' })
  invoicePrefix?: string;

  @IsOptional()
  @Matches(/^[A-Z]{2,10}$/, { message: 'proposalPrefix must be 2-10 uppercase letters' })
  proposalPrefix?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(12)
  fiscalYearStartMonth?: number;
}

export class UpdateSettingsDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => SeoDefaultsDto)
  seo?: SeoDefaultsDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => FinanceDefaultsDto)
  finance?: FinanceDefaultsDto;
}
