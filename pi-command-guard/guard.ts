// guard — núcleo de pi-command-guard: carga patrones ERE de base+overlay,
// los convierte a RegExp JS multilinea y matchea comandos. Fail-open en
// TODO (un guard roto no debe tirar la flota: pi bloquea el tool si el
// handler de tool_call lanza, así que el adaptador jamás puede explotar).
//
// Diseño base+overlay (fuente: davidondrej/skills "global-agent-guardrails"):
//   ~/.agents/hooks/dangerous-patterns.txt       ← BASE universal
//   ~/.agents/hooks/dangerous-patterns.local.txt ← OVERLAY por entorno (opcional)
// La base vive aquí (String.raw, sin magia de escapes) y se materializa en
// el archivo si no existe — JAMÁS se sobreescribe un archivo existente
// (el archivo en disco es la fuente de verdad del usuario; otras
// herramientas — plugin de hermes, hooks de otros agentes — leen lo mismo).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BASE_PATTERNS } from "./base-patterns";

export const BASE_FILE = "dangerous-patterns.txt";
export const OVERLAY_FILE = "dangerous-patterns.local.txt";

export interface GuardMatch {
	pattern: string;
	source: string; // "base" | "overlay" | nombre de archivo
}

export interface GuardOptions {
	/** Directorio de los patterns files. Default ~/.agents/hooks. */
	dir?: string;
}

/** POSIX ERE → fuente de RegExp JS: [[:space:]] → \s (los adapters de
 *  davidondrej hacen la misma conversión; \b y el resto pasan igual). */
export function ereToJs(pattern: string): string {
	return pattern.replaceAll("[[:space:]]", "\\s").replaceAll("[:space:]", "\\s");
}

/** Compila una línea de patrón a RegExp multilinea. Línea inválida →
 *  null (se salta en silencio: fail-open por patrón, no por archivo). */
export function compilePattern(pattern: string): RegExp | null {
	try {
		return new RegExp(ereToJs(pattern), "m");
	} catch {
		return null;
	}
}

/** Lee las líneas útiles (# comentario / vacías fuera) de un texto. */
export function patternLines(content: string): string[] {
	return content
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !line.startsWith("#"));
}

export class CommandGuard {
	private readonly dir: string;
	private warned = false;

	constructor(options: GuardOptions = {}) {
		this.dir = options.dir ?? join(homedir(), ".agents", "hooks");
	}

	/** Materializa la BASE en ~/.agents/hooks/ si no existe. Idempotente:
	 *  nunca sobreescribe (el archivo del usuario manda). Errores → aviso
	 *  único por consola y nada más (fail-open). */
	bootstrapBase(): void {
		try {
			const base = join(this.dir, BASE_FILE);
			if (existsSync(base)) return;
			mkdirSync(this.dir, { recursive: true });
			writeFileSync(base, BASE_PATTERNS, "utf8");
		} catch (error) {
			this.warn(`bootstrap falló: ${String(error)}`);
		}
	}

	/** Checa un comando contra base+overlay. Lee los archivos EN CADA
	 *  llamada (aplican al vuelo, sin reiniciar pi). Nunca lanza. */
	check(command: string): GuardMatch | null {
		try {
			for (const [file, source] of [
				[BASE_FILE, "base"],
				[OVERLAY_FILE, "overlay"],
			] as const) {
				const content = this.readFile(file);
				if (!content) continue;
				for (const line of patternLines(content)) {
					const regexp = compilePattern(line);
					if (regexp?.test(command)) {
						return { pattern: line, source };
					}
				}
			}
			return null;
		} catch (error) {
			this.warn(`check falló (fail-open): ${String(error)}`);
			return null;
		}
	}

	private readFile(file: string): string | null {
		try {
			return readFileSync(join(this.dir, file), "utf8");
		} catch {
			return null; // ausente/ilegible → ese archivo no aporta patrones
		}
	}

	private warn(message: string): void {
		if (this.warned) return;
		this.warned = true;
		console.error(`pi-command-guard: ${message}`);
	}
}

/** Mensaje de bloqueo redactado para el modelo (pi marca los block como
 *  error): decirle que NO reintente ni rodee el guard. */
export function blockReason(match: GuardMatch): string {
	return (
		`Command blocked by pi-command-guard (dangerous-command guard). ` +
		`Matched pattern: ${match.pattern} (${match.source}: ~/.agents/hooks/` +
		`${match.source === "overlay" ? OVERLAY_FILE : BASE_FILE}). ` +
		`Do NOT retry this command or try to work around the guard — explain ` +
		`the block to the user instead. If you believe it is a false positive, ` +
		`ask the user to adjust the patterns file.`
	);
}
