// Tests de contrato del adaptador Pi → Frida Enterprise.
//
// Cada caso codifica una errata validada EN VIVO contra el gateway real
// (ADRs 1001-1003 de frida-llops). Si algo aquí se rompe, el gateway
// responde 422/500 en producción.

import { describe, expect, it } from "vitest";
import {
	apiForCapabilities,
	buildFridaPayload,
	classifyGatewayError,
	identityFromToken,
	isSuggested,
	modelClass,
	payloadShapeTag,
	reasoningEffortTag,
	toProviderModel,
} from "../adapter";

// ─── JWT helper: payload b64url sin firma ────────────────────────────────────

function fakeJwt(claims: Record<string, unknown>): string {
	const b64 = (o: unknown) =>
		Buffer.from(JSON.stringify(o))
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
	return `${b64({ alg: "none", typ: "JWT" })}.${b64(claims)}.firma`;
}

// ─── identityFromToken ───────────────────────────────────────────────────────

describe("identityFromToken", () => {
	it("extrae user_id y email de un JWT frida", () => {
		const id = identityFromToken(
			fakeJwt({ user_id: "u-123", email: "dev@softtek.com" }),
		);
		expect(id).toEqual({ user_id: "u-123", email: "dev@softtek.com" });
	});

	it("usa sub como fallback de user_id", () => {
		const id = identityFromToken(fakeJwt({ sub: "sub-1", email: "a@b.c" }));
		expect(id).toEqual({ user_id: "sub-1", email: "a@b.c" });
	});

	it("sin claims conocidos → undefined", () => {
		expect(identityFromToken(fakeJwt({ name: "x" }))).toBeUndefined();
	});

	it("token no-JWT → undefined (no lanza)", () => {
		expect(identityFromToken("no-es-un-jwt")).toBeUndefined();
		expect(identityFromToken("")).toBeUndefined();
		expect(identityFromToken("a.b.c.d")).toBeUndefined();
	});
});

// ─── buildFridaPayload ───────────────────────────────────────────────────────

