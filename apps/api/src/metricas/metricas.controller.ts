import { Controller, DefaultValuePipe, Get, Injectable, ParseIntPipe, Query, UseGuards } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { EventoAccesoGuard } from '../acceso/guards';
import { Acceso, AccesoEvento } from '../common/contexto';
import { inicioDeMes } from '../conversaciones/reglas';
import { PrismaService } from '../prisma/prisma.service';

const DIA = 86_400_000;
const mediana = (xs: number[]) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 1000) / 10 : 0);

/**
 * Métricas de un evento. Se calculan a partir de los mensajes (la fuente de verdad).
 * Con mucho volumen se pasan a una vista materializada que se refresca cada hora.
 */
@Injectable()
export class MetricasService {
  constructor(private readonly prisma: PrismaService) {}

  calcular(a: AccesoEvento, dias: number) {
    return this.prisma.enEmpresa(a.empresaId, async (tx) => {
      const hoy = new Date();
      hoy.setHours(0, 0, 0, 0);
      const desde = new Date(hoy.getTime() - (dias - 1) * DIA);
      const evento = await tx.evento.findUniqueOrThrow({ where: { id: a.eventoId } });

      const mensajes = await tx.mensaje.findMany({
        where: { eventoId: a.eventoId, createdAt: { gte: desde }, autor: { not: 'sistema' } },
        select: { conversacionId: true, autor: true, usuarioId: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
      });
      const convIds = [...new Set(mensajes.filter((m) => m.autor === 'contacto').map((m) => m.conversacionId))];
      const convs = await tx.conversacion.findMany({ where: { id: { in: convIds } }, select: { id: true, huboHumano: true, etapa: { select: { esConversion: true } } } });

      // Tiempo de respuesta: desde el primer mensaje del cliente sin responder hasta la respuesta (bot o persona)
      const tBot: number[] = [];
      const tHumano: number[] = [];
      const porAsesor = new Map<string, { mensajes: number; tiempos: number[] }>();
      const pendientes = new Map<string, number>();
      for (const m of mensajes) {
        if (m.autor === 'contacto') {
          if (!pendientes.has(m.conversacionId)) pendientes.set(m.conversacionId, m.createdAt.getTime());
          continue;
        }
        const t0 = pendientes.get(m.conversacionId);
        const dt = t0 !== undefined ? m.createdAt.getTime() - t0 : null;
        pendientes.delete(m.conversacionId);
        if (m.autor === 'bot' && dt !== null) tBot.push(dt);
        if (m.autor === 'asesor') {
          if (dt !== null) tHumano.push(dt);
          const x = porAsesor.get(m.usuarioId ?? '') ?? { mensajes: 0, tiempos: [] };
          x.mensajes++;
          if (dt !== null) x.tiempos.push(dt);
          porAsesor.set(m.usuarioId ?? '', x);
        }
      }

      const serie = Array.from({ length: dias }, (_, i) => {
        const ini = desde.getTime() + i * DIA;
        const enDia = mensajes.filter((m) => m.createdAt.getTime() >= ini && m.createdAt.getTime() < ini + DIA);
        return {
          fecha: new Date(ini).toISOString().slice(0, 10),
          recibidos: enDia.filter((m) => m.autor === 'contacto').length,
          bot: enDia.filter((m) => m.autor === 'bot').length,
          asesor: enDia.filter((m) => m.autor === 'asesor').length,
        };
      });

      const [alertas, tomas, etapas, consumoMes, usuarios] = await Promise.all([
        tx.alerta.groupBy({ by: ['tipo'], where: { eventoId: a.eventoId, createdAt: { gte: desde } }, _count: { _all: true } }),
        tx.auditoria.groupBy({ by: ['actorId'], where: { eventoId: a.eventoId, accion: 'tomar_control', createdAt: { gte: desde } }, _count: { _all: true } }),
        tx.pipelineEtapa.findMany({ where: { eventoId: a.eventoId }, orderBy: { orden: 'asc' }, select: { id: true, nombre: true, color: true, esConversion: true, _count: { select: { conversaciones: true } } } }),
        tx.mensaje.count({ where: { eventoId: a.eventoId, autor: 'bot', createdAt: { gte: inicioDeMes() } } }),
        tx.usuario.findMany({ where: { id: { in: [...porAsesor.keys()].filter(Boolean) } }, select: { id: true, nombre: true } }),
      ]);
      const soloBot = convs.filter((c) => !c.huboHumano).length;
      const conversiones = convs.filter((c) => c.etapa?.esConversion).length;
      const nBot = mensajes.filter((m) => m.autor === 'bot').length;
      const nAsesor = mensajes.filter((m) => m.autor === 'asesor').length;

      return {
        periodo: { dias, desde },
        mensajes: { recibidos: mensajes.filter((m) => m.autor === 'contacto').length, bot: nBot, asesor: nAsesor, pctBot: pct(nBot, nBot + nAsesor) },
        conversaciones: { total: convs.length, resueltasSoloBot: soloBot, pctResueltasBot: pct(soloBot, convs.length), conHumano: convs.length - soloBot },
        tiempoRespuesta: { botMedianaMs: mediana(tBot), humanoMedianaMs: mediana(tHumano) },
        conversiones: { total: conversiones, tasa: pct(conversiones, convs.length) },
        consumo: { mes: consumoMes, cuota: evento.cuotaMsgsMes, pct: pct(consumoMes, evento.cuotaMsgsMes), limitePorConversacion: evento.limiteMsgsConversacion },
        alertas: Object.fromEntries(alertas.map((x) => [x.tipo, x._count._all])),
        pipeline: etapas.map((e) => ({ id: e.id, nombre: e.nombre, color: e.color, esConversion: e.esConversion, conversaciones: e._count.conversaciones })),
        serie,
        asesores: [...porAsesor.entries()].filter(([id]) => id).map(([id, x]) => ({
          id,
          nombre: usuarios.find((u) => u.id === id)?.nombre ?? '—',
          mensajes: x.mensajes,
          medianaRespuestaMs: mediana(x.tiempos),
          tomasDeControl: tomas.find((t) => t.actorId === id)?._count._all ?? 0,
        })),
      };
    });
  }
}

@Controller('eventos/:eventoId/metricas')
@UseGuards(EventoAccesoGuard)
export class MetricasController {
  constructor(private readonly metricas: MetricasService) {}

  @Get()
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  calcular(@Acceso() a: AccesoEvento, @Query('dias', new DefaultValuePipe(7), ParseIntPipe) dias: number) {
    return this.metricas.calcular(a, Math.min(Math.max(dias, 1), 31));
  }
}
