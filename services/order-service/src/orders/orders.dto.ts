import { Type } from 'class-transformer';
import {
  ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsInt, IsLatitude, IsLongitude, IsNotEmpty, IsOptional, IsString,
  Max, MaxLength, Min, ValidateNested,
} from 'class-validator';
import { OrderStatus, PaymentMethod } from '../../generated/prisma';

export class OrderItemInputDto {
  @IsString() @IsNotEmpty() menuItemId: string;
  @IsInt() @Min(1) @Max(20) quantity: number;
}

export class CreateOrderDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(30) @ValidateNested({ each: true }) @Type(() => OrderItemInputDto)
  items: OrderItemInputDto[];

  @IsString() @IsNotEmpty() @MaxLength(300) deliveryAddress: string;
  @IsLatitude() deliveryLat: number;
  @IsLongitude() deliveryLng: number;
}

export class PayDto {
  @IsEnum(PaymentMethod) method: PaymentMethod;
}

export class UpdateStatusDto {
  @IsEnum(OrderStatus) status: OrderStatus;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}

export class CancelDto {
  @IsOptional() @IsString() @MaxLength(200) reason?: string;
}

export class ListOrdersQueryDto {
  @IsOptional() @IsString() cursor?: string;

  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50)
  limit: number = 20;

  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
}

export class AdminListOrdersQueryDto {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100)
  limit: number = 20;

  @IsOptional() @Type(() => Number) @IsInt() @Min(0)
  offset: number = 0;

  @IsOptional() @IsEnum(OrderStatus) status?: OrderStatus;
}