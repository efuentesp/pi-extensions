// Tests de contrato del catálogo DevEngine: normalización de ids (el gateway
// puede reportar "GPT 5.4 mini" con espacios; pi usa "gpt-5.4-mini"),
// filtrado de embeddings, mapeo de metadatos anunciados (capped a los
// medidos), User-Agent explícito (WAF anti-agentes) y el fetch de /models.
// Sin red (fetch inyectado).

import { describe, expect, it } from "vitest";
import {
	ANTHROPIC_BASE_URL,
	BASE_URL,
	fetchDevEngineClaudeModels,
	fetchDevEngineModels,
	fetchModelsFor,
	normalizeModelId,
	toDevEngineClaudeModel,
	toDevEngineModel,
} from "../catalog";

// Catálogo vivo observado 2026-12-24: ids ya normalizados, metadatos
// anunciados (context_length / max_completion_tokens), embeddings a filtrar.
const REAL_CATALOG = {
	object: "list",
	data: [
		{
			id: "azure-chat-default",
			object: "model",
			created: 1,
			owned_by: "azure",
			context_length: 128000,
			max_completion_tokens: 30000000,
		},
		{ id: "azure-embeddings-default", object: "model", created: 2, owned_by: "azure" },
		{ id: "gpt-6.1-terra", object: "model", created: 3, owned_by: "azure", context_length: 1050000, max_completion_tokens: 1000000 },
		{ id: "gpt-6.2-sol", object: "model", created: 4, owned_by: "azure", context_length: 128000 },
	],
};

const fetchOk = (body: unknown) =>
	(async (_url: any, init: any) => ({
		ok: true,
		status: 200,
		json: async () => body,
		init,
	})) as any;

/** fetch que enruta por URL: catálogo OpenAI y emulador Anthropic. */
const fetchBoth = (openaiBody: unknown, emulatorBody: unknown) =>
	(async (url: any, init: any) => {
		const u = String(url);
		if (u.includes("/devengine/models"))
			return { ok: true, status: 200, json: async () => openaiBody, init };
		if (u.includes("/v1/models"))
			return { ok: true, status: 200, json: async () => emulatorBody, init };
		throw new Error(`URL inesperada: ${u}`);
	}) as any;

/** fetch que siempre falla con el status dado (401/403/500 del gateway). */
const fetchStatus = (status: number, body: unknown = {}) =>
	(async () => ({ ok: false, status, json: async () => body })) as any;

describe("normalizeModelId", () => {
	it("convierte espacios a guiones y minúsculas (catálogo → pi)", () => {
		expect(normalizeModelId("GPT 5.4 mini")).toBe("gpt-5.4-mini");
		expect(normalizeModelId("GPT 6.1 Terra")).toBe("gpt-6.1-terra");
	});

	it("deja ids ya normales intactos (con trim)", () => {
		expect(normalizeModelId("azure-chat-default")).toBe("azure-chat-default");
		expect(normalizeModelId("  gpt-6.2-sol ")).toBe("gpt-6.2-sol");
	});
});

