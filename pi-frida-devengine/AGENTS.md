# AGENTS.md — Extensión pi nativa "Softtek DevEngine"

## Objetivo

Registrar el gateway corporativo **Softtek DevEngine** como provider de pi
para replicarlo en cualquier equipo con dos pasos: `pi install` +
`/login frida-devengine` (la API key se pide interactivamente y se puede
renovar re-ejecutando el mismo comando).

**Es la contraparte SIMPLE de pi-frida-enterprise**: sin OAuth, sin traducción
de payload, sin hooks de request — todo es pi-ai estándar vía
`createProvider()`. El único hook es la guía de re-login en 401/403.

## Reglas duras

Hereda las del [`AGENTS.md`](../AGENTS.md) raíz (nativo de pi, sin deps
runtime nuevas, TDD, aislamiento). Adicionales:

1. **Id interno `frida-devengine`** — alineado al nombre de la extensión
   (directorio y `/login` dicen lo mismo). Renombrado 2026-08-23 desde
   `softtek-devengine` (que heredaba del setup manual original). **Equipos
   con setup manual previo** (entrada `softtek-devengine` en `models.json`/
   `auth.json`): borrar la entrada de `models.json` (conviviría como provider
   duplicado) y re-ejecutar `/login frida-devengine` (o renombrar la entrada
   `auth.json`). No cambiar el id de nuevo sin migrar credentials.
2. **No tocar el prefijo `/v1`** del gateway: responde un handler estilo
   Anthropic que exige `anthropic-version` — NO es el camino OpenAI. La base
   correcta es `https://mywork.softtek.com/apg/devengine` sin `/v1`
   (openai-completions concatena `/chat/completions` y `/models`).
3. **Ids normalizados con guiones**: el catálogo del gateway reporta ids con
   espacios (`"GPT 5.4 mini"`); pi usa `gpt-5.4-mini` (coincide con la config
   manual probada). El gateway acepta ambas formas.

## El contrato del gateway DevEngine (validado en vivo 2026-08-23)

**Auth:** API key estática (`mwr-sk-…`, ~54 chars) del portal
mywork.softtek.com. Aceptada como `Authorization: Bearer <key>` (como la
envía pi: `authHeader: false` + openai-completions → el SDK OpenAI la manda
así nativamente) o `X-Api-Key`. **Las keys caducan/rotan**: 401
`"Token de API inválido o revocado"` → renovar con `/login frida-devengine`
(el hook `after_provider_response` guía exactamente eso).

**Catálogo:** `GET {base}/models` con Bearer → `{data: [{id, owned_by}]}`
estilo OpenAI. Mezcla chat con embeddings (`azure-embeddings-default` →
filtrar). **Rezaga respecto al portal** (2026-08-23: existen 4 modelos —
mini/luna/sol/terra — pero el endpoint lista 2). **Multiplexa aliases**:
todos los ids de chat (incluido `azure-chat-default` y ambas formas de los
GPT) rutan hoy al mismo backend `gpt-5.6-luna` (swap server-side). Si algún
día honra el id por-request, el catálogo ya envía ids normalizados aceptados
en vivo. El baseline estático mantiene la lista completa mientras el
endpoint alcanza.

**Metadatos medidos** (de la config manual validada; el gateway NO reporta
contexto ni límites): `contextWindow: 300_000`, `maxTokens: 128_000`,
`reasoning: true`, `input: ["text","image"]`, compat:
`supportsReasoningEffort`, `requiresThinkingAsText`,
`requiresAssistantAfterToolResult`. Si aparece 400 "prompt too long", bajar
`DEFAULT_CONTEXT_WINDOW`.

**Errores:** OpenAI-style `{error: {message, type, code}}`, mensajes en
español. 401/403 → hook notifica re-login. Otros errores los superficie pi
tal cual.

## Estructura

```
pi-frida-devengine/
├── index.ts    # factory: createProvider (auth api-key + fetchModels + baseline)
│               #   + hook after_provider_response 401/403 → /login
├── catalog.ts  # PURO: normalizeModelId, toDevEngineModel, fetchDevEngineModels,
│               #   fetchModelsFor (adaptador RefreshModelsContext), FALLBACK_MODELS
└── test/       # vitest deterministas (sin red; fetch inyectado)
```

Decisiones de diseño:

- **Imports desde `@earendil-works/pi-ai/compat`** (⚠️ contraste con el
  ejemplo de docs, que importa de la raíz): el loader de extensiones de pi
  mapea la raíz `/` y `/compat` al entrypoint compat, y SÓLO mapea 4 rutas
  (`raíz`, `/compat`, `/oauth`, `/providers/all`) — un subpath `/api/*`
  (p.ej. `…/api/openai-completions`) NO está mapeado y la extensión falla
  al cargar SILENCIOSAMENTE (sin provider). El import desde la raíz funciona
  en runtime pero falla el typecheck contra el devDependency local 0.84.2
  (la raíz de tipos no exporta `openAICompletionsApi`); `/compat` es la única
  forma que pasa ambos.

- **`createProvider()` (forma nativa pi-ai)** en vez del form legacy: da
  auth api-key con `login`/`resolve` tipados, y maneja el store de modelos
  (restore offline + persist) por su cuenta — `fetchModels` sólo fetchea.
- **`resolve`**: credential guardada → si no, `DEVENGINE_API_KEY` (env var,
  headless/CI) → si no, `undefined` (pi avisa del `/login`).
- **Baseline estático** (`FALLBACK_MODELS`: gpt-5.4-mini, gpt-5.6-luna,
  gpt-5.6-sol, gpt-5.6-terra) disponible pre-login/offline; el catálogo
  dinámico lo refresca con merge por id. Nota 2026-08-23: GET /models aún
  no lista sol/terra pero el gateway los acepta por request (200 verificado)
  — el baseline los cubre mientras el endpoint alcanza.
- **Sin interceptor de fetch**: DevEngine no requiere transformación de
  payload (el problema de compactación de frida NO aplica aquí — no hay
  campos obligatorios custom como user_id/email).

## Verificación

```bash
npx tsc --noEmit
npx vitest run pi-frida-devengine        # 19 tests deterministas
```

E2E manual (requiere API key vigente):

```bash
pi -e ./pi-frida-devengine --list-models   # baseline + catálogo
# dentro de pi: /login frida-devengine → pegar key (input enmascarado)
# /model → seleccionar frida-devengine/gpt-5.4-mini
# prompt simple → responde
# segundo turno CON tool llamada por el modelo (valida requiresAssistantAfterToolResult)
# key inválida deliberadamente → 401 → notificación con instrucción de /login
```

Headless con credential ya guardada:

```bash
pi -e ./pi-frida-devengine -m frida-devengine/gpt-5.4-mini -p "di hola en 5 palabras"
```

## Riesgos conocidos / trabajo futuro

- Keys con caducidad: mitigado por `/login` re-ejecutable + hook guía 401.
- Alias multiplexado: si el gateway empieza a honrar ids por-request,
  revisar metadatos por modelo (hoy un solo default para todos).
- `contextWindow` 300k es valor medido, no anunciado: posible overflow si
  el upstream real es menor (síntoma: 400 "prompt is too long").
- Catálogo sin metadatos: si algún día expone contexto/caps, usarlos en
  `toDevEngineModel` en lugar de los defaults.
