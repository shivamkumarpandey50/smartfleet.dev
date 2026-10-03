import { PartialType } from '@nestjs/mapped-types';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean, IsInt, IsLatitude, IsLongitude, IsNotEmpty, IsNumber, IsOptional, IsString, Max, MaxLength, Min,
} from 'class-validator';

const lower = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim().toLowerCase() : value);

export class CreateRestaurantDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @Transform(lower) @IsString() @IsNotEmpty() @MaxLength(50) cuisine: string;
  @IsString() @IsNotEmpty() @MaxLength(300) address: string;
  @IsLatitude() latitude: number;
  @IsLongitude() longitude: number;
}

export class UpdateRestaurantDto extends PartialType(CreateRestaurantDto) {
  @IsOptional() @IsBoolean() isOpen?: boolean;
}

export class ListRestaurantsDto {
  @IsOptional() @IsString() cursor?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  limit: number = 20;

  @IsOptional() @Transform(lower) @IsString() cuisine?: string;

  @IsOptional() @IsString() @MaxLength(100) q?: string;

  @IsOptional()
  @Transform(({ value }) => (value === 'true' ? true : value === 'false' ? false : undefined))
  @IsBoolean()
  isOpen?: boolean;

  // Nearby mode (PostGIS): lat + lng together, optional radius
  @IsOptional() @Type(() => Number) @IsLatitude() lat?: number;
  @IsOptional() @Type(() => Number) @IsLongitude() lng?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.1) @Max(50) radiusKm?: number;
}

export class CreateMenuItemDto {
  @IsString() @IsNotEmpty() @MaxLength(120) name: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsInt() @Min(1) @Max(1_000_000) pricePaise: number;
  @IsOptional() @IsBoolean() isVeg?: boolean;
  @IsOptional() @IsBoolean() isAvailable?: boolean;
  @IsOptional() @IsString() menuId?: string;
}

export class UpdateMenuItemDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(120) name?: string;
  @IsOptional() @IsString() @MaxLength(500) description?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000) pricePaise?: number;
  @IsOptional() @IsBoolean() isVeg?: boolean;
  @IsOptional() @IsBoolean() isAvailable?: boolean;
}

export class LookupItemsDto {
  @IsString({ each: true }) @IsNotEmpty({ each: true })
  ids: string[];
}