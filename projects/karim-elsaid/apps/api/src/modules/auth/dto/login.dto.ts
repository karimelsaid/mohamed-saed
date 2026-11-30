import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsString, Length } from 'class-validator';

export class LoginDto {
  @ApiProperty({ example: 'owner@example.com' })
  @IsEmail()
  @Length(3, 320)
  email!: string;

  @ApiProperty({ example: 'a-long-development-password' })
  @IsString()
  @Length(1, 256)
  password!: string;
}
