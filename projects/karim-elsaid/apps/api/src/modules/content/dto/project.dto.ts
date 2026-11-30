import { PartialType } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export class CreateProjectDto {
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
  @Length(2, 80)
  categoryAr!: string;

  @IsString()
  @Length(2, 80)
  categoryEn!: string;

  @IsString()
  @Length(2, 400)
  summaryAr!: string;

  @IsString()
  @Length(2, 400)
  summaryEn!: string;

  @IsString()
  @MaxLength(20_000)
  descriptionAr!: string;

  @IsString()
  @MaxLength(20_000)
  descriptionEn!: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  technologies?: string[];

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  coverImageUrl?: string | null;

  @IsOptional()
  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  projectUrl?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  clientName?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1900)
  @Max(2200)
  year?: number | null;

  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateProjectDto extends PartialType(CreateProjectDto) {}
