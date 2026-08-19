// Interceptor de fetch para los caminos LLM de pi que NO disparan
// before_provider_request.
//
// GAP de pi 0.84.2 (verificado en dist): compaction/branch-summary arman
// sus propias request options (`createSummarizationOptions`: maxTokens,
// signal, apiKey, headers, env — SIN onPayload), así que la llamada de
// resumen salta el hook de payload y llega CRUDA al gateway → 422 sin body
// (Errata-2: user_id/email obligatorios).
//
// Canal legítimo restante: el api client (SDK OpenAI) construye su cliente
// POR REQUEST leyendo `globalThis.fetch` en ese momento (client.js
// `options.fetch ?? Shims.getDefaultFetch()`, verificado dinámicamente),
// por lo que un wrapper instalado aquí ve TODAS las requests al gateway,
// incluida la compactación.
//
// Reglas duras (heredadas del AGENTS.md):
//  - NUNCA tocar requests ajenas: gate por URL (raíz del gateway exacta),
//    por modelo (whitelist del runtime) y por ausencia de user_id
//    (idempotente con el hook del loop normal).
//  - El gateway raíz se conoce vía runtime.rememberGatewayRoot (login o
//    refreshModels); sin raíz/identidad → no tocar nada.
//  - Sobrevive a /reload: si otro wrapper frida ya está instalado, se
//    actualiza la referencia del runtime y NO se envuelve dos veces (el
//    wrapper externo delega en la referencia global del fetch).

import { buildFridaPayload } from "./adapter";
import { dbg, type FridaEnterpriseRuntime } from "./runtime";

/** Marca en globalThis: el wrapper previo la consulta para no envolver 2×. */
const WRAPPER_FLAG = "__fridaEnterpriseFetchInterceptor";

interface FlaggedFetch {
	[WRAPPER_FLAG]?: boolean;
}

/** URL (string o URL) → string normalizada. */
function urlOf(input: Parameters<typeof fetch>[0]): string {
	try {
		return String(
			input instanceof URL ? input.href : ((input as any)?.url ?? input),
		);
	} catch {
		return String(input);
	}
}

/** ¿La URL pertenece EXACTAMENTE a la raíz del gateway conocida? */
function isGatewayUrl(url: string, root: string): boolean {
	if (!root) return false;
	return url === root || url.startsWith(`${root}/`);
}

/** Instala (una sola vez por proceso) el interceptor de fetch del gateway. */
export function installGatewayFetchInterceptor(
	runtime: FridaEnterpriseRuntime,
): void {
	const globalFetch = globalThis as typeof globalThis & {
		fetch: typeof fetch & FlaggedFetch;
	};
	if (globalFetch.fetch?.[WRAPPER_FLAG]) {
		// Ya instalado (p.ej. pre-/reload): sólo refrescar el runtime que
		// consulta el wrapper existente — sin doble envoltura.
		dbg("interceptor de fetch ya instalado — runtime actualizado");
		interceptorState().runtime = runtime;
		return;
	}
	interceptorState().runtime = runtime;
	const original = globalThis.fetch.bind(globalThis);
	const wrapped = (async (
		input: Parameters<typeof fetch>[0],
		init?: RequestInit,
	): Promise<Response> => {
		const rt = interceptorState().runtime;
		if (!rt) return original(input, init);
		try {
			const url = urlOf(input);
			const root = rt.getGatewayRoot();
			if (!root || !isGatewayUrl(url, root)) return original(input, init);
			if (!init?.body || typeof init.body !== "string")
				return original(input, init); // GET/formData/otro: nada que traducir
			let body: Record<string, unknown>;
			try {
				body = JSON.parse(init.body);
			} catch {
				return original(input, init); // no-JSON: pasar intacto
			}
			if (typeof body !== "object" || body === null) return original(input, init);
			if (typeof (body as any).user_id !== "undefined")
				return original(input, init); // ya traducido por el hook (loop normal)
			const modelId = (body as any).model;
			if (typeof modelId !== "string" || !rt.knowsModel(modelId))
				return original(input, init); // modelo ajeno aunque la URL sea nuestra
			const identity = rt.getIdentity();
			if (!identity.user_id && !identity.email) return original(input, init); // sin identidad: no inventar
			const translated = buildFridaPayload(body as any, identity);
			dbg(
				`fetch-interceptor: identidad inyectada (${modelId}, ${url.slice(root.length)}) · camino sin hook (compactación)`,
			);
			return original(input, {
				...init,
				body: JSON.stringify(translated),
			});
		} catch (e: any) {
			dbg(
				`fetch-interceptor: error defensivo (${String(e?.message ?? e).slice(0, 80)}) → request intacta`,
			);
			return original(input, init);
		}
	}) as typeof fetch & FlaggedFetch;
	wrapped[WRAPPER_FLAG] = true;
	globalFetch.fetch = wrapped;
	dbg("interceptor de fetch instalado (cubre compactación y caminos sin hook)");
}

/** Estado en globalThis — NO en scope de módulo: si /reload re-evalúa la
 *  extensión (registro de módulos fresco), el wrapper YA instalado y el
 *  install NUEVO deben compartir el mismo estado para actualizarse. */
interface InterceptorState {
	runtime?: FridaEnterpriseRuntime;
}
const STATE_KEY = "__fridaEnterpriseFetchInterceptorState";
function interceptorState(): InterceptorState {
	const g = globalThis as typeof globalThis & Record<string, unknown>;
	return (
		(g[STATE_KEY] as InterceptorState | undefined) ??
		((g[STATE_KEY] = {} as InterceptorState), g[STATE_KEY] as InterceptorState)
	);
}
