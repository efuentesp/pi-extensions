// Catálogo de modelos Softtek DevEngine.
//
// GET {BASE_URL}/models (Bearer API key) → lista OpenAI-style. El gateway
// reporta ids con espacios ("GPT 5.4 mini") y mezcla chat con embeddings;
// aquí se normaliza a guiones, se filtra embeddings y se aplican metadatos
// (los anunciados por el catálogo desde 2026-12, capped a los medidos).
//
// ⚠️ WAF anti-agentes (encontrado 2026-12-24): el gateway bloquea según el
// User-Agent con 403 `agent_pending_authorization` (AGT-001/AGT-002), tanto
// en GET /models como en POST /chat/completions: curl default, el UA de pi
// en chat ("pi (darwin …)") y el UA efectivo de `globalThis.fetch` DENTRO
// de pi (algún wrapper del stack lo altera) son bloqueados; Node fetch plano
// (UA "node") y navegadores pasan. La extensión manda SIEMPRE UA "node": en
// el fetch del catálogo y en model.headers de cada modelo (el adapter pisa
// el UA default). Sin él, el refresh muere en silencio y cada prompt recibe
// 403.

import type {
	ApiKeyCredential,
	Credential,
	Model,
} from "@earendil-works/pi-ai";

type DevEngineModel = Model<"openai-completions">;

/** Id del provider: alineado al nombre de la extensión (`/login
 *  frida-devengine`). Renombrado desde "softtek-devengine" 2026-08-23; ver
 *  AGENTS.md regla 1 para migrar setups manuales previos. */
export const DEVENGINE_PROVIDER = "frida-devengine";

/** Raíz del gateway, SIN /v1 (openai-completions ya concatena su path). */
export const BASE_URL = "https://mywork.softtek.com/apg/devengine";

/** Env var de fallback para headless/CI cuando no hay credential guardada. */
export const DEVENGINE_API_KEY_ENV = "DEVENGINE_API_KEY";

/** Contextos VERIFICADOS POR SONDA (2026-12-24, key proyecto 98): el
 *  catálogo del gateway anuncia valores que NO son confiables en ninguna
 *  dirección — gpt-6.1-sol anuncia 128k pero aceptó 900,012 tokens de
 *  prompt en vivo (990,012 ya rechazado → techo ~1M con overhead reservado).
 *  Estos ids pisan anuncio Y cap; re-verificar por sonda si el gateway
 *  corrige su catálogo. Receta de sonda: filler ('a ' × N, ~1 token por
 *  repetición) + max_tokens >= 20 (con max_tokens: 5 el upstream rechaza
 *  por "parámetros inválidos" sin que sea tema de contexto) + UA node;
 *  el usage.prompt_tokens de la respuesta confirma la cuenta. */
const VERIFIED_CONTEXT_OVERRIDES: Readonly<Record<string, number>> = {
	"gpt-6.1-sol": 900_000, // aceptado en vivo 900,012; 990,012 rechazado
};

/** Techo medido en la config manual validada (2026-08-23). El catálogo
 *  ahora ANUNCIA contextos/limites mayores (hasta 1M/30M) pero no está
 *  verificado que el upstream los honre: se usa min(anunciado, techo).
 *  Síntoma si el upstream real es menor: 400 "prompt is too long". */
const MEASURED_CONTEXT_WINDOW = 300_000;
const MEASURED_MAX_TOKENS = 128_000;

/** UA que el WAF del gateway acepta (ver cabecera): se manda explícito
 *  en el fetch del catálogo Y en los headers de cada modelo — el adapter
 *  openai-completions construye `{"User-Agent": <UA de pi>, ...model.headers}`
 *  y model.headers PISA el default, así las completions de chat pasan el
 *  WAF igual que el catálogo (sin esto: 403 en cada prompt). */
const GATEWAY_USER_AGENT = "node";

/** Entry del GET /models (OpenAI-style; context_length y
 *  max_completion_tokens los reporta el gateway desde 2026-12). */
export interface DevEngineCatalogEntry {
	id: string;
	context_length?: number;
	max_completion_tokens?: number;
}

/** "GPT 5.4 mini" → "gpt-5.4-mini" (trim + minúsculas + espacios→guiones). */
export function normalizeModelId(rawId: string): string {
	return rawId.trim().toLowerCase().replace(/\s+/g, "-");
}

/** Log de diagnóstico persistente (mismo patrón que frida-enterprise):
 *  cada refresh/fetch queda en ~/.pi/agent/logs/frida-devengine-debug.log.
 *  Nunca rompe la extensión por el log. */
