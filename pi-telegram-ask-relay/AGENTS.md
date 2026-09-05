# AGENTS.md — pi-telegram-ask-relay

Relay móvil para `ask_user_question`: intercepta el tool_call, proyecta el
cuestionario a Telegram y devuelve las respuestas como `reason` del bloqueo.
README.md cubre instalación/uso; este archivo es el contrato técnico.

## Arquitectura (un archivo = una responsabilidad)

| Módulo | Rol | Pureza |
| --- | --- | --- |
| `questions.ts` | Parseo/validación mínima del input de la tool (espejo de límites rpiv: ≤4 preguntas, 2-4 opciones). Null ⇒ passthrough. | pura |
| `config.ts` | JSON XDG-aware + overrides env. Nunca escribe; valores mal tipados caen al default en silencio. | fs inyectable |
| `view.ts` | Vistas HTML + botones (callback_data `askrelay:<key>:<action>[:<idx>]`, ≤64 bytes). | pura |
| `state.ts` | Máquina de estados (pick/toggle/done/text/cancel) y `formatReason`. | pura |
| `telegram-api.ts` | Carga resiliente de la API del bridge (ver resolución abajo). | memoizada |
| `relay.ts` | Glue: `AskRelay` (serialize + pending + race abort/timeout). | I/O inyectada |
| `index.ts` | Factory: hooks `tool_call`, `session_start/shutdown`. | — |
| `types/*.d.ts` | Stubs de tipos de pi-telegram (tsconfig `paths` apunta aquí). | — |

## Decisiones

1. **`tool_call` + `{ block: true, reason }`** es el único punto de
   interposición que devuelve datos al modelo. Pi convierte el bloqueo en
   tool result MARCADO ERROR: por eso `formatReason` abre aclarando que no lo
   es — no tocar esa redacción sin re-leer este punto.
2. **Gate por delivery**: el scope `{ kind: "active-turn" }` sólo resuelve si
   el turno nació en Telegram — el fallo del envío ES el gate. No hay detector
   separado de "turno de Telegram". `relayLocalTurns` cambia el scope a
   `instance` (decisión del usuario 2026-09-05: default off).
3. **Cualquier copia de pi-telegram sirve**: los registries que usamos
   (`__piTelegramUpdateHandlerRegistry__`, runtime de delivery) viven en
   `globalThis` del proceso. La copia del devDep y la del bridge activo
   comparten estado. Resolución en `telegram-api.ts`: (a) especificador plano
   (jiti lo transpila aunque esté bajo node_modules), (b) root npm compartido
   `<agent>/npm/node_modules/@llblab/…`, (c) escaneo acotado de
   `<agent>/git/**/node_modules/@llblab/pi-telegram` — **el layout real de
   los hosts** (verificado en forgeos-vps 2026-09-05: el puente queda
   ANIDADO dentro del kit, `git/github.com/efuentesp/frida-pi-studio/
   node_modules/…`, y el walk-up del monorepo NO lo alcanza). **Node nativo
   NO carga .ts bajo node_modules** — los fallbacks (b)/(c) sólo funcionan
   bajo jiti (probado con sondas 2026-09-05: ruta variable y layout host
   simulado vía `PI_CODING_AGENT_DIR`).
4. **"consume" quirúrgico**: el raw update handler consume SÓLO callbacks
   `askrelay:` del relay vivo (key + chat + thread matchean el target) o
   texto del mismo chat mientras hay pregunta pendiente. Todo lo demás pasa
   al routing de pi-telegram. Texto ajeno en otro hilo/chat NO se consume.
5. **Abort/timeout no bloquean**: devolver `undefined` hace que la tool
   original se ejecute → el cuestionario TUI se abre (degradación elegante).
   Con abort, pi además convierte el resultado en "Operation aborted".
6. **Stubs de tipos**: tsc no debe tipar contra la copia anidada de
   pi-telegram (sus subpaths apuntan a .ts fuente → arrastra su programa
   completo con requerimientos de lib DOM). El tsconfig raíz mapea los tres
   subpaths a `types/*.d.ts`. Runtime sin cambios (jiti/node resuelven
   normal). Al subir de versión de pi-telegram, refrescar los stubs contra
   `lib/{delivery,updates,keyboard}.ts`.
7. **`advanceAfterAnswer`**: `state.qIndex` YA avanzó al entrar — la pregunta
   recién respondida es `questions[answers.length - 1]` (respuestas alineadas
   1:1). Bug clásico al tocar esa función.

## Gotchas

- Sin timeout (`timeoutMinutes: 0`, default) el run espera para siempre —
  igual que el cuestionario TUI; no es un cuelgue del relay.
- El relay NO renderiza `preview` (v1): el hint de la vista lo dice. Si
  hace falta, ir por bloques de texto bajo cada opción.
- Si el modelo apila dos ask_user_question, la segunda espera a la primera
  (serialize interno) — no hay dos cuestionarios simultáneos en el chat.
- `pi -e ... -p` (print mode) puede salir antes de que un factory async
  termine: la factory de index.ts es sync a propósito; la carga de la API es
  lazy en session_start/tool_call.

## Tests

`test/` — contrato por módulo + integración con `FakeApi` (passthrough, happy
path, dos preguntas, multiSelect, cancel, aislamiento chat/callback, scopes,
timeout con fake timers, abort, serialización). Sin red, sin bot real.

```bash
npm run typecheck && npm test   # desde la raíz del monorepo
```

Ciclo de prueba en vivo: `pi -e ./pi-telegram-ask-relay` → `/telegram-connect`
→ desde Telegram pedir algo ambiguo → contestar por botón/texto → verificar
que el run continúa con la decisión tomada.