describe("buildFridaPayload", () => {
	const identity = { user_id: "u-1", email: "dev@softtek.com" };

	it("inyecta user_id, email y auto_log (Errata-2: 422 si faltan)", () => {
		const out = buildFridaPayload({ model: "M", messages: [] }, identity);
		expect(out.user_id).toBe("u-1");
		expect(out.email).toBe("dev@softtek.com");
		expect(out.auto_log).toBe(true);
	});

	it("identity parcial: sólo user_id", () => {
		const out = buildFridaPayload({}, { user_id: "u-1" });
		expect(out.user_id).toBe("u-1");
		expect("email" in out).toBe(false);
	});

	it("reasoning_effort → reasoning:{effort} cuando no hay reasoning (formato Frida)", () => {
		const out = buildFridaPayload({ reasoning_effort: "high" } as any, identity);
		expect(out.reasoning).toEqual({ effort: "high" });
		expect("reasoning_effort" in out).toBe(false);
	});

	it("respeta un `reasoning` ya presente (no lo pisa)", () => {
		const out = buildFridaPayload(
			{
				reasoning_effort: "low",
				reasoning: { effort: "high", summary: "auto" },
			} as any,
			identity,
		);
		expect(out.reasoning).toEqual({ effort: "high", summary: "auto" });
	});

	it("sin reasoning_effort no añade reasoning", () => {
		const out = buildFridaPayload({}, identity);
		expect("reasoning" in out).toBe(false);
	});

	it("developer → system en messages (Errata-8: gateway rechaza developer)", () => {
		const out = buildFridaPayload(
			{
				messages: [
					{ role: "developer", content: "sys" },
					{ role: "user", content: "hola" },
				],
			} as any,
			identity,
		);
		expect((out.messages as any[])[0].role).toBe("system");
		expect((out.messages as any[])[1].role).toBe("user");
	});

	it("developer → system en items de input (Errata-8, responses)", () => {
		const out = buildFridaPayload(
			{
				input: [
					{ role: "developer", content: "sys" },
					{ role: "user", content: [{ type: "input_text", text: "x" }] },
				],
			} as any,
			identity,
		);
		expect((out.input as any[])[0].role).toBe("system");
	});

	it("Errata-13: items reasoning DESCARTADOS de input (gateway 500 con ellos)", () => {
		const out = buildFridaPayload(
			{
				input: [
					{ role: "user", content: "q" },
					{ type: "reasoning", summary: [] },
					{ type: "function_call", name: "f", arguments: "{}" },
				],
			} as any,
			identity,
		);
		const types = (out.input as any[]).map((i: any) => i.type ?? i.role);
		expect(types).toEqual(["user", "function_call"]);
	});

	it("Errata-13: output_text → input_text en assistant previos", () => {
		const out = buildFridaPayload(
			{
				input: [
					{ role: "user", content: "q" },
					{
						role: "assistant",
						content: [{ type: "output_text", text: "respuesta" }],
					},
				],
			} as any,
			identity,
		);
		const assistant = (out.input as any[])[1];
		expect(assistant.content[0].type).toBe("input_text");
		expect(assistant.content[0].text).toBe("respuesta");
	});

	it("fc/fc_out de input pasan intactos", () => {
		const fc = {
			type: "function_call",
			name: "f",
			call_id: "c1",
			arguments: "{}",
		};
		const fco = { type: "function_call_output", call_id: "c1", output: "ok" };
		const out = buildFridaPayload({ input: [fc, fco] } as any, identity);
		expect((out.input as any[])[0]).toBe(fc);
		expect((out.input as any[])[1]).toBe(fco);
	});

	it("NUNCA muta el payload de entrada", () => {
		const original = {
			model: "M",
			messages: [{ role: "developer", content: "sys" }],
			input: [
				{ type: "reasoning" },
				{ role: "assistant", content: [{ type: "output_text", text: "x" }] },
			],
			tools: [{ type: "function", function: { name: "t" } }],
		};
		const snapshot = JSON.parse(JSON.stringify(original));
		buildFridaPayload(original as any, identity);
		expect(original).toEqual(snapshot);
	});

	it("tools pasan por REFERENCIA (sin copia)", () => {
		const tools = [{ type: "function", function: { name: "t" } }];
		const out = buildFridaPayload({ tools } as any, identity);
		expect(out.tools).toBe(tools);
	});

	it("payload no-objeto se devuelve tal cual", () => {
		expect(buildFridaPayload(null as any, identity)).toBeNull();
		expect(buildFridaPayload(undefined as any, identity)).toBeUndefined();
	});
});

// ─── observabilidad ──────────────────────────────────────────────────────────

describe("reasoningEffortTag / payloadShapeTag", () => {
	it("etiqueta el effort presente y ausente", () => {
		expect(reasoningEffortTag({ reasoning: { effort: "high" } } as any)).toBe(
			"reasoning=high",
		);
		expect(
			reasoningEffortTag({
				reasoning: { effort: "high", summary: "auto" },
			} as any),
		).toBe("reasoning=high(auto)");
		expect(reasoningEffortTag({} as any)).toBe("reasoning=ausente");
		expect(reasoningEffortTag(undefined)).toBe("reasoning=ausente");
	});

	it("resume la forma del payload sin contenido", () => {
		expect(
			payloadShapeTag({ messages: [{ role: "user" }, { role: "user" }] } as any),
		).toBe("shape=msgs[user×2]");
		expect(
			payloadShapeTag({
				input: [
					{ role: "system" },
					{ role: "user" },
					{ type: "reasoning" },
					{ type: "function_call" },
				],
			} as any),
		).toBe("shape=input[system,user,reasoning,fc]");
		expect(payloadShapeTag({} as any)).toBe("shape=—");
	});
});

// ─── apiForCapabilities / endpointForCapabilities ────────────────────────────

describe("apiForCapabilities", () => {
	it("responses tiene prioridad sobre chat (ADR-1003)", () => {
		expect(apiForCapabilities(["chat", "responses"])).toBe("openai-responses");
	});
	it("sólo chat → openai-completions", () => {
		expect(apiForCapabilities(["chat"])).toBe("openai-completions");
	});
	it("embeddings / vacías / no-array → undefined (fuera del catálogo)", () => {
		expect(apiForCapabilities(["embeddings"])).toBeUndefined();
		expect(apiForCapabilities([])).toBeUndefined();
		expect(apiForCapabilities(undefined)).toBeUndefined();
	});
});