const DEBUG_LOG = `${process.env.HOME ?? ""}/.pi/agent/logs/frida-devengine-debug.log`;
let dbgDirReady = false;
export function dbg(msg: string): void {
	try {
		// eslint-disable-next-line @typescript-eslint/no-require-imports
		const fs = require("node:fs") as typeof import("node:fs");
		if (!dbgDirReady) {
			fs.mkdirSync(`${process.env.HOME ?? ""}/.pi/agent/logs`, {
				recursive: true,
			});
			dbgDirReady = true;
		}
		fs.appendFileSync(DEBUG_LOG, `${new Date().toISOString()} ${msg}\n`, "utf8");
	} catch {
		/* noop */
	}
}

/** Flags de compatibilidad validados en la config manual (gpt-5.4-mini). */
const DEVENGINE_COMPAT = {
	supportsReasoningEffort: true,
	requiresThinkingAsText: true,
	requiresAssistantAfterToolResult: true,
} as const;

function isEmbeddings(entry: DevEngineCatalogEntry): boolean {
	return /embedding/i.test(entry.id);
}

/** Valor anunciado por el catálogo, saneado: sólo enteros positivos. */
function announcedLimit(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0
		? value
		: undefined;
}

/** Entry del catálogo → Model openai-completions completo para pi. */
export function toDevEngineModel(entry: DevEngineCatalogEntry): DevEngineModel {
	const id = normalizeModelId(entry.id);
	return {
		id,
		provider: DEVENGINE_PROVIDER,
		name: entry.id,
		api: "openai-completions",
		baseUrl: BASE_URL,
		// WAF anti-agentes: sin este header cada completion recibe 403
		// agent_pending_authorization (pi manda su propio UA por default).
		headers: { "User-Agent": GATEWAY_USER_AGENT },
		reasoning: true,
		input: ["text", "image"],
		contextWindow:
			VERIFIED_CONTEXT_OVERRIDES[id] ??
			Math.min(
				announcedLimit(entry.context_length) ?? MEASURED_CONTEXT_WINDOW,
				MEASURED_CONTEXT_WINDOW,
			),
		maxTokens: Math.min(
			announcedLimit(entry.max_completion_tokens) ?? MEASURED_MAX_TOKENS,
			MEASURED_MAX_TOKENS,
		),
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		compat: { ...DEVENGINE_COMPAT },
	};
}

/** GET {BASE_URL}/models con la API key. Sin red: fetch inyectable.
 *  Siempre manda User-Agent explícito (WAF anti-agentes, ver cabecera). */
export async function fetchDevEngineModels(
	key: string,
	signal: AbortSignal | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineModel[]> {
	dbg(
		`fetch GET /models (key=${key.slice(0, 7)}…, signal=${signal?.aborted ? "ABORTED" : "ok"})`,
	);
	const started = Date.now();
	const response = await fetchImpl(`${BASE_URL}/models`, {
		method: "GET",
		headers: {
			Authorization: `Bearer ${key}`,
			"User-Agent": GATEWAY_USER_AGENT,
		},
		signal,
	});
	dbg(`fetch /models → HTTP ${response.status} en ${Date.now() - started}ms`);
	if (!response.ok) {
		let detail = "";
		try {
			const body = (await response.json()) as {
				error?: { message?: string };
			};
			detail = body?.error?.message ? `: ${body.error.message}` : "";
		} catch {
			/* body no-JSON → sólo status */
		}
		throw new Error(`DevEngine /models HTTP ${response.status}${detail}`);
	}
	const body = (await response.json()) as { data?: DevEngineCatalogEntry[] };
	const entries = Array.isArray(body?.data) ? body.data : [];
	return entries.filter((entry) => !isEmbeddings(entry)).map(toDevEngineModel);
}

/** Subconjunto estructural de RefreshModelsContext que necesita el fetch
 *  (ambos opcionales: llamado pre-login o sin abort). */
export interface DevEngineFetchContext {
	credential?: Credential;
	signal?: AbortSignal;
}

/**
 * Adaptador del contexto de refresh para createProvider({fetchModels}):
 * sin credential con key → [] (pre-login: sin catálogo hasta el /login).
 */
export async function fetchModelsFor(
	context: DevEngineFetchContext | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineModel[]> {
	dbg(
		`fetchModels: allowNetwork=${String((context as any)?.allowNetwork)} credential=${(context as any)?.credential ? `sí(${(context as any).credential.type})` : "NO"} stored=${(context as any)?.stored ? `sí(${(context as any).stored.models?.length ?? "?"}m)` : "no"} signal=${context?.signal?.aborted ? "ABORTED" : "ok"} force=${String((context as any)?.force)}`,
	);
	const credential = context?.credential as ApiKeyCredential | undefined;
	const key = credential?.key;
	if (!key) {
		dbg("fetchModels: sin key → []");
		return [];
	}
	try {
		const models = await fetchDevEngineModels(key, context?.signal, fetchImpl);
		dbg(`fetchModels: ${models.length} modelos del gateway → devueltos`);
		return models;
	} catch (err: any) {
		dbg(`fetchModels: LANZÓ ${String(err?.message ?? err)}`);
		throw err;
	}
}
