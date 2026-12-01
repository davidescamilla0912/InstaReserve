import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class LoginDto {
  @IsEmail()
  @MaxLength(254)
  email!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password!: string;
}

export class CambiarClaveDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  actual!: string;

  @IsString()
  @MinLength(12)
  @MaxLength(128)
  nueva!: string;
}

export class RefreshDto {
  /** Opcional: los navegadores lo envían en la cookie httpOnly */
  @IsOptional()
  @IsString()
  @MinLength(20)
  @MaxLength(200)
  refreshToken?: string;
}
