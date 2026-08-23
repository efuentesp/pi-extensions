# pi-frida-devengine

Extensión pi nativa que registra el gateway corporativo **Softtek DevEngine**
(`mywork.softtek.com/apg/devengine`, OpenAI-compatible) como provider de API
key. Guía técnica: [`AGENTS.md`](./AGENTS.md).

## Uso

```bash
# 1. Instalar la colección (ver README raíz) y luego, dentro de pi:
/login softtek-devengine
# → pi pide la API key de DevEngine (input enmascarado, formato mwr-sk-…)
# → se guarda en ~/.pi/agent/auth.json y sirve para TODAS las sesiones

# 2. Seleccionar modelo:
/model    # Ctrl+P → softtek-devengine/gpt-5.4-mini, gpt-5.6-luna, …
```

**Key vencida o rotada** (401 "Token de API inválido o revocado"): la
extensión lo notifica en pantalla — re-ejecuta `/login softtek-devengine`
con la key nueva y listo.

**Headless/CI sin credential guardada:** exporta `DEVENGINE_API_KEY`.

**Logout:** `/logout` borra la credential local.

## Modelos

Baseline estático siempre disponible (`gpt-5.4-mini`, `gpt-5.6-luna`,
`gpt-5.6-sol`, `gpt-5.6-terra`, con contexto 300k) + catálogo dinámico
(`GET /models`) que se refresca automáticamente: los modelos nuevos del
gateway aparecen solos, con ids normalizados a guiones. Los modelos de
embeddings se filtran.

> Nota: el gateway rutea hoy todos los ids de chat al mismo backend
> (`gpt-5.6-luna`), y `GET /models` aún no lista sol/terra (sí aceptados por
> request); ver AGENTS.md §contrato.

## Desarrollo

```bash
npm install
npm run typecheck
npx vitest run pi-frida-devengine    # 19 tests deterministas (sin red)
pi -e ./pi-frida-devengine --list-models
```

## Desinstalar

La extensión se desinstala con la colección (ver README raíz). Para retirar
solo el acceso: `/logout` (borra la credential) o edita `~/.pi/agent/auth.json`
y elimina la entrada `softtek-devengine`.
