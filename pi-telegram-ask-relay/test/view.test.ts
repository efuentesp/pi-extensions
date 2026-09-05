// Contrato de las vistas: HTML con chip/título/opciones numeradas, botones
// uno por fila + footer (Listo sólo en multiSelect, Cancelar siempre),
// callback_data round-trip bajo el namespace askrelay: y ≤64 bytes, escapes
// de HTML.

import { describe, expect, it } from "vitest";
import type { RelayQuestion } from "../questions";
import { buildAnsweredText, buildFinalSummaryText, buildQuestionView, callbackData, CALLBACK_PREFIX, escapeHtml, parseCallbackData } from "../view";

const single: RelayQuestion = {
	question: "¿Qué <método> de auth?",
	header: "Auth",
	options: [
		{ label: "OAuth", description: "flujo estándar" },
		{ label: "API key" },
	],
};

const multi: RelayQuestion = { ...single, multiSelect: true, options: [{ label: "A" }, { label: "B" }, { label: "C" }] };

describe("buildQuestionView", () => {
	it("single: texto con chip, pregunta escapada, opciones numeradas y hint", () => {
		const view = buildQuestionView(single, 0, 2, "abcd1234");
		expect(view.parseMode).toBe("html");
		expect(view.text).toContain("❓ <b>1/2 · Auth</b>");
		expect(view.text).toContain("¿Qué &lt;método&gt; de auth?");
		expect(view.text).toContain("1️⃣ <b>OAuth</b> — <i>flujo estándar</i>");
		expect(view.text).toContain("2️⃣ <b>API key</b>");
		expect(view.text).toContain("Toca una opción");
	});

	it("single: una fila por opción + Cancelar; sin Listo", () => {
		const view = buildQuestionView(single, 0, 1, "k");
		const rows = view.replyMarkup.inline_keyboard;
		expect(rows).toHaveLength(3);
		expect(rows[0]?.[0]?.callback_data).toBe("askrelay:k:pick:0");
		expect(rows[2]?.[0]?.text).toBe("✖️ Cancelar");
	});

	it("multi: toggle + Listo + Cancelar; ✓ en seleccionados", () => {
		const view = buildQuestionView(multi, 0, 1, "k", [1]);
		const rows = view.replyMarkup.inline_keyboard;
		expect(rows).toHaveLength(5); // 3 opciones + Listo + Cancelar
		expect(rows[0]?.[0]?.callback_data).toBe("askrelay:k:toggle:0");
		expect(rows[1]?.[0]?.text).toContain("✅");
		expect(rows[3]?.[0]?.text).toBe("✅ Listo");
		expect(rows[3]?.[0]?.callback_data).toBe("askrelay:k:done");
	});

	it("todas las callback_data ≤64 bytes", () => {
		for (const view of [
			buildQuestionView(single, 0, 4, "deadbeef00"),
			buildQuestionView(multi, 3, 4, "deadbeef00", [0, 1, 2]),
		]) {
			for (const row of view.replyMarkup.inline_keyboard) {
				for (const button of row) {
					expect(new TextEncoder().encode(button.callback_data ?? "").byteLength).toBeLessThanOrEqual(64);
				}
			}
		}
	});
});

describe("callbackData / parseCallbackData", () => {
	it("round-trip pick/toggle/done/cancel", () => {
		expect(parseCallbackData(callbackData("abc", "pick", 2))).toEqual({ key: "abc", action: "pick", index: 2 });
		expect(parseCallbackData(callbackData("abc", "done"))).toEqual({ key: "abc", action: "done" });
		expect(parseCallbackData(callbackData("abc", "cancel"))).toEqual({ key: "abc", action: "cancel" });
	});

	it("rechaza namespace ajeno, acción desconocida e índice inválido", () => {
		expect(parseCallbackData("tgbtn:x:1")).toBeNull();
		expect(parseCallbackData("askrelay:k:what:1")).toBeNull();
		expect(parseCallbackData("askrelay:k:pick:-1")).toBeNull();
		expect(parseCallbackData("askrelay:k:pick:x")).toBeNull();
		expect(parseCallbackData("")).toBeNull();
	});
});

describe("vistas de cierre", () => {
	it("answered: flecha con la respuesta escapada", () => {
		expect(buildAnsweredText(single, 0, 2, "OAuth")).toContain("✅ <b>1/2 · Auth</b>");
		expect(buildAnsweredText(single, 0, 2, "a<b")).toContain("→ a&lt;b");
	});

	it("summary: una línea por pregunta con su respuesta", () => {
		const text = buildFinalSummaryText([single, multi], [{ kind: "option", label: "OAuth" }, { kind: "text", text: "libre" }]);
		expect(text).toContain("📋 <b>Respuestas enviadas</b>");
		expect(text).toContain("1. (Auth) → OAuth");
		expect(text).toContain("2. (Auth) → «libre»");
	});
});

describe("escapeHtml", () => {
	it("escapa &, <, >", () => {
		expect(escapeHtml("a&b<c>d")).toBe("a&amp;b&lt;c&gt;d");
	});
});

void CALLBACK_PREFIX;