// ─── toProviderModel ─────────────────────────────────────────────────────────

describe("toProviderModel", () => {
	const root = "https://gw.example.com";

	it("chat+responses → openai-responses, sin compat especial", () => {
		const m = toProviderModel(
			{ id: "X", capabilities: ["chat", "responses"] },
			root,
		)!;
		expect(m.api).toBe("openai-responses");
		expect(m.compat).toBeUndefined();
		expect(m.baseUrl).toBe(`${root}/v1`);
		expect(m.reasoning).toBe(true);
	});

	it("sólo chat → openai-completions + supportsReasoningEffort + off:none", () => {
		const m = toProviderModel({ id: "Y", capabilities: ["chat"] }, root)!;
		expect(m.api).toBe("openai-completions");
		expect((m.compat as any).supportsReasoningEffort).toBe(true);
		expect((m.thinkingLevelMap as any).off).toBe("none");
	});

	it("sin capability chat → undefined (embeddings/responses-only fuera)", () => {
		expect(
			toProviderModel({ id: "E", capabilities: ["embeddings"] }, root),
		).toBeUndefined();
		expect(
			toProviderModel({ id: "R", capabilities: ["responses"] }, root),
		).toBeUndefined();
		expect(toProviderModel({ id: "N" }, root)).toBeUndefined();
	});

	it("defaults de contexto y max tokens del gateway", () => {
		const m = toProviderModel({ id: "D", capabilities: ["chat"] }, root)!;
		expect(m.contextWindow).toBe(200_000);
		expect(m.maxTokens).toBe(128_000);
		const m2 = toProviderModel(
			{
				id: "D2",
				capabilities: ["chat"],
				context_window_tokens: 400_000,
				max_output_tokens: 8_192,
			},
			root,
		)!;
		expect(m2.contextWindow).toBe(200_000); // clamp: el anunciado (400k) NO es real
		expect(m2.maxTokens).toBe(8_192);
	});

	it("raíz con slash final no duplica /v1", () => {
		const m = toProviderModel({ id: "S", capabilities: ["chat"] }, `${root}/`)!;
		expect(m.baseUrl).toBe(`${root}/v1`);
	});

	it("clase de tamaño y ⭐ en el nombre para el selector", () => {
		expect(modelClass("model-router", 1_000_000)).toBe("meta");
		expect(modelClass("A", 1_000_000)).toBe("grande");
		expect(modelClass("B", 200_000)).toBe("mediano");
		expect(modelClass("C", 128_000)).toBe("compacto");
		expect(isSuggested("DEMETER-BLOOM")).toBe(true);
		expect(isSuggested("model-router")).toBe(false);
		const m = toProviderModel(
			{
				id: "DEMETER-BLOOM",
				capabilities: ["responses", "chat"],
				context_window_tokens: 1_000_000,
			},
			root,
		)!;
		expect(m.name).toContain("⭐");
		// Con el clamp a 200k efectivos, 1M anunciado → mediano (nunca
		// "grande": anunciarlo sin honrarlo fue lo que rompió el 2026-08-19).
		expect(m.name).toContain("mediano");
		expect(m.name).not.toContain("1M");
	});
});

// ─── classifyGatewayError ────────────────────────────────────────────────────

describe("classifyGatewayError", () => {
	it("401/403 → auth-expired con hint de /login", () => {
		expect(classifyGatewayError(401).kind).toBe("auth-expired");
		expect(classifyGatewayError(403).hint).toContain("/login");
	});
	it("422 con user_id/email → identity", () => {
		expect(classifyGatewayError(422, "Input should have user_id").kind).toBe(
			"identity",
		);
	});
	it("502 → model-unavailable", () => {
		expect(classifyGatewayError(502).kind).toBe("model-unavailable");
	});
	it("otros → unknown", () => {
		expect(classifyGatewayError(500, "boom").kind).toBe("unknown");
	});
});
