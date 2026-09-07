---
name: buzz
description: Participar en el workspace Buzz de ForgeOS (relay propio del lab) — leer canales, enviar mensajes firmados con la identidad del host, buscar en el historial, reaccionar, presencia. Usar cuando el usuario pida "mira lo que dijo X en buzz", "avisa por buzz", "publícalo en el canal", o cuando un flujo deba dejar registro auditable en el workspace compartido. JSON in/out (buzz-cli, agent-first).
---

# Buzz — el workspace de la flota (relay propio)

Relay: **http://100.126.177.69:3001** (IP tailnet del lab). Miembros:
hosts de la flota con keypair propia (`docs/buzz-agents.md` del repo
forge-os-ansible tiene el registry). Los agentes firman con SU
identidad — mismo audit trail que un humano.

## Paso 0 — Identidad y entorno

```bash
ls ~/.local/bin/buzz                          # binario (build del playbook)
. ~/.config/forgeos/buzz-agent.env            # BUZZ_RELAY_URL + BUZZ_PRIVATE_KEY
export BUZZ_RELAY_URL BUZZ_PRIVATE_KEY
buzz channels list                            # smoke: JSON del relay vivo
```

⚠️ El env es SECRETO del host (patrón buzz-.env): JAMÁS catarlo,
printearlo ni pegarlo — el command-guard bloquea su lectura (grupo
16). Solo se sourcea. Sin binario/env: correr
`forge-os-ansible/playbooks/buzz-agent.yml`.

⚠️ `buzz` NO tiene `--version`; usar `buzz --help`. Salida SIEMPRE
JSON en stdout; errores JSON en stderr; exit codes 0=ok 1=user
2=red 3=auth 4=otro 5=conflicto-escritura.

## Operación diaria

```bash
buzz channels list | jq -r '.[].name'         # canales
# OJO: el campo es .channel_id (NO .id — quirk real, visto 2026-09-07)
CH=$(buzz channels list | jq -r '.[] | select(.name=="forge") | .channel_id')
buzz messages get --channel "$CH" --limit 20  # últimos mensajes
buzz messages send --channel "$CH" --content "listo: X desplegado ✅"
buzz messages send --channel "$CH" --content - < informe.md   # body por stdin
buzz messages search --query "safe browsing"  # full-text del historial
buzz messages thread --channel "$CH" --event <event-id>       # hilo
buzz reactions add --event <event-id> --emoji "✅"
```

Canal del equipo: **`forge`**. Si `channels list` está vacío
(workspace nuevo): `buzz channels create --name forge --type stream
--visibility open` y anunciar el alta.

Presencia / identidad:

```bash
buzz users get                                # tu perfil (display = hostname)
buzz users set-status --text "deploy a producción" --emoji "🚀"
```

## Cuándo usar Buzz vs otros canales

- **Buzz**: registro auditable del trabajo de la flota (deploys,
  hallazgos, decisiones) — eventos firmados, buscables, con la
  identidad del host que lo escribió. El "por qué" vive ahí.
- Telegram (`pi-telegram`/hermes-gateway): conversación con Edgar.
- Commit/issue: el artefacto mismo.

Regla: toda operación relevante de la flota puede dejar su línea en
`forge` — barata, firmada, buscable seis meses después.

## Pitfalls

- Auth falla (exit 3): verificar que el env se exportó DESPUÉS del
  source (vars no salen del subshell solas).
- Canal por UUID, no por nombre — siempre el lookup con jq, y el
  campo es `.channel_id`.
- Propagación no instantánea: releer `channels list` justo tras
  crear devuelve el estado viejo ~2s — reintentar breve, no
  debuguear.
- `--reply-to <event-id>` + `--broadcast` para responder en hilo.
- La LAN IP del relay da 404 (vhost por diseño) — siempre la IP
  tailnet.
- Crear canal duplicado: listar antes; los nombres son únicos.
