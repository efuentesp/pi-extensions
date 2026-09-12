---
name: forgeos-app-flow
description: Ciclo de vida de una app de la fábrica ForgeOS — código en Gitea (git.dark-factory.cloud), CI con Gitea Actions, publicación en Dokploy, e identidad con Keycloak (categorías de auth y gate). Usar al crear/publicar/proteger una app nueva, o ante preguntas de "dónde subo código", "cómo se publica", "cómo se protege una app", "ci/cd" de la flota.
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
