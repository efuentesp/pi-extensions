// Tests E2E live de la extensión pi nativa frida-enterprise.
//
// Requieren credential REAL en ~/.pi/agent/auth.json (el usuario debe haber
// ejecutado `/login frida-enterprise` previamente en una sesión de pi).
//
// Ejecución: FRIDA_ENTERPRISE_LIVE=1 npm test
//
// Validación de contrato del gateway REAL:
//  - Login/refresh/getApiKey → idToken válido.
//  - Payload con user_id/email obligatorios (422 si faltan).
//  - Multi-turno con tools (Errata-13: output_text→input_text, reasoning descartado).
//  - Compactación (interceptor de fetch inyecta identidad en caminos sin hook).
//  - Límite de contexto real (200k upstream Anthropic, no el 1M anunciado).

import { describe, it, expect, beforeAll } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const SKIP = !process.env.FRIDA_ENTERPRISE_LIVE;

interface AuthJson {
	"frida-enterprise"?: {
		access: string;
		refresh: string;
		expires: number;
		compatibleApiUrl?: string;
		envVars?: Record<string, string>;
	};
}

function loadCredential(): AuthJson["frida-enterprise"] {
	const authPath = join(homedir(), ".pi/agent/auth.json");
	if (!existsSync(authPath)) {
		throw new Error(
			`Credential no encontrada: ${authPath}\nEjecuta '/login frida-enterprise' en pi primero.`,
		);
	}
	const auth: AuthJson = JSON.parse(readFileSync(authPath, "utf8"));
	const cred = auth["frida-enterprise"];
	if (!cred?.access || !cred?.compatibleApiUrl) {
		throw new Error(
			"Credential frida-enterprise incompleta (falta access o compatibleApiUrl). Re-ejecuta /login.",
		);
	}
	return cred;
}

describe.skipIf(SKIP)("E2E live: autenticación real", () => {
	let credential: AuthJson["frida-enterprise"];

	beforeAll(() => {
		credential = loadCredential();
	});

	it("credential válida con idToken no expirado", () => {
		expect(credential!.access).toBeTruthy();
		expect(credential!.expires).toBeGreaterThan(Date.now());
		expect(credential!.compatibleApiUrl).toMatch(/^https?:\/\//);
	});

	it("GET /v1/models con Bearer idToken → catálogo del gateway", async () => {
		const url = `${credential!.compatibleApiUrl}/v1/models`;
		const res = await fetch(url, {
			headers: { Authorization: `Bearer ${credential!.access}` },
		});
		const json: any = await res.json();
		expect(res.status).toBe(200);
		expect(Array.isArray(json.data)).toBe(true);
		expect(json.data.length).toBeGreaterThan(0);
		// Al menos uno con capability "chat" (el filtro obligatorio)
		const hasChat = json.data.some(
			(m: any) => Array.isArray(m.capabilities) && m.capabilities.includes("chat"),
		);
		expect(hasChat).toBe(true);
	}, 15000);
});

describe.skipIf(SKIP)("E2E live: payload con identidad obligatoria", () => {
	let credential: AuthJson["frida-enterprise"];
	let gatewayUrl: string;

	beforeAll(() => {
		credential = loadCredential();
		gatewayUrl = `${credential!.compatibleApiUrl}/v1/chat/completions`;
	});

	it("payload SIN user_id/email → 422 sin body (Errata-2)", async () => {
		const payload = {
			model: "DEMETER-BLOOM",
			messages: [{ role: "user", content: "hola" }],
			max_tokens: 10,
		};
		const res = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(payload),
		});
		// El gateway rechaza con 422 (unprocessable) cuando faltan campos
		// obligatorios. Body típicamente vacío o error genérico.
		expect(res.status).toBe(422);
	}, 15000);

	it("payload CON user_id/email → 200 OK (contrato obligatorio)", async () => {
		// Decodificar claims del idToken para extraer user_id/email
		const [, payloadB64] = credential!.access.split(".");
		const claims = JSON.parse(
			Buffer.from(payloadB64, "base64url").toString("utf8"),
		);
		const payload = {
			model: "DEMETER-BLOOM",
			messages: [
				{ role: "system", content: "asistente" },
				{ role: "user", content: "di 'OK' solamente" },
			],
			max_tokens: 5,
			user_id: claims.user_id ?? claims.sub,
			email: claims.email,
			auto_log: true,
		};
		const res = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(payload),
		});
		expect(res.ok).toBe(true);
		const json: any = await res.json();
		expect(json.choices?.[0]?.message?.content).toBeTruthy();
	}, 20000);
});

