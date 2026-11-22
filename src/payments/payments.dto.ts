import { IsEmail, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

export class QuoteDto {
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) productSlug: string;
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) planCode: string;
  @IsOptional() @IsString() @MaxLength(50) couponCode?: string;
}

export class CheckoutDto {
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) productSlug: string;
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) planCode: string;
  @IsEmail() buyerEmail: string;
  @IsString() @MaxLength(120) buyerName: string;
  @IsOptional() @Matches(/^\+?[0-9]{8,15}$/) buyerPhone?: string;
  @IsOptional() @IsString() @MaxLength(50) couponCode?: string;
}
