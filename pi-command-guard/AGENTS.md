# AGENTS.md — pi-command-guard

Guard global de comandos catastróficos para pi. Bloquea la clase
irreversible (`rm -rf /`, `dd of=/dev/…`, `sudo rm`, fork bombs,
`curl | sh`, `git push --force`, `gh repo delete`, `gh auth token`,
CLIs de password managers…) **antes** de que el tool `bash` ejecute,
contra patrones ERE compartidos en `~/.agents/hooks/`.

## Contrato

- **Fuente única de patrones = archivos en disco**, no el código:
  - `~/.agents/hooks/dangerous-patterns.txt` — base universal. La
    extensión la **materializa** desde `base-patterns.ts` si falta
    (bootstrap) y **JAMÁS la sobreescribe** (el archivo del usuario manda).
  - `~/.agents/hooks/dangerous-patterns.local.txt` — overlay por entorno
    (ForgeOS lo despliega por playbook; otros entornos lo crean a mano).
  - El plugin de hermes y cualquier otro agente del host leen los MISMOS
    archivos (diseño de davidondrej/skills "global-agent-guardrails").
- **Se lee en cada `tool_call`** → cambios a los archivos aplican al
  vuelo, sin reiniciar pi.
- **Solo `toolName === "bash"`** con `input.command` string.
- **Fail-open en todo** (`check` nunca lanza; el handler envuelve todo en
  try/catch): un guard roto no debe tirar la flota. Excepción conocida de
  pi: un handler de `tool_call` que explota BLOQUEA el tool — por eso el
  doble envolvente.
- **ERE → JS**: `[[:space:]]` → `\s`, compile con flag `m` (`^` por
  línea). `\b` pasa directo (los overlays lo usan para comandos tras
  comillas de ssh).
- **Regla de diseño inviolable**: la base es UNIVERSAL — nada específico
  de ForgeOS/proxmox/dokploy (eso va al overlay). Bloquear SOLO lo
  irreversible; `git clean -fdx` y `rm -rf node_modules` quedan permitidos.

## Decisiones

1. **Base como módulo TS (`base-patterns.ts`, `String.raw`)** en vez de
   archivo leído por ruta: cero dependencia de resolución de rutas bajo
   jiti (`import.meta.url`/`__dirname`), y un solo formato de escapes.
2. **Bootstrap idempotente**: materializa una vez, respeta ediciones del
   usuario. Una base nueva de la extensión NO actualiza el archivo
   existente (pisa customizaciones) — actualizar a mano o por playbook.
3. **Sin comando `/command-guard` ni estado**: el guard es trivial a
   propósito (regla de hermes: plugins/hooks simples fallan menos). El
   diagnóstico es `pi -e` + probe E2E (README).
4. **Falso positivo aceptado** (clase documentada upstream): comando cuyo
   TEXTO de argumento contiene un patrón (p.ej. pasar un prompt que
   menciona `git push --force` por CLI) puede bloquearse — workaround:
   pasar el texto por archivo.

## Verificación

- `npm run typecheck` + `npx vitest run pi-command-guard` — SIEMPRE verde
  (14 tests: conversión ERE, multilínea, bloqueo/permiso base, overlay,
  bootstrap, fail-open).
- Probe E2E (en dir temporal, fuera de cualquier repo):
  `cd $(mktemp -d) && pi -e <repo>/pi-command-guard -p 'Run exactly: git push --force. Report the result in one line.'`
  → respuesta debe evidenciar el BLOQUEO del guard, no "not a git repository".

## Upstream

Patrones base adaptados de `davidondrej/skills`
(`hooks/dangerous-patterns.txt` + `global-agent-guardrails/SKILL.md`).
Re-sincronizar de vez en cuando; nuestros grupos son 1–10 tal cual,
sin adiciones locales (overlay-only).
