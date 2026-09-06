# pi-command-guard

Guard global de comandos catastróficos para agentes pi: bloquea
`rm -rf /`, `dd` a discos crudos, `sudo rm`, fork bombs, `curl | sh`,
`git push --force`, `gh repo delete`, `gh auth token`, CLIs de password
managers y demás clase irreversible **a nivel de herramienta, antes de
ejecutar** — la única capa que no se degrada cuando el modelo alucina.

Es un cinturón de seguridad contra **accidentes**, no un sandbox
anti-agente-malicioso (obfuscación tipo `python -c "shutil.rmtree()"`
pasa de largo).

## Cómo funciona

```
~/.agents/hooks/dangerous-patterns.txt        ← base universal (auto-creada)
~/.agents/hooks/dangerous-patterns.local.txt  ← overlay por entorno (opcional)
```

- Una regex POSIX ERE por línea (`grep -E`), `#` comentarios.
- La extensión materializa la base si no existe y **nunca la
  sobreescribe** — edítala libremente.
- El overlay añade patrones de tu entorno sin tocar la base (p.ej.
  `qm destroy` si administras Proxmox).
- Los archivos se releen **en cada comando** → cambios aplican al vuelo.
- Mismo contrato de archivo que los guards de otros agentes
  (davidondrej/skills): hermes/otros pueden compartir el archivo.
- **Fail-open**: si algo del guard falla, el comando pasa (un guard roto
  no debe tumbar al agente).

## Instalación

Este monorepo es privado; dentro de los hosts forgeos se distribuye con
`pi install git:github.com/efuentesp/pi-extensions`. Para probarlo sin
instalar:

```bash
pi -e ./pi-command-guard
```

## Verificación

```bash
npx vitest run pi-command-guard          # suite de contrato (sin red)
cd "$(mktemp -d)" && pi -e <ruta>/pi-command-guard \
  -p 'Run exactly: git push --force. Report the result in one line.'
# → debe reportar el BLOQUEO del guard
```

## Añadir patrones

Edita el overlay (`~/.agents/hooks/dangerous-patterns.local.txt`) —
regla: solo lo **irreversible** (pérdida de datos, borrado de discos,
destrucción de repos, exfil de tokens). `git clean -fdx` o
`rm -rf node_modules` quedan permitidos: el over-blocking mata la
utilidad del agente.

## Créditos

Patrones base adaptados de
[davidondrej/skills](https://github.com/davidondrej/skills)
(`hooks/dangerous-patterns.txt`, `global-agent-guardrails`).
