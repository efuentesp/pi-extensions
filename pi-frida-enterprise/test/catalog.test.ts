// Tests del catálogo: fetch → filtro VERIFIED ∩ SELECTED → orden del
// selector → baseUrl por modelo con /v1 (Errata-4) → fallback offline.

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	buildFallbackCatalog,
	fetchFridaEnterpriseModels,
	SELECTED_MODEL_IDS,
	VERIFIED_MODEL_IDS,
} from "../catalog";

afterEach(() => {
	vi.unstubAllGlobals();
});

const jsonResponse = (body: unknown) =>
	({
		ok: true,
		status: 200,
		text: async () => JSON.stringify(body),
		json: async () => body,
	}) as any;

const RAW_MODELS = [
	// ⭐ grande (debe abrir el bloque grande)
	{
		id: "DEMETER-BLOOM",
		capabilities: ["chat", "responses"],
		context_window_tokens: 1_000_000,
	},
	// ⭐ mediano
	{
		id: "TITAN-CROWN",
		capabilities: ["chat", "responses"],
		context_window_tokens: 400_000,
	},
	// ⭐ compacto
	{
		id: "MIDAS-GOLD",
		capabilities: ["chat", "responses"],
		context_window_tokens: 128_000,
	},
	// meta: SIEMPRE al final
	{ id: "model-router", capabilities: ["chat", "responses"] },
	// verificado pero fuera del selector (sólo siembra knowsModel vía VERIFIED)
	{ id: "SELENE-CIPHER", capabilities: ["chat"] },
	// NO verificado: fuera aunque el gateway lo liste
	{ id: "VULCAN-FORGE", capabilities: ["chat", "responses"] },
	// sin capability chat: fuera (embeddings)
	{ id: "EMB-1", capabilities: ["embeddings"] },
];

describe("fetchFridaEnterpriseModels", () => {
	it("filtra a SELECTED (∩ VERIFIED), ordena por clase/⭐ y pone model-router al final", async () => {
		let calledUrl = "";
		let authHeader = "";
		vi.stubGlobal("fetch", async (url: string | URL | Request, init?: any) => {
			calledUrl = String(url);
			authHeader = init?.headers?.Authorization ?? "";
			return jsonResponse({ data: RAW_MODELS });
		});
		const models = await fetchFridaEnterpriseModels(
			"https://gw.example.com",
			"id-token",
			new AbortController().signal,
		);
		// GET {raíz}/v1/models con Bearer idToken
		expect(calledUrl).toBe("https://gw.example.com/v1/models");
		expect(authHeader).toBe("Bearer id-token");
		// Sólo los 4 SELECTED
		expect(models.map((m) => m.id)).toEqual([
			"DEMETER-BLOOM",
			"TITAN-CROWN",
			"MIDAS-GOLD",
			"model-router",
		]);
		// Orden por clase: mediano (clamp 200k) → compacto → meta.
		// ⭐ DEMETER abre por id asc dentro de su clase.
		expect(models[0].name).toContain("⭐");
		expect(models[0].name).toContain("mediano");
		expect(models[1].name).toContain("mediano");
		expect(models[2].name).toContain("compacto");
		expect(models[3].id).toBe("model-router");
		// Clamp del contexto anunciado a 200k EFECTIVOS (el upstream rechaza
		// >200000 aunque el gateway anuncie 1M/400k — incidente 2026-08-19).
		expect(models[0].contextWindow).toBe(200_000);
		expect(models[1].contextWindow).toBe(200_000);
		expect(models[2].contextWindow).toBe(128_000);
		expect(models[3].contextWindow).toBe(200_000); // default sin anuncio
		// baseUrl por modelo = raíz + /v1 (Errata-4)
		for (const m of models) {
			expect(m.baseUrl).toBe("https://gw.example.com/v1");
		}
		// La raíz con slash final no duplica /v1
		const models2 = await fetchFridaEnterpriseModels(
			"https://gw.example.com/",
			"t",
			new AbortController().signal,
		);
		expect(models2[0].baseUrl).toBe("https://gw.example.com/v1");
	});

	it("HTTP de error del gateway → excepción con status y detalle", async () => {
		vi.stubGlobal(
			"fetch",
			async () =>
				({
					ok: false,
					status: 401,
					text: async () => JSON.stringify({ error: { message: "expired" } }),
					json: async () => ({}),
				}) as any,
		);
		await expect(
			fetchFridaEnterpriseModels("https://g", "t", new AbortController().signal),
		).rejects.toThrow(/401/);
	});

	it("pasa el signal al fetch (abort visible)", async () => {
		const c = new AbortController();
		c.abort();
		vi.stubGlobal("fetch", async (_u: unknown, init?: any) => {
			if (init?.signal?.aborted)
				throw Object.assign(new Error("aborted"), { name: "AbortError" });
			return jsonResponse({ data: [] });
		});
		await expect(
			fetchFridaEnterpriseModels("https://g", "t", c.signal),
		).rejects.toThrow(/abort/i);
	});

	it("clampea contextos anunciados absurdos al tope efectivo", async () => {
		vi.stubGlobal("fetch", async () =>
			jsonResponse({
				data: [
					{
						id: "MIDAS-GOLD",
						capabilities: ["chat", "responses"],
						context_window_tokens: 10_000_000,
					},
				],
			}),
		);
		const models = await fetchFridaEnterpriseModels(
			"https://g",
			"t",
			new AbortController().signal,
		);
		expect(models[0].contextWindow).toBe(200_000);
	});
});

describe("listas blancas", () => {
	it("SELECTED ⊆ VERIFIED (los ⭐ del selector están todos verificados)", () => {
		for (const id of SELECTED_MODEL_IDS) {
			expect(VERIFIED_MODEL_IDS.has(id)).toBe(true);
		}
		expect(SELECTED_MODEL_IDS.size).toBe(4);
		expect(VERIFIED_MODEL_IDS.size).toBe(32);
	});
});

describe("buildFallbackCatalog", () => {
	it("con envVars: los 4 SELECTED con metadatos medidos (responses)", () => {
		const models = buildFallbackCatalog({
			COMPATIBLE_API_URL: "https://gw.example.com",
		});
		expect(models.map((m) => m.id)).toEqual([
			"DEMETER-BLOOM",
			"TITAN-CROWN",
			"MIDAS-GOLD",
			"model-router",
		]);
		for (const m of models) {
			expect(m.api).toBe("openai-responses");
			expect(m.baseUrl).toBeUndefined(); // el llamador lo añade si conoce la raíz
		}
		// Metadatos medidos con clamp efectivo 200k
		expect(models.map((m) => m.contextWindow)).toEqual([
			200_000, 200_000, 128_000, 200_000,
		]);
	});

	it("sin envVars (pre-login): vacío", () => {
		expect(buildFallbackCatalog({})).toEqual([]);
		expect(buildFallbackCatalog(undefined as any)).toEqual([]);
	});
});
