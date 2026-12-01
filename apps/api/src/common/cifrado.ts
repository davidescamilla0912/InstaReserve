import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import type { Env } from '../config/env';

/**
 * Cifrado simétrico AES-256-GCM para secretos guardados en la base
 * (tokens de página de Meta, secreto HMAC de N8N, app secret de Meta).
 * Formato: v1.<iv>.<tag>.<datos> en base64url. En producción la clave
 * viene de AWS Secrets Manager / KMS, nunca del repositorio.
 */
@Injectable()
export class CifradoService {
  private readonly clave: Buffer;

  constructor(config: ConfigService<Env, true>) {
    this.clave = Buffer.from(String(config.get('ENCRYPTION_KEY', { infer: true })), 'base64');
  }

  cifrar(texto: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.clave, iv);
    const datos = Buffer.concat([c.update(texto, 'utf8'), c.final()]);
    return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), datos.toString('base64url')].join('.');
  }

  descifrar(valor: string): string {
    const [v, iv, tag, datos] = valor.split('.');
    if (v !== 'v1' || !iv || !tag || !datos) throw new Error('Formato de secreto cifrado inválido');
    const d = createDecipheriv('aes-256-gcm', this.clave, Buffer.from(iv, 'base64url'));
    d.setAuthTag(Buffer.from(tag, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(datos, 'base64url')), d.final()]).toString('utf8');
  }
}
