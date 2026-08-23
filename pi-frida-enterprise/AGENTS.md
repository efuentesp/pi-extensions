# AGENTS.md — Extensión pi nativa "Frida Enterprise"

## Objetivo de este proyecto

Construir una **extensión 100% nativa de pi** (TUI, sin VSIX, sin webview) que registre el
proveedor corporativo **frida-enterprise** (SSO de Frida Platform + gateway LLM "Compatible
API") para que cualquier usuario con pi instalado pueda:

```bash
pi install git:github.com/efuentesp/pi-extensions   # o npm: / ruta local
# dentro de pi:
/login frida-enterprise    # SSO → modelos disponibles
/model                     # Ctrl+P: el selector lista los modelos del gateway
```

**Contexto (NO es el objetivo):** en `efuentesp/frida-llops`, `frida-enterprise/GUIA-INTEGRACION-VSIX.md`
documenta cómo se integró este mismo proveedor en el VSIX `softtek.frida-code` (un fork de pi
con webview). Esa implementación es la **fuente de verdad del contrato del gateway Frida**
(endpoints, payloads, erratas), pero NO del cómo integrarlo: el VSIX requería 8 puntos de
wiring del host (extensionFactories, providers-registry, parches de side-channels). En pi
nativo TODO eso se reemplaza con `pi.registerProvider()` + eventos de extensión.

## Reglas duras

1. **Nativo de pi únicamente**: `pi.registerProvider()`, eventos (`before_provider_request`,
   `before_provider_headers`, `after_provider_response`, `message_end`), OAuth nativo de
   `/login`. Prohibido replicar wiring del VSIX (extensionFactories, providers-registry.ts,
   webview, parches de ModelRuntime).
2. **Sin dependencias runtime nuevas**: sólo `node:crypto` y `fetch` global (como la
   referencia). TypeScript directo (pi carga .ts vía jiti, sin build).
3. **TDD**: los tests de contrato del adaptador (payload/respuesta) se escriben antes del
   módulo. Tests live son opt-in con `FRIDA_ENTERPRISE_LIVE=1` (requieren credential real).
4. **No mutar payloads ajenos**: los hooks filtran SIEMPRE por modelo/provider de
   frida-enterprise antes de tocar algo (ver "gate" abajo).
5. **Este AGENTS.md es la guía para cualquier sesión**: si algo aquí contradice la guía del
   VSIX, gana este archivo para decisiones de integración con pi; la guía del VSIX gana para
   el contrato del gateway.

## Documentos de referencia

| Fuente | Qué aporta |
| --- | --- |
| `efuentesp/frida-llops` → `frida-enterprise/GUIA-INTEGRACION-VSIX.md` | Panorama y erratas 1-13 del gateway |
| ídem → `frida-enterprise/src/` (8 módulos) | Implementación de referencia: oauth/adapter/catalog/hooks/runtime. **Cópiense las funciones puras casi tal cual** (`makePkcePair`, `parseCallbackInput`, `buildFridaPayload`, `identityFromToken`, `toProviderModel`); reescribir sólo el wiring |
| ídem → `frida-enterprise/docs/1001…1003` (ADRs) | Detalle de decisiones y erratas |
| pi docs: `docs/extensions.md`, `docs/custom-provider.md`, `docs/packages.md` (en la instalación de pi: `~/.nvm/.../pi-coding-agent/docs/`) | API de extensiones, `registerProvider`+OAuth, distribución |
| pi ejemplo: `examples/extensions/custom-provider-gitlab-duo/index.ts` | Plantilla más cercana: OAuth PKCE con paste de callback + registro de provider |

Verificado contra **pi 0.84.2** (comprobar `pi --version` al empezar; re-verificar APIs si cambia).

## El contrato del gateway Frida (lo que NO se negocia)

Todo esto está validado en vivo contra el gateway real (erratas de los ADRs):

**OAuth (flujo de login):**

1. PKCE S256 + state aleatorio. La URL de login es
   `https://extension.enterprise.fridaplatform.online/login` con query params
   `redirect_uri` (⚠️ **BASE64URL-encoded**, NO crudo — Errata-1; el valor crudo es
   `vscode://fridaplatform.frida-extension`), `state`, `code_challenge`,
   `code_challenge_method=S256`, `response_type=code`.
2. El usuario autentica en el navegador; llega a una página `/redirect?…code=…` (cuenta
   atrás 3s). **Paste manual**: el usuario copia la URL completa de la barra de
   direcciones y la pega en el prompt de pi (idéntico al flujo gitlab-duo). Extraer el
   `code` con `parseCallbackInput` (acepta URL completa o code pelado).
3. `POST https://azf-fridagpt-extension-auth.azurewebsites.net/auth/enterprise/token`
   con `{grant_type:"authorization_code", code, code_verifier, redirect_uri}` (⚠️ el
   `redirect_uri` del exchange va CRUDO, no b64) → `{custom_token}`.
4. `custom_token` → Firebase Identity Toolkit
   `accounts:signInWithCustomToken?key=AIzaSyAdz0OylajBmWqUyl5mIJ46AT2CSCwV54w` →
   `idToken` (~1h) + `refreshToken`.
5. `idToken` → `POST https://azf-frida-genai-suite-auth.azurewebsites.net/auth/token`
   `{id_token}` → `{access_token}` backend → `POST
   https://frida-extension-enterprise-backend.azurewebsites.net/vscode/get-env-vars`
   (Bearer access_token) → `env_vars.COMPATIBLE_API_URL` (raíz del gateway, SIN `/v1`).
   Best-effort en el login; se reintenta en cada refresh si falta.
6. Refresh: `POST https://securetoken.googleapis.com/v1/token?key=…` form-urlencoded
   `grant_type=refresh_token`. Margen de expiración: restar 2 min (`EXPIRY_SAFETY_MS`).

**Credencial persistida** (pi la guarda en `~/.pi/agent/auth.json`; `OAuthCredentials`
admite campos extra por index signature): `access` (idToken), `refresh`, `expires`,
`compatibleApiUrl`, `envVars`. `getApiKey()` devuelve `credentials.access` y el provider
se registra con `authHeader: true`.

**Payload LLM (traducción obligatoria en `before_provider_request`):**

- `user_id` + `email` inyectados SIEMPRE (claims del JWT del idToken; `user_id` es claim
  propietario, fallback `sub`). **Sin ellos el gateway responde 422.**
- `auto_log: true`.
- `reasoning_effort` (OpenAI) → `reasoning: {effort}` (formato Frida).
- `developer` → `system` (en `messages` y en `input[].role` — Errata-8; el gateway
  rechaza developer con 500/422).
- En `input` de /v1/responses (Errata-13, multi-turno): items `type:"reasoning"`
  **descartados**; `output_text` de assistant previos → `input_text`. Sin esto TODO
  segundo turno muere en 500. Removible cuando el gateway corrija (hay test live que
  lo detecta).
- Todo lo demás pasa tal cual (tools por referencia, sin copia). Devolver objeto NUEVO
  (nunca mutar el de entrada).
- `baseUrl` por modelo = `COMPATIBLE_API_URL` + `/v1` (Errata-4: el SDK OpenAI no
  antepone /v1).

**Catálogo:** `GET {raíz}/v1/models` con `Bearer idToken`. Filtrar por capability `chat`;
si además tiene `responses` → `api: "openai-responses"` (razonamiento nativo vía
`reasoning_summary_text`), si sólo `chat` → `api: "openai-completions"` +
`compat: { supportsReasoningEffort: true }` + `thinkingLevelMap: { off: "none" }`.
Contexto: `context_window_tokens` (default 200_000), `max_output_tokens` (default
128_000), `reasoning: true`, `input: ["text","image"]`, cost 0. Lista blanca
`VERIFIED_MODEL_IDS` (32 modelos verificados en vivo; en la referencia el selector se
reduce a 4 ⭐: DEMETER-BLOOM, TITAN-CROWN, MIDAS-GOLD, model-router — criterio
razonamiento observable). Fallback offline: los 4 SELECTED con metadatos medidos; `[]`
pre-login.

**Errores:** 401/403 en `after_provider_response` → avisar al usuario que re-ejecute
`/login frida-enterprise` (en TUI nativo basta `ctx.ui.notify`; no hay re-login
automático del host que enganchar).

## Estructura del proyecto

El repo `pi-extensions` es una **colección**: UN paquete pi con N extensiones. Cada
extensión vive aislada en su directorio `pi-<nombre>/` con su propia guía (este archivo),
README y tests. Este archivo es la guía de **pi-frida-enterprise**.

```
pi-extensions/                     # repo = UN pi package con N extensiones
├── AGENTS.md                      # convenciones compartidas + índice de extensiones
├── README.md                      # índice: qué hay + instalación común
├── package.json                   # manifest "pi": un entry por extensión
├── tsconfig.json                  # globs pi-*/**/*.ts (auto-cubren extensiones nuevas)
├── vitest.config.ts               # globs pi-*/test/**/*.test.ts (ídem)
├── pi-frida-enterprise/           # ESTA extensión
│   ├── AGENTS.md                  # este archivo
│   ├── README.md                  # instalación y uso de frida-enterprise
│   ├── VALIDACION-E2E.md          # reporte ejecutivo de validación
│   ├── index.ts                   # entry: factory(pi) → registerProvider + hooks
│   ├── adapter.ts                 # PURO: buildFridaPayload, identityFromToken,
│   │                              #   toProviderModel, apiForCapabilities…
│   ├── gateway-fetch.ts           # interceptor globalThis.fetch (§Workarounds activos)
│   ├── oauth.ts                   # login/refreshToken/getApiKey (flujo §OAuth)
│   ├── catalog.ts                 # fetchFridaEnterpriseModels, VERIFIED/SELECTED, fallback
│   ├── hooks.ts                   # before_provider_request/_headers, after_provider_response
│   ├── runtime.ts                 # identidad + whitelist de modelos (estado compartido)
│   └── test/                      # vitest; *.live.test.ts con FRIDA_ENTERPRISE_LIVE=1
│                                  #   + e2e-tui.manual.md (procedimiento E2E manual)
└── pi-<siguiente>/               # futuras extensiones: mismo patrón
```

`package.json` raíz (el array `pi.extensions` crece un entry por extensión nueva —
eso es TODO lo que se toca al alta de una extensión, los globs del tsconfig/vitest
la cubren automáticamente):

```json
{
  "name": "pi-extensions",
  "private": true,
  "keywords": ["pi-package"],
  "pi": { "extensions": ["./pi-frida-enterprise"] },
  "peerDependencies": {
    "@earendil-works/pi-ai": "*",
    "@earendil-works/pi-coding-agent": "*",
    "typebox": "*"
  }
}
```

## Diferencias clave vs la guía del VSIX (lo que CAMBIA)

| Tema | VSIX (frida-code) | pi nativo (este proyecto) |
| --- | --- | --- |
| Registro | `modelRuntime.registerProvider()` en `pi-session.ts` + `extensionFactories` en 4 sitios | `pi.registerProvider("frida-enterprise", config)` en la factory de la extensión |
| Selector UI | webview + `providers-registry.ts` + flag `oauth` en `postModels` | NADA: `/login` y `/model` de pi ya manejan providers OAuth registrados |
| user_id/email | hooks en extensionFactories de sesión + hijas | UN handler `before_provider_request` en la misma extensión |
| Título de sesión / compact sin hooks (Erratas 9/11) | parche `patchFridaSideChannels` + extensionFactories en `generateSessionTitle` | PARCIAL: el loop normal SÍ pasa por `before_provider_request` (sdk.js `createAgentSession` → `Agent({onPayload})`), pero en pi 0.84.2 `createSummarizationOptions` (compaction.js) NO propaga `onPayload` → la compactación salta los hooks → 422. Workaround: interceptor de `globalThis.fetch` (§Workarounds activos) |
| Sesiones hijas de workflow | bloque duplicado en `createChildSession` | NO APLICA: una extensión cubre todo el proceso |
| `refreshModels` ctx | `context.store.read()/write()` (API del VSIX) | API real de pi 0.84.x: `context.stored` (snapshot), `context.publish({ persist })`, `context.allowNetwork`, `context.credential`, `context.signal` (pasar SIEMPRE al fetch). `models.json` del usuario puede sobreponer |
| Persistencia credential | `~/.frida/auth.json` (agentDir propio) | `~/.pi/agent/auth.json` (automática, pi la gestiona) |
| Re-login 401 | `onUnauthorized` callback del host | `ctx.ui.notify` con instrucción de `/login` |

## Cómo se implementa (orden sugerido, TDD)

1. `adapter.ts` — copiar de la referencia las funciones puras (buildFridaPayload,
   identityFromToken, parseCallbackInput, toProviderModel, apiForCapabilities). Tests de
   contrato primero (la referencia trae `test/adapter.test.ts` — adaptar imports).
2. `oauth.ts` — flujo §OAuth con la firma nativa:
   `login(callbacks: OAuthLoginCallbacks)` usa `callbacks.onAuth({url})` (abre browser) +
   `callbacks.onPrompt({message})` (paste del callback), `callbacks.onProgress?.()` para
   pasos intermedios. `refreshToken(credentials, signal)` — pasar `signal` a los fetch.
   `getApiKey` → `credentials.access` (y alimentar el runtime compartido con el token
   para que el hook tenga la identidad).
3. `catalog.ts` — fetch + VERIFIED/SELECTED + fallback (de la referencia, casi tal cual).
4. `index.ts` — la factory:

   ```ts
   export default function (pi: ExtensionAPI) {
     pi.registerProvider("frida-enterprise", {
       name: "Frida Enterprise",
       baseUrl: "https://frida-extension-enterprise-backend.azurewebsites.net", // placeholder pre-login
       api: "openai-completions",        // default; cada modelo del catálogo trae el suyo
       authHeader: true,
       models: [],                        // el catálogo llega vía refreshModels
       oauth: buildFridaEnterpriseOAuth(runtime),
       async refreshModels(context) {
         // credential: idToken+compatibleApiUrl → fetchFridaEnterpriseModels
         // !allowNetwork o sin credential → context.stored?.models o fallback
         // publicar con context.publish({ persist: { models, checkedAt } })
       },
     });
     // hooks de payload/identidad/errores (ver abajo)
   }
   ```

5. `hooks.ts` — en la MISMA extensión:
   - `before_provider_request`: gate — sólo si `payload.model` ∈ runtime.knowsModel()
     (whitelist sembrada con VERIFIED + catálogo); luego `buildFridaPayload(payload,
     runtime.getIdentity())`. Sin identidad conocida → no tocar (es el 422 original).
   - `before_provider_headers`: respaldo — si `Authorization: Bearer <jwt>` y decodifica
     como JWT frida → `runtime.rememberToken` (la identidad NUNCA se borra con tokens
     ajenos).
   - `after_provider_response`: 401/403 → notify re-login.
   - Envolver acceso a `ctx.model` en try/catch (getters pueden fallar; ver Errata-6).
6. Debug: `dbg()` escribe a archivo propio con timestamp (p.ej.
   `~/.pi/agent/logs/frida-enterprise-debug.log` — adaptar ruta de la referencia, que
   usa `~/.frida/logs/`). console.log del exthost no siempre es visible.

## Verificación (antes de dar por terminado)

```bash
npx tsc --noEmit                    # o el typecheck del proyecto (tsconfig propio)
npx vitest run pi-frida-enterprise/test/          # unit/deterministas, SIEMPRE verde
FRIDA_ENTERPRISE_LIVE=1 npx vitest run pi-frida-enterprise/test/*.live.test.ts  # opt-in, con credential
# smoke público del portal (sin credenciales, → 200):
curl -s -o /dev/null -w "%{http_code}\n" "https://extension.enterprise.fridaplatform.online/login?redirect_uri=$(printf 'vscode://fridaplatform.frida-extension' | base64 | tr '+/' '-_' | tr -d '=')&state=x&code_challenge=aaaa&code_challenge_method=S256&response_type=code"
```

Prueba manual E2E (la única prueba real de integración):
`pi -e ./pi-frida-enterprise` → `/login frida-enterprise` → pegar callback →
`/model` lista los 4 SELECTED → prompt simple responde → **segundo turno con una tool
llamada por el modelo** (valida Errata-13; si muere en 500, el workaround no está
aplicado) → `/compact` (valida el camino de compactación: pi 0.84.2 lo construye sin
`onPayload`; el interceptor `gateway-fetch.ts` inyecta la identidad — el debug log debe
mostrar `fetch-interceptor: identidad inyectada ... camino sin hook (compactación)`)
→ archivo de debug con identidad capturada.

## Ciclo de prueba en vivo en pi (instalar / probar / desinstalar)

Verificado en pi 0.84.2: `/reload` recarga settings Y paquetes instalados
(`resource-loader.js` `reload()` → `settingsManager.reload()` + `packageManager.resolve()`),
así que no hace falta reiniciar pi para probar cambios.

**Fase 0 — dev loop (sin reinstalar):** instalar una vez por ruta local (pi NO copia,
 carga desde el repo — cada `/reload` toma el código recién editado):

```bash
pi install /Users/efuentesp/development/softtek/psg/pi-extensions   # ruta absoluta del repo
# editar código → /reload dentro de pi → recargado
```

**Fase 1 — procesos hijo (riesgo cero para la sesión activa):** probar SIEMPRE primero
fuera de la sesión de trabajo — un hook con el gate roto podría inyectar user_id en
requests de OTRO provider y romper la sesión en curso:

```bash
pi -e ./pi-frida-enterprise --list-models    # registro OK (pre-login: catálogo vacío es lo esperado)
pi -e ./pi-frida-enterprise                  # terminal aparte, /login + /model + prompts acá
# con credential ya guardada, E2E headless real (sin TUI):
pi -e ./pi-frida-enterprise -m frida-enterprise/DEMETER-BLOOM -p "di hola en 5 palabras"
```

La credential vive en `~/.pi/agent/auth.json` a nivel usuario: el `/login` hecho en UNA
sesión sirve para todas las demás (incl. headless y futuras).

**Fase 2 — esta misma sesión:** `pi install <ruta>` (o ya hecho en Fase 0) → `/reload` →
`/login frida-enterprise` (interactivo: lo ejecuta el humano, no el agente) → `/model`.
Si algo se rompe: `pi remove pi-extensions` (o la fuente exacta de `pi list`) + `/reload`
y la sesión queda como estaba.

**Desinstalar/rollback:** `pi list` muestra la fuente; `pi remove <fuente>` + `/reload`.
Para purge total de credenciales: eliminar la entrada `frida-enterprise` de
`~/.pi/agent/auth.json`.

## Workarounds activos (removibles)

Ambos documentados con origen, gate y condición de retiro. Detectados 2026-08-19 tras
la validación E2E inicial (ver `VALIDACION-E2E.md`).

### 1. Interceptor de fetch para compactación (`gateway-fetch.ts`)

**Problema:** pi 0.84.2 construye las opciones de compactación
(`createSummarizationOptions` en `dist/core/compaction/compaction.js`, línea ~426) SIN
`onPayload` ni `transformHeaders` → la request de resumen salta
`before_provider_request` → llega cruda al gateway → **422 sin body** (Errata-2:
`user_id`/`email` obligatorios).

**Fix:** wrapper de `globalThis.fetch` instalado una vez en la factory. El SDK OpenAI
construye su cliente POR REQUEST leyendo `globalThis.fetch` → el wrapper ve TODAS las
requests (loop normal + compactación). **Gate estricto:** URL raíz del gateway + modelo
en whitelist + sin `user_id` ya presente → aplica `buildFridaPayload`. Idempotente con
el hook del loop normal (si `user_id` existe → pasa intacto). Estado en `globalThis`
para sobrevivir re-evaluación del módulo en `/reload`.

**Removible cuando** pi upstream propague `onPayload`/`transformHeaders` a
`createSummarizationOptions` (issue pendiente de reportar en
<https://github.com/earendil-works/pi/issues> — fix propuesto: heredar del
`agent.config` en los callers `compact`/`generateBranchSummary`). Puede mantenerse
también como defensa en profundidad: nunca rompe nada por el gate.

### 2. Clamp de contextWindow a 200k efectivos (`EFFECTIVE_CONTEXT_CEILING`)

**Problema:** el gateway anuncia `context_window_tokens` de 1M (DEMETER-BLOOM) /
400k (TITAN-CROWN) pero el upstream real rechaza `>200000` tokens con **400
"prompt is too long: 243044 tokens > 200000 maximum"** (Anthropic). Pi confía en el
anuncio → NO compacta a tiempo → overflow → 400 → la recuperación intenta compactar
con el MISMO contexto oversized → 422.

**Fix:** `adapter.ts` exporta `EFFECTIVE_CONTEXT_CEILING = 200_000` y `toProviderModel`
hace `contextWindow = Math.min(anunciado, 200k)`. Aplicado también en `catalog.ts`
(FALLBACK_SELECTED) e `index.ts` (restore del store offline — sanea stores previos
persistidos con 1M). Efecto visible: status bar muestra `x/200k` y pi compacta ANTES
de desbordar. Nombres honestos en el selector ("mediano 200k", no "grande 1M").

**Removible si** el gateway empieza a reportar límites reales (o expone metadatos
del upstream).

## Riesgos conocidos / trabajo futuro (heredados de los ADRs)

- Paste manual del code: si Frida Platform whitelistea otro redirect_uri, se puede
  registrar un UriHandler/localhost callback y eliminar el paste.
- `COMPATIBLE_API_URL` puede faltar en el login → se reintenta en cada refreshToken.
- Si el gateway añade validación de user-agent/origin → añadir `headers` al provider
  config.
- Errata-13 (output_text→input_text) es un workaround removible: el test live
  multi-turno es el detector.
- Interceptor de fetch y clamp 200k: ver §Workarounds activos (condiciones de retiro
  ahí).
- Logout: `/logout` borra la credential local; el refreshToken de Firebase no se revoca
  server-side (misma semántica que la extensión original).
