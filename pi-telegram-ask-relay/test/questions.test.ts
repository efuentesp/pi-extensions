// Contrato del parseo de params de ask_user_question: lo que el relay sabe
// renderizar pasa; todo lo demás devuelve null (→ passthrough, la tool real
// valida). Espejo de los límites de rpiv: ≤4 preguntas, 2-4 opciones.

import { describe, expect, it } from "vitest";
import { parseAskUserParams } from "../questions";

const option = (label: string, description?: string) =>
	description === undefined ? { label } : { label, description };

const question = (overrides: Record<string, unknown> = {}) => ({
	question: "¿Qué librería?",
	header: "Librería",
	options: [option("OAuth", "flujo estándar"), option("API key", "lo más simple")],
	...overrides,
});

describe("parseAskUserParams", () => {
	it("acepta un cuestionario válido completo", () => {
		const result = parseAskUserParams({
			questions: [question({ multiSelect: true }), question({ header: undefined, multiSelect: undefined })],
		});
		expect(result).not.toBeNull();
		expect(result?.questions).toHaveLength(2);
		expect(result?.questions[0]?.multiSelect).toBe(true);
		expect(result?.questions[1]?.multiSelect).toBeUndefined();
	});

	it("tolera campos extra como preview (los ignora)", () => {
		const result = parseAskUserParams({
			questions: [question({ options: [option("a"), option("b", "d"), { label: "c", preview: "```code```" }] })],
		});
		expect(result?.questions[0]?.options[2]).toEqual({ label: "c" });
	});

	it("rechaza: no-objeto, sin questions, array vacío, >4 preguntas", () => {
		expect(parseAskUserParams(null)).toBeNull();
		expect(parseAskUserParams("hola")).toBeNull();
		expect(parseAskUserParams({})).toBeNull();
		expect(parseAskUserParams({ questions: [] })).toBeNull();
		expect(parseAskUserParams({ questions: [1, 2, 3, 4, 5].map(() => question()) })).toBeNull();
	});

	it("rechaza: pregunta vacía, options <2 o >4, label vacío, tipos mal", () => {
		expect(parseAskUserParams({ questions: [question({ question: "  " })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ question: 42 })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ options: [option("a")] })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ options: [1, 2, 3, 4, 5].map(() => option("x")) })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ options: [option(""), option("b")] })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ header: 7 })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ multiSelect: "sí" })] })).toBeNull();
		expect(parseAskUserParams({ questions: [question({ options: "no-array" })] })).toBeNull();
	});
});
