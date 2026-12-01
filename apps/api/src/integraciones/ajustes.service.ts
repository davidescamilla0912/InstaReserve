import { Injectable, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { CifradoService } from '../common/cifrado';
import { PrismaService } from '../prisma/prisma.service';

/** Cómo responde el bot: 'demo' = bot de reglas integrado (para probar sin N8N) · 'n8n' = tu flujo. */
export type ModoBot = 'demo' | 'n8n';

export interface AjustesN8N {
  modo: ModoBot;
  webhookUrl: string | null;
  /** Secreto con el que el backend firma lo que envía a N8N (HMAC). Cifrado en la base. */
  secretoCifrado: string | null;
  timeoutSegundos: number;
}

export interface AjustesMeta {
  verifyToken: string | null;
  appSecretCifrado: string | null;
}

const N8N_DEFECTO: AjustesN8N = { modo: 'demo', webhookUrl: null, secretoCifrado: null, timeoutSegundos: 60 };
const META_DEFECTO: AjustesMeta = { verifyToken: null, appSecretCifrado: null };

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

/** Configuración global (tabla ajustes, sin RLS: no es de ninguna empresa). */
@Injectable()
export class AjustesService implements OnModuleInit {
  async onModuleInit() {
    await this.secretoN8N();
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly cifrado: CifradoService,
  ) {}

  private async leer<T>(clave: string, defecto: T): Promise<T> {
    const a = await this.prisma.ajuste.findUnique({ where: { clave } });
    return { ...defecto, ...((a?.valor as object) ?? {}) } as T;
  }

  private async guardar(clave: string, valor: object) {
    await this.prisma.ajuste.upsert({
      where: { clave },
      create: { clave, valor: valor as Prisma.InputJsonValue },
      update: { valor: valor as Prisma.InputJsonValue },
    });
  }

  n8n(): Promise<AjustesN8N> {
    return this.leer('n8n', N8N_DEFECTO);
  }

  async secretoN8N(): Promise<string> {
    const a = await this.n8n();
    if (a.secretoCifrado) return this.cifrado.descifrar(a.secretoCifrado);
    const nuevo = randomBytes(32).toString('base64url');
    await this.guardar('n8n', { ...a, secretoCifrado: this.cifrado.cifrar(nuevo) });
    return nuevo;
  }

  async guardarN8N(patch: Partial<Pick<AjustesN8N, 'modo' | 'webhookUrl' | 'timeoutSegundos'>> & { rotarSecreto?: boolean }) {
    const a = await this.n8n();
    const { rotarSecreto, ...resto } = patch;
    const nuevo = { ...a, ...resto, ...(rotarSecreto ? { secretoCifrado: this.cifrado.cifrar(randomBytes(32).toString('base64url')) } : {}) };
    await this.guardar('n8n', nuevo);
    return nuevo;
  }

  meta(): Promise<AjustesMeta> {
    return this.leer('meta', META_DEFECTO);
  }

  async appSecretMeta(): Promise<string | null> {
    const m = await this.meta();
    return m.appSecretCifrado ? this.cifrado.descifrar(m.appSecretCifrado) : null;
  }

  async guardarMeta(patch: { verifyToken?: string; appSecret?: string }) {
    const m = await this.meta();
    const nuevo: AjustesMeta = {
      verifyToken: patch.verifyToken ?? m.verifyToken ?? randomBytes(16).toString('hex'),
      appSecretCifrado: patch.appSecret ? this.cifrado.cifrar(patch.appSecret) : m.appSecretCifrado,
    };
    await this.guardar('meta', nuevo);
    return nuevo;
  }

  /* ---------------------------------------------- API keys para N8N */

  async crearApiKey(nombre: string) {
    const clave = `ir_live_${randomBytes(24).toString('base64url')}`;
    const k = await this.prisma.integracionApi.create({
      data: { nombre, keyPrefix: clave.slice(0, 12), keyHash: sha256(clave), scopes: ['bot:read', 'bot:write'] },
      select: { id: true, nombre: true, keyPrefix: true, scopes: true, createdAt: true },
    });
    return { ...k, clave }; // la clave completa solo se muestra esta vez
  }

  listarApiKeys() {
    return this.prisma.integracionApi.findMany({
      orderBy: { createdAt: 'desc' },
      select: { id: true, nombre: true, keyPrefix: true, scopes: true, activa: true, ultimoUsoAt: true, createdAt: true },
    });
  }

  revocarApiKey(id: string) {
    return this.prisma.integracionApi.update({ where: { id }, data: { activa: false } });
  }

  async validarApiKey(clave: string) {
    const k = await this.prisma.integracionApi.findUnique({ where: { keyHash: sha256(clave) } });
    if (!k || !k.activa) return null;
    // Registrar el uso como mucho una vez por minuto
    if (!k.ultimoUsoAt || Date.now() - k.ultimoUsoAt.getTime() > 60_000) {
      await this.prisma.integracionApi.update({ where: { id: k.id }, data: { ultimoUsoAt: new Date() } });
    }
    return k;
  }
}
