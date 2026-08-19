// Hooks de eventos de la extensión Frida Enterprise — DELGADOS.
//
// Patrón validado en vivo (bundle original + frida-code): TODA request LLM
// lleva user_id/email EXPLÍCITOS; nunca dependen de un contexto ambiental.
// En pi nativo, el Agent cablea onPayload→before_provider_request en TODAS
// las llamadas LLM (incluida compactación), así que un único hook aquí cubre
// el flujo completo. La identidad vive en el runtime (capturada por
// oauth.getApiKey o por el Bearer de before_provider_headers) y se inyecta
// SIEMPRE que se conozca; el gate por payload.model garantiza que otros
// providers jamás se tocan. Como el runner traga errores de handlers en
// silencio, el acceso a ctx va envuelto en try/catch.

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { FRIDA_ENTERPRISE_PROVIDER } from "./oauth";
import {
	buildFridaPayload,
	payloadShapeTag,
	reasoningEffortTag,
} from "./adapter";
import { dbg, type FridaEnterpriseRuntime } from "./runtime";

/** ¿El contexto indica OTRO provider (no frida)? Nunca tocarlo. */
function isOtherKnownProvider(ctx: ExtensionContext | undefined): boolean {
	try {
		const provider = (ctx as any)?.model?.provider;
		return (
			typeof provider === "string" && provider !== FRIDA_ENTERPRISE_PROVIDER
		);
	} catch {
		return false; // getter roto → tratar como desconocido, no como exclusión
	}
}

function safeProvider(ctx: ExtensionContext | undefined): string {
	try {
		return (ctx as any)?.model?.provider ?? "undefined";
	} catch {
		return "getter-roto";
	}
}

/** Instala los hooks del provider sobre la MISMA instancia `pi` de la
 *  extensión (comparte runtime con el oauth del registerProvider). */
export function createFridaEnterpriseHooks(runtime: FridaEnterpriseRuntime) {
	return (pi: ExtensionAPI) => {
		// Respaldo de identidad: si la request ya resuelve auth por headers,
		// el Bearer frida alimenta el runtime (idempotente si ya se conocía).
		pi.on("before_provider_headers", (event: any) => {
			try {
				const value =
					event?.headers?.Authorization ?? event?.headers?.authorization ?? "";
				if (value)
					runtime.rememberToken(
						String(value).replace(/^Bearer\s+/i, ""),
					);
			} catch {
				/* nada que hacer */
			}
		});

		pi.on("before_provider_request", (event: any, ctx: ExtensionContext) => {
			const payload = event?.payload;
			if (!payload || typeof payload !== "object") return undefined;
			// El gate se decide por LA REQUEST (payload.model), no por el
			// contexto ambiental: ctx.model puede llegar desfasado. La
			// whitelist la mantiene el runtime (semilla VERIFIED + catálogo).
			const modelId =
				typeof payload.model === "string" ? payload.model : undefined;
			if (modelId !== undefined) {
				if (!runtime.knowsModel(modelId)) {
					dbg(`payload: EXCLUIDO por modelo (${modelId} no es frida-enterprise)`);
					return undefined;
				}
			} else if (isOtherKnownProvider(ctx)) {
				// payload sin model (raro en chat/completions): defensa ctx.
				dbg(`payload: EXCLUIDO (provider=${safeProvider(ctx)})`);
				return undefined;
			}
			const identity = runtime.getIdentity();
			if (!identity.user_id && !identity.email) {
				// Este estado es el que producía el 422: sin identidad vista.
				dbg(`payload: SIN identidad (provider=${safeProvider(ctx)}) → sin inyectar ⚠`);
				return undefined;
			}
			try {
				const out = buildFridaPayload(payload, identity);
				dbg(
					`payload: identidad inyectada (provider=${safeProvider(ctx)}) · ${reasoningEffortTag(out)} · ${payloadShapeTag(payload)}`,
				);
				return out;
			} catch (e: any) {
				dbg(
					`payload: buildFridaPayload falló (${String(e?.message ?? e).slice(0, 80)}) → payload intacto`,
				);
				return payload;
			}
		});

		pi.on(
			"after_provider_response",
			(event: any, ctx: ExtensionContext) => {
				try {
					if ((ctx as any)?.model?.provider !== FRIDA_ENTERPRISE_PROVIDER)
						return;
				} catch {
					return;
				}
				dbg(`respuesta HTTP ${event?.status} (provider=${safeProvider(ctx)})`);
				if (event?.status === 401 || event?.status === 403) {
					try {
						ctx.ui.notify(
							"Sesión de Frida Enterprise expirada: ejecuta /login frida-enterprise",
							"warning",
						);
					} catch {
						dbg("401/403 sin UI disponible para notificar");
					}
				}
			},
		);
	};
}
