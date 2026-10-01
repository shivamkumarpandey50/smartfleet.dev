import { IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class RegisterDto {
  @IsEmail() @MaxLength(254)
  email: string;

  @IsString() @MinLength(8) @MaxLength(128)
  password: string;

  @IsString() @MinLength(2) @MaxLength(100)
  fullName: string;

  @IsOptional() @Matches(/^\+?[0-9]{10,15}$/, { message: 'phone must be 10-15 digits' })
  phone?: string;

  // ADMIN can never be self-registered; it is created by seed or by another admin.
  @IsOptional() @IsIn(['CUSTOMER', 'RESTAURANT_ADMIN', 'DELIVERY_PARTNER'])
  role?: 'CUSTOMER' | 'RESTAURANT_ADMIN' | 'DELIVERY_PARTNER';
}

export class LoginDto {
  @IsEmail() email: string;
  @IsString() @MinLength(1) @MaxLength(128) password: string;
}

export class RefreshDto {
  @IsString() @MinLength(20) @MaxLength(512) refreshToken: string;
}