describe("toDevEngineModel", () => {
	it("mapea entry del catálogo a Model openai-completions completo", () => {
		const m = toDevEngineModel({ id: "gpt-6.2-sol" });
		expect(m.id).toBe("gpt-6.2-sol");
		expect(m.provider).toBe("frida-devengine");
		expect(m.name).toBe("gpt-6.2-sol"); // nombre = id crudo del catálogo
		expect(m.api).toBe("openai-completions");
		// WAF anti-agentes: el UA explícito a nivel de modelo pisa el de pi
		// en cada completion (sin esto: 403 en cada prompt).
		expect(m.headers).toEqual({ "User-Agent": "node" });
		expect(m.reasoning).toBe(true);
		expect(m.input).toEqual(["text", "image"]);
		expect(m.contextWindow).toBe(900_000); // override provisional, no medido
		expect(m.maxTokens).toBe(128_000);
		expect(m.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
		expect(m.compat).toMatchObject({
			supportsReasoningEffort: true,
			requiresThinkingAsText: true,
			requiresAssistantAfterToolResult: true,
		});
	});

	it("usa el contexto VERIFICADO por sonda aunque el anuncio diga menos (gpt-6.1-sol: 128k anunciado, ~1M real)", () => {
		const m = toDevEngineModel({
			id: "gpt-6.1-sol",
			context_length: 128000,
		});
		expect(m.contextWindow).toBe(900_000);
	});

	it("aplica el override PROVISIONAL de gpt-6.2-sol sobre el anuncio de 128k", () => {
		expect(toDevEngineModel({ id: "gpt-6.2-sol", context_length: 128000 }).contextWindow).toBe(900_000);
	});

	it("usa el contexto anunciado cuando es MENOR que el techo medido", () => {
		const m = toDevEngineModel({
			id: "azure-chat-default",
			context_length: 128000,
		});
		expect(m.contextWindow).toBe(128000);
	});

	it("CAPS el contexto anunciado mayor que el techo medido (1M no verificado)", () => {
		const m = toDevEngineModel({
			id: "gpt-6.1-terra",
			context_length: 1050000,
			max_completion_tokens: 1000000,
		});
		expect(m.contextWindow).toBe(300_000);
		expect(m.maxTokens).toBe(128_000);
	});

	it("anuncios absurdos (30M) también capped; anuncios inválidos ignorados", () => {
		expect(
			toDevEngineModel({ id: "x", max_completion_tokens: 30000000 }).maxTokens,
		).toBe(128_000);
		expect(
			toDevEngineModel({ id: "x", context_length: 0 }).contextWindow,
		).toBe(300_000);
		expect(
			toDevEngineModel({ id: "x", context_length: -5 }).contextWindow,
		).toBe(300_000);
	});
});

describe("toDevEngineClaudeModel (emulador Anthropic)", () => {
	it("mapea entry del emulador a Model anthropic-messages con UA explícito", () => {
		const m = toDevEngineClaudeModel({ id: "claude-sonnet-5-5" });
		expect(m.id).toBe("claude-sonnet-5-5");
		expect(m.provider).toBe("frida-devengine");
		expect(m.api).toBe("anthropic-messages");
		expect(m.baseUrl).toBe(ANTHROPIC_BASE_URL);
		expect(m.headers).toEqual({ "User-Agent": "node" });
		expect(m.reasoning).toBe(true);
		expect(m.input).toEqual(["text", "image"]);
		expect(m.contextWindow).toBe(500_000); // verificado por sonda 2026-12-25
		expect(m.maxTokens).toBe(128_000);
	});
});

describe("fetchDevEngineModels", () => {
	it("GET {BASE_URL}/models con Bearer, UA explícito y signal; filtra embeddings", async () => {
		let seenUrl = "";
		let seenInit: any;
		const ac = new AbortController();
		const models = await fetchDevEngineModels("mwr-sk-test", ac.signal, (async (
			url: any,
			init: any,
		) => {
			seenUrl = String(url);
			seenInit = init;
			return { ok: true, status: 200, json: async () => REAL_CATALOG };
		}) as any);
		expect(seenUrl).toBe(`${BASE_URL}/models`);
		expect(seenInit?.signal).toBe(ac.signal);
		expect(seenInit?.headers?.Authorization).toBe("Bearer mwr-sk-test");
		// WAF anti-agentes: SIN UA explícito el gateway responde 403 dentro
		// de pi (el stack altera el UA efectivo de globalThis.fetch).
		expect(seenInit?.headers?.["User-Agent"]).toBe("node");
		expect(models.map((m) => m.id)).toEqual([
			"azure-chat-default",
			"gpt-6.1-terra",
			"gpt-6.2-sol",
		]);
		for (const m of models) expect(m.provider).toBe("frida-devengine");
		// metadatos anunciados respetados (capped)
		expect(models[0]?.contextWindow).toBe(128000);
		expect(models[1]?.contextWindow).toBe(300000);
	});

	it("HTTP 401 → error con status (refresh lo superficie; el hook guía al /login)", async () => {
		await expect(
			fetchDevEngineModels(
				"mwr-sk-test",
				undefined,
				fetchStatus(401, {
					error: { message: "Token de API inválido o revocado" },
				}),
			),
		).rejects.toThrow(/401/);
	});

	it("HTTP 403 del WAF → error con status (no es key inválida)", async () => {
		await expect(
			fetchDevEngineModels(
				"mwr-sk-test",
				undefined,
				fetchStatus(403, {
					error: {
						message: "Solicitud rechazada. Referencia: AGT-002.",
						code: "agent_pending_authorization",
					},
				}),
			),
		).rejects.toThrow(/403/);
	});

	it("HTTP 500 → error con status", async () => {
		await expect(
			fetchDevEngineModels("k", undefined, fetchStatus(500)),
		).rejects.toThrow(/500/);
	});
});

describe("fetchModelsFor (adaptador de RefreshModelsContext)", () => {
	it("sin credential → [] (pre-login: sin catálogo hasta el /login)", async () => {
		expect(await fetchModelsFor({ credential: undefined })).toEqual([]);
	});

	it("credential api_key con key → usa su key", async () => {
		const models = await fetchModelsFor(
			{ credential: { type: "api_key", key: "mwr-sk-x" } },
			fetchOk(REAL_CATALOG) as any,
		);
		expect(models.map((m) => m.id)).toContain("gpt-6.1-terra");
	});

	it("fusiona AMBAS superficies: OpenAI (gpt) + emulador Anthropic (claude)", async () => {
		const models = await fetchModelsFor(
			{ credential: { type: "api_key", key: "mwr-sk-x" } },
			fetchBoth(REAL_CATALOG, {
				object: "list",
				data: [
					{ id: "claude-sonnet-5-5", object: "model", owned_by: "azure" },
				],
			}) as any,
		);
		const byId = Object.fromEntries(models.map((m) => [m.id, m]));
		expect(byId["gpt-6.1-terra"]?.api).toBe("openai-completions");
		expect(byId["claude-sonnet-5-5"]?.api).toBe("anthropic-messages");
	});

	it("resiliente: si el emulador falla, devuelve el catálogo OpenAI igual", async () => {
		const models = await fetchModelsFor(
			{ credential: { type: "api_key", key: "mwr-sk-x" } },
			(async (url: any) => {
				const u = String(url);
				if (u.includes("/devengine/models"))
					return { ok: true, status: 200, json: async () => REAL_CATALOG };
				return { ok: false, status: 403, json: async () => ({}) };
			}) as any,
		);
		expect(models.map((m) => m.id)).toContain("gpt-6.1-terra");
		expect(models.some((m) => m.api === "anthropic-messages")).toBe(false);
	});

	it("credential sin key → []", async () => {
		expect(await fetchModelsFor({ credential: { type: "api_key" } })).toEqual([]);
	});
});
