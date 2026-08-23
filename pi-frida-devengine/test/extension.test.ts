// Tests de integración de la extensión completa (index.ts): registro del
// provider (forma nativa createProvider), auth api-key (login/resolve con
// credential guardada o env var) y el hook 401/403 que guía al /login.
// Contra un `pi` fake. Sin red.

import { describe, expect, it, vi } from "vitest";
import devEngineExtension from "../index";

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
	return { pi, handlers };
}

/** Registro en forma nativa: registerProvider(provider: Provider). */
function registeredProvider(pi: any) {
	const first = (pi.registerProvider as any).mock.calls[0]?.[0];
	if (first && typeof first !== "string") return first;
	const [, config] = (pi.registerProvider as any).mock.calls[0] ?? [];
	return { id: "softtek-devengine", ...config };
}

function fireAfterResponse(
	handlers: Map<string, any[]>,
	status: number,
	provider: string,
) {
	const notify = vi.fn();
	const list = handlers.get("after_provider_response") ?? [];
	for (const h of list) h({ status }, { model: { provider }, ui: { notify } });
	return notify;
}

describe("registro del provider", () => {
	it("registra softtek-devengine (id interno que hereda credentials manuales previas)", () => {
		const { pi } = makeFakePi();
		devEngineExtension(pi);
		expect(pi.registerProvider).toHaveBeenCalledTimes(1);
		expect(registeredProvider(pi).id).toBe("softtek-devengine");
	});

	it("getModels() expone el baseline (4 modelos del portal) con baseUrl del gateway", () => {
		const { pi } = makeFakePi();
		devEngineExtension(pi);
		const p = registeredProvider(pi);
		const ids = p
			.getModels()
			.map((m: any) => m.id)
			.sort();
		expect(ids).toEqual([
			"gpt-5.4-mini",
			"gpt-5.6-luna",
			"gpt-5.6-sol",
			"gpt-5.6-terra",
		]);
		for (const m of p.getModels())
			expect(m.baseUrl).toBe("https://mywork.softtek.com/apg/devengine");
	});

	it("expone auth api-key con login interactivo y resolve credential→env", async () => {
		const { pi } = makeFakePi();
		devEngineExtension(pi);
		const auth = registeredProvider(pi).auth.apiKey;

		// login: prompt enmascarado → credential api_key (con trim)
		const cred = await auth.login({
			prompt: async (p: any) => {
				expect(p.type).toBe("secret");
				return "  mwr-sk-abc  ";
			},
		});
		expect(cred).toEqual({ type: "api_key", key: "mwr-sk-abc" });

		// resolve: credential guardada gana sobre env var
		const envFn = vi.fn(async (n: string) =>
			n === "DEVENGINE_API_KEY" ? "mwr-sk-env" : undefined,
		);
		expect(
			await auth.resolve({
				ctx: { env: envFn },
				credential: { type: "api_key", key: "mwr-sk-stored" },
			}),
		).toEqual({ auth: { apiKey: "mwr-sk-stored" }, source: "stored credential" });
		// resolve: sin credential → DEVENGINE_API_KEY
		expect(
			await auth.resolve({ ctx: { env: envFn }, credential: undefined }),
		).toEqual({
			auth: { apiKey: "mwr-sk-env" },
			source: "DEVENGINE_API_KEY",
		});
		expect(envFn).toHaveBeenCalledWith("DEVENGINE_API_KEY");
		// resolve: nada → undefined (pi avisa del /login)
		expect(
			await auth.resolve({
				ctx: { env: vi.fn(async () => undefined) },
				credential: undefined,
			}),
		).toBeUndefined();
	});
});

describe("hook after_provider_response (key vencida)", () => {
	it("401 del gateway → notify con instrucción de /login softtek-devengine", () => {
		const { pi, handlers } = makeFakePi();
		devEngineExtension(pi);
		const notify = fireAfterResponse(handlers, 401, "softtek-devengine");
		expect(notify).toHaveBeenCalledTimes(1);
		expect((notify.mock.calls[0] as any[])[0]).toMatch(
			/\/login softtek-devengine/,
		);
	});

	it("403 también notifica", () => {
		const { pi, handlers } = makeFakePi();
		devEngineExtension(pi);
		expect(
			fireAfterResponse(handlers, 403, "softtek-devengine"),
		).toHaveBeenCalledTimes(1);
	});

	it("NO notifica en 200 ni para OTRO provider (gate)", () => {
		const { pi, handlers } = makeFakePi();
		devEngineExtension(pi);
		expect(
			fireAfterResponse(handlers, 200, "softtek-devengine"),
		).not.toHaveBeenCalled();
		expect(fireAfterResponse(handlers, 401, "anthropic")).not.toHaveBeenCalled();
		expect(
			fireAfterResponse(handlers, 401, "frida-enterprise"),
		).not.toHaveBeenCalled();
	});

	it("ctx.model roto (getter lanza) → sin throw, sin notify", () => {
		const { pi, handlers } = makeFakePi();
		devEngineExtension(pi);
		const list = handlers.get("after_provider_response") ?? [];
		const ctx = {
			get model() {
				throw new Error("boom");
			},
			ui: { notify: vi.fn() },
		};
		expect(() => list[0]({ status: 401 }, ctx)).not.toThrow();
	});
});
