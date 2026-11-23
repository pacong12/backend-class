import { IsEmail, IsOptional, IsString, Matches, MaxLength, MinLength, ValidateIf } from 'class-validator';
import { IsStrongPassword } from './password-policy.js';

export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MaxLength(200) password: string;
}

/** Browser: kosongkan body, refresh token dibaca dari cookie. Klien non-browser boleh mengirimnya di sini. */
export class RefreshDto {
  @IsOptional() @IsString() @MaxLength(200) refreshToken?: string;
}

export class ChangePasswordDto {
  @IsString() @MaxLength(200) currentPassword: string;
  @IsStrongPassword() newPassword: string;
}

export class SetPasswordDto {
  @IsString() token: string;
  @IsStrongPassword() newPassword: string;
}

export class RegisterDto {
  @IsString() @MinLength(1) @MaxLength(120) name: string;
  @IsEmail() @MaxLength(200) email: string;
  @IsStrongPassword() password: string;
}

export class VerifyEmailDto {
  @IsString() @MaxLength(200) token: string;
}

export class DeleteAccountDto {
  @IsString() @MaxLength(200) password: string;
}

export class ForgotPasswordDto {
  @IsEmail() @MaxLength(200) email: string;
}

export class UpdateProfileDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  /** null = hapus nomor HP */
  @IsOptional() @ValidateIf((_, v) => v !== null) @Matches(/^\+?[0-9]{8,15}$/) phone?: string | null;
}
