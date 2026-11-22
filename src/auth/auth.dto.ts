import { IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MaxLength(200) password: string;
}

export class RefreshDto {
  @IsString() refreshToken: string;
}

export class ChangePasswordDto {
  @IsString() currentPassword: string;
  @IsString() @MinLength(8) @MaxLength(200) newPassword: string;
}

export class SetPasswordDto {
  @IsString() token: string;
  @IsString() @MinLength(8) @MaxLength(200) newPassword: string;
}
