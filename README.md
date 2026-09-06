# pi-extensions

Colección de **extensiones nativas de
[pi](https://github.com/earendil-works/pi)**. El repo es UN paquete pi que agrupa
N extensiones; `pi install` instala la colección completa y `pi config` permite
activar/desactivar extensiones individuales por máquina.

Convenciones compartidas del repo: [`AGENTS.md`](./AGENTS.md).

## Extensiones

| Extensión | Qué hace | Guía |
| --- | --- | --- |
| [`pi-frida-enterprise/`](./pi-frida-enterprise) | Proveedor corporativo Frida Enterprise: SSO de Frida Platform + gateway LLM "Compatible API" | [`pi-frida-enterprise/AGENTS.md`](./pi-frida-enterprise/AGENTS.md) |
| [`pi-frida-devengine/`](./pi-frida-devengine) | Gateway corporativo Softtek DevEngine (mywork) como provider de API key, con login interactivo y catálogo dinámico | [`pi-frida-devengine/AGENTS.md`](./pi-frida-devengine/AGENTS.md) |
| [`pi-telegram-ask-relay/`](./pi-telegram-ask-relay) | Permite contestar los cuestionarios `ask_user_question` (rpiv) desde Telegram: intercepta el tool_call, pregunta en el chat con botones y devuelve las respuestas al modelo | [`pi-telegram-ask-relay/AGENTS.md`](./pi-telegram-ask-relay/AGENTS.md) |

## Skills

Conocimiento procedural (sin código) distribuido con la colección — disponible
en toda máquina con pi (Mac, ThinkPad, VM, VPS) tras `pi install`/`pi update`.

| Skill | Qué hace | Fuente de verdad |
| --- | --- | --- |
| [`skills/dokploy-deploy/`](./skills/dokploy-deploy) | Desplegar apps en el Dokploy de los hosts forgeos por API (deploy key, compose, secrets, posturas lab/VPS, verificación) | `forge-os-ansible/docs/dokploy.md` (el repo de la infraestructura) |
| 25 skills de ingeniería (`skills/tdd`, `diagnosing-bugs`, `codebase-design`, `grilling`, `to-spec`, `to-tickets`, `triage`, `herdr`, `html-presentation`, `skill-creator`, …) | Set metodológico de Matt Pocock: TDD, debugging, arquitectura, spec→tickets→triage, diseño/presentación, skill-authoring | Vendored del instalador de Matt (Mac, 2026-09-05); refrescar re-vendorizando |

## Instalación (colección completa)

```bash
# Desde GitHub (producción). El repo es PRIVADO → forma SSH, requiere clave
# SSH del nuevo equipo registrada en tu cuenta de GitHub:
pi install git:git@github.com:efuentesp/pi-extensions
# (si el equipo ya resuelve credenciales HTTPS de GitHub — gh auth, credential
#  helper — también sirve la forma corta: pi install git:github.com/efuentesp/pi-extensions)

# Desde ruta local (desarrollo — pi NO copia, carga del repo; /reload toma cambios):
pi install /ruta/absoluta/a/pi-extensions

# Probar una sola extensión sin instalar (sesión temporal):
pi -e ./pi-frida-enterprise
```

### En otro equipo (checklist)

1. `pi` instalado (>= 0.84.2) y clave SSH del equipo registrada en GitHub
   (Settings → SSH keys), dado que el repo es privado.
2. `pi install git:git@github.com:efuentesp/pi-extensions` — instala la colección
   completa. La instalación es a nivel usuario (`~/.pi/agent/git/`), sirve para
   todas las sesiones y proyectos.
3. Verificar: `pi list` debe mostrar la fuente.
4. Las sesiones NUEVAS ya cargan las extensiones; en sesiones ya abiertas: `/reload`.
5. Si vas a usar frida-enterprise: `/login frida-enterprise` una vez por usuario
   (las demás extensiones no requieren login).

### Actualizar / desinstalar

```bash
pi update --extensions       # actualizar paquetes instalados (pull de git)
pi remove <fuente>           # desinstalar; la fuente exacta la muestra `pi list`
/reload                      # en sesiones abiertas
```

## Desarrollo

```bash
npm install
npm run typecheck        # tsc --noEmit (globs pi-*/)
npm test                 # vitest: tests de TODAS las extensiones (globs pi-*/test/)
```

Cada extensión tiene su propio `AGENTS.md` (contrato técnico, erratas del gateway,
workarounds) y su `README.md` (instalación y uso). Tests live son opt-in por
extensión (p.ej. `FRIDA_ENTERPRISE_LIVE=1` para frida).

### Agregar una extensión nueva

1. Crear el directorio `pi-<nombre>/` con `index.ts` (factory), módulos y `test/`.
2. Agregar `"./pi-<nombre>"` al array `pi.extensions` en `package.json`.
3. Nada más: `tsconfig.json` y `vitest.config.ts` usan globs `pi-*/` y la cubren
   automáticamente. Ver convenciones en [`AGENTS.md`](./AGENTS.md).
