'use client';

import { FormEvent, ReactNode, useCallback, useEffect, useState } from 'react';
import { Boton, Campo, cx, Encabezado, Entrada, Modal, Spinner, Tabla, Tarjeta, useAviso } from '@/components/ui';
import { ApiError, del, get, post, put } from '@/lib/api';
import { fechaHora } from '@/lib/formato';

interface Integracion {
  n8n: { modo: 'demo' | 'n8n'; webhookUrl: string | null; timeoutSegundos: number; secretoFirma: string };
  botApiBase: string;
  meta: { webhookUrl: string; verifyToken: string | null; tieneAppSecret: boolean };
  apiKeys: Array<{ id: string; nombre: string; keyPrefix: string; activa: boolean; ultimoUsoAt: string | null; createdAt: string }>;
}
interface Prueba { ok: boolean; status: number | null; ms: number; error?: string; respuestaCruda?: string; interpretado?: { respuestas: Array<{ texto: string }> } | null }

function Copiable({ valor, secreto }: { valor: string; secreto?: boolean }) {
  const [ver, setVer] = useState(!secreto);
  const avisar = useAviso();
  return (
    <div className="flex gap-2">
      <code className="flex h-10 min-w-0 flex-1 items-center overflow-x-auto whitespace-nowrap rounded-lg border border-linea bg-neutral-50 px-3 font-mono text-[12.5px] sin-barra">{ver ? valor : '•'.repeat(24)}</code>
      {secreto && <Boton type="button" variante="fantasma" onClick={() => setVer(!ver)}>{ver ? 'Ocultar' : 'Ver'}</Boton>}
      <Boton type="button" variante="fantasma" onClick={() => void navigator.clipboard.writeText(valor).then(() => avisar('Copiado'))}>Copiar</Boton>
    </div>
  );
}

const Paso = ({ n, children }: { n: number; children: ReactNode }) => (
  <li className="flex gap-3"><span className="grid h-6 w-6 flex-none place-items-center rounded-full bg-neutral-900 text-xs font-bold text-white">{n}</span><div className="text-[13.5px]">{children}</div></li>
);