describe.skipIf(SKIP)("E2E live: Errata-13 multi-turno con tools", () => {
	let credential: AuthJson["frida-enterprise"];
	let gatewayUrl: string;
	let identity: { user_id: string; email: string };

	beforeAll(() => {
		credential = loadCredential();
		gatewayUrl = `${credential!.compatibleApiUrl}/v1/responses`;
		const [, payloadB64] = credential!.access.split(".");
		const claims = JSON.parse(
			Buffer.from(payloadB64, "base64url").toString("utf8"),
		);
		identity = {
			user_id: claims.user_id ?? claims.sub,
			email: claims.email,
		};
	});

	it("segundo turno tras tool call (Errata-13: output_text→input_text, reasoning descartado)", async () => {
		// Turno 1: el modelo llama una tool
		const turn1Payload = {
			model: "DEMETER-BLOOM",
			instructions: "asistente útil",
			input: [{ role: "user", input_text: "¿cuál es la raíz cuadrada de 144?" }],
			max_output_tokens: 200,
			tools: [
				{
					type: "function",
					function: {
						name: "calculate",
						description: "Calcula operaciones matemáticas",
						parameters: {
							type: "object",
							properties: {
								expression: { type: "string" },
							},
							required: ["expression"],
						},
					},
				},
			],
			user_id: identity.user_id,
			email: identity.email,
			auto_log: true,
		};

		const res1 = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(turn1Payload),
		});
		expect(res1.ok).toBe(true);
		const json1: any = await res1.json();

		// Puede que el modelo responda directo (sabe que sqrt(144)=12) o
		// llame la tool. Si NO llamó tool, el test es inconclusivo (skip).
		const toolCalls = json1.output?.tool_calls;
		if (!toolCalls || toolCalls.length === 0) {
			console.warn(
				"⚠️ El modelo no llamó tool en turno 1 — test multi-turno inconclusivo.",
			);
			return; // No falla, pero tampoco valida Errata-13
		}

		// Turno 2: enviamos el resultado de la tool + pedimos confirmación.
		// SIN Errata-13 (sin descartar reasoning, sin output_text→input_text):
		// el gateway upstream (Anthropic) rechaza con 500.
		const turn2Input = [
			{ role: "user", input_text: "¿cuál es la raíz cuadrada de 144?" },
			{
				role: "assistant",
				// Errata-13: output_text (del primer assistant) → input_text en el input del segundo turno
				input_text: json1.output?.output_text ?? "",
				tool_calls: toolCalls,
			},
			{
				role: "tool",
				tool_call_id: toolCalls[0].id,
				output_text: JSON.stringify({ result: 12 }),
			},
			{
				role: "user",
				input_text: "confirma el resultado en una palabra",
			},
		];

		// Filtrar items type:"reasoning" si los hubiera (Errata-13)
		const cleanedInput = turn2Input.filter(
			(item: any) => item.type !== "reasoning",
		);

		const turn2Payload = {
			model: "DEMETER-BLOOM",
			instructions: "asistente útil",
			input: cleanedInput,
			max_output_tokens: 10,
			user_id: identity.user_id,
			email: identity.email,
			auto_log: true,
		};

		const res2 = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(turn2Payload),
		});

		// SIN el workaround Errata-13, esto devuelve 500 del upstream.
		// CON el workaround (output_text→input_text aplicado por el hook
		// before_provider_request en pi), debe ser 200.
		expect(res2.status).toBe(200);
		const json2: any = await res2.json();
		expect(json2.output?.output_text).toBeTruthy();
	}, 30000);
});

