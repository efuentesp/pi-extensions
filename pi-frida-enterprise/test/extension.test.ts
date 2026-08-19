// Tests de integración de la extensión completa (index.ts): registro del
// provider, refreshModels (online/offline/fallback/pre-login) y los hooks
// instalados, contra un `pi` fake y fetch stubeado. Sin red.

import { afterEach, describe, expect, it, vi } from "vitest";
import fridaEnterpriseExtension from "../index";
import { FRIDA_ENTERPRISE_PROVIDER } from "../oauth";
import { VERIFIED_MODEL_IDS } from "../catalog";

function fakeJwt(claims: Record<string, unknown>): string {
	const b64 = (o: unknown) =>
		Buffer.from(JSON.stringify(o))
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
	return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
}

const ID_TOKEN = fakeJwt({ user_id: "u-1", email: "dev@softtek.com" });

function makeFakePi() {
	const handlers = new Map<string, Array<(event: any, ctx: any) => any>>();
	const pi: any = {
		on: vi.fn((event: string, handler: (event: any, ctx: any) => any) => {
			const list = handlers.get(event) ?? [];
			list.push(handler);
			handlers.set(event, list);
		}),
		registerProvider: vi.fn(),
	};
	return {
		pi,
		handlers,
		registered: () => (pi.registerProvider as any).mock.calls[0],
	};
}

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

const GATEWAY_CATALOG = {
	data: [
		{
			id: "DEMETER-BLOOM",
			capabilities: ["chat", "responses"],
			context_window_tokens: 1_000_000,
		},
		{
			id: "TITAN-CROWN",
			capabilities: ["chat", "responses"],
			context_window_tokens: 400_000,
		},
		{
			id: "MIDAS-GOLD",
			capabilities: ["chat", "responses"],
			context_window_tokens: 128_000,
		},
		{ id: "model-router", capabilities: ["chat", "responses"] },
	],
};

describe("index: registro del provider", () => {
	it("registra frida-enterprise con oauth, authHeader y models vacíos", () => {
		const { pi, registered } = makeFakePi();
		fridaEnterpriseExtension(pi);
		const [name, config] = registered();
		expect(name).toBe(FRIDA_ENTERPRISE_PROVIDER);
		expect(config.name).toBe("Frida Enterprise");
		expect(config.authHeader).toBe(true);
		expect(config.models).toEqual([]);
		expect(typeof config.oauth.login).toBe("function");
		expect(typeof config.oauth.refreshToken).toBe("function");
		expect(typeof config.oauth.getApiKey).toBe("function");
		expect(typeof config.refreshModels).toBe("function");
	});
});

describe("index: refreshModels", () => {
	it("online con credential: catálogo del gateway, publish persist y seed del runtime", async () => {
		const { pi, registered, handlers } = makeFakePi();
		fridaEnterpriseExtension(pi);
		const [, config] = registered();
		let calledUrl = "";
		vi.stubGlobal("fetch", async (url: string | URL | Request, init?: any) => {
			calledUrl = String(url);
			if (init?.signal?.aborted) throw new Error("aborted");
			return jsonResponse(GATEWAY_CATALOG);
		});
		const publish = vi.fn(async (_publication: unknown) => true);
		const models = await config.refreshModels({
			allowNetwork: true,
			credential: {
				type: "oauth",
				access: ID_TOKEN,
				refresh: "r",
				expires: Date.now() + 3600_000,
				compatibleApiUrl: "https://gw.example.com",
			},
			signal: new AbortController().signal,
			publish,
		});
		expect(calledUrl).toBe("https://gw.example.com/v1/models");
		expect(models.map((m: any) => m.id)).toEqual([
			"DEMETER-BLOOM",
			"TITAN-CROWN",
			"MIDAS-GOLD",
			"model-router",
		]);
		// baseUrl por modelo CON /v1 y provider para el store
		expect(models[0].baseUrl).toBe("https://gw.example.com/v1");
		expect(
			models.every((m: any) => m.provider === FRIDA_ENTERPRISE_PROVIDER),
		).toBe(true);
		// persistió el catálogo
		expect(publish).toHaveBeenCalledTimes(1);
		const firstCall = publish.mock.calls[0];
		expect(firstCall).toBeDefined();
		const entry = (firstCall![0] as any).persist;
		expect(entry.models).toHaveLength(4);
		expect(entry.checkedAt).toBeGreaterThan(0);
		// El gate del hook ya conoce los modelos del catálogo
		const payloadHook = handlers.get("before_provider_request")![0];
		expect(payloadHandlerKnows(payloadHook, "DEMETER-BLOOM")).toBe(true);
	});

	it("offline con store: restaura los modelos persistidos", async () => {
		const { pi, registered } = makeFakePi();
		fridaEnterpriseExtension(pi);
		const [, config] = registered();
		const publish = vi.fn();
		const models = await config.refreshModels({
			allowNetwork: false,
			credential: { type: "oauth", access: ID_TOKEN, refresh: "r", expires: 0 },
			stored: {
				models: [
					{
						provider: FRIDA_ENTERPRISE_PROVIDER,
						id: "DEMETER-BLOOM",
						name: "⭐ DEMETER-BLOOM",
						api: "openai-responses",
						reasoning: true,
						input: ["text", "image"],
						cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
						contextWindow: 1_000_000,
						maxTokens: 128_000,
					},
				],
				checkedAt: 123,
			},
			signal: new AbortController().signal,
			publish,
		});
		expect(models.map((m: any) => m.id)).toEqual(["DEMETER-BLOOM"]);
		expect(publish).not.toHaveBeenCalled();
	});

	it("offline sin store, con envVars: fallback de los 4 medidos", async () => {
		const { pi, registered } = makeFakePi();
		fridaEnterpriseExtension(pi);
		const [, config] = registered();
		const models = await config.refreshModels({
			allowNetwork: false,
			credential: {
				type: "oauth",
				access: ID_TOKEN,
				refresh: "r",
				expires: 0,
				envVars: { MODEL1: "x" },
			},
			signal: new AbortController().signal,
			publish: vi.fn(),
		});
		expect(models.map((m: any) => m.id)).toEqual([
			"DEMETER-BLOOM",
			"TITAN-CROWN",
			"MIDAS-GOLD",
			"model-router",
		]);
		// sin compatibleApiUrl no hay baseUrl que añadir
		expect(models[0].baseUrl).toBeUndefined();
	});

	it("pre-login (sin credential ni store): vacío, sin fallos", async () => {
		const { pi, registered } = makeFakePi();
		fridaEnterpriseExtension(pi);
		const [, config] = registered();
		const models = await config.refreshModels({
			allowNetwork: true,
			signal: new AbortController().signal,
			publish: vi.fn(),
		});
		expect(models).toEqual([]);
	});
});

