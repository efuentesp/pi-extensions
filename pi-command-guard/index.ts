// pi-command-guard — guard global de comandos peligrosos para pi.
//
// Bloquea la clase catastrófica (rm -rf /, dd a discos, sudo rm, fork
// bombs, curl|sh, git push --force, gh repo delete, gh auth token, CLIs
// de password managers…) ANTES de que el tool bash la ejecute, leyendo
// patrones ERE compartidos de ~/.agents/hooks/:
//
//   dangerous-patterns.txt        ← base universal (se materializa sola)
//   dangerous-patterns.local.txt  ← overlay por entorno (opcional)
//
// Los archivos se leen EN CADA llamada → cambios aplican al vuelo, sin
// reiniciar pi. Es un cinturón de seguridad contra ACCIDENTES (modelos
// que alucinan), NO un sandbox anti-agente-malicioso: obfuscación
// (python -c "shutil.rmtree()") pasa de largo.
//
// Fail-open por diseño: cualquier error interno deja pasar el comando
// (un guard roto no debe tirar la flota) — con una excepción deliberada
// en el handler de pi: si el propio handler explotara, pi BLOQUEA el
// tool, por eso check() nunca lanza y todo va envuelto.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { CommandGuard, blockReason } from "./guard";

export { CommandGuard, blockReason };
export { BASE_PATTERNS } from "./base-patterns";

export default function commandGuard(pi: ExtensionAPI): void {
	const guard = new CommandGuard();
	guard.bootstrapBase();

	pi.on("tool_call", async (event, _ctx) => {
		try {
			if (event.toolName !== "bash") return;
			const command = (event.input as Record<string, unknown> | undefined)
				?.command;
			if (typeof command !== "string" || command.length === 0) return;
			const match = guard.check(command);
			if (match) return { block: true, reason: blockReason(match) };
		} catch {
			// fail-open total: jamás dejar que el handler explote
			// (pi bloquearía el tool por un error del guard).
		}
	});
}
