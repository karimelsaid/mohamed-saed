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

export class CreateCategoryDto {
  @IsString()
  @Matches(SLUG_PATTERN, {
    message: 'slug must use lowercase letters, numbers, and single hyphens',
  })
  @Length(2, 120)
  slug!: string;

  @IsString()
  @Length(2, 160)
  nameAr!: string;

  @IsString()
  @Length(2, 160)
  nameEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  descriptionAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2_000)
  descriptionEn?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class UpdateCategoryDto extends PartialType(CreateCategoryDto) {}

export class CreateTagDto {
  @IsString()
  @Matches(SLUG_PATTERN, {
    message: 'slug must use lowercase letters, numbers, and single hyphens',
  })
  @Length(2, 120)
  slug!: string;

  @IsString()
  @Length(2, 120)
  nameAr!: string;

  @IsString()
  @Length(2, 120)
  nameEn!: string;
}

export class UpdateTagDto extends PartialType(CreateTagDto) {}
