# Fix urgente: Límite de contexto 200k en modelos Frida Enterprise

## 🚨 Problema detectado en producción

**Fecha:** 19 de agosto de 2025  
**Proyecto afectado:** frida-code (VSIX con proveedor frida-enterprise)  
**Severidad:** Alta — causa fallas de sesión con error 400

### Síntoma

```
Error code: 400 - {'type': 'error', 'error': {'type': 'invalid_request_error', 
'message': 'prompt is too long: 215974 tokens > 200000 maximum'}, 
'request_id': 'req_011CeCbFzY3PEhPRZ9rnYHxM'}
```

### Causa raíz

**El gateway Frida anuncia `context_window_tokens: 1000000` (1M) en modelos como DEMETER-BLOOM, pero el upstream Anthropic RECHAZA prompts >200k tokens.**

**Resultado:**

1. El IDE/editor ve 1M en el modelo → no compacta a tiempo
2. El usuario escribe conversaciones de 500k+ tokens
3. Al enviar, el upstream Anthropic responde **400 "prompt is too long: X > 200000"**
4. La sesión muere sin aviso previo

---

## ✅ Solución implementada en pi-frida-enterprise

La extensión nativa de pi (`pi-frida-enterprise`) implementó un **clamp** que limita el `contextWindow` reportado a 200k, independientemente de lo que el gateway anuncie.

### Código de referencia

**Archivo:** `pi-frida-enterprise/adapter.ts`

```typescript
/** Tope EFECTIVO de contexto del gateway: los upstream (Anthropic…)
 *  rechazan prompts >200k tokens aunque el gateway anuncie 1M/400k
 *  (incidente 2026-08-19: "prompt is too long: 243044 > 200000 maximum").
 *  Anunciarlo sin clamp hace que pi NO compacte a tiempo → 400 → y la
 *  sesión muere. */
export const EFFECTIVE_CONTEXT_CEILING = 200_000;

function clampContextWindow(announced: number): number {
 return Math.min(announced, EFFECTIVE_CONTEXT_CEILING);
}

// En toProviderModel() — traducción de /v1/models → config del provider:
export function toProviderModel(
 raw: Record<string, unknown>,
 rootUrl: string,
): FridaEnterpriseModelConfig | undefined {
 // ... filtros de capabilities ...
 
 const contextWindow =
  typeof (raw as any).context_window_tokens === "number"
   ? clampContextWindow((raw as any).context_window_tokens)  // ← CLAMP aquí
   : DEFAULT_CONTEXT_WINDOW;
 
 return {
  id: raw.id,
  name: `...`,
  // ...otros campos...
  contextWindow,  // ← Valor clampeado a 200k máximo
  maxTokens: ...,
 };
}
```

**Constantes:**

```typescript
export const DEFAULT_CONTEXT_WINDOW = 200_000;
export const DEFAULT_MAX_TOKENS = 128_000;
export const EFFECTIVE_CONTEXT_CEILING = 200_000;
```

### Validación

**Tests live:** `pi-frida-enterprise/test/live.test.ts` (línea 297-320)

```typescript
it("prompt >200k tokens → 400 'prompt is too long' (aunque el gateway anuncie 1M)", async () => {
  // Generar ~250k tokens (50k palabras × 5 caracteres × 1.3 tokens/palabra)
  const chunk = "lorem ipsum dolor sit amet ".repeat(100);
  const hugeText = chunk.repeat(1_000_000 / chunk.length);
  
  const payload = {
    model: "DEMETER-BLOOM",
    messages: [{ role: "user", content: hugeText }],
    max_tokens: 10,
    user_id: identity.user_id,
    email: identity.email,
    auto_log: true,
  };

  const res = await fetch(gatewayUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${credentials.access}`,
    },
    body: JSON.stringify(payload),
  });

  // El upstream Anthropic rechaza con 400 "prompt is too long: X > 200000"
  expect(res.status).toBe(400);
  const text = await res.text();
  expect(text.toLowerCase()).toMatch(/prompt.*too long|200000|maximum/);
}, 15000);
```

**Evidencia live:** Sesión de pi con frida-enterprise (hoy, 19/08/2025):

```
Error code: 400 - {'type': 'error', 'error': {'type': 'invalid_request_error', 
'message': 'prompt is too long: 215974 tokens > 200000 maximum'}}
```

---

## 🛠️ Cómo aplicar el fix en frida-code (VSIX)

### Paso 1: Localizar el módulo de catálogo

En frida-code, busca el módulo que traduce la respuesta de `GET /v1/models` a la configuración de modelos del provider. Probablemente está en:

- `src/providers/frida-enterprise/catalog.ts` (o similar)
- `src/providers/frida-enterprise/adapter.ts`
- O dentro del mismo `provider.ts`

### Paso 2: Agregar la constante de clamp

```typescript
/** Límite efectivo del upstream Anthropic (verificado en producción).
 *  El gateway anuncia 1M pero el upstream rechaza prompts >200k con 400. */
export const EFFECTIVE_CONTEXT_CEILING = 200_000;

function clampContextWindow(announced: number): number {
 return Math.min(announced, EFFECTIVE_CONTEXT_CEILING);
}
```

### Paso 3: Aplicar el clamp al traducir modelos

Busca donde se extrae `context_window_tokens` del payload de `/v1/models` y envuélvelo con `clampContextWindow`:

**ANTES:**

```typescript
const contextWindow = raw.context_window_tokens || 200_000;
```

**DESPUÉS:**

```typescript
const contextWindow = raw.context_window_tokens 
  ? clampContextWindow(raw.context_window_tokens)
  : 200_000;
