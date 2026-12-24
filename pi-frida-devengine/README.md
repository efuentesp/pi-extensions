# pi-frida-devengine

Extensión pi nativa que registra el gateway corporativo **Softtek DevEngine**
(`mywork.softtek.com/apg/devengine`, OpenAI-compatible) como provider de API
key. Guía técnica: [`AGENTS.md`](./AGENTS.md).

## Uso

```bash
# 1. Instalar la colección (ver README raíz) y luego, dentro de pi:
/login frida-devengine
# → pi pide la API key de DevEngine (input enmascarado, formato mwr-sk-…)
# → se guarda en ~/.pi/agent/auth.json y sirve para TODAS las sesiones

# 2. Seleccionar modelo:
/model    # Ctrl+P → frida-devengine/gpt-6.x-… (catálogo vivo del gateway)
```

**Key vencida o rotada** (401 "Token de API inválido o revocado"): la
extensión lo notifica en pantalla — re-ejecuta `/login frida-devengine`
con la key nueva y listo.

**Headless/CI sin credential guardada:** exporta `DEVENGINE_API_KEY`.

**Logout:** `/logout` borra la credential local.

## Modelos

Catálogo **dinámico puro** (`GET /models`, se refresca en cada arranque de
pi con red): lo que ves es lo que el gateway ofrece HOY — ids normalizados a
guiones, embeddings filtrados, contexto/límites mapeados de los metadatos
anunciados (capped a los medidos: 300k/128k). Sin red, pi restaura el último
snapshot persistido. Los modelos retirados del gateway DESAPARECEN del
picker (2026-12-24: se eliminó el baseline estático — su merge por id
mantenía para siempre ids ya retirados, y el picker ofrecía modelos muertos).

> El catálogo se congela si el WAF del gateway bloquea el fetch (403
> `agent_pending_authorization`): el fetch manda User-Agent explícito por
> eso. Si vuelve a congelarse, mira `~/.pi/agent/logs/frida-devengine-debug.log`.

## Desarrollo

```bash
npm install
npm run typecheck
npx vitest run pi-frida-devengine    # 20 tests deterministas (sin red)
pi -e ./pi-frida-devengine --list-models
```

## Desinstalar

La extensión se desinstala con la colección (ver README raíz). Para retirar
solo el acceso: `/logout` (borra la credential) o edita `~/.pi/agent/auth.json`
y elimina la entrada `frida-devengine`.
