---
name: dokploy-deploy
description: Desplegar una aplicación o stack en el Dokploy de este host (ubuntu-server lab o forgeos-vps) — provisionar acceso agente, deploy key, proyecto/compose/secrets, deploy, dominio o puertos VPN-only, verificación de postura. Usar cuando el usuario pida desplegar, redesplegar o configurar una app en Dokploy.
---

# Deploy de apps en Dokploy (forgeos)

Fuente de verdad completa: `~/development/forge-os-ansible/docs/dokploy.md`
(si existe en el host). Esta skill es la receta operativa.

## Cuándo usar

- Desplegar una app/stack nueva en el Dokploy **de este host**.
- Redesplegar, rotar secretos o cambiar exposición de un servicio existente.
- Diagnosticar por qué un deploy no levanta.

## Paso 0 — Reconocer el host y su postura

```bash
hostname                      # ubuntu-server-proxmox = LAB · forgeos-vps = VPS
tailscale ip -4               # LAB: 100.126.177.69 · VPS: 100.111.122.65
```

- **LAB**: exposición = puertos del compose pineados a la IP tailscale
  (VPN-only, sin dominio/TLS).
- **VPS**: exposición = **dominio público vía Traefik + TLS** (Let's
  Encrypt). El compose NO publica `ports:` al host; se crea dominio en
  Dokploy.

## Paso 1 — Preflight (falla rápido, no en el minuto 10)

```bash
docker service ls | grep dokploy                                  # Dokploy vivo
KEY=$(cat ~/.config/forgeos/dokploy-api-key)                       # API key
curl -fsS -H "x-api-key: $KEY" http://127.0.0.1:3000/api/project.all | head -c 300
```

⚠️ La auth de la API REST es el header **`x-api-key`** — `Authorization:
Bearer` da 401. Si falta la key o el curl falla → parar y mostrar al
usuario el "setup manual una vez" de `docs/dokploy.md` (cuenta admin +
API key en UI).
Las tools MCP `dokploy:*` (si están cargadas) usan esa misma key por
`~/.config/mcp/mcp.json`; si no están cargadas, curl REST sirve para TODO
(mismas rutas: `/api/<recurso>.<acción>`).

## Paso 2 — Deploy key read-only (una vez por repo en este host)

```bash
APP=nombre-app
ssh-keygen -t ed25519 -f ~/.ssh/$APP-deploy -N '' -C "dokploy-$APP-ro"
KEY=$(cat ~/.config/forgeos/dokploy-api-key)
PRIV=$(jq -Rs . < ~/.ssh/$APP-deploy)
curl -fsS -H "x-api-key: $KEY" -H 'Content-Type: application/json' \
  -X POST http://127.0.0.1:3000/api/sshKey.create \
  -d "{\"name\":\"$APP-deploy\",\"privateKey\":$PRIV}"     # → anotar sshKeyId
# Pública → GitHub (gh ya autenticado en este host):
gh api repos/<owner>/<repo>/keys -f title="dokploy-$(hostname -s)-ro" \
   -f key="$(cat ~/.ssh/$APP-deploy.pub)" -f read_only=true
```

Nota: `sshKey-create` NO está en el preset `deploy` del MCP — REST directo
es la vía determinista. La misma deploy key pública no sirve para dos
repos: un par por (repo, host).

## Paso 3 — Proyecto y servicio compose

Con MCP (`project-create`, `compose-create`, `compose-update`) o REST
equivalente:

1. `project-create {name: $APP}` → `projectId`; listar environments →
   `environmentId` (default `production`).
2. `compose-create {name: $APP, environmentId, composeType:
   "docker-compose"}` → `composeId`.
3. `compose-update {composeId, sourceType: "git", customGitUrl:
   "git@github.com:<owner>/<repo>.git", customGitBranch: "master",
   customGitSSHKeyId: <id paso 2>, composePath: "./deploy/docker-compose.yml",
   autoDeploy: false}` — ⚠️ `autoDeploy` default es TRUE; el modelo del
   ecosistema es disparo manual/agente.

## Paso 4 — Secretos y deploy

```bash
# generar secretos fuertes (nunca al repo ni al chat completo)
PWPB=$(openssl rand -base64 21)
```

