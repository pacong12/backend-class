import { IsBoolean, IsInt, IsOptional, Min } from 'class-validator';

export class ProgressDto {
  @IsOptional() @IsInt() @Min(0) lastPositionSec?: number;
  @IsOptional() @IsBoolean() completed?: boolean;
}