export default function IntegracionPagina() {
  const avisar = useAviso();
  const [d, setD] = useState<Integracion | null>(null);
  const [url, setUrl] = useState('');
  const [timeout, setTimeoutS] = useState(60);
  const [prueba, setPrueba] = useState<Prueba | null>(null);
  const [probando, setProbando] = useState(false);
  const [claveNueva, setClaveNueva] = useState<string | null>(null);
  const [nombreKey, setNombreKey] = useState('N8N producción');
  const [meta, setMeta] = useState({ verifyToken: '', appSecret: '' });

  const cargar = useCallback(async () => {
    const r = await get<Integracion>('/admin/integracion');
    setD(r);
    setUrl(r.n8n.webhookUrl ?? '');
    setTimeoutS(r.n8n.timeoutSegundos);
    setMeta({ verifyToken: r.meta.verifyToken ?? '', appSecret: '' });
  }, []);
  useEffect(() => void cargar().catch((e: ApiError) => avisar(e.message, true)), [cargar, avisar]);

  const hacer = async (f: () => Promise<unknown>, ok: string) => {
    try {
      await f();
      avisar(ok);
      await cargar();
    } catch (e) {
      avisar((e as ApiError).message, true);
    }
  };

  async function probar() {
    setProbando(true);
    setPrueba(null);
    try {
      setPrueba(await post<Prueba>('/admin/integracion/n8n/probar'));
    } catch (e) {
      avisar((e as ApiError).message, true);
    } finally {
      setProbando(false);
    }
  }

  const [creandoKey, setCreandoKey] = useState(false);
  async function crearKey(e: FormEvent) {
    e.preventDefault();
    if (creandoKey) return;
    setCreandoKey(true);
    try {
      const k = await post<{ clave: string }>('/admin/api-keys', { nombre: nombreKey });
      setClaveNueva(k.clave);
      await cargar();
    } catch (err) {
      avisar((err as ApiError).message, true);
    } finally {
      setCreandoKey(false);
    }
  }

  if (!d) return <Spinner />;

  return (
    <>
      <Encabezado titulo="Integración N8N y Meta" descripcion="Un solo flujo de N8N atiende a todos tus clientes: cada mensaje le llega con su evento_id y su base de conocimiento." />

      <Tarjeta titulo="¿Quién responde los mensajes?" descripcion="Mientras pruebas puedes usar el bot de demostración incluido. Cuando tu flujo esté listo, cambia a N8N.">
        <div className="grid gap-3 md:grid-cols-2">
          {([['demo', 'Bot de demostración', 'Responde con las preguntas frecuentes y productos de cada base de conocimiento. Sin configuración.'],
            ['n8n', 'Mi flujo de N8N', 'Cada mensaje se envía a tu webhook, firmado. N8N responde con el texto del bot.']] as const).map(([k, t, s]) => (
            <button key={k} type="button" onClick={() => hacer(() => put('/admin/integracion/n8n', { modo: k, ...(k === 'n8n' ? { webhookUrl: url || undefined } : {}) }), k === 'n8n' ? 'Ahora responde tu N8N' : 'Ahora responde el bot de demostración')}
              className={cx('rounded-xl border-2 p-4 text-left transition', d.n8n.modo === k ? 'border-marca bg-marca-suave' : 'border-linea hover:border-neutral-400')}>
              <strong className="flex items-center gap-2">{d.n8n.modo === k && <span className="text-marca">●</span>}{t}</strong>
              <span className="mt-1 block text-[13px] text-tenue">{s}</span>
            </button>
          ))}
        </div>
      </Tarjeta>

      <div className="mt-5 grid items-start gap-5 xl:grid-cols-2">
        <Tarjeta titulo="1 · Tu flujo de N8N" descripcion="Lo único que cambias en tu flujo actual son el primer y el último nodo.">
          <ol className="mb-5 flex flex-col gap-3">
            <Paso n={1}>Reemplaza el disparador de Meta por un nodo <b>Webhook</b> (POST, “Respond: Using Respond to Webhook node”) y pega su URL de producción aquí.</Paso>
            <Paso n={2}>Tu flujo recibe <code className="text-xs">mensaje.texto</code>, <code className="text-xs">evento_id</code>, <code className="text-xs">historial</code> y la base de conocimiento en <code className="text-xs">kb</code>. Clasifica y recomienda como hoy.</Paso>
            <Paso n={3}>Termina con <b>Respond to Webhook</b> devolviendo JSON: <code className="text-xs">{'{ "texto": "…", "meta": { "confianza": 0.9 } }'}</code>. El backend lo envía al cliente, aplica el límite y respeta si un asesor tomó el chat.</Paso>
          </ol>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void hacer(() => put('/admin/integracion/n8n', { webhookUrl: url, timeoutSegundos: timeout }), 'Configuración guardada'); }}>
            <Campo etiqueta="URL del webhook de N8N"><Entrada type="url" required value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://tu-n8n.com/webhook/instareserve" /></Campo>
            <Campo etiqueta="Tiempo máximo de espera (segundos)" ayuda="Si N8N no responde en este tiempo, la conversación pasa a una persona con la alerta “bot caído”."><Entrada type="number" min={5} max={120} value={timeout} onChange={(e) => setTimeoutS(Number(e.target.value))} /></Campo>
            <div className="flex flex-wrap gap-2"><Boton type="submit">Guardar</Boton><Boton type="button" variante="fantasma" cargando={probando} disabled={!d.n8n.webhookUrl} onClick={probar}>Probar conexión</Boton></div>
          </form>
          {prueba && (
            <div className={cx('mt-4 rounded-xl p-3 text-[13px]', prueba.ok ? 'bg-humano-suave text-[#0d6139]' : 'bg-peligro-suave text-peligro')}>
              <b>{prueba.ok ? `✓ N8N respondió en ${prueba.ms} ms` : `✕ ${prueba.error ?? `N8N respondió HTTP ${prueba.status}`}`}</b>
              {prueba.interpretado?.respuestas?.[0] && <p className="mt-1">El bot diría: “{prueba.interpretado.respuestas[0].texto}”</p>}
              {prueba.ok && !prueba.interpretado?.respuestas?.length && <p className="mt-1">Respondió sin texto: se esperará la respuesta por la API (modo asíncrono).</p>}
            </div>
          )}
          <div className="mt-5">
            <Campo etiqueta="Secreto de firma (opcional)" ayuda="Cada envío lleva X-IR-Signature = HMAC-SHA256(secreto, timestamp + '.' + cuerpo). Úsalo en N8N para rechazar llamadas que no vengan de tu plataforma.">
              <Copiable valor={d.n8n.secretoFirma} secreto />
            </Campo>
            <button type="button" className="mt-2 text-xs font-semibold text-peligro" onClick={() => window.confirm('El secreto actual dejará de servir. ¿Rotarlo?') && hacer(() => put('/admin/integracion/n8n', { rotarSecreto: true }), 'Secreto rotado')}>Rotar secreto</button>
          </div>
        </Tarjeta>

        <Tarjeta titulo="2 · API keys (modo avanzado)" descripcion="Solo si tu flujo responde después, llamando a la API en vez de usar Respond to Webhook. También sirve para consultar el contexto o crear alertas.">
          <div className="mb-3"><Campo etiqueta="URL base de la API para N8N"><Copiable valor={d.botApiBase} /></Campo></div>
          <form onSubmit={crearKey} className="mb-4 flex gap-2"><Entrada required minLength={2} value={nombreKey} onChange={(e) => setNombreKey(e.target.value)} /><Boton type="submit" cargando={creandoKey}>Crear API key</Boton></form>
          <Tabla minimo={420} columnas={['Nombre', 'Clave', 'Último uso', '']}>
            {d.apiKeys.length === 0 && <tr><td colSpan={4} className="text-tenue">Sin API keys</td></tr>}
            {d.apiKeys.map((k) => (
              <tr key={k.id} className={k.activa ? '' : 'opacity-50'}>
                <td className="font-semibold">{k.nombre}</td>
                <td className="font-mono text-xs">{k.keyPrefix}…</td>
                <td className="text-xs text-tenue">{k.activa ? (k.ultimoUsoAt ? fechaHora(k.ultimoUsoAt) : 'Nunca') : 'Revocada'}</td>
                <td className="text-right">{k.activa && <Boton tam="sm" variante="peligro" onClick={() => window.confirm(`¿Revocar "${k.nombre}"? N8N dejará de poder usarla.`) && hacer(() => del(`/admin/api-keys/${k.id}`), 'API key revocada')}>Revocar</Boton>}</td>
              </tr>
            ))}
          </Tabla>
        </Tarjeta>
      </div>

      <Tarjeta className="mt-5" titulo="3 · Meta (Instagram y Facebook)" descripcion="Configura el webhook en tu App de Meta (developers.facebook.com → tu app → Webhooks) con estos datos.">
        <div className="grid gap-4 lg:grid-cols-2">
          <div className="flex flex-col gap-3">
            <Campo etiqueta="URL de devolución de llamada (Callback URL)" ayuda="Debe ser HTTPS y pública. En local usa un túnel (p. ej. ngrok) y pon esa URL en PUBLIC_API_URL."><Copiable valor={d.meta.webhookUrl} /></Campo>
            {d.meta.verifyToken && <Campo etiqueta="Token de verificación (Verify token)"><Copiable valor={d.meta.verifyToken} /></Campo>}
            <p className="text-[12.5px] text-tenue">Suscribe los campos <b>messages</b> y <b>messaging_postbacks</b> para Page e Instagram.</p>
          </div>
          <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void hacer(() => put('/admin/integracion/meta', { verifyToken: meta.verifyToken || undefined, appSecret: meta.appSecret || undefined }), 'Datos de Meta guardados').then(() => setMeta((m) => ({ ...m, appSecret: '' }))); }}>
            <Campo etiqueta="Verify token" ayuda="Si lo dejas vacío se genera uno al guardar."><Entrada minLength={8} value={meta.verifyToken} onChange={(e) => setMeta({ ...meta, verifyToken: e.target.value })} /></Campo>
            <Campo etiqueta={<>App Secret {d.meta.tieneAppSecret && <span className="font-normal text-humano">· guardado ✓</span>}</>} ayuda="Configuración básica de tu app de Meta. Se guarda cifrado; con él se verifica que cada mensaje viene de Meta.">
              <Entrada type="password" minLength={16} value={meta.appSecret} onChange={(e) => setMeta({ ...meta, appSecret: e.target.value })} placeholder={d.meta.tieneAppSecret ? 'Escribe uno nuevo para reemplazarlo' : ''} />
            </Campo>
            <Boton type="submit" className="self-start">Guardar</Boton>
          </form>
        </div>
      </Tarjeta>

      <Modal abierto={!!claveNueva} titulo="Tu nueva API key" onCerrar={() => setClaveNueva(null)} cerrable={false}>
        <p className="mb-3 text-[13px] text-tenue">Cópiala ahora: por seguridad <b>no se volverá a mostrar</b>. En N8N úsala en la cabecera <code>Authorization: Bearer …</code>.</p>
        {claveNueva && <Copiable valor={claveNueva} />}
        <div className="mt-4 flex justify-end"><Boton onClick={() => setClaveNueva(null)}>Ya la guardé</Boton></div>
      </Modal>
    </>
  );
}
