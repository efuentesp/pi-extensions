// Contrato de la máquina de estados: picks avanzan, toggles acumulan, done
// confirma multiSelect, texto libre responde, cancel cancela, y formatReason
// redacta lo que el modelo debe ver (aclarando que el bloqueo no es error).

import { describe, expect, it } from "vitest";
import type { RelayParams } from "../questions";
import {
	applyCancel,
	applyDone,
	applyPick,
	applyText,
	applyToggle,
	answerLabel,
	formatReason,
	initRelayState,
} from "../state";

const params: RelayParams = {
	questions: [
		{ question: "¿Auth?", header: "Auth", options: [{ label: "OAuth", description: "std" }, { label: "Key" }] },
		{ question: "¿Cuáles?", multiSelect: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] },
	],
};

function fresh() {
	return initRelayState("tc1", "key1", params);
}

describe("single-select", () => {
	it("pick resuelve la pregunta y avanza; el último pick completa", () => {
		const t1 = applyPick(fresh(), 1);
		expect(t1?.advanced).toBe(true);
		expect(t1?.state.answers[0]).toEqual({ kind: "option", label: "Key" });
		expect(t1?.state.qIndex).toBe(1);
		expect(t1?.state.status).toBe("asking");

		const t2 = applyPick(t1!.state, 0); // multiSelect: pick directo es inválido
		expect(t2).toBeNull();
	});

	it("pick fuera de rango / en estado no-asking → null", () => {
		expect(applyPick(fresh(), 9)).toBeNull();
		expect(applyPick(fresh(), -1)).toBeNull();
		const cancelled = applyCancel(fresh());
		expect(applyPick(cancelled, 0)).toBeNull();
	});
});

describe("multiSelect", () => {
	it("toggle acumula y desacumula sin avanzar; done confirma ordenado", () => {
		let state = applyPick(fresh(), 0)!.state; // responde la 1ª, avanza a la multi
		state = applyToggle(state, 2)!;
		state = applyToggle(state, 0)!;
		expect(state.selected.sort()).toEqual([0, 2]);
		state = applyToggle(state, 2)!;
		expect(state.selected).toEqual([0]);

		state = applyToggle(state, 2)!;
		const done = applyDone(state);
		expect(done?.state.answers[1]?.kind).toBe("option");
		expect(done?.state.answers[1]).toMatchObject({ label: "A, C" });
		expect(done?.state.status).toBe("answered");
	});

	it("done sin selección → null", () => {
		const state = applyPick(fresh(), 0)!.state;
		expect(applyDone(state)).toBeNull();
	});

	it("toggle en pregunta single → null", () => {
		expect(applyToggle(fresh(), 0)).toBeNull();
	});
});

describe("texto libre y cancel", () => {
	it("applyText responde la pregunta en curso y avanza", () => {
		const t = applyText(fresh(), "  otra cosa  ");
		expect(t?.state.answers[0]).toEqual({ kind: "text", text: "otra cosa" });
		expect(t?.state.qIndex).toBe(1);
	});

	it("texto vacío → null; cancel marca cancelled", () => {
		expect(applyText(fresh(), "   ")).toBeNull();
		const state = applyCancel(fresh());
		expect(state.status).toBe("cancelled");
	});
});

describe("formatReason", () => {
	it("answered: lista Q→A con headers, marca texto libre, aclara que no es error", () => {
		let state = fresh();
		state = applyPick(state, 0)!.state;
		state = applyText(state, "mix propio")!.state;
		const reason = formatReason(state);
		expect(reason).toContain("NO es un error");
		expect(reason).toContain("1. (Auth) ¿Auth? → OAuth");
		expect(reason).toContain("respuesta libre: «mix propio»");
		expect(reason).toContain("No las vuelvas a preguntar");
	});

	it("cancelled: declara cancelación equivalente a Esc", () => {
		const reason = formatReason(applyCancel(fresh()));
		expect(reason).toContain("CANCELÓ");
		expect(reason).toContain("cancelled: true");
	});
});

describe("answerLabel", () => {
	it("option → label; text → «…»; undefined → —", () => {
		expect(answerLabel({ kind: "option", label: "X" })).toBe("X");
		expect(answerLabel({ kind: "text", text: "libre" })).toBe("«libre»");
		expect(answerLabel(undefined)).toBe("—");
	});
});
