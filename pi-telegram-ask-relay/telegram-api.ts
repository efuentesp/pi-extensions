// telegram-api — carga resiliente de la API pública de @llblab/pi-telegram.
//
// ¿Por qué no un import estático plano? Porque el monorepo se carga por RUTA
// LOCAL en el Mac (settings.json → ../../development/.../pi-extensions) y la
// resolución node_modules hacia arriba NO alcanza ~/.pi/agent/npm/node_modules,
// donde vive el bridge activo. Y en hosts el bridge puede quedar anidado
// dentro del kit frida-pi-studio. El orden:
//
//   1. Especificador plano "@llblab/pi-telegram/{delivery,updates}" — resuelve
//      cuando hay una copia accesible por node_modules (devDep del monorepo en
//      el Mac, o layout hoisted). Cualquier copia SIRVE: los registries que
//      usamos (update handlers y runtime de delivery) viven en slots de
//      `globalThis` del proceso, no en el módulo (verificado en
//      lib/updates.ts `__piTelegramUpdateHandlerRegistry__` y lib/delivery.ts
//      `TELEGRAM_DELIVERY_RUNTIME_KEY`), así que la copia que sea comparte el
//      MISMO estado que el bridge activo.
//   2. Rutas explícitas bajo el dir de pi ($PI_CODING_AGENT_DIR o ~/.pi/agent):
//      npm/node_modules/@llblab/pi-telegram y la copia anidada del kit. Vía
//      import() nativo — Node ≥23.6 stripea tipos (sintaxis borrable,
//      verificado: sin enums/namespaces en lib/{delivery,updates}.ts).
//
// Si todo falla → null y la extensión se auto-desactiva (passthrough total):
// jamás rompimos ask_user_question por culpa del relay.

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import type {
	deleteTelegramView,
	editTelegramView,
	sendTelegramView,
	SendTelegramViewOptions,
	TelegramDeliveryHandle,
	TelegramDeliveryResult,
	TelegramDeliveryTarget,
	TelegramDeliveryView,
} from "@llblab/pi-telegram/delivery";
import type { registerTelegramUpdateHandler, TelegramUpdateHandler } from "@llblab/pi-telegram/updates";

export type SendTelegramViewFn = typeof sendTelegramView;
export type EditTelegramViewFn = typeof editTelegramView;
export type DeleteTelegramViewFn = typeof deleteTelegramView;
export type RegisterTelegramUpdateHandlerFn = typeof registerTelegramUpdateHandler;
export type { TelegramUpdateHandler };

export interface TelegramBridgeApi {
	sendTelegramView: SendTelegramViewFn;
	editTelegramView: EditTelegramViewFn;
	deleteTelegramView: DeleteTelegramViewFn;
	registerTelegramUpdateHandler: RegisterTelegramUpdateHandlerFn;
}

type DeliveryModule = {
	sendTelegramView: SendTelegramViewFn;
	editTelegramView: EditTelegramViewFn;
	deleteTelegramView: DeleteTelegramViewFn;
};
type UpdatesModule = { registerTelegramUpdateHandler: RegisterTelegramUpdateHandlerFn };

function pickDelivery(mod: Record<string, unknown>): DeliveryModule | null {
	if (
		typeof mod.sendTelegramView !== "function" ||
		typeof mod.editTelegramView !== "function" ||
		typeof mod.deleteTelegramView !== "function"
	) {
		return null;
	}
	return mod as unknown as DeliveryModule;
}

function pickUpdates(mod: Record<string, unknown>): UpdatesModule | null {
	if (typeof mod.registerTelegramUpdateHandler !== "function") return null;
	return mod as unknown as UpdatesModule;
}

function combine(delivery: DeliveryModule, updates: UpdatesModule): TelegramBridgeApi {
	return {
		sendTelegramView: delivery.sendTelegramView,
		editTelegramView: delivery.editTelegramView,
		deleteTelegramView: delivery.deleteTelegramView,
		registerTelegramUpdateHandler: updates.registerTelegramUpdateHandler,
	};
}

function agentDir(env: NodeJS.ProcessEnv): string {
	const override = env.PI_CODING_AGENT_DIR?.trim();
	if (override) {
		const expanded = override === "~" ? homedir() : override.startsWith("~/") ? join(homedir(), override.slice(2)) : override;
		if (isAbsolute(expanded)) return expanded;
	}
	return join(homedir(), ".pi/agent");
}

