// Tests de contrato del catálogo DevEngine: normalización de ids (el gateway
// reporta "GPT 5.4 mini" con espacios; pi usa "gpt-5.4-mini"), filtrado de
// embeddings, metadatos por defecto y el fetch de /models. Sin red (fetch
// inyectado).

import { describe, expect, it } from "vitest";
import {
	BASE_URL,
	FALLBACK_MODELS,
	fetchDevEngineModels,
	fetchModelsFor,
	normalizeModelId,
	toDevEngineModel,
} from "../catalog";

// Catálogo real observado en vivo (2026-08-23): 4 entries, ids con espacios,
// embeddings a filtrar. Todo chat rutea hoy a gpt-5.6-luna (aliases).
const REAL_CATALOG = {
	object: "list",
	data: [
		{ id: "azure-chat-default", object: "model", created: 1, owned_by: "azure" },
		{
			id: "azure-embeddings-default",
			object: "model",
			created: 2,
			owned_by: "azure",
		},
		{ id: "GPT 5.4 mini", object: "model", created: 3, owned_by: "azure" },
		{ id: "GPT 5.6 Luna", object: "model", created: 4, owned_by: "azure" },
	],
};

const fetchOk = (body: unknown) =>
	(async (_url: any, init: any) => ({
		ok: true,
		status: 200,
		json: async () => body,
		init,
	})) as any;

/** fetch que siempre falla con el status dado (401/500 del gateway). */
const fetchStatus = (status: number, body: unknown = {}) =>
	(async () => ({ ok: false, status, json: async () => body })) as any;

describe("normalizeModelId", () => {
	it("convierte espacios a guiones y minúsculas (catálogo → pi)", () => {
		expect(normalizeModelId("GPT 5.4 mini")).toBe("gpt-5.4-mini");
		expect(normalizeModelId("GPT 5.6 Luna")).toBe("gpt-5.6-luna");
	});

	it("deja ids ya normales intactos (con trim)", () => {
		expect(normalizeModelId("azure-chat-default")).toBe("azure-chat-default");
		expect(normalizeModelId("  gpt-5.4-mini ")).toBe("gpt-5.4-mini");
	});
});

describe("toDevEngineModel", () => {
	it("mapea entry del catálogo a Model openai-completions completo", () => {
		const m = toDevEngineModel({ id: "GPT 5.4 mini" });
		expect(m.id).toBe("gpt-5.4-mini");
		expect(m.provider).toBe("softtek-devengine");
		expect(m.name).toBe("GPT 5.4 Mini"); // id conocido → nombre amable
		expect(m.api).toBe("openai-completions");
		expect(m.reasoning).toBe(true);
		expect(m.input).toEqual(["text", "image"]);
		expect(m.contextWindow).toBe(300_000);
		expect(m.maxTokens).toBe(128_000);
		expect(m.cost).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 });
		expect(m.compat).toMatchObject({
			supportsReasoningEffort: true,
			requiresThinkingAsText: true,
			requiresAssistantAfterToolResult: true,
		});
	});

	it("aplica metadatos medidos a ids conocidos", () => {
		const m = toDevEngineModel({ id: "gpt-5.4-mini" });
		expect(m.name).toBe("GPT 5.4 Mini"); // nombre amable, no el id crudo
	});

	it("los ids desconocidos usan defaults (300k/128k)", () => {
		const m = toDevEngineModel({ id: "Azure Chat Default" });
		expect(m.id).toBe("azure-chat-default");
		expect(m.contextWindow).toBe(300_000);
		expect(m.maxTokens).toBe(128_000);
	});
});

describe("fetchDevEngineModels", () => {
	it("GET {BASE_URL}/models con Bearer y signal; filtra embeddings y normaliza", async () => {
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
		expect(models.map((m) => m.id)).toEqual([
			"azure-chat-default",
			"gpt-5.4-mini",
			"gpt-5.6-luna",
		]);
		for (const m of models) expect(m.provider).toBe("softtek-devengine");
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

	it("HTTP 500 → error con status", async () => {
		await expect(
			fetchDevEngineModels("k", undefined, fetchStatus(500)),
		).rejects.toThrow(/500/);
	});
});

describe("fetchModelsFor (adaptador de RefreshModelsContext)", () => {
	it("sin credential → [] (pre-login: el baseline estático alcanza)", async () => {
		expect(await fetchModelsFor({ credential: undefined })).toEqual([]);
	});

	it("credential api_key con key → usa su key", async () => {
		const models = await fetchModelsFor(
			{ credential: { type: "api_key", key: "mwr-sk-x" } },
			fetchOk(REAL_CATALOG) as any,
		);
		expect(models.map((m) => m.id)).toContain("gpt-5.6-luna");
	});

	it("credential sin key → []", async () => {
		expect(await fetchModelsFor({ credential: { type: "api_key" } })).toEqual([]);
	});
});

describe("FALLBACK_MODELS (baseline sin red/pre-login)", () => {
	it("incluye los 4 modelos vigentes del portal con metadatos medidos", () => {
		expect(FALLBACK_MODELS.map((m) => m.id).sort()).toEqual([
			"gpt-5.4-mini",
			"gpt-5.6-luna",
			"gpt-5.6-sol",
			"gpt-5.6-terra",
		]);
		for (const m of FALLBACK_MODELS) {
			expect(m.provider).toBe("softtek-devengine");
			expect(m.contextWindow).toBe(300_000);
			expect(m.maxTokens).toBe(128_000);
		}
	});
});
