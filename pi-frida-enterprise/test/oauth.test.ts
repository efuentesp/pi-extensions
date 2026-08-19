// Tests del runtime compartido (identidad + whitelist de modelos) y del
// flujo OAuth contra fetch/URLs fake (sin red).

import { afterEach, describe, expect, it, vi } from "vitest";
import { createFridaEnterpriseRuntime } from "../runtime";
import {
	buildFridaEnterpriseOAuth,
	makePkcePair,
	makeState,
	parseCallbackInput,
} from "../oauth";

function fakeJwt(claims: Record<string, unknown>): string {
	const b64 = (o: unknown) =>
		Buffer.from(JSON.stringify(o))
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
	return `${b64({ alg: "none" })}.${b64(claims)}.sig`;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

// ─── runtime ─────────────────────────────────────────────────────────────────

describe("createFridaEnterpriseRuntime", () => {
	it("rememberToken con JWT frida válido captura la identidad", () => {
		const rt = createFridaEnterpriseRuntime();
		rt.rememberToken(fakeJwt({ user_id: "u-9", email: "x@y.z" }));
		expect(rt.getIdentity()).toEqual({ user_id: "u-9", email: "x@y.z" });
	});

	it("un token NO-JWT jamás borra la identidad previa", () => {
		const rt = createFridaEnterpriseRuntime();
		rt.rememberToken(fakeJwt({ user_id: "u-1" }));
		rt.rememberToken("sk-otro-provider-token");
		expect(rt.getIdentity()).toEqual({ user_id: "u-1" });
	});

	it("knowsModel arranca con la semilla y crece con el catálogo", () => {
		const rt = createFridaEnterpriseRuntime(["A", "B"]);
		expect(rt.knowsModel("A")).toBe(true);
		expect(rt.knowsModel("Z")).toBe(false);
		rt.rememberCatalogModels(["C"]);
		expect(rt.knowsModel("C")).toBe(true);
	});
});

// ─── PKCE y parseo del callback ──────────────────────────────────────────────

describe("makePkcePair / makeState", () => {
	it("challenge = b64url(sha256(verifier)); ambos base64url sin padding", () => {
		const { codeVerifier, codeChallenge } = makePkcePair();
		expect(codeVerifier).toMatch(/^[\w-]+$/);
		expect(codeChallenge).toMatch(/^[\w-]+$/);
		const expected = Buffer.from(
			require("node:crypto").createHash("sha256").update(codeVerifier).digest(),
		)
			.toString("base64")
			.replace(/\+/g, "-")
			.replace(/\//g, "_")
			.replace(/=+$/, "");
		expect(codeChallenge).toBe(expected);
	});

	it("makeState es aleatorio y base64url", () => {
		const s = makeState();
		expect(s).toMatch(/^[\w-]{20,}$/);
		expect(makeState()).not.toBe(s);
	});
});

describe("parseCallbackInput", () => {
	it("extrae el code de la URL de callback vscode://", () => {
		expect(
			parseCallbackInput(
				"vscode://fridaplatform.frida-extension?code=ABC-123&state=x",
			),
		).toBe("ABC-123");
	});

	it("extrae el code de una URL /redirect del portal", () => {
		expect(
			parseCallbackInput("https://portal.example/redirect?state=s&code=XYZ"),
		).toBe("XYZ");
	});

	it("acepta el code pelado", () => {
		expect(parseCallbackInput("RAWCODE12345")).toBe("RAWCODE12345");
	});

	it("entrada vacía o sin code → error accionable", () => {
		expect(() => parseCallbackInput("")).toThrow(/código/i);
		expect(() => parseCallbackInput("   ")).toThrow();
		expect(() => parseCallbackInput("dos palabras")).toThrow(/code/);
	});
});

// ─── login / refresh contra fetch fake ───────────────────────────────────────

const LOGIN_CHAIN = {
	customToken: "CUSTOM-TOKEN",
	idToken: fakeJwt({ user_id: "u-1", email: "dev@softtek.com" }),
	refreshToken: "REFRESH-1",
};

function fakeFetch(
	jsonByUrl: Record<string, (url: string, init?: any) => any>,
) {
	const calls: Array<{ url: string; init: any }> = [];
	const fn = async (url: string | URL | Request, init?: any) => {
		const u = String(url);
		calls.push({ url: u, init });
		for (const [needle, respond] of Object.entries(jsonByUrl)) {
			if (u.includes(needle)) return respond(u, init);
		}
		throw new Error(`fetch inesperado: ${u}`);
	};
	return { fn, calls };
}

const jsonResponse = (body: unknown) =>
	({
		ok: true,
		status: 200,
		text: async () => JSON.stringify(body),
		json: async () => body,
	}) as any;

describe("buildFridaEnterpriseOAuth.login", () => {
	it("cadena completa: URL b64url → exchange crudo → custom_token → idToken → env-vars", async () => {
		const rt = createFridaEnterpriseRuntime();
		const oauth = buildFridaEnterpriseOAuth(rt);
		const { fn, calls } = fakeFetch({
			"azf-fridagpt-extension-auth": (_u, init) => {
				const body = JSON.parse(init.body);
				// El exchange viaja con redirect_uri CRUDO (Errata-1)
				expect(body.redirect_uri).toBe("vscode://fridaplatform.frida-extension");
				expect(body.grant_type).toBe("authorization_code");
				expect(body.code).toBe("THE-CODE");
				return jsonResponse({ custom_token: LOGIN_CHAIN.customToken });
			},
			identitytoolkit: (_u, init) => {
				const body = JSON.parse(init.body);
				expect(body.token).toBe(LOGIN_CHAIN.customToken);
				return jsonResponse({
					idToken: LOGIN_CHAIN.idToken,
					refreshToken: LOGIN_CHAIN.refreshToken,
					expiresIn: "3600",
				});
			},
			"azf-frida-genai-suite-auth": (_u, init) => {
				const body = JSON.parse(init.body);
				expect(body.id_token).toBe(LOGIN_CHAIN.idToken);
				return jsonResponse({ access_token: "BACKEND-AT" });
			},
			"frida-extension-enterprise-backend": (_u, init) => {
				expect(init.headers.Authorization).toBe("Bearer BACKEND-AT");
				return jsonResponse({
					env_vars: { COMPATIBLE_API_URL: "https://gw.example.com" },
				});
			},
		});
		vi.stubGlobal("fetch", fn);

		let authUrl = "";
		const prompts: string[] = [];
		const t0 = Date.now();
		const cred = await oauth.login({
			onAuth: (info) => {
				authUrl = info.url;
			},
			onDeviceCode: () => {},
			onSelect: async () => undefined,
			onPrompt: async (p) => {
				prompts.push(p.message);
				return "vscode://fridaplatform.frida-extension?code=THE-CODE&state=s";
			},
			onProgress: () => {},
		});

		// La URL de login lleva redirect_uri BASE64URL (Errata-1) + PKCE + state
		const params = new URLSearchParams(authUrl.split("?")[1]);
		const b64urlValue = params.get("redirect_uri")!;
		expect(Buffer.from(b64urlValue, "base64url").toString("utf8")).toBe(
			"vscode://fridaplatform.frida-extension",
		);
		expect(params.get("code_challenge_method")).toBe("S256");
		expect(params.get("response_type")).toBe("code");
		expect(params.get("code_challenge")).toMatch(/^[\w-]+$/);

		// Credential completa con campos extra persistibles
		expect(cred.access).toBe(LOGIN_CHAIN.idToken);
		expect(cred.refresh).toBe(LOGIN_CHAIN.refreshToken);
		expect(cred.compatibleApiUrl).toBe("https://gw.example.com");
		// margen de 2 min sobre 3600s (medido contra t0, capturado pre-login)
		expect(cred.expires).toBeLessThanOrEqual(t0 + 3599_000);
		expect(cred.expires).toBeGreaterThan(t0 + 3400_000);

		// El runtime ya conoce la identidad (getApiKey lo alimenta, pero el
		// login también lo hace para que el primer request no salga pelado)
		expect(rt.getIdentity()).toEqual({
			user_id: "u-1",
			email: "dev@softtek.com",
		});

		// El prompt pidió pegar la URL de callback
		expect(prompts.join(" ")).toMatch(/pega|callback|URL/i);
		// 4 requests en orden
		expect(calls.map((c) => c.url)).toHaveLength(4);
	});

	it("get-env-vars fallando NO rompe el login (se reintenta al refrescar)", async () => {
		const rt = createFridaEnterpriseRuntime();
		const oauth = buildFridaEnterpriseOAuth(rt);
		const { fn } = fakeFetch({
			"azf-fridagpt-extension-auth": () =>
				jsonResponse({ custom_token: LOGIN_CHAIN.customToken }),
			identitytoolkit: () =>
				jsonResponse({
					idToken: LOGIN_CHAIN.idToken,
					refreshToken: LOGIN_CHAIN.refreshToken,
					expiresIn: "3600",
				}),
			// genai-suite responde 500 → el login sigue sin compatibleApiUrl
			"azf-frida-genai-suite-auth": () =>
				({
					ok: false,
					status: 500,
					text: async () => "boom",
					json: async () => ({}),
				}) as any,
		});
		vi.stubGlobal("fetch", fn);
		const cred = await oauth.login({
			onAuth: () => {},
			onDeviceCode: () => {},
			onSelect: async () => undefined,
			onPrompt: async () => "vscode://x?code=THE-CODE",
		});
		expect(cred.access).toBe(LOGIN_CHAIN.idToken);
		expect(cred.compatibleApiUrl ?? "").toBe("");
	});
});

describe("buildFridaEnterpriseOAuth.refreshToken", () => {
	it("securetoken form-urlencoded rota el idToken y conserva compatibleApiUrl", async () => {
		const rt = createFridaEnterpriseRuntime();
		const oauth = buildFridaEnterpriseOAuth(rt);
		let securetokenBody = "";
		const { fn } = fakeFetch({
			securetoken: (_u, init) => {
				securetokenBody = String(init.body);
				expect(init.headers["Content-Type"]).toContain(
					"application/x-www-form-urlencoded",
				);
				return jsonResponse({
					id_token: fakeJwt({ user_id: "u-2" }),
					refresh_token: "REFRESH-2",
					expires_in: "3600",
				});
			},
		});
		vi.stubGlobal("fetch", fn);
		const cred = await oauth.refreshToken(
			{
				access: "old",
				refresh: "REFRESH-1",
				expires: Date.now(),
				compatibleApiUrl: "https://gw.example.com",
			},
			new AbortController().signal,
		);
		expect(new URLSearchParams(securetokenBody).get("refresh_token")).toBe(
			"REFRESH-1",
		);
		expect(cred.refresh).toBe("REFRESH-2");
		expect(cred.compatibleApiUrl).toBe("https://gw.example.com");
		// SIN compatibleApiUrl previa NO consulta env-vars acá (sólo si falta
		// → en este caso SÍ debe reintentar; ver siguiente test)
	});

	it("sin compatibleApiUrl previa reconsulta get-env-vars", async () => {
		const rt = createFridaEnterpriseRuntime();
		const oauth = buildFridaEnterpriseOAuth(rt);
		const { fn, calls } = fakeFetch({
			securetoken: () =>
				jsonResponse({
					id_token: fakeJwt({ user_id: "u-2" }),
					refresh_token: "REFRESH-2",
					expires_in: "3600",
				}),
			"azf-frida-genai-suite-auth": () => jsonResponse({ access_token: "AT" }),
			"frida-extension-enterprise-backend": () =>
				jsonResponse({
					env_vars: { COMPATIBLE_API_URL: "https://late.example.com" },
				}),
		});
		vi.stubGlobal("fetch", fn);
		const cred = await oauth.refreshToken(
			{ access: "old", refresh: "REFRESH-1", expires: Date.now() },
			new AbortController().signal,
		);
		expect(cred.compatibleApiUrl).toBe("https://late.example.com");
		expect(calls.length).toBe(3);
	});
});

describe("buildFridaEnterpriseOAuth.getApiKey", () => {
	it("devuelve access y alimenta el runtime (identidad para el hook)", () => {
		const rt = createFridaEnterpriseRuntime();
		const oauth = buildFridaEnterpriseOAuth(rt);
		const key = oauth.getApiKey({
			access: LOGIN_CHAIN.idToken,
			refresh: "r",
			expires: 0,
		});
		expect(key).toBe(LOGIN_CHAIN.idToken);
		expect(rt.getIdentity()).toEqual({
			user_id: "u-1",
			email: "dev@softtek.com",
		});
	});
});
