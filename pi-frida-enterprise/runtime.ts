// Runtime compartido del provider Frida Enterprise.
//
// pi-ai llama `oauth.getApiKey()` ANTES de armar el payload, y el hook
// before_provider_request necesita los claims del idToken vigente para
// inyectar user_id/email (obligatorios: 422 si faltan). Este runtime guarda
// esa identidad y la whitelist de modelos conocidos.
//
// Es estado POR INSTANCIA (inyectado en oauth/hooks/index), no una variable
// global del módulo: index.ts crea UNA instancia compartida para todo el
// proceso — mismo ciclo de vida que el registro del provider.

import { identityFromToken, type FridaIdentity } from "./adapter";

/** Log de debug a archivo propio con timestamp (console.log de la extensión
 *  no siempre es visible en el TUI). Ruta bajo ~/.pi/agent/logs/. */
const DEBUG_LOG = `${process.env.HOME ?? ""}/.pi/agent/logs/frida-enterprise-debug.log`;
export function dbg(msg: string): void {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const fs = require("node:fs") as typeof import("node:fs");
		// appendFileSync NO crea directorios padre: ensured una vez por proceso.
		if (!dbgDirReady) {
			fs.mkdirSync(`${process.env.HOME ?? ""}/.pi/agent/logs`, {
				recursive: true,
			});
			dbgDirReady = true;
		}
		fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${msg}\n`, "utf8");
	} catch {
		/* noop: nunca romper la extensión por el log */
	}
}
let dbgDirReady = false;

export interface FridaEnterpriseRuntime {
	/** Registra el idToken actual (desde getApiKey o before_provider_headers). */
	rememberToken(idToken: string): void;
	/** Identidad decodificada del último token recordado. */
	getIdentity(): FridaIdentity;
	/** Raíz del gateway (COMPATIBLE_API_URL, sin /v1) — la usa el
	 *  interceptor de fetch para gatear por URL. */
	rememberGatewayRoot(rootUrl: string): void;
	/** Raíz conocida o undefined (pre-login). */
	getGatewayRoot(): string | undefined;
	/** IDs de modelos Frida conocidos (catálogo vivo, store o fallback). */
	rememberCatalogModels(ids: Iterable<string>): void;
	/** ¿El modelo pertenece a Frida Enterprise? (gate por payload.model) */
	knowsModel(id: string): boolean;
}

/** Runtime con semilla opcional de IDs (p.ej. VERIFIED_MODEL_IDS):
 *  garantiza el gate por payload.model ANTES del primer refresh exitoso. */
export function createFridaEnterpriseRuntime(
	seedIds?: Iterable<string>,
): FridaEnterpriseRuntime {
	let identity: FridaIdentity = {};
	let gatewayRoot: string | undefined;
	const modelIds = new Set<string>(seedIds ?? []);
	return {
		rememberToken(idToken: string): void {
			// La identidad se establece al decodificar un idToken Frida VÁLIDO
			// y NUNCA se borra con un token ajeno (un Bearer de otro provider
			// que pase por before_provider_headers no debe wipearla).
			const next = identityFromToken(idToken);
			if (next) {
				identity = next;
				dbg(`identidad capturada (${identity.email ?? "?"})`);
			} else {
				dbg(
					`token NO decodifica como JWT frida (${String(idToken).slice(0, 12)}…) — identidad previa conservada`,
				);
			}
		},
		getIdentity(): FridaIdentity {
			return identity;
		},
		rememberGatewayRoot(rootUrl: string): void {
			const normalized = rootUrl.replace(/\/+$/, "");
			if (normalized && normalized !== gatewayRoot) {
				gatewayRoot = normalized;
				dbg(`raíz del gateway recordada (${normalized})`);
			}
		},
		getGatewayRoot(): string | undefined {
			return gatewayRoot;
		},
		rememberCatalogModels(ids: Iterable<string>): void {
			for (const id of ids) modelIds.add(id);
		},
		knowsModel(id: string): boolean {
			return modelIds.has(id);
		},
	};
}
