import { EstadoEmpresa, EstadoEvento, RolEmpresa, TipoEvento } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsHexColor,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const trim = () => Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

export class CrearEmpresaDto {
  @trim() @IsString() @MinLength(2) @MaxLength(120) nombre!: string;
  @trim() @IsOptional() @IsString() @MaxLength(30) nit?: string;
  @IsOptional() @IsIn(['starter', 'pro', 'business']) plan?: string;
  @IsOptional() @IsHexColor() color?: string;
}

export class EditarEmpresaDto {
  @trim() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) nombre?: string;
  @trim() @IsOptional() @IsString() @MaxLength(30) nit?: string;
  @IsOptional() @IsIn(['starter', 'pro', 'business']) plan?: string;
  @IsOptional() @IsHexColor() color?: string;
  @IsOptional() @IsEnum(EstadoEmpresa) estado?: EstadoEmpresa;
}

export class CrearEventoDto {
  @trim() @IsString() @MinLength(2) @MaxLength(120) nombre!: string;
  @IsEnum(TipoEvento) tipo!: TipoEvento;
  @IsOptional() @IsInt() @Min(1) @Max(500) limiteMsgsConversacion?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) cuotaMsgsMes?: number;
  @IsOptional() @IsString() @MaxLength(60) zonaHoraria?: string;
}

export class EditarEventoDto {
  @trim() @IsOptional() @IsString() @MinLength(2) @MaxLength(120) nombre?: string;
  @IsOptional() @IsEnum(EstadoEvento) estado?: EstadoEvento;
  @IsOptional() @IsInt() @Min(1) @Max(500) limiteMsgsConversacion?: number;
  @IsOptional() @IsInt() @Min(1) @Max(10_000_000) cuotaMsgsMes?: number;
  @IsOptional() @IsString() @MaxLength(60) zonaHoraria?: string;
}

export class CrearUsuarioEmpresaDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim().toLowerCase() : value))
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @trim() @IsString() @MinLength(2) @MaxLength(120) nombre!: string;

  /** Obligatoria si el usuario es nuevo; se ignora si ya existe (solo se agrega la membresía). */
  @IsOptional() @IsString() @MinLength(12) @MaxLength(128) password?: string;

  @IsEnum(RolEmpresa) rol!: RolEmpresa;

  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) eventos?: string[];
}

export class ActivoDto {
  @IsBoolean() activo!: boolean;
}

export class EditarMembresiaDto {
  @IsOptional() @IsEnum(RolEmpresa) rol?: RolEmpresa;
  @IsOptional() @IsArray() @ArrayMaxSize(200) @IsUUID('all', { each: true }) eventos?: string[];
}
