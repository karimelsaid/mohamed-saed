import { PartialType } from '@nestjs/swagger';
import { IsBoolean, IsInt, IsOptional, IsString, Length, Max, Min } from 'class-validator';

export class CreateTestimonialDto {
  @IsString()
  @Length(2, 160)
  clientName!: string;

  @IsString()
  @Length(2, 160)
  clientRoleAr!: string;

  @IsString()
  @Length(2, 160)
  clientRoleEn!: string;

  @IsString()
  @Length(10, 2_000)
  quoteAr!: string;

  @IsString()
  @Length(10, 2_000)
  quoteEn!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(5)
  rating?: number | null;

  @IsOptional()
  @IsBoolean()
  isPublished?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10_000)
  sortOrder?: number;
}

export class UpdateTestimonialDto extends PartialType(CreateTestimonialDto) {}
