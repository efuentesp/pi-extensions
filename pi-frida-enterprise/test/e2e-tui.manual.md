# Pruebas E2E Manuales para pi TUI — frida-enterprise

Validación completa de la integración de la extensión nativa con pi TUI.

## Requisitos previos

1. **Instalación de la extensión:**

   ```bash
   cd /Users/efuentesp/development/softtek/psg/pi-extensions
   pi install .
   ```

2. **Verificar instalación:**

   ```bash
   pi list | grep pi-extensions
   # Debe aparecer la fuente instalada
   ```

3. **Sesión de prueba aislada** (recomendado — no afecta tu sesión de trabajo):

   ```bash
   pi -e ./pi-frida-enterprise
   ```

## Procedimiento de validación

### 1. Login OAuth (flujo PKCE completo)

```bash
/login frida-enterprise
```

**Esperado:**

- Se abre el navegador con la URL de login de Frida Platform
- Autentícate en el navegador
- Espera la página de redirect con cuenta regresiva (3s)
- **Copia la URL completa de la barra de direcciones** (ej: `vscode://...?code=...&state=...`)
- Pégala en el prompt de pi cuando pida el callback

**Validación:**

- ✅ Login exitoso sin errores
- ✅ Mensaje de confirmación con identidad (user_id + email)
- ✅ Credential guardada en `~/.pi/agent/auth.json` (campo `frida-enterprise`)

**Si falla:**

- Verifica que el navegador llegó a la página `/redirect?code=...`
- La URL copiada debe contener `code=` y `state=`
- Revisa logs: `~/.pi/agent/logs/frida-enterprise-debug.log`

---

### 2. Catálogo de modelos

```bash
/model
```

**Esperado:**

- El selector (Ctrl+P) debe mostrar los 4 modelos SELECTED con ⭐:
  - `frida-enterprise/⭐ DEMETER-BLOOM`
  - `frida-enterprise/⭐ TITAN-CROWN`
  - `frida-enterprise/⭐ MIDAS-GOLD`
  - `frida-enterprise/⭐ model-router`

**Validación:**

- ✅ Los 4 modelos aparecen en el selector
- ✅ Tienen el prefijo `frida-enterprise/`
- ✅ Metadata visible (contexto, capacidades)

**Si falla:**

- Verifica que el login se completó correctamente
- Ejecuta `/reload` y reintenta
- Revisa `~/.pi/agent/auth.json` — debe tener `compatibleApiUrl`

---

### 3. Primer turno simple

```
di "OK" en una palabra
```

**Esperado:**

- El modelo responde "OK" o variante corta

**Validación:**

- ✅ Respuesta sin errores 422/500
- ✅ No hay mensajes de autenticación fallida

**Si falla:**

- Error 422 → el hook `before_provider_request` NO está inyectando `user_id/email`
- Error 401/403 → credential expirada, re-ejecuta `/login`
- Error 500 → revisa que el modelo seleccionado esté en VERIFIED_MODEL_IDS

---

### 4. Segundo turno con tool call ⭐ (Errata-13)

**Contexto:** Esta es LA prueba crítica que valida el workaround de Errata-13
(output_text→input_text, reasoning descartado). Sin el workaround, TODO segundo
turno con tools muere en 500.

```
¿cuál es la raíz cuadrada de 144?
```

**Esperado:**

1. El modelo llama la tool `calculate` (debes ver `tool_use` en el output de pi)
2. Pi ejecuta la tool automáticamente
3. El modelo responde con el resultado: "12" o "La raíz cuadrada de 144 es 12"

**Validación:**

- ✅ El modelo llama una tool (visible en el output)
- ✅ **El segundo turno responde SIN error 500** ← validación Errata-13
- ✅ La respuesta final incluye el resultado correcto (12)

**Si falla:**

- Error 500 en el segundo turno → el workaround Errata-13 NO está aplicado en `buildFridaPayload`
- El modelo no llama tool → intenta con pregunta más compleja: "¿qué hora es en Tokyo?"
- Error 422 → falta `user_id/email` en el segundo turno (gate del hook falló)

**Nota:** Si el modelo responde directamente "12" sin llamar la tool (sabe la respuesta),
el test es **inconclusivo** para Errata-13. Intenta con una pregunta que REQUIERA
tool: "¿cuál es la temperatura actual en Madrid?" (requiere tool `get_weather`).

---

### 5. Compact (canal alternativo de payload)

