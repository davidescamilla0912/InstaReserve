import { EstadoConversacion } from '@prisma/client';
import { Transform, Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ListarConversacionesQuery {
  @IsOptional() @IsEnum(EstadoConversacion) estado?: EstadoConversacion;
  @IsOptional() @IsUUID() canalId?: string;
  @IsOptional() @IsUUID() etiquetaId?: string;
  @IsOptional() @IsUUID() etapaId?: string;
  /** true → solo las asignadas a quien consulta */
  @IsOptional() @Transform(({ value }) => value === true || value === 'true') @IsBoolean() mias?: boolean;
  /** Busca en nombre, usuario y texto de los mensajes */
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  /** Valor `siguienteCursor` de la página anterior */
  @IsOptional() @IsString() @MaxLength(200) cursor?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) limite?: number;
}

export class ListarMensajesQuery {
  /** Valor `anteriorCursor` de la página anterior: trae mensajes más antiguos */
  @IsOptional() @IsString() @MaxLength(200) antesDe?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limite?: number;
}

export class EnviarMensajeDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(1)
  @MaxLength(2000)
  texto!: string;
}

export class ActualizarConversacionDto {
  @IsOptional() @IsUUID() etapaId?: string;
  /** null = quitar la asignación */
  @IsOptional() @IsUUID() asignadoAId?: string | null;
}
