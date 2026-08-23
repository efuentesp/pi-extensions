# pi-frida-enterprise

Extensión pi nativa que registra el proveedor corporativo **Frida Enterprise**:
SSO de Frida Platform + gateway LLM "Compatible API" (OpenAI-compatible).

Guía técnica completa: [`AGENTS.md`](./AGENTS.md).

## Instalación

### Desde GitHub (producción, p.ej. otro equipo)

```bash
# El repo es PRIVADO → forma SSH (requiere clave SSH del equipo en tu GitHub):
pi install git:git@github.com:efuentesp/pi-extensions

# Si el equipo ya resuelve credenciales HTTPS de GitHub (gh auth, credential helper):
pi install git:github.com/efuentesp/pi-extensions
```

Instala la colección completa a nivel usuario (`~/.pi/agent/git/`). Verificar con
`pi list`; las sesiones nuevas ya cargan la extensión (las abiertas: `/reload`).
Después: `/login frida-enterprise` una vez por usuario (ver "Uso").

### Desde ruta local (desarrollo)

```bash
# Pi NO copia los archivos, carga directamente desde el repo
# /reload dentro de pi toma los cambios al editar código
pi install /ruta/absoluta/a/pi-extensions
```

### Actualizar a la última versión

```bash
pi update --extensions    # canónico: actualiza paquetes instalados (pull de git)
# o reinstalar:
pi install git:git@github.com:efuentesp/pi-extensions

# Dentro de cualquier sesión de pi activa:
/reload
```

**Nota:** La instalación es a nivel usuario (`~/.pi/agent/`), no por sesión.
Si ya tienes otras sesiones de pi corriendo, solo ejecuta `/reload` en cada una.

## Uso

1. `/login frida-enterprise` → abre el SSO en el navegador → al terminar, copia la
   URL de la barra de direcciones (`…/redirect?…code=…` o `vscode://…?code=…`) y
   pégala en el prompt de pi.
2. `/model` (Ctrl+P) → aparecen los modelos curados del gateway
   (⭐ DEMETER-BLOOM, TITAN-CROWN, MIDAS-GOLD y model-router).
3. Sesión ~1h; el token rota solo. Al expirar (401): re-ejecuta el login.

**Credential persistente:** Una vez hecho el `/login`, la credential se guarda en
`~/.pi/agent/auth.json` y sirve para TODAS las sesiones de pi en tu usuario
(incluidas sesiones headless: `pi -m frida-enterprise/... -p "..."`)

## Desarrollo

```bash
npm install
npm run typecheck        # tsc --noEmit
npm test                 # 73 tests deterministas (sin red)
npm run test:live        # opt-in: requiere credential real (~/.pi/agent/auth.json)
pi -e ./pi-frida-enterprise --list-models   # smoke de carga
```

**Validación E2E:**

- [`test/e2e-tui.manual.md`](./test/e2e-tui.manual.md) — Procedimiento de validación
  manual en pi TUI (6 pasos + troubleshooting)
- [`VALIDACION-E2E.md`](./VALIDACION-E2E.md) — Reporte ejecutivo de validación
  (73 unit tests, 5/8 live tests)

Log de diagnóstico: `~/.pi/agent/logs/frida-enterprise-debug.log`.

## Desinstalar

```bash
pi remove git:github.com/efuentesp/pi-extensions
# o para instalación local:
# pi remove pi-extensions

# Dentro de pi:
/reload

# (Opcional) Purgar credential:
# Edita ~/.pi/agent/auth.json y elimina la entrada "frida-enterprise"
```
