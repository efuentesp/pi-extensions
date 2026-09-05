// view — construcción pura de las vistas Telegram del cuestionario.
//
// Contrato de la Delivery API: TelegramDeliveryView = { text, parseMode?,
// replyMarkup? } con botones estructurales (callback_data, ≤64 bytes). El
// namespace de callbacks es `askrelay:` (estándar callback-namespaces de
// pi-telegram: namespace propio, ascii minúsculas, sólo ids opacos en el
// payload). Formato HTML (parseMode "html") porque es el modo operativo que
// el bridge recomienda para superficies no-asistente.

import type { TelegramInlineKeyboardButton, TelegramInlineKeyboardMarkup } from "@llblab/pi-telegram/keyboard";
import type { RelayQuestion } from "./questions";
import { answerLabel, type RelayAnswer } from "./state";

export const CALLBACK_PREFIX = "askrelay";

export type CallbackAction = "pick" | "toggle" | "done" | "cancel";

export interface QuestionView {
	text: string;
	parseMode: "html";
	replyMarkup: TelegramInlineKeyboardMarkup;
}

const NUMBER_EMOJI = ["1️⃣", "2️⃣", "3️⃣", "4️⃣"];

export function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function headerLine(index: number, total: number, question: RelayQuestion): string {
	const chip = question.header ? ` · ${escapeHtml(question.header)}` : "";
	return `❓ <b>${index + 1}/${total}${chip}</b>`;
}

function questionBody(question: RelayQuestion, selected: number[]): string {
	const multi = question.multiSelect === true;
	const lines: string[] = [];
	question.options.forEach((option, i) => {
		const marker = multi && selected.includes(i) ? "✅ " : `${NUMBER_EMOJI[i] ?? `${i + 1}.`} `;
		const desc = option.description ? ` — <i>${escapeHtml(option.description)}</i>` : "";
		lines.push(`${marker}<b>${escapeHtml(option.label)}</b>${desc}`);
	});
	return lines.join("\n");
}

function footerHint(question: RelayQuestion): string {
	if (question.multiSelect === true) {
		return "👇 Toca para (de)seleccionar, confirma con <b>Listo</b> — o responde con texto libre.";
	}
	return "👇 Toca una opción — o responde este chat con texto libre.";
}

export function callbackData(key: string, action: CallbackAction, index?: number): string {
	const tail = index === undefined ? "" : `:${index}`;
	return `${CALLBACK_PREFIX}:${key}:${action}${tail}`;
}

export function parseCallbackData(data: string): { key: string; action: CallbackAction; index?: number } | null {
	if (!data.startsWith(`${CALLBACK_PREFIX}:`)) return null;
	const [, key, action, indexRaw] = data.split(":");
	if (!key || !action) return null;
	if (action !== "pick" && action !== "toggle" && action !== "done" && action !== "cancel") return null;
	let index: number | undefined;
	if (indexRaw !== undefined && indexRaw !== "") {
		const parsed = Number(indexRaw);
		if (!Number.isInteger(parsed) || parsed < 0) return null;
		index = parsed;
	}
	return { key, action, index };
}

function optionRows(question: RelayQuestion, key: string, selected: number[]): TelegramInlineKeyboardButton[][] {
	const action: CallbackAction = question.multiSelect === true ? "toggle" : "pick";
	return question.options.map((option, i) => {
		const prefix = question.multiSelect === true && selected.includes(i) ? "✅ " : "";
		return [
			{
				text: `${prefix}${NUMBER_EMOJI[i] ?? ""} ${option.label}`.trim(),
				callback_data: callbackData(key, action, i),
			},
		];
	});
}

function footerRows(question: RelayQuestion, key: string): TelegramInlineKeyboardButton[][] {
	const rows: TelegramInlineKeyboardButton[][] = [];
	if (question.multiSelect === true) {
		rows.push([{ text: "✅ Listo", callback_data: callbackData(key, "done") }]);
	}
	rows.push([{ text: "✖️ Cancelar", callback_data: callbackData(key, "cancel"), style: "danger" }]);
	return rows;
}

/** Vista de pregunta (índice 0-based). `selected` aplica sólo a multiSelect. */
export function buildQuestionView(
	question: RelayQuestion,
	index: number,
	total: number,
	key: string,
	selected: number[] = [],
): QuestionView {
	const text = [
		headerLine(index, total, question),
		"",
		escapeHtml(question.question),
		"",
		questionBody(question, selected),
		"",
		footerHint(question),
	].join("\n");
	return {
		text,
		parseMode: "html",
		replyMarkup: {
			inline_keyboard: [...optionRows(question, key, selected), ...footerRows(question, key)],
		},
	};
}

/** Texto de cierre de UNA pregunta ya respondida (edita la vista de pregunta). */
export function buildAnsweredText(
	question: RelayQuestion,
	index: number,
	total: number,
	answer: string,
): string {
	const chip = question.header ? ` · ${escapeHtml(question.header)}` : "";
	return `✅ <b>${index + 1}/${total}${chip}</b>\n${escapeHtml(question.question)}\n→ ${escapeHtml(answer)}`;
}

/** Resumen final una vez respondidas todas (o cancelado). */
export function buildFinalSummaryText(
	questions: RelayQuestion[],
	answers: ReadonlyArray<RelayAnswer | undefined>,
): string {
	const lines = questions.map((question, i) => {
		const chip = question.header ? ` (${escapeHtml(question.header)})` : "";
		const answer = answers[i];
		const value = answer === undefined ? "—" : answerLabel(answer);
		return `${i + 1}.${chip} → ${escapeHtml(value)}`;
	});
	return ["📋 <b>Respuestas enviadas</b>", "", ...lines, "", "El agente continúa con estas decisiones."].join("\n");
}