interface FsProbes {
	exists(path: string): boolean;
	readDir(path: string): Array<{ name: string; isDirectory: boolean }> | null;
}

/**
 * Escanea <agentDir>/git buscando paquetes pi con el puente anidado — el layout
 * real de los hosts: git/github.com/<owner>/<repo>/node_modules/@llblab/pi-telegram
 * (p. ej. dentro del kit frida-pi-studio). Profundidad acotada (git → host →
 * owner → repo → node_modules); primera coincidencia gana.
 */
export function collectGitKitCandidates(
	root: string,
	exists: (path: string) => boolean = existsSync,
	readDir: (path: string) => Array<{ name: string; isDirectory: boolean }> | null = (p) => {
		try {
			return readdirSync(p, { withFileTypes: true }).map((e) => ({ name: e.name, isDirectory: e.isDirectory() }));
		} catch {
			return null;
		}
	},
): string[] {
	const probes: FsProbes = { exists, readDir };
	const found: string[] = [];
	const gitRoot = join(root, "git");
	const tryPackage = (pkgDir: string): boolean => {
		const candidate = join(pkgDir, "node_modules/@llblab/pi-telegram");
		if (probes.exists(join(candidate, "package.json"))) {
			found.push(candidate);
			return true;
		}
		return false;
	};
	const walk = (dir: string, depth: number): void => {
		if (depth >= 3 || found.length > 0) return;
		const entries = probes.readDir(dir);
		if (!entries) return;
		for (const entry of entries) {
			if (!entry.isDirectory || entry.name === "node_modules" || entry.name.startsWith(".")) continue;
			const child = join(dir, entry.name);
			if (tryPackage(child)) return;
			walk(child, depth + 1);
		}
	};
	// git/github.com/<owner>/<repo> — 3 niveles; también tolera git/<repo> plano.
	walk(gitRoot, 0);
	return found;
}

let cached: Promise<TelegramBridgeApi | null> | undefined;

/** Idempotente: la primera resolución se memoiza (éxito o fracaso). */
export function loadTelegramBridgeApi(env: NodeJS.ProcessEnv = process.env): Promise<TelegramBridgeApi | null> {
	if (!cached) {
		cached = resolveApi(env).catch(() => null);
	}
	return cached;
}

/** Visible para tests: resetea la memoización. */
export function __resetTelegramBridgeApiCache(): void {
	cached = undefined;
}

async function resolveApi(env: NodeJS.ProcessEnv): Promise<TelegramBridgeApi | null> {
	// 1) Especificador plano (cualquier copia resolvible sirve).
	try {
		const [delivery, updates] = await Promise.all([
			import("@llblab/pi-telegram/delivery"),
			import("@llblab/pi-telegram/updates"),
		]);
		const d = pickDelivery(delivery as unknown as Record<string, unknown>);
		const u = pickUpdates(updates as unknown as Record<string, unknown>);
		if (d && u) return combine(d, u);
	} catch {
		// sin copia resolvible por specifier — sigue el fallback de rutas
	}

	// 2) Rutas explícitas bajo el dir del agente pi. Layouts reales:
	//    - npm root compartido (puente instalado top-level, p.ej. el prefix del Mac)
	//    - git installs (hosts): <agent>/git/github.com/<owner>/<repo>/node_modules/…
	//      con el puente ANIDADO dentro del kit (frida-pi-studio) — verificado en
	//      forgeos-vps 2026-09-05; el walk-up del monorepo NO lo alcanza.
	const root = agentDir(env);
	const candidates = [
		join(root, "npm/node_modules/@llblab/pi-telegram"),
		...collectGitKitCandidates(root),
	];
	for (const base of candidates) {
		try {
			const [delivery, updates] = await Promise.all([
				import(`${base}/api/delivery.ts`) as Promise<Record<string, unknown>>,
				import(`${base}/api/updates.ts`) as Promise<Record<string, unknown>>,
			]);
			const d = pickDelivery(delivery);
			const u = pickUpdates(updates);
			if (d && u) return combine(d, u);
		} catch {
			// candidato no existe o no carga — probar el siguiente
		}
	}
	return null;
}

// Re-exports de tipos para el resto de la extensión.
export type {
	SendTelegramViewOptions,
	TelegramDeliveryHandle,
	TelegramDeliveryResult,
	TelegramDeliveryTarget,
	TelegramDeliveryView,
};
