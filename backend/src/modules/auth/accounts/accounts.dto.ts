import { ApiProperty } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';
import { EmailDto } from '../email.dto';

export class RegisterDto extends EmailDto {
  @ApiProperty({ format: 'password', writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
}

export class ActionTokenDto {
  @ApiProperty({ writeOnly: true, description: 'Single-use token received by email', minLength: 43, maxLength: 43 })
  @IsString()
  @Matches(/^[A-Za-z0-9_-]{43}$/)
  token!: string;
}

export class ResetPasswordDto extends ActionTokenDto {
  @ApiProperty({ format: 'password', writeOnly: true, minLength: 12, maxLength: 128 })
  @IsString()
  @Length(12, 128)
  password!: string;
}
