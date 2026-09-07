# AGENTS.md — pi-extensions: colección de extensiones nativas de pi

Este repo es **UN paquete pi con N extensiones**. La raíz define el manifest y las
convenciones compartidas; cada extensión vive aislada en su propio directorio con su
guía técnica.

## Reglas del repo

1. **Nativo de pi únicamente**: extensiones 100% pi (TUI, sin VSIX, sin webview).
   Cada extensión se registra vía su `pi.registerProvider()` / eventos / tools —
   cero wiring de host.
2. **Sin dependencias runtime nuevas**: sólo `node:crypto`, `node:*` y `fetch`
   global. TypeScript directo (pi carga .ts vía jiti, sin build). Excepción
   tipada (2026-09-05): `@llblab/pi-telegram` es devDependency para que
   pi-telegram-ask-relay RESUELVA su API en desarrollo y para tipos — en
   runtime NO se ejecuta como extensión propia (sólo sus módulos API, cuyos
   registries viven en `globalThis`, así que cualquier copia sirve); en hosts
   la resuelve el root compartido de pi. Ver su AGENTS.md §Decisiones 3 y 6.
3. **TDD**: tests de contrato antes del módulo, dentro de `<ext>/test/`. Tests live
   opt-in por env-var por extensión (p.ej. `FRIDA_ENTERPRISE_LIVE=1`), SIEMPRE se
   auto-saltan sin la env.
4. **Aislamiento entre extensiones**: una extensión NUNCA toca requests, modelos o
   estado de otra. Todo hook global (p.ej. interceptores de `fetch`) lleva gate
   estricto por provider/modelo propio y nunca muta payloads ajenos.
5. **Una extensión = un directorio `pi-<nombre>/`** con: `index.ts` (factory),
   módulos propios, `AGENTS.md` (guía técnica y contrato), `README.md`
   (instalación y uso) y `test/`.
6. **Imports de pi-ai SOLO desde módulos mapeados por el loader**: `@earendil-works/pi-ai`
   (raíz), `/compat`, `/oauth`, `/providers/all`, y lo demás permitido
   (`@earendil-works/pi-coding-agent`, `typebox*`, `node:*`). Los subpaths
   `/api/*` NO están mapeados → la extensión falla al cargar
   silenciosamente. Preferir `/compat` cuando se necesite `openAICompletionsApi()`
   o similares: es la única ruta que pasa typecheck local Y runtime (pi mapea
   raíz y `/compat` al mismo entrypoint compat; ver AGENTS.md de
   pi-frida-devengine §Decisiones para el detalle).
7. **Alta de una extensión**: crear el directorio + agregar el entry en
   `pi.extensions` (package.json raíz). Los globs `pi-*/` de `tsconfig.json` y
   `vitest.config.ts` la cubren automáticamente — nada más se toca en la raíz.
8. **Skills = conocimiento procedural, sin código**: viven en
   `skills/<nombre>/SKILL.md` (frontmatter `name`+`description`), declaradas en
   `pi.skills` (package.json raíz). Una skill NO lleva tests ni TypeScript — es
   markdown puro. Su fuente de verdad puede vivir en otro repo (p.ej.
   forge-os-ansible); aquí solo la distribución. La colección es la ÚNICA fuente
   — no duplicar en `~/.pi/agent/skills/` de las máquinas.
   **Excepción skill-herramienta** (decisión 2026-09-06): una skill cuyo valor ES
   una toolchain runtime (hoy solo Archify) puede vendorizarse con su código —
   mismo canal y reglas (upstream pineado, sin tests propios del monorepo), y se
   documenta en el índice con el commit upstream.

## Herramientas compartidas

```bash
npm run typecheck     # tsc --noEmit — cubre pi-*/
npm test              # vitest run — tests de TODAS las extensiones
pi -e ./pi-<nombre>   # probar una extensión en sesión temporal (sin instalar)
```

Verificación antes de dar por terminado cualquier cambio: `npm run typecheck` +
`npm test` SIEMPRE verde (tests live aparte, opt-in).

## Índice de extensiones