// Helper: ¿el hook de payload aplicaría traducción a este modelo? (proxy del
// runtime.knowsModel tras el refresh)
function payloadHandlerKnows(
	handler: (event: any, ctx: any) => any,
	modelId: string,
): boolean {
	const result = handler(
		{ payload: { model: modelId, messages: [{ role: "user", content: "x" }] } },
		{ model: { provider: FRIDA_ENTERPRISE_PROVIDER } },
	);
	// conoce el modelo ⇒ devuelve payload traducido (inyecta user_id)
	return result?.user_id === "u-1";
}

describe("index: hooks instalados", () => {
	function setup(identityFirst = true) {
		const { pi, handlers } = makeFakePi();
		fridaEnterpriseExtension(pi);
		// Alimentar identidad: la credential de un refreshModels o
		// getApiKey alimentan el runtime; usamos before_provider_headers.
		const headersHandler = handlers.get("before_provider_headers")![0];
		if (identityFirst) {
			headersHandler(
				{ headers: { Authorization: `Bearer ${ID_TOKEN}` } },
				{ model: { provider: FRIDA_ENTERPRISE_PROVIDER } },
			);
		}
		return { handlers };
	}

	it("before_provider_request inyecta identidad en modelos frida VERIFIED", () => {
		const { handlers } = setup();
		const h = handlers.get("before_provider_request")![0];
		const out = h(
			{
				payload: {
					model: "SELENE-CIPHER",
					messages: [{ role: "developer", content: "sys" }],
				},
			},
			{ model: { provider: FRIDA_ENTERPRISE_PROVIDER } },
		);
		expect(out.user_id).toBe("u-1");
		expect(out.email).toBe("dev@softtek.com");
		expect(out.auto_log).toBe(true);
		expect((out.messages as any[])[0].role).toBe("system");
	});

	it("before_provider_request NO toca modelos de otros providers", () => {
		const { handlers } = setup();
		const h = handlers.get("before_provider_request")![0];
		const out = h(
			{ payload: { model: "gpt-5", messages: [] } },
			{ model: { provider: "openai" } },
		);
		expect(out).toBeUndefined();
	});

	it("before_provider_request sin identidad conocida: payload intacto", () => {
		const { handlers } = setup(false);
		const h = handlers.get("before_provider_request")![0];
		const payload = { model: "SELENE-CIPHER", messages: [] };
		const out = h({ payload }, {});
		expect(out).toBeUndefined();
	});

	it("after_provider_response 401 en frida → notify con /login", () => {
		const { handlers } = setup();
		const h = handlers.get("after_provider_response")![0];
		const notify = vi.fn();
		h(
			{ status: 401 },
			{ model: { provider: FRIDA_ENTERPRISE_PROVIDER }, ui: { notify } },
		);
		expect(notify).toHaveBeenCalledWith(
			expect.stringContaining("/login frida-enterprise"),
			"warning",
		);
		// 200 no notifica
		h(
			{ status: 200 },
			{ model: { provider: FRIDA_ENTERPRISE_PROVIDER }, ui: { notify } },
		);
		expect(notify).toHaveBeenCalledTimes(1);
		// otro provider no notifica
		h({ status: 401 }, { model: { provider: "openai" }, ui: { notify } });
		expect(notify).toHaveBeenCalledTimes(1);
	});
});
