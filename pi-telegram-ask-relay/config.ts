// config — configuración del relay: archivo JSON (patrón rpiv, XDG-aware)
// + overrides por env para toggles rápidos. El archivo nunca se escribe; sólo
// se lee. Valores mal tipados caen al default en silencio (igual que
// rpiv-config), el JSON roto también.
//
// Claves:
//   enabled         (bool, default true)  — switch maestro.
//   relayLocalTurns (bool, default false) — decisión del usuario 2026-09-05:
//                     los turnos LOCALES no se retransmiten por defecto (una
//                     conexión Telegram prueba capacidad, no intención). Con
//                     true, ask_user_question también se reliza al chat de la
//                     instancia aunque el turno sea local (scope "instance").
//   timeoutMinutes  (number >= 0, default 0 = sin timeout) — minutos sin
//                     respuesta antes de rendirse: se borra la vista y NO se
//                     bloquea la tool → el cuestionario TUI original se abre
//                     en la terminal (degradación elegante, no error).

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

export interface RelayConfig {
	enabled: boolean;
	relayLocalTurns: boolean;
	timeoutMinutes: number;
}

export const DEFAULT_RELAY_CONFIG: RelayConfig = {
	enabled: true,
	relayLocalTurns: false,
	timeoutMinutes: 0,
};

/** Expande `~`/`~/…` como rpiv-config; lo demás pasa igual. */
function expandTilde(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/")) return join(homedir(), p.slice(2));
	return p;
}

/** Directorio de config honrando XDG_CONFIG_HOME (absoluto o se ignora). */
export function configDir(env: NodeJS.ProcessEnv = process.env): string {
	const xdg = env.XDG_CONFIG_HOME?.trim();
	if (xdg) {
		const expanded = expandTilde(xdg);
		if (isAbsolute(expanded)) return expanded;
	}
	return join(homedir(), ".config");
}

export function configFilePath(env: NodeJS.ProcessEnv = process.env): string {
	return join(configDir(env), "pi-telegram-ask-relay", "config.json");
}

function defaultReadFile(path: string): string | undefined {
	try {
		return readFileSync(path, "utf8");
	} catch {
		return undefined;
	}
}

function parseEnvFlag(value: string | undefined): boolean | undefined {
	if (value === undefined) return undefined;
	const v = value.trim().toLowerCase();
	if (v === "1" || v === "true" || v === "yes" || v === "on") return true;
	if (v === "0" || v === "false" || v === "no" || v === "off") return false;
	return undefined;
}

export function loadRelayConfig(
	env: NodeJS.ProcessEnv = process.env,
	readFile: (path: string) => string | undefined = defaultReadFile,
): RelayConfig {
	const config: RelayConfig = { ...DEFAULT_RELAY_CONFIG };

	const raw = readFile(configFilePath(env));
	if (raw !== undefined) {
		try {
			const parsed: unknown = JSON.parse(raw);
			if (parsed !== null && typeof parsed === "object" && !Array.isArray(parsed)) {
				const file = parsed as Record<string, unknown>;
				if (typeof file.enabled === "boolean") config.enabled = file.enabled;
				if (typeof file.relayLocalTurns === "boolean") config.relayLocalTurns = file.relayLocalTurns;
				if (
					typeof file.timeoutMinutes === "number" &&
					Number.isFinite(file.timeoutMinutes) &&
					file.timeoutMinutes >= 0
				) {
					config.timeoutMinutes = file.timeoutMinutes;
				}
			}
		} catch {
			// JSON roto → defaults (silencioso, como rpiv-config)
		}
	}

	// Env manda sobre el archivo (toggle rápido sin editar nada).
	const disable = parseEnvFlag(env.PI_TG_ASK_RELAY_DISABLE);
	if (disable !== undefined) config.enabled = !disable;
	const local = parseEnvFlag(env.PI_TG_ASK_RELAY_LOCAL);
	if (local !== undefined) config.relayLocalTurns = local;
	const timeoutRaw = env.PI_TG_ASK_RELAY_TIMEOUT_MIN?.trim();
	if (timeoutRaw !== undefined && timeoutRaw !== "") {
		const timeout = Number(timeoutRaw);
		if (Number.isFinite(timeout) && timeout >= 0) config.timeoutMinutes = timeout;
	}

	return config;
}