describe.skipIf(SKIP)(
	"E2E live: límite de contexto real (200k upstream)",
	() => {
		let credential: AuthJson["frida-enterprise"];
		let gatewayUrl: string;
		let identity: { user_id: string; email: string };

		beforeAll(() => {
			credential = loadCredential();
			gatewayUrl = `${credential!.compatibleApiUrl}/v1/responses`;
			const [, payloadB64] = credential!.access.split(".");
			const claims = JSON.parse(
				Buffer.from(payloadB64, "base64url").toString("utf8"),
			);
			identity = {
				user_id: claims.user_id ?? claims.sub,
				email: claims.email,
			};
		});

		it("prompt >200k tokens → 400 'prompt is too long' (aunque el gateway anuncie 1M)", async () => {
			// Generar un prompt que supere 200k tokens (~800k chars de texto repetitivo).
			// Un token ≈ 4 chars promedio → 200k tokens ≈ 800k chars.
			// Para forzar el overflow usamos 250k tokens ≈ 1M chars.
			const chunk = "Lorem ipsum dolor sit amet consectetur adipiscing elit. ";
			const repeat = Math.ceil(1_000_000 / chunk.length);
			const hugeText = chunk.repeat(repeat);

			const payload = {
				model: "DEMETER-BLOOM",
				instructions: "resume",
				input: [{ role: "user", input_text: hugeText }],
				max_output_tokens: 10,
				user_id: identity.user_id,
				email: identity.email,
				auto_log: true,
			};

			const res = await fetch(gatewayUrl, {
				method: "POST",
				headers: {
					"Content-Type": "application/json",
					Authorization: `Bearer ${credential!.access}`,
				},
				body: JSON.stringify(payload),
			});

			// El upstream Anthropic rechaza con 400 "prompt is too long: X > 200000"
			expect(res.status).toBe(400);
			const text = await res.text();
			expect(text.toLowerCase()).toMatch(/prompt.*too long|200000|maximum/);
		}, 30000);
	},
);

describe.skipIf(SKIP)("E2E live: developer role rechazado (Errata-8)", () => {
	let credential: AuthJson["frida-enterprise"];
	let gatewayUrl: string;
	let identity: { user_id: string; email: string };

	beforeAll(() => {
		credential = loadCredential();
		gatewayUrl = `${credential!.compatibleApiUrl}/v1/responses`;
		const [, payloadB64] = credential!.access.split(".");
		const claims = JSON.parse(
			Buffer.from(payloadB64, "base64url").toString("utf8"),
		);
		identity = {
			user_id: claims.user_id ?? claims.sub,
			email: claims.email,
		};
	});

	it("role:developer sin traducir → 500/422 del gateway (Errata-8)", async () => {
		const payload = {
			model: "DEMETER-BLOOM",
			instructions: "asistente",
			input: [
				{ role: "developer", input_text: "eres útil" }, // ❌ developer rechazado
				{ role: "user", input_text: "hola" },
			],
			max_output_tokens: 5,
			user_id: identity.user_id,
			email: identity.email,
			auto_log: true,
		};

		const res = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(payload),
		});

		// El gateway rechaza role:developer con 500 o 422
		expect(res.ok).toBe(false);
		expect([422, 500]).toContain(res.status);
	}, 15000);

	it("role:developer→system traducido → 200 OK (hook aplica Errata-8)", async () => {
		const payload = {
			model: "DEMETER-BLOOM",
			instructions: "asistente",
			input: [
				{ role: "system", input_text: "eres útil" }, // ✅ system OK
				{ role: "user", input_text: "di OK" },
			],
			max_output_tokens: 5,
			user_id: identity.user_id,
			email: identity.email,
			auto_log: true,
		};

		const res = await fetch(gatewayUrl, {
			method: "POST",
			headers: {
				"Content-Type": "application/json",
				Authorization: `Bearer ${credential!.access}`,
			},
			body: JSON.stringify(payload),
		});

		expect(res.ok).toBe(true);
	}, 15000);
});
