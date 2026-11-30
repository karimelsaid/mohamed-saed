import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { UserRole } from '../../../generated/prisma/enums.js';

export class CreateUserDto {
  @ApiProperty({ example: 'editor@example.com' })
  @IsEmail()
  @Length(3, 320)
  email!: string;

  @ApiProperty({ example: 'Karim Elsaid' })
  @IsString()
  @Length(2, 120)
  name!: string;

  @ApiProperty({ enum: UserRole, example: UserRole.EDITOR })
  @IsEnum(UserRole)
  role!: UserRole;

  @ApiProperty({ minLength: 12, description: 'Initial password, at least 12 characters' })
  @IsString()
  @Length(12, 256)
  password!: string;
}

export class UpdateUserDto {
  @ApiPropertyOptional({ example: 'Karim Elsaid' })
  @IsOptional()
  @IsString()
  @Length(2, 120)
  name?: string;

  @ApiPropertyOptional({ enum: UserRole })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ description: 'Deactivate or reactivate the account' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class ResetUserPasswordDto {
  @ApiProperty({ minLength: 12, description: 'At least 12 characters' })
  @IsString()
  @Length(12, 256)
  password!: string;
}
