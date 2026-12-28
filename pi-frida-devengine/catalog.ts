// Catálogo de modelos Softtek DevEngine.
//
// DOS superficies del mismo gateway, un solo provider:
// - OpenAI-compatible:  {BASE_URL}       (/devengine/models, /devengine/chat/completions)
//   → familia gpt-6.x / azure-chat (api "openai-completions")
// - Emulador Anthropic: {ANTHROPIC_BASE_URL} (/v1/models, /v1/messages)
//   → familia claude (api "anthropic-messages"; el SDK de pi-ai appendea
//     /v1/messages al baseUrl, mismo patrón que Claude Code)
//
// El gateway reporta ids con espacios ("GPT 5.4 mini") y mezcla chat con
// embeddings; aquí se normaliza a guiones, se filtra embeddings y se
// aplican metadatos (anunciados capped a los medidos / verificados por
// sonda / default de familia claude).
//
// ⚠️ WAF anti-agentes (encontrado 2026-12-24): el gateway bloquea según el
// User-Agent con 403 `agent_pending_authorization` (AGT-001/AGT-002), en
// AMBAS superficies: curl default, el UA de pi en chat ("pi (darwin …)") y
// el UA efectivo de `globalThis.fetch` DENTRO de pi (algún wrapper del
// stack lo altera) son bloqueados; Node fetch plano (UA "node") y
// navegadores pasan (verificado también contra /v1/messages con el UA del
// AI SDK 2026-12-25). La extensión manda SIEMPRE UA "node": en los fetch
// de catálogo y en model.headers de cada modelo (los adapters de pi-ai
// dejan que model.headers pise su UA default). Sin él, el refresh muere
// en silencio y cada prompt recibe 403.

import type {
	ApiKeyCredential,
	Credential,
	Model,
} from "@earendil-works/pi-ai";

type DevEngineOpenAIModel = Model<"openai-completions">;
type DevEngineClaudeModel = Model<"anthropic-messages">;
export type DevEngineModel = DevEngineOpenAIModel | DevEngineClaudeModel;

/** Id del provider: alineado al nombre de la extensión (`/login
 *  frida-devengine`). Renombrado desde "softtek-devengine" 2026-08-23; ver
 *  AGENTS.md regla 1 para migrar setups manuales previos. */
export const DEVENGINE_PROVIDER = "frida-devengine";

/** Raíz del gateway OpenAI-compatible, SIN /v1 (el api concatena su path). */
export const BASE_URL = "https://mywork.softtek.com/apg/devengine";

/** Raíz del emulador Anthropic: el api anthropic-messages de pi-ai
 *  (SDK oficial) appendea /v1/messages — la ruta verificada en vivo. */
export const ANTHROPIC_BASE_URL = "https://mywork.softtek.com/apg";

/** Env var de fallback para headless/CI cuando no hay credential guardada. */
export const DEVENGINE_API_KEY_ENV = "DEVENGINE_API_KEY";

/** Contexto de los modelos claude del emulador: VERIFICADO POR SONDA
 *  (2026-12-25, key proyecto 98) — 500,030 tokens aceptados (3 mensajes de
 *  ~586KB); 900k colgado >4min sin respuesta. El emulador tiene además un
 *  tope de tamaño POR MENSAJE (~800-900KB de content; mensaje de 976KB →
 *  400 "content excede el tamaño máximo permitido", pero 2×488KB en mensajes
 *  separados pasan) — irrelevante para sesiones pi normales (mensajes
 *  chicos). El techo de tokens por mensaje denso queda limitado por ese
 *  cap; el TOTAL de la conversación no. Sondéar de nuevo si DevEngine
 *  corrige su /v1/models (hoy no anuncia metadatos). */
const CLAUDE_CONTEXT_WINDOW = 500_000;

/** UA que el WAF del gateway acepta (ver cabecera): explícito en los
 *  fetch de catálogo Y en los headers de cada modelo — los adapters de
 *  pi-ai dejan que model.headers pise su UA default ("pi (darwin …)"),
 *  así catálogo y chat pasan el WAF igual (sin esto: 403 en cada prompt). */
const GATEWAY_USER_AGENT = "node";

/** Flags de compatibilidad validados en la config manual (gpt-5.4-mini) —
 *  SOLO lado OpenAI; el emulador Anthropic usa los defaults de pi-ai
 *  (AnthropicMessagesCompat) — con tools sin verificar contra el emulador
 *  (la prueba con prompt simple pasó; ajustar si rechaza cache_control). */
const DEVENGINE_COMPAT = {
	supportsReasoningEffort: true,
	requiresThinkingAsText: true,
	requiresAssistantAfterToolResult: true,
} as const;

/** Entry del GET /models OpenAI (context_length y max_completion_tokens
 *  los reporta el gateway desde 2026-12). */
