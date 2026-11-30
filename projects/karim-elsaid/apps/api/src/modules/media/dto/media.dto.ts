import { Type } from 'class-transformer';
import { IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class UpdateMediaDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  altAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  altEn?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  captionAr?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  captionEn?: string | null;
}

export class ListMediaQueryDto {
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
  @Max(60)
  pageSize?: number;
}