```

O si ya tienes una función de traducción:

**ANTES:**

```typescript
function toProviderModel(raw: any): ModelConfig {
  return {
    id: raw.id,
    name: raw.id,
    contextWindow: raw.context_window_tokens || 200_000,
    // ...
  };
}
```

**DESPUÉS:**

```typescript
const EFFECTIVE_CONTEXT_CEILING = 200_000;

function clampContextWindow(announced: number): number {
  return Math.min(announced, EFFECTIVE_CONTEXT_CEILING);
}

function toProviderModel(raw: any): ModelConfig {
  return {
    id: raw.id,
    name: raw.id,
    contextWindow: raw.context_window_tokens
      ? clampContextWindow(raw.context_window_tokens)
      : 200_000,
    // ...
  };
}
```

### Paso 4: Verificar el statusbar

Después del fix:

1. Inicia una sesión con DEMETER-BLOOM
2. Verifica que el statusbar muestre **200k** (no 1M)
3. Prueba una conversación larga y confirma que se compacte antes de 200k

### Paso 5: Documentar el cambio

Agrega un comentario en el código explicando el clamp:

```typescript
/** Tope EFECTIVO de contexto del gateway: los upstream (Anthropic…)
 *  rechazan prompts >200k tokens aunque el gateway anuncie 1M/400k.
 *  Incidente verificado: 2025-08-19 (400 "prompt is too long: 215974 > 200000").
 *  Sin clamp, el editor no compacta a tiempo y las sesiones mueren con 400.
 *  Remover cuando Frida Platform corrija el upstream para honrar 1M. */
```

---

## 📊 Modelos afectados

**Todos los modelos del catálogo Frida con `context_window_tokens > 200_000`:**

- DEMETER-BLOOM (anuncia 1M, límite real 200k)
- TITAN-CROWN (anuncia 400k, límite real 200k)
- MIDAS-GOLD (anuncia 400k, límite real 200k)
- model-router (anuncia 1M, límite real 200k)
- Y ~38 modelos más con capability "responses"

**Modelos NO afectados:**

- SELENE-CIPHER, SELENE-GLOW, SELENE-DRIFT (ya anuncian 200k correctamente)

---

## 🧪 Cómo probar el fix

### Test manual rápido

1. Cargar DEMETER-BLOOM
2. Verificar statusbar: debe mostrar **200k**, NO 1M
3. Abrir dev tools / console
4. Buscar el objeto de configuración del modelo activo
5. Confirmar: `model.contextWindow === 200000`

### Test E2E (opcional)

Generar un prompt >200k tokens y confirmar que:

- **CON el fix:** El editor compacta ANTES de enviar (o el usuario recibe aviso de que debe compactar)
- **SIN el fix:** El editor envía todo → 400 "prompt is too long"

---

## 📝 Referencias

**Código de referencia:**

- Repositorio: `https://github.com/efuentesp/pi-extensions`
- Archivo: `pi-frida-enterprise/adapter.ts` (líneas 45-50, 195-200)
- Tests: `pi-frida-enterprise/test/live.test.ts` (línea 297-320)
- Reporte: `VALIDACION-E2E.md` (sección "Límite de contexto real (200k upstream)")

**Documentación del problema:**

- AGENTS.md menciona el clamp en la sección "El contrato del gateway Frida"
- VALIDACION-E2E.md documenta el fallo observado en producción

**Contacto:**

- Si necesitas más detalles, consulta el commit `7a5017e` del repo pi-extensions
- Tests live ejecutados con `FRIDA_ENTERPRISE_LIVE=1 npm test`

---

## ⏰ Urgencia

**Alta prioridad:** Este problema causa fallas silenciosas en producción. Los usuarios NO reciben aviso hasta que la sesión ya está en 200k+ tokens y el envío falla con 400.

**Impacto:**

- Pérdida de trabajo (conversación no guardada)
- Experiencia de usuario degradada
- Soporte tendrá que explicar por qué "el modelo dice 1M pero falla a 200k"

**Tiempo estimado del fix:** 15 minutos (agregar constante + aplicar clamp + verificar statusbar)

---

## ✅ Checklist de implementación

- [ ] Agregar constante `EFFECTIVE_CONTEXT_CEILING = 200_000`
- [ ] Implementar función `clampContextWindow(announced: number)`
- [ ] Aplicar clamp en la traducción de `/v1/models`
- [ ] Verificar que el statusbar muestre 200k para DEMETER-BLOOM
- [ ] Agregar comentario explicando el workaround
- [ ] (Opcional) Agregar test E2E para validar el clamp
- [ ] Desplegar a producción
- [ ] Monitorear que NO aparezcan más 400 "prompt is too long"

---

## 🔄 Seguimiento

Cuando Frida Platform corrija el upstream para honrar los 1M anunciados:

1. Los tests live de pi-frida-enterprise lo detectarán (test línea 297 empezará a fallar)
2. Se puede remover el clamp en ambos proyectos (pi-frida-enterprise y frida-code)
3. El statusbar volverá a mostrar 1M

Mientras tanto, **el clamp es NECESARIO** para evitar fallas en producción.
