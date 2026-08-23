// Catálogo de modelos Softtek DevEngine.
//
// GET {BASE_URL}/models (Bearer API key) → lista OpenAI-style. El gateway
// reporta ids con espacios ("GPT 5.4 mini") y mezcla chat con embeddings;
// aquí se normaliza a guiones (coincide con la config manual probada:
// "gpt-5.4-mini"), se filtra embeddings y se aplican metadatos medidos.
// Nota 2026-08-23: el gateway multiplexa aliases — todos los ids de chat
// rutan hoy a gpt-5.6-luna; si algún día honora el id por-request, este
// catálogo ya pasa el id normalizado (aceptado en vivo).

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

/** Defaults medidos en la config manual validada (2026-08-23). Si el gateway
 *  empieza a rechazar por "prompt too long", bajar contextWindow. */
const DEFAULT_CONTEXT_WINDOW = 300_000;
const DEFAULT_MAX_TOKENS = 128_000;

/** Nombres amables para los ids conocidos (el resto usa el id del catálogo). */
const FRIENDLY_NAMES: Readonly<Record<string, string>> = {
	"gpt-5.4-mini": "GPT 5.4 Mini",
	"gpt-5.6-luna": "GPT 5.6 Luna",
	"gpt-5.6-sol": "GPT 5.6 Sol",
	"gpt-5.6-terra": "GPT 5.6 Terra",
};

/** Flags de compatibilidad validados en la config manual (gpt-5.4-mini). */
const DEVENGINE_COMPAT = {
	supportsReasoningEffort: true,
	requiresThinkingAsText: true,
	requiresAssistantAfterToolResult: true,
} as const;

/** Entry cruda del GET /models ({id, object, created, owned_by}). */
export interface DevEngineCatalogEntry {
	id: string;
}

/** "GPT 5.4 mini" → "gpt-5.4-mini" (trim + minúsculas + espacios→guiones). */
export function normalizeModelId(rawId: string): string {
	return rawId.trim().toLowerCase().replace(/\s+/g, "-");
}

function isEmbeddings(entry: DevEngineCatalogEntry): boolean {
	return /embedding/i.test(entry.id);
}

/** Entry del catálogo → Model openai-completions completo para pi. */
export function toDevEngineModel(entry: DevEngineCatalogEntry): DevEngineModel {
	const id = normalizeModelId(entry.id);
	return {
		id,
		provider: DEVENGINE_PROVIDER,
		name: FRIENDLY_NAMES[id] ?? entry.id,
		api: "openai-completions",
		baseUrl: BASE_URL,
		reasoning: true,
		input: ["text", "image"],
		contextWindow: DEFAULT_CONTEXT_WINDOW,
		maxTokens: DEFAULT_MAX_TOKENS,
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		compat: { ...DEVENGINE_COMPAT },
	};
}

/** GET {BASE_URL}/models con la API key. Sin red: fetch inyectable. */
export async function fetchDevEngineModels(
	key: string,
	signal: AbortSignal | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineModel[]> {
	const response = await fetchImpl(`${BASE_URL}/models`, {
		method: "GET",
		headers: { Authorization: `Bearer ${key}` },
		signal,
	});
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
 * sin credential con key → [] (pre-login: el baseline estático alcanza y
 * createProvider se encarga del store restore/persist por su cuenta).
 */
export async function fetchModelsFor(
	context: DevEngineFetchContext | undefined,
	fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<DevEngineModel[]> {
	const credential = context?.credential as ApiKeyCredential | undefined;
	const key = credential?.key;
	if (!key) return [];
	return fetchDevEngineModels(key, context?.signal, fetchImpl);
}

/** Baseline offline/pre-login: los 4 modelos vigentes del portal. Nota
 *  2026-08-23: GET /models aún no lista sol/terra, pero el gateway los acepta
 *  por request (200 verificado); el catálogo dinámico los sumará cuando el
 *  endpoint los publique. */
export const FALLBACK_MODELS: readonly DevEngineModel[] = [
	toDevEngineModel({ id: "gpt-5.4-mini" }),
	toDevEngineModel({ id: "gpt-5.6-luna" }),
	toDevEngineModel({ id: "gpt-5.6-sol" }),
	toDevEngineModel({ id: "gpt-5.6-terra" }),
];