| Extensión | Descripción |
| --- | --- |
| [`pi-frida-enterprise/`](./pi-frida-enterprise) | Proveedor corporativo Frida Enterprise: SSO Frida Platform + gateway LLM "Compatible API". Contrato del gateway, erratas y workarounds en su [`AGENTS.md`](./pi-frida-enterprise/AGENTS.md). |
| [`pi-frida-devengine/`](./pi-frida-devengine) | Gateway corporativo Softtek DevEngine como provider de API key (`/login` interactivo, renovable al vencer, catálogo dinámico `GET /models`). Contrato del gateway en su [`AGENTS.md`](./pi-frida-devengine/AGENTS.md). |
| [`pi-telegram-ask-relay/`](./pi-telegram-ask-relay) | Relay móvil: contesta `ask_user_question` desde Telegram (tool_call + Delivery/raw-update APIs de `@llblab/pi-telegram`). Contrato y resolución de módulos en su [`AGENTS.md`](./pi-telegram-ask-relay/AGENTS.md). |
| [`pi-command-guard/`](./pi-command-guard) | Guard global de comandos catastróficos (bloquea `rm -rf /`, `git push --force`, `gh auth token`… ANTES de ejecutar) contra patrones ERE compartidos en `~/.agents/hooks/` (base universal + overlay por entorno; el plugin de hermes lee lo mismo). Fail-open total. Fuente de patrones: davidondrej/skills; despliegue overlay vía `forge-os-ansible/playbooks/command-guard.yml`. |

## Índice de skills

| Skill | Descripción |
| --- | --- |
| [`skills/buzz/`](./skills/buzz) | Participar en el workspace Buzz de la flota (relay propio del lab, agentes como miembros con keypair propia): leer/enviar/buscar mensajes firmados, hilos, reacciones, presencia — buzz-cli JSON in/out, env secreto por host (patrón buzz-.env). Alta de hosts vía `forge-os-ansible/playbooks/buzz-agent.yml`; registry en `docs/buzz-agents.md` de ese repo. |
| [`skills/total-review/`](./skills/total-review) | Review dual-modelo con triaje: dos reviewers de familias distintas en paralelo (subagentes con `model` override o `pi -p --model` ×2), merge + dedupe, descarte agresivo de overthinking, shortlist etiquetada ([ambos] primero). Patrón de davidondrej/skills adaptado a pi (2026-09-06). |
| [`skills/dokploy-deploy/`](./skills/dokploy-deploy) | Deploy de apps en el Dokploy de los hosts forgeos por API: deploy key read-only (gh), proyecto/compose/secrets, postura VPN-only (lab) vs dominio+TLS (VPS), verificación. Fuente de verdad: `forge-os-ansible/docs/dokploy.md`. |
| [`skills/archify/`](./skills/archify) | **Skill-herramienta** (excepción regla 8): diagramas de arquitectura/workflow/secuencia/dataflow/lifecycle como HTML autocontenido e interactivo — IR JSON tipado → `validate`/`deliver`/`visual-check` con el CLI Node bundeado (`node bin/archify.mjs`, requiere Node ≥18, 0 deps). Vendored 2026-09-06 desde `tt-a1i/archify`@`ed7f4d4` (v2.17.0-dev.1), recortado (sin `test/`, sin demos HTML de `examples/` — 3 MB). Upstream muy activo: re-vendorizar y re-verificar `doctor` + typecheck/test del monorepo. |
| `skills/{tdd,diagnosing-bugs,codebase-design,…}` — **set de ingeniería (25 skills)** | Colección de skills metodológicas de Matt Pocock (TDD, debugging, arquitectura, triage/issues: `to-spec`/`to-tickets`/`triage`/`setup-matt-pocock-skills`, presentación: `html-presentation`/`presentation-design`/`excalidraw-diagram-generator`, misc: `herdr`, `handoff`, `skill-creator`, `find-skills`…). Vendored 2026-09-05 desde `~/.agents/skills/` del Mac (instalador upstream de Matt); los servers no tienen ese installer — esta colección ES su canal de distribución. Upstream: refrescar re-vendorizando desde el Mac. |

**Ciclo de prueba en vivo:** ver la sección correspondiente en el AGENTS.md de cada
extensión (patrón común: instalar por ruta local → probar en proceso hijo con
`pi -e` → sólo entonces `/reload` en la sesión de trabajo).

## Versiones

Verificado contra **pi 0.85.1** (comprobar `pi --version` al empezar una sesión;
re-verificar APIs si cambia).

⚠️ **Los devDeps de la raíz deben ser coherentes ENTRE SÍ** (satisfacer los
peers unos de otros): `pi update --extensions` en los hosts corre `npm install`
dentro del clone git de este repo, y un set incoherente truena el update de TODAS
las extensiones con ERESOLVE (visto 2026-09-06 en ubuntu-server:
`pi-ai@0.84.2` + `pi-telegram@0.43.0` cuyo peer exige `pi-ai>=0.84.4`). El repo
local en el Mac no lo detecta porque pi lo carga por ruta sin reinstalar —
subirlos JUNTOS con `package-lock.json` regenerado.
