# pi-telegram-ask-relay

Responde los cuestionarios de `ask_user_question` (rpiv) **desde Telegram**.

## El problema que resuelve

`ask_user_question` renderiza su cuestionario con `ctx.ui.custom()` — un
overlay TUI bloqueante. pi-telegram proyecta mensajes del asistente,
razonamiento y evidencia de tools, pero **no** overlays de UI: en un turno
nacido en Telegram la pregunta nunca llega al chat y el run queda colgado
esperando que alguien conteste en la terminal.

## Cómo funciona (sin bifurcar nada)

```
modelo llama ask_user_question
 → tool_call (hook de pi) lo intercepta ANTES de ejecutar
 → sendTelegramView(scope "active-turn") con botones inline
    ├─ falla (turno local / bridge caído) → NO bloquea → cuestionario TUI normal
    └─ ok (turno Telegram) → espera la respuesta
         → botón (namespace askrelay:…) o texto libre del chat
           (raw update handler los "consume" antes del routing normal)
 → return { block: true, reason: "…respuestas…" }
 → el modelo continúa con las respuestas
```

- El `reason` del bloqueo se redacta para que el modelo sepa que son
  **respuestas**, no un error (pi marca los bloqueos como error).
- Texto libre = la fila "Type something." del cuestionario original.
- multiSelect: toggles con ✅ + botón **Listo**. Siempre hay **✖️ Cancelar**
  (equivalente a Esc).
- Si el run se aborta en la terminal (Esc), la vista de Telegram se cierra.
- `timeoutMinutes > 0`: sin respuesta en N minutos → la vista avisa, no se
  bloquea, y el cuestionario TUI original se abre (degradación elegante).

## Configuración

`~/.config/pi-telegram-ask-relay/config.json` (opcional, nunca se escribe):

```json
{
  "enabled": true,
  "relayLocalTurns": false,
  "timeoutMinutes": 0
}
```

| Clave | Default | Significado |
| --- | --- | --- |
| `enabled` | `true` | Switch maestro. |
| `relayLocalTurns` | `false` | `true` = también relizar al chat los turnos LOCALES cuando el bridge está conectado (scope `instance`). Por defecto se respeta que una conexión Telegram prueba capacidad, no intención. |
| `timeoutMinutes` | `0` | Minutos sin respuesta antes de rendirse (0 = esperar siempre, como el TUI). |

Overrides por env (mandan sobre el archivo):
`PI_TG_ASK_RELAY_DISABLE=1` · `PI_TG_ASK_RELAY_LOCAL=1` ·
`PI_TG_ASK_RELAY_TIMEOUT_MIN=15`

## Requisitos

- pi ≥ 0.84 (hook `tool_call` con `{ block, reason }`).
- `@llblab/pi-telegram` accesible: en el Mac por el devDep del monorepo; en
  hosts por el root compartido `~/.pi/agent/npm/node_modules` (el kit
  frida-pi-studio lo instala hoisted). Si no se encuentra, la extensión se
  auto-desactiva con un aviso y `ask_user_question` queda como siempre.
- La extensión rpiv-ask-user-question (la tool original) puede estar o no:
  el relay intercepta la llamada por nombre.

## Prueba en vivo

```bash
cd ~/development/softtek/psg/pi-extensions
pi -e ./pi-telegram-ask-relay     # sesión temporal con sólo esta extensión
# en otra terminal (o la misma): /telegram-connect, y desde Telegram pedir
# algo ambiguo que dispare ask_user_question
```

Ver `AGENTS.md` para el contrato técnico completo.
