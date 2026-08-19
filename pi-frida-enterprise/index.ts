// Extensión pi nativa: provider Frida Enterprise (SSO de Frida Platform +
// gateway "Compatible API" OpenAI-compatible).
//
// Uso:
//   pi install git:github.com/efuentesp/pi-extensions
//   /login frida-enterprise     → SSO en el navegador → pegar URL de callback
//   /model                      → los modelos del gateway aparecen
//
// El registro arranca con models: [] — el catálogo llega vía refreshModels
// (GET {COMPATIBLE_API_URL}/v1/models) una vez autenticado. authHeader: true
// hace que el Bearer venga del oauth.getApiKey(cred) = cred.access (idToken).
// La traducción propietaria del payload la inyectan los hooks
// (before_provider_request) compartiendo el runtime con el oauth.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import {
	FRIDA_ENTERPRISE_PROVIDER,
	FRIDA_ENTERPRISE_PROVIDER_DISPLAY,
	buildFridaEnterpriseOAuth,
	type FridaEnterpriseCredential,
} from "./oauth";
import {
	VERIFIED_MODEL_IDS,
	fetchFridaEnterpriseModels,
	buildFallbackCatalog,
} from "./catalog";
import { EFFECTIVE_CONTEXT_CEILING } from "./adapter";
import { createFridaEnterpriseRuntime, dbg } from "./runtime";
import { createFridaEnterpriseHooks } from "./hooks";
import { installGatewayFetchInterceptor } from "./gateway-fetch";

export default function fridaEnterpriseExtension(pi: ExtensionAPI) {
	// Semilla VERIFIED (32): garantiza el gate por payload.model ANTES del
	// primer refreshModels exitoso. UNA instancia para oauth+hooks.
	const runtime = createFridaEnterpriseRuntime(VERIFIED_MODEL_IDS);

	// Caminos LLM SIN before_provider_request (compactación de pi 0.84.2
	// arma options sin onPayload → payload crudo → 422 Errata-2): el
	// interceptor de fetch cubre todo lo que sale hacia el gateway.
	installGatewayFetchInterceptor(runtime);

	pi.registerProvider(FRIDA_ENTERPRISE_PROVIDER, {
		name: FRIDA_ENTERPRISE_PROVIDER_DISPLAY,
		// Placeholder pre-login (el provider debe ser seleccionable para el
		// /login); cada modelo del refreshModels trae su baseUrl real.
		baseUrl: "https://frida-extension-enterprise-backend.azurewebsites.net",
		api: "openai-completions",
		authHeader: true,
		models: [],
		oauth: buildFridaEnterpriseOAuth(runtime),
		async refreshModels(context) {
			dbg(
				`refreshModels: allowNetwork=${String(context?.allowNetwork)} credential=${context?.credential ? "sí" : "NO"}`,
			);
			const credential = context?.credential as
				| FridaEnterpriseCredential
				| undefined;
			const idToken = credential?.access;
			// El idToken de la credential alimenta el runtime: refreshModels corre
			// ANTES que cualquier getApiKey (el usuario aún no mandó un prompt),
			// y sin identidad vista el hook no inyecta user_id/email (422).
			if (idToken) runtime.rememberToken(idToken);
			const rootUrl = (
				credential?.compatibleApiUrl ??
				credential?.envVars?.COMPATIBLE_API_URL ??
				""
			).replace(/\/$/, "");
			// La raíz alimenta el interceptor de fetch (gate por URL exacta).
			if (rootUrl) runtime.rememberGatewayRoot(rootUrl);
			// Errata-4: el SDK de OpenAI (openai-completions/responses) NO
			// antepone /v1 — el baseUrl por modelo debe incluirlo.
			const baseUrl = rootUrl ? `${rootUrl}/v1` : "";

			if (!context?.allowNetwork || !idToken || !baseUrl) {
				// Offline/pre-login (PI_OFFLINE, sin credential o sin URL):
				// primero el catálogo persistido, luego el fallback medido.
				const stored = context?.stored;
				if (stored?.models?.length) {
					runtime.rememberCatalogModels(stored.models.map((m: any) => m.id));
					dbg(
						`refreshModels: ${stored.models.length} modelos RESTAURADOS del store`,
					);
					// Clamp también al restaurar: stores previos al fix persistieron
					// contextos anunciados (1M) que el upstream no honra.
					return stored.models.map((m: any) => ({
						...m,
						contextWindow: Math.min(
							m.contextWindow ?? EFFECTIVE_CONTEXT_CEILING,
							EFFECTIVE_CONTEXT_CEILING,
						),
					}));
				}
				const fallback = buildFallbackCatalog(credential?.envVars ?? {});
				runtime.rememberCatalogModels(fallback.map((m) => m.id));
				dbg(`refreshModels: FALLBACK ${fallback.length} modelos (sin red/store)`);
				// Sin raíz conocida NO fijamos baseUrl (un "" pisaría el baseUrl
				// placeholder del provider); con raíz sí, con /v1 (Errata-4).
				return fallback.map((m) => (baseUrl ? { ...m, baseUrl } : { ...m }));
			}

			const models = await fetchFridaEnterpriseModels(
				rootUrl,
				idToken,
				context.signal,
			);
			// publish({persist}) exige Model<Api>[] completos (con `provider`):
			// enriquecemos acá y devolvemos la misma forma (pi acepta el campo
			// extra en el ProviderModelConfig devuelto).
			const out = models.map((m) => ({
				...m,
				baseUrl,
				provider: FRIDA_ENTERPRISE_PROVIDER,
			}));
			runtime.rememberCatalogModels(models.map((m) => m.id));
			try {
				await context?.publish({
					persist: { models: out, checkedAt: Date.now() },
				});
			} catch (e: any) {
				dbg(
					`refreshModels: publish falló (${String(e?.message ?? e).slice(0, 60)})`,
				);
			}
			dbg(`refreshModels: ${out.length} modelos del catálogo (persistidos)`);
			return out;
		},
	});

	// Hooks de payload/identidad/errores en la MISMA extensión.
	createFridaEnterpriseHooks(runtime)(pi);

	dbg("extensión frida-enterprise cargada (index.ts)");
}
