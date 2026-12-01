import { Global, Module } from '@nestjs/common';
import { AccesoService } from './acceso.service';
import { EventoAccesoGuard, SuperadminGuard } from './guards';

@Global()
@Module({
  providers: [AccesoService, SuperadminGuard, EventoAccesoGuard],
  exports: [AccesoService, SuperadminGuard, EventoAccesoGuard],
})
export class AccesoModule {}
