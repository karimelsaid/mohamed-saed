import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ArticleStatus } from '../../../generated/prisma/enums.js';

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ARTICLE_SORTS = ['updated', 'published', 'title'] as const;

export type ArticleSort = (typeof ARTICLE_SORTS)[number];

export class ListArticlesQueryDto {
  @IsOptional()
  @IsEnum(ArticleStatus)
  status?: ArticleStatus;

  @IsOptional()
  @IsUUID()
  categoryId?: string;

  @IsOptional()
  @IsUUID()
  tagId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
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
  @Max(50)
  pageSize?: number;

  @IsOptional()
  @IsIn(ARTICLE_SORTS)
  sort?: ArticleSort;
}

export class CreateArticleDto {
  @IsOptional()
  @IsString()
  @Matches(SLUG_PATTERN, {
    message: 'slug must use lowercase letters, numbers, and single hyphens',
  })
  @Length(3, 160)
  slug?: string;

  @IsString()
  @Length(2, 200)
  titleAr!: string;

  @IsString()
  @Length(2, 200)
  titleEn!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  excerptAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1_000)
  excerptEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120_000)
  contentAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120_000)
  contentEn?: string;

  @IsOptional()
  @IsBoolean()
  featured?: boolean;

  @IsOptional()
  @IsUUID()
  categoryId?: string | null;

  @IsOptional()
  @IsUUID()
  coverMediaId?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID(undefined, { each: true })
  tagIds?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(200)
  seoTitleAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  seoTitleEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescriptionAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(320)
  seoDescriptionEn?: string | null;

  @IsOptional()
  @IsUUID()
  authorId?: string | null;
}

export class UpdateArticleDto extends PartialType(CreateArticleDto) {}

export class ScheduleArticleDto {
  @IsDateString()
  scheduledFor!: string;
}

export class CreatePreviewTokenDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(168)
  expiresInHours?: number;
}

export class PreviewMarkdownDto {
  @IsString()
  @MaxLength(120_000)
  content!: string;
}
