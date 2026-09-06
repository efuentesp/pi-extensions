---
name: total-review
description: 'Review dual-modelo con triaje: dos reviewers de FAMILIAS de modelo distintas en paralelo sobre el mismo cambio, merge + dedupe de hallazgos, descarte agresivo de overthinking, y una shortlist etiquetada ([ambos] primero — casi seguro real). Usar cuando el usuario pida "total review", "review con dos modelos", "revísalo con otro modelo", o en cambios importantes (infra, seguridad, dinero) antes de mergear. Diferenciador: diversidad de modelos + triaje despiadado; para un solo reviewer, uno cualquiera basta.'
---

# Total Review (dual-modelo + triaje)

Fuente: patrón `total-review` de davidondrej/skills (2026-09-06),
adaptado a pi. Tesis: un hallazgo reportado por modelos de familias
DISTINTAS es casi seguro real; los que reporta uno solo suelen ser
overthinking (preferencia de estilo, caso teórico, no-issue). Dos
reviews valen más que uno — si son de la misma familia, valen como
uno.

## Cuándo

Cambios importantes antes de mergear: infra config-as-code, seguridad,
lógica de dinero/facturación, superficie pública nueva. El usuario
nombra la fricción ("¿esto es seguro?", "revísalo bien") o pide dos
modelos explícitamente.

## Flujo

### 1. Lanzar dos reviewers en paralelo — familias DISTINTAS

Jamás dos del mismo provider (GLM + Claude, GPT + Gemini, Claude +
Gemini…). Mismo prompt neutral para ambos: qué revisar (amplio, sin
pedir bugs específicos), reporte detallado de issues críticos/serios,
reporte final conciso en texto plano. El scope es el diff/cambio en
cuestión, no el repo entero (salvo pedido explícito).

Con subagentes (si el harness los soporta, `model` override distinto
por cada uno); o directo con dos sesiones pi en paralelo:

```bash
pi -p --model <modeloA> "$(cat review-prompt.txt)" > review-A.md &
pi -p --model <modeloB> "$(cat review-prompt.txt)" > review-B.md &
wait
```

Ambos ven los MISMOS archivos/estado (mismo cwd, mismo diff).

### 2. Esperar ambos — no triagear con un solo reporte

### 3. Merge + dedupe + triaje despiadado

- Misma issue por ambos = UNA entrada, va PRIMERO (etiqueta
  **[ambos]** — casi seguro real).
- Por cada hallazgo restante, pensar de verdad: ¿bug/riesgo real o
  overthinking? **La mayoría de los hallazgos son overthinking.**
  Descargar estilo, casos teóricos imposibles en este contexto, y
  no-issues.
- Etiquetar sobrevivientes: **[A]** o **[B]** según quién lo halló.

### 4. Shortlist al usuario — corta y clara

- Lista numerada, UNA línea por issue real (qué es + dónde).
- **[ambos]** arriba; al final una línea: cuántos hallazgos cayeron
  como overthinking.
- Preguntar: ¿aprobar el fix de estos, o ajustar la lista?
- NO mostrar los reports crudos por defecto (disponibles si los pide).

### 5. Con aprobación: fixear SOLO lo aprobado

Commit claro + push. No fixear nada que el usuario no aprobó, ni
"de paso" mejoras fuera de la lista.

## Reglas

- Todo output corto y en texto plano.
- La shortlist es el producto; el merge/dedupe/triaje es invisible.
- Si un solo modelo está disponible: decirlo y hacer review simple
  (sin fingir dualidad).
- Jamás fixear antes de la aprobación — el triaje lo aprueba el
  humano, no el agente.
