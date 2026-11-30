import { PartialType } from '@nestjs/swagger';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class CreateServiceDto {
  @IsString()
  @Length(2, 140)
  @Matches(SLUG_PATTERN, { message: 'slug must be lowercase kebab-case' })
  slug!: string;

  @IsString()
  @Length(2, 180)
  titleAr!: string;

  @IsString()
  @Length(2, 180)
  titleEn!: string;

  @IsString()
  @Length(2, 400)
  descriptionAr!: string;

  @IsString()
  @Length(2, 400)
  descriptionEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  detailsAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  detailsEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  icon?: string | null;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateServiceDto extends PartialType(CreateServiceDto) {}
