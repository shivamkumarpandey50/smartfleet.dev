import { Type } from 'class-transformer';
import { IsIn, IsInt, IsLatitude, IsLongitude, IsNotEmpty, IsNumber, IsOptional, IsString, Max, Min } from 'class-validator';

export class SetStatusDto {
  @IsIn(['AVAILABLE', 'OFFLINE']) status: 'AVAILABLE' | 'OFFLINE';
  @IsOptional() @IsLatitude() lat?: number;
  @IsOptional() @IsLongitude() lng?: number;
}

export class LocationDto {
  @IsLatitude() lat: number;
  @IsLongitude() lng: number;
}

export class CreateDeliveryDto {
  @IsString() @IsNotEmpty() orderId: string;
  @IsString() @IsNotEmpty() customerId: string;
  @IsString() @IsNotEmpty() restaurantId: string;
  @IsLatitude() pickupLat: number;
  @IsLongitude() pickupLng: number;
  @IsLatitude() dropLat: number;
  @IsLongitude() dropLng: number;
}

export class NearbyQueryDto {
  @Type(() => Number) @IsLatitude() lat: number;
  @Type(() => Number) @IsLongitude() lng: number;

  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.1) @Max(50)
  radiusKm: number = 5;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  limit: number = 10;
}

export class ListPartnersQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit: number = 20;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset: number = 0;
}