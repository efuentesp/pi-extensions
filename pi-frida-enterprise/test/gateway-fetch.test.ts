// Tests del interceptor de fetch: cubre los caminos LLM que NO disparan
// before_provider_request (compactación/branch-summary de pi 0.84.2 arman
// sus propias options sin onPayload → payload crudo → 422 Errata-2).
// El SDK OpenAI construye su cliente POR REQUEST leyendo globalThis.fetch
// (verificado: client.js `options.fetch ?? Shims.getDefaultFetch()`), así
// que un wrapper instalado por la extensión ve esas requests.

import { afterEach, describe, expect, it } from "vitest";
import { installGatewayFetchInterceptor } from "../gateway-fetch";
import { createFridaEnterpriseRuntime } from "../runtime";

const ROOT = "https://gw.example.com";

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
const ID_TOKEN_2 = fakeJwt({ user_id: "u-2", email: "otro@softtek.com" });

function makeRuntime(opts?: {
	root?: string;
	token?: string;
	withRoot?: boolean;
}) {
	const rt = createFridaEnterpriseRuntime(["DEMETER-BLOOM", "model-router"]);
	rt.rememberToken(opts?.token ?? ID_TOKEN);
	if (opts?.withRoot !== false) rt.rememberGatewayRoot(opts?.root ?? ROOT);
	return rt;
}

const REAL_FETCH = globalThis.fetch;

function setup(runtime = makeRuntime()) {
	const calls: Array<{ url: string; body: any; init: any }> = [];
	const mockFetch = async (url: unknown, init?: any) => {
		const body = init?.body;
		calls.push({
			url: String(url),
			body: typeof body === "string" ? safeJson(body) : body,
			init,
		});
		return { ok: true, status: 200, text: async () => "{}" } as any;
	};
	(globalThis as any).fetch = mockFetch;
	installGatewayFetchInterceptor(runtime);
	return { calls };
}

function safeJson(s: string): any {
	try {
		return JSON.parse(s);
	} catch {
		return s;
	}
}

/** Payload estilo summarize (messages crudo, sin user_id — lo que llega al
 *  fetch cuando el camino no pasó por before_provider_request). */
const SUMMARIZE_BODY = {
	model: "DEMETER-BLOOM",
	instructions: "Resume la conversación",
	messages: [
		{ role: "developer", content: "sistema" },
		{ role: "user", content: "hola" },
	],
};

afterEach(() => {
	(globalThis as any).fetch = REAL_FETCH;
});

describe("gateway-fetch interceptor", () => {
	it("inyecta identidad + erratas en POST al gateway sin user_id (compactación)", async () => {
		const { calls } = setup();
		const init = {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
			headers: { Authorization: `Bearer ${ID_TOKEN}` },
			signal: new AbortController().signal,
		};
		await fetch(`${ROOT}/v1/responses`, init);
		expect(calls).toHaveLength(1);
		const body = calls[0].body;
		expect(body.user_id).toBe("u-1");
		expect(body.email).toBe("dev@softtek.com");
		expect(body.auto_log).toBe(true);
		// Errata-8: developer → system
		expect(body.messages[0].role).toBe("system");
		// El resto del init pasa intacto (signal, headers, method)
		expect(calls[0].init.signal).toBe(init.signal);
		expect(calls[0].init.headers.Authorization).toContain("Bearer");
		expect(calls[0].url).toBe(`${ROOT}/v1/responses`);
	});

	it("NO toca un body que ya tiene user_id (loop normal ya traducido)", async () => {
		const { calls } = setup();
		const already = { ...SUMMARIZE_BODY, user_id: "previo", email: "x@y" };
		const raw = JSON.stringify(already);
		await fetch(`${ROOT}/v1/responses`, { method: "POST", body: raw });
		expect(calls[0].body).toEqual(already);
	});

	it("NO toca URLs ajenas al gateway (regla dura: nunca mutar lo ajeno)", async () => {
		const { calls } = setup();
		await fetch("https://otro.example.com/v1/responses", {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		expect(calls[0].body).toEqual(SUMMARIZE_BODY);
	});

	it("NO toca URLs que MERAMENTE prefijan la raíz (root + '-admin/…')", async () => {
		const { calls } = setup();
		await fetch(`${ROOT}-admin/v1/responses`, {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		expect(calls[0].body).toEqual(SUMMARIZE_BODY);
	});

	it("NO toca modelos que no son frida-enterprise aunque la URL sea el gateway", async () => {
		const { calls } = setup();
		await fetch(`${ROOT}/v1/responses`, {
			method: "POST",
			body: JSON.stringify({ ...SUMMARIZE_BODY, model: "gpt-5" }),
		});
		expect(calls[0].body.model).toBe("gpt-5");
		expect(calls[0].body.user_id).toBeUndefined();
	});

	it("GET sin body (p.ej. /v1/models) pasa intacto", async () => {
		const { calls } = setup();
		await fetch(`${ROOT}/v1/models`, { headers: { Authorization: "Bearer x" } });
		expect(calls[0].body).toBeUndefined();
	});

	it("sin raíz conocida no toca nada (pre-login)", async () => {
		const { calls } = setup(makeRuntime({ withRoot: false }));
		await fetch(`${ROOT}/v1/responses`, {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		expect(calls[0].body).toEqual(SUMMARIZE_BODY);
	});

	it("sin identidad conocida no toca nada", async () => {
		const rt = createFridaEnterpriseRuntime(["DEMETER-BLOOM"]);
		rt.rememberGatewayRoot(ROOT);
		const { calls } = setup(rt);
		await fetch(`${ROOT}/v1/responses`, {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		expect(calls[0].body).toEqual(SUMMARIZE_BODY);
	});

	it("body no-JSON no explota y pasa intacto", async () => {
		const { calls } = setup();
		await fetch(`${ROOT}/v1/responses`, { method: "POST", body: "{no-json" });
		expect(calls[0].body).toBe("{no-json");
	});

	it("root con trailing slash normalizada sigue matcheando", async () => {
		const { calls } = setup(makeRuntime({ root: `${ROOT}/` }));
		await fetch(`${ROOT}/v1/responses`, {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		expect(calls[0].body.user_id).toBe("u-1");
	});

	it("doble install no envuelve dos veces y sobrevive al reload (runtime NUEVO)", async () => {
		const rt1 = makeRuntime();
		const { calls } = setup(rt1);
		const wrappedOnce = globalThis.fetch;
		// "reload con re-evaluación del módulo": el estado compartido en
		// globalThis es el que el wrapper consulta — sustituirlo ahí equivale a
		// lo que hace un install desde una instancia nueva del módulo.
		installGatewayFetchInterceptor(makeRuntime({ token: ID_TOKEN_2 }));
		expect(globalThis.fetch).toBe(wrappedOnce); // sin doble wrap
		const state = (globalThis as any).__fridaEnterpriseFetchInterceptorState as {
			runtime?: ReturnType<typeof makeRuntime>;
		};
		expect(state).toBeDefined();
		state.runtime = makeRuntime({ token: ID_TOKEN_2 });
		await fetch(`${ROOT}/v1/responses`, {
			method: "POST",
			body: JSON.stringify(SUMMARIZE_BODY),
		});
		// el wrapper viejo leyó el estado compartido → identidad NUEVA
		expect(calls[0].body.user_id).toBe("u-2");
	});
});