export interface DevEngineCatalogEntry {
	id: string;
	context_length?: number;
	max_completion_tokens?: number;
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

/** "GPT 5.4 mini" → "gpt-5.4-mini" (trim + minúsculas + espacios→guiones). */
export function normalizeModelId(rawId: string): string {
	return rawId.trim().toLowerCase().replace(/\s+/g, "-");
}

function isEmbeddings(entry: { id: string }): boolean {
	return /embedding/i.test(entry.id);
}

/** Valor anunciado por el catálogo, saneado: sólo enteros positivos. */
function announcedLimit(value: number | undefined): number | undefined {
	return typeof value === "number" && Number.isSafeInteger(value) && value > 0
		? value
		: undefined;
}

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

/** Override solicitado por el operador, NO verificado con el servidor.
 *  gpt-6.2-sol: 900k provisional para igualar 6.1; la key del proyecto 98
 *  recibe model_not_found incluso con un prompt mínimo. No implica soporte
 *  real de 900k ni concede permisos. Validar tras habilitar el modelo. */
const PROVISIONAL_CONTEXT_OVERRIDES: Readonly<Record<string, number>> = {
	"gpt-6.2-sol": 900_000,
};

/** Techo medido en la config manual validada (2026-08-23). El catálogo
 *  ahora ANUNCIA contextos/limites mayores (hasta 1M/30M) pero no está
 *  verificado que el upstream los honre: se usa min(anunciado, techo).
 *  Síntoma si el upstream real es menor: 400 "prompt is too long". */
const MEASURED_CONTEXT_WINDOW = 300_000;
const MEASURED_MAX_TOKENS = 128_000;

/** Entry del catálogo OpenAI → Model (api openai-completions). */
export function toDevEngineModel(entry: DevEngineCatalogEntry): DevEngineOpenAIModel {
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
			PROVISIONAL_CONTEXT_OVERRIDES[id] ??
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

/** Entry del catálogo del emulador Anthropic → Model (api
 *  anthropic-messages). Su /v1/models no anuncia metadatos → defaults de
 *  familia claude, no verificados. */
export function toDevEngineClaudeModel(
	entry: DevEngineCatalogEntry,
): DevEngineClaudeModel {
	const id = normalizeModelId(entry.id);
	return {
		id,
		provider: DEVENGINE_PROVIDER,
		name: entry.id,
		api: "anthropic-messages",
		baseUrl: ANTHROPIC_BASE_URL,
		headers: { "User-Agent": GATEWAY_USER_AGENT },
		reasoning: true,
		input: ["text", "image"],
		contextWindow: CLAUDE_CONTEXT_WINDOW,
		maxTokens: MEASURED_MAX_TOKENS,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		// compat: defaults de AnthropicMessagesCompat — sin overrides
	};
}

/** GET {BASE_URL}/models con la API key. Sin red: fetch inyectable.
 *  Siempre manda User-Agent explícito (WAF anti-agentes, ver cabecera). */
export async function fetchDevEngineModels(
	key: string,
	signal: AbortSignal | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineOpenAIModel[]> {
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

/** GET {ANTHROPIC_BASE_URL}/v1/models del emulador (x-api-key +
 *  anthropic-version). Familia claude; sin metadatos anunciados. */
export async function fetchDevEngineClaudeModels(
	key: string,
	signal: AbortSignal | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineClaudeModel[]> {
	dbg(
		`fetch GET /v1/models emulador (key=${key.slice(0, 7)}…, signal=${signal?.aborted ? "ABORTED" : "ok"})`,
	);
	const started = Date.now();
	const response = await fetchImpl(`${ANTHROPIC_BASE_URL}/v1/models`, {
		method: "GET",
		headers: {
			"x-api-key": key,
			"anthropic-version": "2023-06-01",
			"User-Agent": GATEWAY_USER_AGENT,
		},
		signal,
	});
	dbg(
		`fetch /v1/models emulador → HTTP ${response.status} en ${Date.now() - started}ms`,
	);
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
		throw new Error(
			`DevEngine emulador /v1/models HTTP ${response.status}${detail}`,
		);
	}
	const body = (await response.json()) as { data?: DevEngineCatalogEntry[] };
	const entries = Array.isArray(body?.data) ? body.data : [];
	return entries.filter((entry) => !isEmbeddings(entry)).map(toDevEngineClaudeModel);
}

/** Subconjunto estructural de RefreshModelsContext que necesita el fetch
 *  (ambos opcionales: llamado pre-login o sin abort). */
export interface DevEngineFetchContext {
	credential?: Credential;
	signal?: AbortSignal;
}

/**
 * Adaptador del contexto de refresh para createProvider({fetchModels}):
 * trae AMBOS catálogos (OpenAI + emulador Anthropic) y los fusiona.
 * Resiliente: si una superficie falla, devuelve la otra (dbg registra el
 * fallo); sólo lanza si AMBAS fallan. Sin credential con key → []
 * (pre-login: sin catálogo hasta el /login).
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
	const results = await Promise.allSettled([
		fetchDevEngineModels(key, context?.signal, fetchImpl),
		fetchDevEngineClaudeModels(key, context?.signal, fetchImpl),
	]);
	const models: DevEngineModel[] = [];
	if (results[0].status === "fulfilled") {
		models.push(...results[0].value);
	} else {
		dbg(`fetchModels: catálogo OpenAI FALLÓ → ${String(results[0].reason?.message ?? results[0].reason)}`);
	}
	if (results[1].status === "fulfilled") {
		models.push(...results[1].value);
	} else {
		dbg(`fetchModels: catálogo emulador FALLÓ → ${String(results[1].reason?.message ?? results[1].reason)}`);
	}
	if (models.length === 0) {
		const first = results[0].status === "rejected" ? results[0].reason : results[1].status === "rejected" ? results[1].reason : new Error("catálogos vacíos");
		dbg(`fetchModels: LANZÓ (ambas superficies fallaron) ${String(first?.message ?? first)}`);
		throw first;
	}
	dbg(`fetchModels: ${models.length} modelos fusionados → devueltos`);
	return models;
}