```bash
/compact
```

**Contexto:** Valida que el hook `before_provider_request` intercepta TODAS las
rutas de payload (incluido compact), no solo el flujo normal de chat.

**Esperado:**

- La conversación actual se compacta (resumen corto)
- Sin errores 422/500

**Validación:**

- ✅ Compactación exitosa sin error 422 (valida inyección de `user_id` en canal compact)
- ✅ El resumen se genera correctamente

**Si falla:**

- Error 422 → el hook NO está interceptando el canal de compact (falta gate)
- En pi nativo esto NO debería fallar (a diferencia del VSIX que requería parches en side-channels)

---

### 6. Debug log (identidad capturada)

```bash
# Revisar últimas 30 líneas del log
tail -30 ~/.pi/agent/logs/frida-enterprise-debug.log
```

**Esperado:**

- Entradas con timestamp de las operaciones recientes
- Identidad capturada: `user_id: u-xxxxx, email: xxx@softtek.com`
- Detalles de payloads traducidos (developer→system, reasoning_effort→reasoning)

**Validación:**

- ✅ El log existe y tiene entradas recientes
- ✅ La identidad capturada coincide con tu cuenta de Frida Platform
- ✅ Payloads muestran las traducciones aplicadas (Erratas 8, 10)

**Si falla:**

- Log vacío → `dbg()` no está escribiendo o la ruta es incorrecta
- Sin identidad → el hook `before_provider_headers` no capturó el JWT del idToken

---

## Validación con credential existente (headless)

Si ya completaste el login en una sesión anterior, puedes hacer una prueba
headless completa:

```bash
pi -e ./pi-frida-enterprise \
  -m frida-enterprise/DEMETER-BLOOM \
  -p "¿cuál es 5 + 3?"
```

**Esperado:**

- Respuesta directa sin abrir TUI: "8" o "5 + 3 = 8"

**Validación:**

- ✅ Respuesta correcta sin errores
- ✅ Sin solicitud de re-login (credential todavía válida)

---

## Matriz de validación

Marca cada criterio al completar la prueba:

- [ ] **Login OAuth completo** (paste de callback exitoso)
- [ ] **Catálogo de 4 modelos** aparece en `/model`
- [ ] **Primer turno simple** responde sin errores
- [ ] **⭐ Segundo turno con tool call** responde (NO 500) — Errata-13
- [ ] **Compact** funciona sin error 422
- [ ] **Debug log** registra identidad correctamente
- [ ] **Headless** (opcional) funciona con credential existente

---

## Troubleshooting

### Error 422 "unprocessable entity"

- **Causa:** Falta `user_id` o `email` en el payload
- **Solución:** Verifica que el hook `before_provider_request` está activo y el modelo está en VERIFIED_MODEL_IDS

### Error 500 en segundo turno con tools

- **Causa:** Workaround Errata-13 NO aplicado (`output_text→input_text` faltante)
- **Solución:** Verifica `buildFridaPayload` en `adapter.ts` — debe tener el bloque de traducción de `assistant` previos

### Error 401/403 "unauthorized"

- **Causa:** Token expirado o credential corrupta
- **Solución:** Re-ejecuta `/login frida-enterprise` + `/reload`

### Catálogo vacío post-login

- **Causa:** `refreshModels` no obtuvo `compatibleApiUrl` del endpoint `/vscode/get-env-vars`
- **Solución:** Es best-effort; se reintenta en próximo refresh. Verifica `~/.pi/agent/auth.json` — debe tener campo `compatibleApiUrl`

### El modelo no llama tools (test Errata-13 inconclusivo)

- **Causa:** El modelo conoce la respuesta directamente (ej: sqrt(144) = 12)
- **Solución:** Usa pregunta que REQUIERA tool: "¿temperatura actual en París?" o "¿hora en Tokio?"

---

## Limpieza post-prueba

Para rollback completo:

```bash
# Desinstalar extensión
pi remove pi-extensions
# Dentro de pi: /reload

# Purgar credential (opcional — borra TODO el login)
# Edita ~/.pi/agent/auth.json y elimina la entrada "frida-enterprise"
```

---

## Referencias

- Flujo completo de OAuth: `oauth.ts`
- Contrato de payload: `adapter.ts` → `buildFridaPayload`
- Erratas del gateway: AGENTS.md §"El contrato del gateway Frida"
- Tests live automatizados: `test/live.test.ts` (headless, requiere credential)
