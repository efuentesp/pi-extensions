---
name: forgeos-app-flow
description: Ciclo de vida de una app de la fábrica ForgeOS — código en Gitea (git.dark-factory.cloud), CI con Gitea Actions, publicación en Dokploy, e identidad con Keycloak (categorías de auth y gate). Incluye la política de UBICACIÓN (¿VPS, lab o pve2?). Usar al crear/publicar/proteger una app nueva, o ante preguntas de "dónde subo código", "dónde va esta app", "cómo se publica", "cómo se protege una app", "ci/cd" de la flota.
---

# Ciclo de vida de una app de la fábrica (ForgeOS)

Los hechos que TODO agente de la flota debe saber antes de tocar código
o desplegar. Fuente de verdad en detalle: repo `forge-os-ansible`
(`docs/gitea.md`, `docs/auth.md`, `docs/dokploy.md`).

## Los cuatro pilares (memoriza esto)

1. **Código de la empresa → Gitea** (`https://git.dark-factory.cloud`),
   NO GitHub — salvo decisión explícita de Edgar. CLI `tea` (logueado
   por host). Autopublicación repo→Dokploy por webhook push→deploy
   (`tea webhooks create <webhook-url> --events push`).
2. **CI/CD → Gitea Actions** (sintaxis GitHub Actions, workflows en
   `.gitea/workflows/`). Runner `lab-runner` (act_runner en el LAB —
   los builds pican en el lab, no en prod). Imágenes de contenedor →
   registry built-in de Gitea (`git.dark-factory.cloud`).
3. **Deploy → Dokploy** por API (skill `dokploy-deploy` = la receta;
   MCP con wrapper por host: `dokploy`→VPS, `dokploy-lab`→lab).
   VPS = apps públicas con dominio; lab = VPN-only.
4. **Identidad → SIEMPRE decidir al publicar** (categorías de
   `docs/auth.md`): **A** sin auth → gate del borde (cero código),
   **B** OIDC nativo contra el realm, **C** con API propia → gate solo
   en superficie browser, **D** M2M client-credentials. Issuer:
   `https://id.dark-factory.cloud/realms/forgeos`.

## Reglas vinculantes (2026-09-14 — fuente: forge-os-ansible/docs/deploy-rules.md)

1. **Todo deploy parte de un issue + repo en Gitea.** Nada de compose
   suelto sin fuente. Al crear repo: scaffold (README +
   `.gitea/workflows/validate.yml`) + rama `develop` + `main` protegida
   (PR + 1 approval + push-whitelist owner).
2. **Identidad = realm `forgeos`, siempre.** Gitea sin password local
   (deshabilitado). Usuario nuevo = realm + cuenta Gitea pre-creada
   con el email EXACTO del realm (el SSO linkea solo). Membresía
   NUNCA por dominio (@softtek.com no da nada): explícita (cuenta
   realm + team). Repos: trabajo → org `softtek-appdev` o `efuentes/*`;
   personal → `efuentesp/*` (único admin de instancia).
3. **Gated = labels propios, no `domain-create`** (colisión de
   routers); DNS por API de Hostinger (TTL 300; el API muestra el
   registro ANTES que los NS — paciencia, no re-crear).
4. **Verificación obligatoria desde fuera del host**: TLS, 302 al
   gate, /health, Safe Browsing, puertos admin solo tailnet.
   Un solo punto de vista miente.
5. **Correo de apps** → `100.111.122.65:2525` (mail-relay tailnet,
   From `@dark-factory.cloud`); NADIE toca la API key de Resend.
6. **Retirar app = reglado**: confirmación del owner → project-remove
   + limpieza manual de sobrantes → DNS neutralizado a `127.0.0.1`
   (la API v1 no borra registros) → limpiar clients de Keycloak →
   doc marcada RETIRADO + commit.
7. **Prohibido**: exponer planos admin a internet, unir swarms entre
   hosts, secrets en repo/chat/output, saltarse la verificación.

## ¿Dónde va el deploy? (política de ubicación)

Fuente de verdad: `forge-os-ansible/docs/apps-placement.md` — esto es
el destilado de distribución. Antes de recomendar, MEDIR capacidad
fresca de los candidatos:

