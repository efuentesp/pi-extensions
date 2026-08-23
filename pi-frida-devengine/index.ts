// Extensión pi nativa "Softtek DevEngine".
//
// Registra el gateway corporativo https://mywork.softtek.com/apg/devengine
// (OpenAI-compatible) como provider de API key:
//   /login frida-devengine  → prompt enmascarado; la credential se guarda
//                             en ~/.pi/agent/auth.json (y al vencer la key,
//                             el MISMO comando la renueva)
//   /model                  → baseline estático + catálogo dinámico GET /models
//
// Sin OAuth, sin traducción de payload, sin interceptor: todo es pi-ai
// estándar vía createProvider (que además maneja restore/persist del store
// de modelos por su cuenta). El único hook es la guía de re-login en 401/403.
//
// Id interno "frida-devengine": alineado al nombre de la extensión
// (renombrado desde softtek-devengine; ver AGENTS.md regla 1 para migrar
// equipos con setup manual previo).

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	createProvider,
	openAICompletionsApi,
} from "@earendil-works/pi-ai/compat";
import {
	BASE_URL,
	DEVENGINE_API_KEY_ENV,
	DEVENGINE_PROVIDER,
	FALLBACK_MODELS,
	fetchModelsFor,
} from "./catalog";

export default function devEngineExtension(pi: ExtensionAPI): void {
	pi.registerProvider(
		createProvider({
			id: DEVENGINE_PROVIDER,
			name: "Softtek DevEngine",
			baseUrl: BASE_URL,
			auth: {
				apiKey: {
					name: "Softtek DevEngine API key",
					async login(interaction) {
						const key = await interaction.prompt({
							type: "secret",
							message:
								"API key de DevEngine (portal mywork.softtek.com, formato mwr-sk-…)",
						});
						return { type: "api_key", key: key.trim() };
					},
					async resolve({ ctx, credential }) {
						if (credential?.key) {
							return {
								auth: { apiKey: credential.key },
								source: "stored credential",
							};
						}
						const env = await ctx.env(DEVENGINE_API_KEY_ENV);
						if (env) {
							return { auth: { apiKey: env }, source: DEVENGINE_API_KEY_ENV };
						}
						return undefined;
					},
				},
			},
			// Baseline estático (pre-login/offline); el catálogo dinámico lo
			// refresca createProvider vía fetchModels (merge por id).
			models: FALLBACK_MODELS,
			fetchModels: (context) => fetchModelsFor(context),
			api: openAICompletionsApi(),
		}),
	);

	// Key inválida o vencida → guiar al usuario al re-login (el gateway
	// responde "Token de API inválido o revocado" sin decir qué hacer).
	// Gate por provider: otros providers jamás se tocan. El runner traga
	// errores de handlers, pero ctx.model puede lanzar en getters → try/catch.
	pi.on("after_provider_response", (event: any, ctx: ExtensionContext) => {
		try {
			if ((ctx as any)?.model?.provider !== DEVENGINE_PROVIDER) return;
		} catch {
			return;
		}
		const status = event?.status;
		if (status === 401 || status === 403) {
			try {
				ctx.ui.notify(
					`API key de DevEngine inválida o vencida (HTTP ${status}): ejecuta /login ${DEVENGINE_PROVIDER}`,
					"warning",
				);
			} catch {
				/* sin UI disponible (headless) — el error crudo ya se ve */
			}
		}
	});
}
