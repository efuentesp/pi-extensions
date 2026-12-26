// Extensión pi nativa "Softtek DevEngine".
//
// Registra el gateway corporativo https://mywork.softtek.com/apg/devengine
// (OpenAI-compatible) como provider de API key:
//   /login frida-devengine  → prompt enmascarado; la credential se guarda
//                             en ~/.pi/agent/auth.json (y al vencer la key,
//                             el MISMO comando la renueva)
//   /model                  → catálogo dinámico GET /models (store offline)
//
// Sin OAuth, sin traducción de payload, sin interceptor: todo es pi-ai
// estándar vía createProvider (que además maneja restore/persist del store
// de modelos por su cuenta). El único hook es la guía de re-login en 401/403.
//
// ⚠️ models: [] A PROPÓSITO (2026-12-24): createProvider fusiona baseline ∪
// catálogo dinámico POR ID — un baseline estático mantiene para siempre los
// modelos retirados del gateway (el picker ofrecía ids muertos). El catálogo
// visible es: último snapshot persistido (offline) o el vivo (con red); el
// fetch del catálogo manda User-Agent explícito por el WAF anti-agentes
// (ver catalog.ts).
//
// Id interno "frida-devengine": alineado al nombre de la extensión
// (renombrado desde softtek-devengine; ver AGENTS.md regla 1 para migrar
// equipos con setup manual previo).

import type {
	ExtensionAPI,
	ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
	anthropicMessagesApi,
	createProvider,
	openAICompletionsApi,
} from "@earendil-works/pi-ai/compat";
import {
	ANTHROPIC_BASE_URL,
	BASE_URL,
	DEVENGINE_API_KEY_ENV,
	DEVENGINE_PROVIDER,
	dbg,
	fetchModelsFor,
} from "./catalog";

export default function devEngineExtension(pi: ExtensionAPI): void {
	// Provider MIXTO: los modelos declaran su api (gpt-6.x →
	// "openai-completions" contra /devengine; claude-* → "anthropic-messages"
	// contra el emulador /apg) y el mapa de APIs despacha por modelo. Ambas
	// superficies comparten la MISMA credential api_key (un solo /login).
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
					async resolve({ ctx, credential }: any) {
						dbg(
							`auth.resolve: credential=${credential ? `sí(${credential.type ?? "?"})` : "NO"}`,
						);
						if (credential?.key) {
							dbg("auth.resolve: → stored credential");
							return {
								auth: { apiKey: credential.key },
								source: "stored credential",
							};
						}
						const env = await ctx.env(DEVENGINE_API_KEY_ENV);
						if (env) {
							dbg(`auth.resolve: → env ${DEVENGINE_API_KEY_ENV}`);
							return { auth: { apiKey: env }, source: DEVENGINE_API_KEY_ENV };
						}
						dbg("auth.resolve: → undefined");
						return undefined;
					},
				},
			},
			// Baseline VACÍO: catálogo = store restore + GET de ambas
			// superficies (ver cabecera). El fetchModels manda el UA explícito
			// del WAF.
			models: [],
			fetchModels: (context) => fetchModelsFor(context),
			api: {
				"openai-completions": openAICompletionsApi(),
				"anthropic-messages": anthropicMessagesApi(),
			},
		}),
	);

	// Key inválida o vencida → guiar al usuario al re-login (el gateway
	// responde "Token de API inválido o revocado" sin decir qué hacer).
	// Gate por provider: otros providers jamás se tocan. El runner traga
	// errores de handlers, pero ctx.model puede lanzar en getters → try/catch.
	// NOTA: el 403 del WAF en GET /models NO pasa por aquí (no es respuesta
	// de provider) — ese caso se diagnostica en el log dbg de catalog.ts.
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
