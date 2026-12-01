import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { JwtModule } from '@nestjs/jwt';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { AccesoModule } from './acceso/acceso.module';
import { AdminController } from './admin/admin.controller';
import { AdminService } from './admin/admin.service';
import { PapeleraJob } from './admin/papelera.job';
import { AuditoriaModule } from './auditoria/auditoria.service';
import { AuthController } from './auth/auth.controller';
import { AuthService } from './auth/auth.service';
import { JwtAuthGuard } from './auth/jwt-auth.guard';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import { Env, validarEnv } from './config/env';
import { EventosController } from './eventos/eventos.controller';
import { HealthController } from './health/health.controller';
import { ContactosController, ContactosService } from './contactos/contactos.controller';
import { ConversacionesController } from './conversaciones/conversaciones.controller';
import { ConversacionesService } from './conversaciones/conversaciones.service';
import { MensajesService } from './conversaciones/mensajes.service';
import { EtiquetasController, EtiquetasService } from './etiquetas/etiquetas.controller';
import { PrismaModule } from './prisma/prisma.service';
import { IntegracionController } from './admin/integracion.controller';
import { ApiKeyGuard, BotApiController } from './bot/bot-api.controller';
import { BotOperacionesService } from './bot/bot-operaciones.service';
import { DespachadorService } from './bot/despachador.service';
import { CifradoService } from './common/cifrado';
import { AjustesService } from './integraciones/ajustes.service';
import { KbController } from './kb/kb.controller';
import { MetaEnvioService } from './meta/meta-envio.service';
import { MetaWebhookController } from './meta/meta-webhook.controller';
import { MetricasController, MetricasService } from './metricas/metricas.controller';
import { AlertasController, SimuladorController } from './panel/panel.controller';
import { TiempoRealGateway } from './tiempo-real/tiempo-real.gateway';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validarEnv }),
    // Límite general por IP; las rutas sensibles (login) tienen uno propio más estricto.
    ThrottlerModule.forRoot({
      throttlers: [{ name: 'default', ttl: 60_000, limit: 240 }],
      errorMessage: 'Demasiadas peticiones. Espera un momento e inténtalo de nuevo.',
    }),
    JwtModule.registerAsync({
      global: true,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        secret: config.get('JWT_ACCESS_SECRET', { infer: true }),
        signOptions: { algorithm: 'HS256', issuer: 'instareserve', audience: 'instareserve-api' },
        verifyOptions: { algorithms: ['HS256'], issuer: 'instareserve', audience: 'instareserve-api' },
      }),
    }),
    PrismaModule,
    AuditoriaModule,
    AccesoModule,
  ],
  controllers: [
    HealthController,
    AuthController,
    AdminController,
    EventosController,
    ConversacionesController,
    EtiquetasController,
    ContactosController,
    AlertasController,
    SimuladorController,
    MetricasController,
    KbController,
    IntegracionController,
    BotApiController,
    MetaWebhookController,
  ],
  providers: [
    AuthService,
    AdminService,
    PapeleraJob,
    ConversacionesService,
    MensajesService,
    EtiquetasService,
    ContactosService,
    CifradoService,
    AjustesService,
    TiempoRealGateway,
    MetaEnvioService,
    BotOperacionesService,
    DespachadorService,
    MetricasService,
    ApiKeyGuard,
    // Orden: primero el límite de peticiones, después la autenticación.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_FILTER, useClass: PrismaExceptionFilter },
  ],
})
export class AppModule {}
