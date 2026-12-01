import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { configurarApp } from './app.setup';
import type { Env } from './config/env';

async function bootstrap(): Promise<void> {
  // rawBody: necesario para verificar la firma X-Hub-Signature-256 de los webhooks de Meta
  const app = await NestFactory.create(AppModule, { rawBody: true });
  configurarApp(app);
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const port = config.get('PORT', { infer: true });
  await app.listen(port);
  const log = new Logger('Bootstrap');
  log.log(`API escuchando en http://localhost:${port}/api/v1`);
}

void bootstrap();
