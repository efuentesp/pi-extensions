// questions — parseo y validación ligera de los params de ask_user_question.
//
// El relay intercepta el tool_call ANTES de que la extensión real
// (rpiv-ask-user-question) lo ejecute: su `event.input` es el JSON que el
// modelo pasó. Aquí NO re-implementamos el schema completo (la tool real ya
// valida con TypeBox): sólo confirmamos la forma mínima que el relay sabe
// renderizar en Telegram. Cualquier input que no pase → el relay se hace a un
// lado (no bloquea) y deja que la tool real valide/rechace como hoy.
//
// Límites espejo de rpiv-ask-user-question (tool/types.ts): máx 4 preguntas,
// 2-4 opciones por pregunta. `preview` se tolera pero se ignora (v1 no lo
// renderiza; el hint de la vista lo dice).

export interface RelayOption {
	label: string;
	description?: string;
}

export interface RelayQuestion {
	question: string;
	header?: string;
	multiSelect?: boolean;
	options: RelayOption[];
}

export interface RelayParams {
	questions: RelayQuestion[];
}

export const MAX_QUESTIONS = 4;
export const MIN_OPTIONS = 2;
export const MAX_OPTIONS = 4;

/** Valida la forma de un input de ask_user_question; null si el relay no
 *  sabe manejarlo (y por tanto NO debe interponerse). */
export function parseAskUserParams(input: unknown): RelayParams | null {
	if (input === null || typeof input !== "object") return null;
	const { questions } = input as { questions?: unknown };
	if (!Array.isArray(questions) || questions.length === 0 || questions.length > MAX_QUESTIONS) {
		return null;
	}
	const parsed: RelayQuestion[] = [];
	for (const raw of questions) {
		if (raw === null || typeof raw !== "object") return null;
		const { question, header, multiSelect, options } = raw as Record<string, unknown>;
		if (typeof question !== "string" || question.trim() === "") return null;
		if (header !== undefined && typeof header !== "string") return null;
		if (multiSelect !== undefined && typeof multiSelect !== "boolean") return null;
		if (!Array.isArray(options) || options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) {
			return null;
		}
		const parsedOptions: RelayOption[] = [];
		for (const rawOption of options) {
			if (rawOption === null || typeof rawOption !== "object") return null;
			const { label, description } = rawOption as Record<string, unknown>;
			if (typeof label !== "string" || label.trim() === "") return null;
			if (description !== undefined && typeof description !== "string") return null;
			const option: RelayOption = { label };
			if (typeof description === "string" && description !== "") option.description = description;
			parsedOptions.push(option);
		}
		const parsedQuestion: RelayQuestion = { question, options: parsedOptions };
		if (typeof header === "string" && header !== "") parsedQuestion.header = header;
		if (multiSelect === true) parsedQuestion.multiSelect = true;
		parsed.push(parsedQuestion);
	}
	return { questions: parsed };
}
