// Contrato del escaneo de candidatos git: replica el layout real de los
// hosts (verificado en forgeos-vps 2026-09-05) —
// <agent>/git/github.com/<owner>/<repo>/node_modules/@llblab/pi-telegram —
// y los bordes (sin git/, puente superficial, profundidad acotada).

import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { collectGitKitCandidates } from "../telegram-api";

const root = mkdtempSync(join(tmpdir(), "askrelay-scan-"));
afterAll(() => {
	rmSync(root, { recursive: true, force: true });
});

function plantKit(base: string): void {
	const bridge = join(base, "node_modules/@llblab/pi-telegram");
	mkdirSync(bridge, { recursive: true });
	writeFileSync(join(bridge, "package.json"), '{"name":"@llblab/pi-telegram"}');
}

describe("collectGitKitCandidates", () => {
	it("encuentra el puente anidado en git/github.com/<owner>/<repo>", () => {
		plantKit(join(root, "git/github.com/efuentesp/frida-pi-studio"));
		const found = collectGitKitCandidates(root);
		expect(found).toHaveLength(1);
		expect(found[0]).toBe(join(root, "git/github.com/efuentesp/frida-pi-studio/node_modules/@llblab/pi-telegram"));
	});

	it("sin dir git/ → vacío", () => {
		const empty = mkdtempSync(join(tmpdir(), "askrelay-empty-"));
		rmSync(empty, { recursive: true, force: true });
		expect(collectGitKitCandidates(empty)).toEqual([]);
	});

	it("repo sin el puente → vacío; se ignora node_modules/ y dirs ocultos al caminar", () => {
		const solo = mkdtempSync(join(tmpdir(), "askrelay-solo-"));
		// un repo cualquiera SIN puente, pero CON un node_modules propio (no entrar)
		mkdirSync(join(solo, "git/github.com/efuentesp/otro/node_modules/left-pad"), { recursive: true });
		mkdirSync(join(solo, "git/.hidden/deep"), { recursive: true });
		expect(collectGitKitCandidates(solo)).toEqual([]);
		rmSync(solo, { recursive: true, force: true });
	});

	it("no desciende más allá de 3 niveles bajo git/", () => {
		const deep = mkdtempSync(join(tmpdir(), "askrelay-deep-"));
		plantKit(join(deep, "git/a/b/c/demasiado-profundo")); // 4 niveles → fuera de alcance
		expect(collectGitKitCandidates(deep)).toEqual([]);
		rmSync(deep, { recursive: true, force: true });
	});
});
