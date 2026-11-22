import { Type } from 'class-transformer';
import { IsDate, IsOptional } from 'class-validator';

export class StatsQuery {
  /** Default: 30 hari sebelum `to` */
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  /** Default: sekarang */
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
}
