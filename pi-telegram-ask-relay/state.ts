// state — máquina de estados pura del interrogatorio retransmitido.
//
// Sin I/O: las transiciones devuelven el nuevo estado y el relay (relay.ts)
// traduce eso a vistas/envíos. Una instancia de AskRelay mantiene a lo sumo UN
// RelayState vivo (la tool es bloqueante; pi no apila ask_user_question).
//
// Estados: "asking" (esperando respuesta de la pregunta qIndex) → "answered"
// (todas respondidas) | "cancelled" (el usuario canceló desde Telegram).

import type { RelayParams, RelayQuestion } from "./questions";

export type RelayAnswer = { kind: "option"; label: string; description?: string } | { kind: "text"; text: string };

export interface RelayState {
	key: string;
	toolCallId: string;
	questions: RelayQuestion[];
	/** Índice de la pregunta en curso (0-based). */
	qIndex: number;
	/** Respuestas confirmadas, en orden de pregunta. */
	answers: RelayAnswer[];
	/** Índices seleccionados (toggle) de la pregunta multiSelect en curso. */
	selected: number[];
	status: "asking" | "answered" | "cancelled";
}

export function initRelayState(toolCallId: string, key: string, params: RelayParams): RelayState {
	return {
		key,
		toolCallId,
		questions: params.questions,
		qIndex:  0,
		answers: [],
		selected: [],
		status: "asking",
	};
}

export interface Transition {
	state: RelayState;
	/** true si la pregunta en curso quedó resuelta y qIndex avanzó. */
	advanced: boolean;
}

function confirmCurrent(state: RelayState, answer: RelayAnswer): Transition {
	const answers = [...state.answers, answer];
	const qIndex = state.qIndex + 1;
	const finished = qIndex >= state.questions.length;
	return {
		state: {
			...state,
			answers,
			qIndex,
			selected: [],
			status: finished ? "answered" : "asking",
		},
		advanced: true,
	};
}

/** Selección simple (single-select): resuelve la pregunta en curso. */
export function applyPick(state: RelayState, index: number): Transition | null {
	if (state.status !== "asking") return null;
	const question = state.questions[state.qIndex];
	if (!question || question.multiSelect === true) return null;
	if (!Number.isInteger(index) || index < 0 || index >= question.options.length) return null;
	const option = question.options[index];
	return confirmCurrent(state, { kind: "option", label: option.label, description: option.description });
}

/** Toggle multiSelect: (de)selecciona sin avanzar. */
export function applyToggle(state: RelayState, index: number): RelayState | null {
	if (state.status !== "asking") return null;
	const question = state.questions[state.qIndex];
	if (!question || question.multiSelect !== true) return null;
	if (!Number.isInteger(index) || index < 0 || index >= question.options.length) return null;
	const selected = state.selected.includes(index)
		? state.selected.filter((i) => i !== index)
		: [...state.selected, index];
	return { ...state, selected };
}

/** "Listo" multiSelect: confirma los seleccionados (al menos uno). */
export function applyDone(state: RelayState): Transition | null {
	if (state.status !== "asking") return null;
	const question = state.questions[state.qIndex];
	if (!question || question.multiSelect !== true) return null;
	if (state.selected.length === 0) return null;
	const labels = state.selected
		.slice()
		.sort((a, b) => a - b)
		.map((i) => question.options[i])
		.map((option) => `${option.label}${option.description ? ` — ${option.description}` : ""}`);
	return confirmCurrent(state, { kind: "option", label: labels.join(", ") });
}

/** Texto libre del chat: cuenta como respuesta de la pregunta en curso
 *  (equivalente a la fila "Type something." del cuestionario TUI). */
export function applyText(state: RelayState, text: string): Transition | null {
	if (state.status !== "asking") return null;
	const trimmed = text.trim();
	if (trimmed === "") return null;
	return confirmCurrent(state, { kind: "text", text: trimmed });
}

export function applyCancel(state: RelayState): RelayState {
	if (state.status !== "asking") return state;
	return { ...state, status: "cancelled", selected: [] };
}

/** Etiqueta corta de una respuesta (para vistas y summary). */
export function answerLabel(answer: RelayAnswer | undefined): string {
	if (!answer) return "—";
	return answer.kind === "text" ? `«${answer.text}»` : answer.label;
}

/**
 * El `reason` que el modelo ve como resultado del tool_call bloqueado.
 * pi marca los tool calls bloqueados como error: el texto abre aclarando
 * que NO lo es, para que el modelo no reintente ni se disculpe.
 */
export function formatReason(state: RelayState): string {
	if (state.status === "cancelled") {
		return [
			"[pi-telegram-ask-relay] El usuario CANCELÓ el cuestionario desde Telegram (equivalente a Esc en la terminal).",
			"Esto NO es un error de la herramienta: respóndelo igual que una cancelación normal (answers: [], cancelled: true) — decide tú, o pregunta en texto plano dentro de tu respuesta.",
		].join("\n");
	}
	const lines = state.questions.map((question, i) => {
		const chip = question.header ? ` (${question.header})` : "";
		const answer = state.answers[i];
		const value =
			answer === undefined
				? "(sin respuesta)"
				: answer.kind === "text"
					? `respuesta libre: «${answer.text}»`
					: answer.label;
		return `${i + 1}.${chip} ${question.question} → ${value}`;
	});
	return [
		"[pi-telegram-ask-relay] El usuario respondió el cuestionario DESDE TELEGRAM (tool interceptada a propósito por el relay móvil — esto NO es un error):",
		...lines,
		"Continúa con estas respuestas como si ask_user_question las hubiera devuelto. No las vuelvas a preguntar.",
	].join("\n");
}
