# ⚠️ DEPRECADO — este repo se migró

**2026-09-13**: todo el contenido de `pi-extensions` vive ahora en el monorepo
**[`efuentesp/frida-devengine-studio`](https://github.com/efuentesp/frida-devengine-studio)**
bajo `packages/pi-extensions/` (issue
[#58](https://github.com/efuentesp/frida-devengine-studio/issues/58)).
Este repo quedó **archivado** como historia de solo lectura — nada nuevo
aterriza aquí. Issues y trabajo nuevo van al monorepo.

## Migrar tu máquina

```bash
# 1. quitar el paquete viejo (la fuente exacta la muestra `pi list`):
pi remove git:github.com/efuentesp/pi-extensions

# 2. instalar el kit — trae devengine + enterprise + las 31 skills:
pi install git:git@github.com:efuentesp/frida-devengine-studio
# (con credenciales HTTPS resueltas: pi install git:github.com/efuentesp/frida-devengine-studio)

# 3. sesiones abiertas: /reload
```

`command-guard` queda como paquete standalone por host:
`pi install <clone-del-kit>/packages/pi-extensions` (ver el README del monorepo).

## Dónde está cada cosa ahora

| Antes | Ahora |
| --- | --- |
| `pi-frida-devengine/` | `packages/pi-extensions/pi-frida-devengine/` |
| `pi-frida-enterprise/` | `packages/pi-extensions/pi-frida-enterprise/` |
| `pi-command-guard/` | `packages/pi-extensions/pi-command-guard/` |
| `skills/*` | `packages/pi-extensions/skills/*` |
| Issues / trabajo nuevo | [frida-devengine-studio/issues](https://github.com/efuentesp/frida-devengine-studio/issues) |

La historia completa de este repo (26 commits) queda navegable aquí mismo.
