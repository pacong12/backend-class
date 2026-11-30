import { IsEmail, IsInt, IsOptional, IsString, Matches, MaxLength, Min, MinLength, ValidateIf } from 'class-validator';

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
/** Beli satu kelas (productSlug + planCode) atau satu paket bundel (bundleSlug). */
const notBundle = (o: { bundleSlug?: string }) => !o.bundleSlug;

export class RefundDto {
  @IsString() @MinLength(3) @MaxLength(500) reason: string;
  /** Kosong = refund penuh (total order) */
  @IsOptional() @IsInt() @Min(0) amount?: number;
}

export class QuoteDto {
  @ValidateIf(notBundle) @Matches(SLUG) productSlug: string;
  @ValidateIf(notBundle) @Matches(SLUG) planCode: string;
  @IsOptional() @Matches(SLUG) bundleSlug?: string;
  @IsOptional() @IsString() @MaxLength(50) couponCode?: string;
}

export class CheckoutDto {
  @ValidateIf(notBundle) @Matches(SLUG) productSlug: string;
  @ValidateIf(notBundle) @Matches(SLUG) planCode: string;
  @IsOptional() @Matches(SLUG) bundleSlug?: string;
  @IsEmail() buyerEmail: string;
  @IsString() @MaxLength(120) buyerName: string;
  @IsOptional() @Matches(/^\+?[0-9]{8,15}$/) buyerPhone?: string;
  @IsOptional() @IsString() @MaxLength(50) couponCode?: string;
  /** Kode dari GET /api/payment-methods. Kosong = pembeli memilih di halaman DOKU. */
  @IsOptional() @Matches(/^[A-Z0-9_]{2,40}$/) paymentMethod?: string;
}

export class ViewTokenQuery {
  @IsString() @Matches(/^[A-Za-z0-9_-]{20,64}$/) token: string;
}

export class PaymentMethodDto {
  @Matches(/^[A-Z0-9_]{2,40}$/) paymentMethod: string;
}

export class ChangePaymentMethodDto extends ViewTokenQuery {
  @Matches(/^[A-Z0-9_]{2,40}$/) paymentMethod: string;
}