`compose-saveEnvironment {composeId, env: "POCKETBASE_SUPERUSER_EMAIL=…\n…"}`
(formato dotenv, `\n` entre líneas) → `compose-deploy {composeId}` →
monitorear hasta healthy (criterio = healthchecks del compose).

## Paso 5 — Exposición según host

- **LAB**: los `ports:` ya vienen pineados a `100.126.177.69` en el
  compose del repo — nada que crear. URL: `http://ubuntu-server-proxmox.tailb5cccb.ts.net:<puerto>`.
- **VPS**: ANTES del `domain-create`, checklist anti-flag (Safe Browsing —
  un blocklist alimenta Chrome/Brave/Safari/Firefox/Edge a la vez):
  1. Dominio SIN marcas de terceros (`youtube-x.com` + form de login =
     flag automático de phishing); usar subdominio del dominio propio.
  2. URL raíz anónima = landing neutral: sin inputs, dueño visible
     ("Operated by…"), "Not affiliated with X" si el producto toca una
     marca. Login detrás de un link — jamás redirect a credenciales.
     Form público de email/waitlist en dominio joven = kit de cosecha
     ante los ojos del clasificador.
  3. **Search Console el día 1** por cada dominio (propiedad Domain +
     TXT en el registrar): único canal de aviso previo y única puerta
     para pedir review si llega el flag.
  4. Verificar como extraño: `curl -sL https://<dominio>/` — lo que ve
     Googlebot es exactamente lo que clasifica.

  Luego: `domain-create {host: "app.dominio.tld", port: <puerto interno
  del servicio>, https: true, certificateType: "letsencrypt", composeId,
  serviceName: "<servicio>", domainType: "compose"}`.

## Paso 6 — Verificación (reportar SIEMPRE)

```bash
# LAB: tailnet SÍ + LAN NO
curl -fsS -o /dev/null -w '%{http_code}\n' http://100.126.177.69:<puerto>
curl -fsS -m 3 -o /dev/null -w '%{http_code}\n' http://192.168.100.68:<puerto> || echo "LAN rechazada ✅"
```

VPS: dominio con TLS verde; puertos admin (3000 Dokploy) siguen
alcanzables SOLO por tailnet. Además, estado **Safe Browsing** de cada
hostname público (se puntúan aparte — checar también apex y www del
dominio raíz):

```bash
curl -s "https://transparencyreport.google.com/transparencyreport/api/v3/safebrowsing/status?site=app.dominio.tld"
# respuesta: )]}' + [["sb.ssr", STATUS, 5×bool, ts_ms, "site"]]
#   EL VEREDICTO SON LOS BOOLS: alguna true = FLAGGEADO · todas false
#   = limpio (STATUS 1 verificado; STATUS 4 github.com = sin evaluación;
#   STATUS 3 con trues = el propio test-safebrowsing de Google, flaggeado)
```

Reportar el estado con el resto de la verificación. Si hay `true`: NO
debuguear código — es clasificación de la superficie pública; flujo
de diagnóstico y recuperación en `docs/google-safe-browsing.md` del
repo forge-os-ansible.

Y en el repo de la app: ADR/AGENTS con URLs, postura y ubicación de
secretos (como stock-market ADR-0006).

## Pitfalls

- `autoDeploy` default true — apagarlo explícito.
- Deploy key pública rechazada por GitHub = ya usada en otro repo.
- compose con IP pineada del otro host (p.ej. repo del lab en el VPS) falla
  o expone mal — ajustar postura antes del deploy.
- curl REST devuelve secretos SIN redactar (el redact es del MCP) — no
  volcar respuestas de environment al chat. Y la auth REST es `x-api-key`,
  no Bearer (401).
- MCP nuevo en mcp.json → `/reload` de la sesión pi para ver las tools.
- No publicar 80/443 desde un compose (son del traefik de Dokploy).
- Dominio con marca de terceros = flag reincidente aunque la review
  limpie una vez — la solución durable es dominio neutral (Safe
  Browsing, ver Paso 5).
- Installer de Dokploy no idempotente — jamás re-correr install.sh; el
  upgrade va por UI.
