import {
  Equals,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export class CreateLeadDto {
  @IsString()
  @Length(2, 160)
  name!: string;

  @IsEmail()
  @MaxLength(320)
  email!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  company?: string;

  @IsOptional()
  @IsString()
  @MaxLength(140)
  projectType?: string;

  /** Integer minor units (piastres). Omit when the client has no budget yet. */
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(Number.MAX_SAFE_INTEGER)
  budgetMinor?: number;

  @IsOptional()
  @Matches(/^[A-Z]{3}$/, { message: 'budgetCurrency must be an ISO 4217 code' })
  budgetCurrency?: string;

  @IsString()
  @Length(10, 5_000)
  message!: string;

  @IsIn(['ar', 'en'])
  locale!: 'ar' | 'en';

  @Equals(true, { message: 'consent must be accepted' })
  consent!: boolean;

  /**
   * Honeypot. Real users never see or fill this field; bots usually do.
   * When it is filled the API returns a success response but stores nothing.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string;
}