```bash
ssh forgeos-vps-ts 'df -h / | tail -1; free -h | sed -n 2p; uptime; nproc'
ssh ubuntu-server-ts 'df -h / | tail -1; free -h | sed -n 2p; uptime; nproc'
```

Criterios EN ORDEN (referencia 2026-09-12: VPS holgado —163 G disco,
8.5 G RAM, CPU ~50 %—; lab CPU saturado —load 4/4—):

1. ¿Necesita **URL pública**? → **VPS** (única opción; dominio+TLS
   viven en su traefik).
2. ¿Identidad/auth o depende del **gate**/Keycloak? → **VPS**.
3. ¿Es **runtime de agente/CI/experimento CPU-hambriento**? → **lab**
   (o pve2 si el lab va apretado).
4. ¿App **interna** sin exposición? → **VPS** si es CPU-light, o
   **pve2** (apps internas + backups + desborde del lab).
5. ¿Peso en **estado**? → donde haya historia de backup.

Extras: apps se integran entre hosts por **tailnet/MagicDNS** (el DNS
de docker NO cruza hosts); mover una app entre Dokploy = redeploy
desde Gitea + migrar volúmenes (runbook en apps-placement.md); los
swarms de docker de cada host NO se unen (islas independientes por
_decisión).

## Procedimiento: app nueva

1. **Repo**: crear en Gitea (`tea repo create --name X --private`) y
   push ahí. Si el repo debe construirse en Dokploy por git: deploy key
   o webhook (ver docs/gitea.md §autopublicación).
2. **CI** (opcional pero recomendado): `.gitea/workflows/ci.yml` con
   `runs-on: ubuntu-latest` (label del lab-runner). Secrets del repo en
   la UI/API de Gitea, jamás en el código.
3. **Deploy**: skill `dokploy-deploy` (compose auditado en
   `files/<app>/` de forge-os-ansible).
4. **Auth**: decidir categoría y aplicarla EN EL MISMO deploy —
   gate = labels propios (`forge-auth@docker`, SIN domain-create) u
   OIDC nativo (client en el realm + issuer). Ver abajo.
5. **Documentar** en el repo de la app (AGENTS/ADR): URLs, categoría de
   auth, dónde viven los secretos.

## El gate en 5 labels (categoría A/C)

```yaml
labels:
  - traefik.enable=true
  - traefik.http.routers.<app>.rule=Host(`<app>.dark-factory.cloud`)
  - traefik.http.routers.<app>.entrypoints=websecure
  - traefik.http.routers.<app>.tls.certresolver=letsencrypt
  - traefik.http.routers.<app>.middlewares=forge-auth@docker
  - traefik.http.services.<app>.loadbalancer.server.port=<PUERTO>
```

Con API propia: DOS routers — `!PathPrefix(/api,/health)` gateado y
`(PathPrefix(/api) || PathPrefix(/health))` sin gate (patrón Observal).

## Alta de personas

**Un solo lugar**: el realm `forgeos` (runbook en `docs/auth.md` — vía
kcadm o UI; password temporal + OTP obligatorio en primer login).
Las apps con usuarios internos propios (p.ej. Observal) llevan ADEMÁS
su cuenta interna — admin de cada app.

## Pitfalls (los pagos)

- App con gate = labels propios, **NUNCA** domain-create de Dokploy
  (colisión de routers).
- Traefik v3: UN path por `PathPrefix`, paréntesis alrededor de `||`.
- `autoDeploy` default true en compose-create de Dokploy — apagar si el
  modelo es disparo manual/agente.
- API REST de Dokploy: auth `x-api-key` (Bearer 401); MCP devuelve
  resultados como texto-JSON en `content[0].text` (doble parseo).
- Compose raw a Dokploy: derivar el JSON mecánicamente del archivo
  (`python3 -c 'import json;print(json.dumps(open(f).read()))'`) —
  JAMÁS retranscribir a mano.
- Secretos: por environment de Dokploy o archivos 0600 del host —
  jamás al repo ni al chat (contrato P2; el guard lo bloquea).

## Verification

- App gateada: anónimo browser-like → 302 a
  `id.dark-factory.cloud` (login del realm); autenticado → 200.
- CI: run visible en el repo (Actions) + logs del lab-runner.
- Deploy: healthchecks del compose en verde + verificación de postura
  (pública responde, admins solo tailnet).
