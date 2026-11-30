import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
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

export class SocialLinkDto {
  @IsString()
  @MaxLength(40)
  platform!: string;

  @IsString()
  @MaxLength(60)
  label!: string;

  @IsUrl({ require_protocol: true })
  @MaxLength(500)
  url!: string;
}

export class UpdateSiteProfileDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  brandNameAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  brandNameEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  roleAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  roleEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  headlineAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(240)
  headlineEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  introAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  introEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  aboutAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10_000)
  aboutEn?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(320)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  locationAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  locationEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  availabilityAr?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  availabilityEn?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(80)
  yearsExperience?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000)
  projectsCount?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  satisfaction?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(60, { each: true })
  skills?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(500)
  @Matches(/^(https?:\/\/\S+|\/\S*)$/, {
    message: 'avatarUrl must be an http(s) URL or a site-relative path',
  })
  avatarUrl?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(12)
  @ValidateNested({ each: true })
  @Type(() => SocialLinkDto)
  socialLinks?: SocialLinkDto[] | null;
}
