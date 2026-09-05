// Contrato de config: defaults, archivo JSON (XDG-aware), overrides por env.
// Sin tocar el filesystem real: readFile inyectado.

import { describe, expect, it } from "vitest";
import { configDir, configFilePath, DEFAULT_RELAY_CONFIG, loadRelayConfig } from "../config";

describe("loadRelayConfig", () => {
	it("defaults sin archivo ni env", () => {
		expect(loadRelayConfig({}, () => undefined)).toEqual(DEFAULT_RELAY_CONFIG);
	});

	it("archivo aplica campos válidos; inválidos caen al default", () => {
		const file = JSON.stringify({ enabled: false, relayLocalTurns: true, timeoutMinutes: 15 });
		const config = loadRelayConfig({}, () => file);
		expect(config).toEqual({ enabled: false, relayLocalTurns: true, timeoutMinutes: 15 });

		const bad = loadRelayConfig({}, () => JSON.stringify({ enabled: "sí", timeoutMinutes: -3, extra: 1 }));
		expect(bad).toEqual(DEFAULT_RELAY_CONFIG);
	});

	it("JSON roto → defaults silencioso", () => {
		expect(loadRelayConfig({}, () => "{no-json")).toEqual(DEFAULT_RELAY_CONFIG);
	});

	it("env manda sobre el archivo", () => {
		const file = JSON.stringify({ enabled: true, relayLocalTurns: true, timeoutMinutes: 99 });
		const config = loadRelayConfig(
			{ PI_TG_ASK_RELAY_DISABLE: "1", PI_TG_ASK_RELAY_LOCAL: "0", PI_TG_ASK_RELAY_TIMEOUT_MIN: "5" },
			() => file,
		);
		expect(config).toEqual({ enabled: false, relayLocalTurns: false, timeoutMinutes: 5 });
	});

	it("env inválido se ignora", () => {
		const config = loadRelayConfig({ PI_TG_ASK_RELAY_TIMEOUT_MIN: "abc", PI_TG_ASK_RELAY_DISABLE: "maybe" }, () => undefined);
		expect(config).toEqual(DEFAULT_RELAY_CONFIG);
	});
});

describe("rutas de config", () => {
	it("XDG absoluto se honra; relativo se ignora; ~ se expande", () => {
		expect(configDir({ XDG_CONFIG_HOME: "/xdg" })).toBe("/xdg");
		expect(configDir({ XDG_CONFIG_HOME: "relativo" })).toMatch(/\.config$/);
		expect(configDir({})).toMatch(/\.config$/);
		expect(configFilePath({ XDG_CONFIG_HOME: "/xdg" })).toMatch(/pi-telegram-ask-relay\/config\.json$/);
	});
});
