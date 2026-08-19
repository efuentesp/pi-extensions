# pi-extensions

Extensiones **nativas de [pi](https://github.com/earendil-works/pi)**. Ver `AGENTS.md` para la guía completa del proyecto.

## pi-frida-enterprise

Proveedor corporativo **Frida Enterprise** para pi: SSO de Frida Platform +
gateway LLM "Compatible API" (OpenAI-compatible).

### Instalación

```bash
pi install git:github.com/efuentesp/pi-extensions
# o desde una ruta local (dev, sin copiar — /reload toma los cambios):
# pi install /ruta/absoluta/a/pi-extensions
```

### Uso

1. `/login frida-enterprise` → abre el SSO en el navegador → al terminar, copia la
   URL de la barra de direcciones (`…/redirect?…code=…` o `vscode://…?code=…`) y
   pégala en el prompt de pi.
2. `/model` (Ctrl+P) → aparecen los modelos curados del gateway
   (⭐ DEMETER-BLOOM, TITAN-CROWN, MIDAS-GOLD y model-router).
3. Sesión ~1h; el token rota solo. Al expirar (401): re-ejecuta el login.

### Desarrollo

```bash
npm install
npm run typecheck        # tsc --noEmit
npm test                 # 61 tests deterministas (sin red)
npm run test:live        # opt-in: requiere credential real (~/.pi/agent/auth.json)
pi -e ./pi-frida-enterprise --list-models   # smoke de carga
```

Log de diagnóstico: `~/.pi/agent/logs/frida-enterprise-debug.log`.
