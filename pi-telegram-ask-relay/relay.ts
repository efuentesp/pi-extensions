// relay — el pegamento: intercepta tool_call de ask_user_question, proyecta
// el cuestionario a Telegram y devuelve las respuestas como `reason` del
// bloqueo. Todo lo pura vive en state.ts/view.ts; aquí sólo I/O y orquestación.
//
// Contratos que se cruzan:
//   - pi `tool_call` → { block: true, reason } produce un tool result (marcado
//     error) cuyo contenido es `reason`: por eso formatReason aclara que no es
//     un error.
//   - Delivery API: sendTelegramView con scope "active-turn" (solo resuelve si
//     el turno nació en Telegram — ese fallo ES el gate) o "instance" cuando
//     config.relayLocalTurns. El handle de la primera entrega fija el target;
//     las siguientes van con scope "target" explícito.
//   - Raw update handler: devuelve "consume" sólo para callbacks `askrelay:`
//     del relay vivo o texto del MISMO chat mientras hay pregunta pendiente;
//     todo lo demás pasa al routing normal del bridge.

import { randomUUID } from "node:crypto";
import type { RelayConfig } from "./config";
import { parseAskUserParams } from "./questions";
import {
	answerLabel,
	applyCancel,
	applyDone,
	applyPick,
	applyText,
	applyToggle,
	formatReason,
	initRelayState,
	type RelayAnswer,
	type RelayState,
} from "./state";
import type { TelegramBridgeApi, TelegramDeliveryHandle, TelegramDeliveryTarget } from "./telegram-api";
import {
	buildAnsweredText,
	buildFinalSummaryText,
	buildQuestionView,
	parseCallbackData,
} from "./view";

export const ASK_USER_QUESTION_TOOL = "ask_user_question";

export interface RelayDeps {
	api: TelegramBridgeApi;
	getConfig: () => RelayConfig;
	/** Inyectable para tests; por defecto 8 hex de un UUID. */
	newKey?: () => string;
	log?: (message: string) => void;
}

export interface ToolCallLike {
	toolCallId: string;
	toolName: string;
	input: Record<string, unknown>;
}

export interface ToolCallContextLike {
	signal?: AbortSignal;
}

export type ToolCallOutcome = { block: true; reason: string } | undefined;

type Scope = { kind: "active-turn" } | { kind: "instance" } | { kind: "target"; target: TelegramDeliveryTarget };

interface Pending {
	state: RelayState;
	target: TelegramDeliveryTarget;
	handle: TelegramDeliveryHandle;
}

function threadOf(message: unknown): number | undefined {
	const msg = message as { message_thread_id?: unknown; thread_id?: unknown } | null | undefined;
	const value = msg?.message_thread_id ?? msg?.thread_id;
	return typeof value === "number" ? value : undefined;
}

function sameThread(message: unknown, target: TelegramDeliveryTarget): boolean {
	return threadOf(message) === (target.threadId ?? undefined);
}

export class AskRelay {
	private readonly deps: RelayDeps;
	private pending: Pending | null = null;
	private queue: Promise<unknown> = Promise.resolve();
	private settleOutcome: ((outcome: "answered" | "cancelled") => void) | null = null;

	constructor(deps: RelayDeps) {
		this.deps = deps;
	}

	private log(message: string): void {
		this.deps.log?.(message);
	}

	/** Registra el handler de updates crudos; devuelve el disposer. */
	registerUpdateHandler(): () => void {
		return this.deps.api.registerTelegramUpdateHandler((update) => this.onUpdate(update));
	}

	/** Punto de entrada del hook tool_call de pi. */
	async handleToolCall(event: ToolCallLike, ctx: ToolCallContextLike): Promise<ToolCallOutcome> {
		if (event.toolName !== ASK_USER_QUESTION_TOOL) return undefined;
		const config = this.deps.getConfig();
		if (!config.enabled) return undefined;
		const params = parseAskUserParams(event.input);
		if (!params) return undefined; // deja que la tool real valide

		const scope: Scope = config.relayLocalTurns ? { kind: "instance" } : { kind: "active-turn" };
		// Serializa: si el modelo apila dos llamadas, la segunda espera a la
		// primera (el interrogatorio de Telegram es uno a la vez).
		const run = this.queue.then(() => this.runRelay(event.toolCallId, params.questions, scope, ctx, config));
		this.queue = run.then(
			() => undefined,
			() => undefined,
		);
		return run;
	}

	private async runRelay(
		toolCallId: string,
		questions: RelayState["questions"],
		scope: Scope,
		ctx: ToolCallContextLike,
		config: RelayConfig,
	): Promise<ToolCallOutcome> {
		const key = this.deps.newKey?.() ?? randomUUID().replace(/-/g, "").slice(0, 8);
		const state = initRelayState(toolCallId, key, { questions });
		const firstView = buildQuestionView(questions[0], 0, questions.length, key, []);

		const sent = await this.deps.api.sendTelegramView(firstView, { scope });
		if (!sent.ok) {
			// Sin turno activo de Telegram (o bridge caído): passthrough — el
			// cuestionario TUI original se abre como hoy.
			this.log(`ask-relay: passthrough (${sent.reason})`);
			return undefined;
		}

		this.pending = { state, target: sent.value.target, handle: sent.value };
		const outcomePromise = new Promise<"answered" | "cancelled" | "aborted" | "timeout">((resolve) => {
			this.settleOutcome = resolve;
		});
		const cleanup = awaitOutcome(outcomePromise, ctx.signal, config.timeoutMinutes);

		try {
			const outcome = await cleanup.promise;
			if (outcome === "aborted") {
				await this.finishViews("⏹️ <b>Interrogatorio descartado</b> (run abortado en la terminal).");
				return undefined; // sin block: pi lo convierte en "Operation aborted"
			}
			if (outcome === "timeout") {
				await this.finishViews("⏱️ <b>Sin respuesta</b> — el cuestionario pasa a la terminal.");
				return undefined; // sin block → la tool TUI se ejecuta (degradación elegante)
			}
			return { block: true, reason: formatReason(this.pending.state) };
		} finally {
			cleanup.dispose();
			this.pending = null;
			this.settleOutcome = null;
		}
	}

	/** Resuelve el outcome externo; ignora llamadas tardías. */
	private settle(outcome: "answered" | "cancelled"): void {
		this.settleOutcome?.(outcome);
	}

	private async replaceHandle(result: { ok: true; value: TelegramDeliveryHandle }): Promise<void> {
		if (this.pending) this.pending.handle = result.value;
	}

	private async editPending(text: string): Promise<void> {
		const pending = this.pending;
		if (!pending) return;
		const result = await this.deps.api.editTelegramView(pending.handle, { text, parseMode: "html" });
		if (result.ok) await this.replaceHandle(result);
	}

	/** Cierra el relay editando la última vista (abort/timeout). */
	private async finishViews(text: string): Promise<void> {
		const pending = this.pending;
		if (!pending) return;
		const result = await this.deps.api.editTelegramView(pending.handle, { text, parseMode: "html" });
		if (result.ok) pending.handle = result.value;
	}

	/** Edita la pregunta actual a "respondida" y avanza (siguiente o final). */
	private async advanceAfterAnswer(answer: RelayAnswer): Promise<void> {
		const pending = this.pending;
		if (!pending) return;
		const { state } = pending;
		// state.qIndex YA avanzó (confirmCurrent): la pregunta recién respondida
		// es questions[answers.length - 1], alineada 1:1 con las respuestas.
		const answeredIndex = state.answers.length - 1;
		const answeredQuestion = state.questions[answeredIndex];
		await this.editPending(
			buildAnsweredText(answeredQuestion, answeredIndex, state.questions.length, answerLabel(answer)),
		);
		if (state.qIndex >= state.questions.length) {
			const summary = buildFinalSummaryText(state.questions, state.answers);
			const result = await this.deps.api.sendTelegramView(
				{ text: summary, parseMode: "html" },
				{ scope: { kind: "target", target: pending.target } },
			);
			if (result.ok) pending.handle = result.value;
			this.settle("answered");
			return;
		}
		const nextView = buildQuestionView(
			state.questions[state.qIndex],
			state.qIndex,
			state.questions.length,
			state.key,
			[],
		);
		const result = await this.deps.api.sendTelegramView(nextView, {
			scope: { kind: "target", target: pending.target },
		});
		if (result.ok) pending.handle = result.value;
	}

	private async onUpdate(update: unknown): Promise<"consume" | "pass"> {
		const pending = this.pending;
		if (!pending || pending.state.status !== "asking") return "pass";

		// --- callback_query de nuestro namespace ---
		const callback = (update as { callback_query?: { data?: unknown; message?: unknown } } | null)?.callback_query;
		if (callback && typeof callback.data === "string") {
			const parsed = parseCallbackData(callback.data);
			if (!parsed || parsed.key !== pending.state.key) return "pass"; // namespace ajeno u otro relay
			const message = callback.message as { chat?: { id?: unknown } } | null | undefined;
			if (message?.chat?.id !== pending.target.chatId) return "pass";
			if (!sameThread(message, pending.target)) return "pass";

			if (parsed.action === "cancel") {
				pending.state = applyCancel(pending.state);
				await this.editPending("❌ <b>Cuestionario cancelado</b> — el agente fue notificado.");
				this.settle("cancelled");
				return "consume";
			}
			if (parsed.action === "toggle" && parsed.index !== undefined) {
				const next = applyToggle(pending.state, parsed.index);
				if (next) {
					pending.state = next;
					const question = next.questions[next.qIndex];
					const view = buildQuestionView(question, next.qIndex, next.questions.length, next.key, next.selected);
					const result = await this.deps.api.editTelegramView(pending.handle, view);
					if (result.ok) await this.replaceHandle(result);
				}
				return "consume";
			}
			if (parsed.action === "done") {
				const transition = applyDone(pending.state);
				if (transition) {
					pending.state = transition.state;
					await this.advanceAfterAnswer(transition.state.answers[transition.state.answers.length - 1]);
				}
				return "consume";
			}
			if (parsed.action === "pick" && parsed.index !== undefined) {
				const transition = applyPick(pending.state, parsed.index);
				if (transition) {
					pending.state = transition.state;
					await this.advanceAfterAnswer(transition.state.answers[transition.state.answers.length - 1]);
				}
				return "consume";
			}
			return "consume";
		}

		// --- texto libre del chat mientras hay pregunta pendiente ---
		const message = update as
			| { message?: { text?: unknown; chat?: { id?: unknown } } }
			| null
			| undefined;
		const msg = message?.message;
		if (msg && typeof msg.text === "string" && msg.chat?.id === pending.target.chatId && sameThread(msg, pending.target)) {
			const transition = applyText(pending.state, msg.text);
			if (transition) {
				pending.state = transition.state;
				await this.advanceAfterAnswer(transition.state.answers[transition.state.answers.length - 1]);
				return "consume";
			}
		}
		return "pass";
	}
}

/** Carrera answer/abort/timeout con limpieza garantizada de listeners y timer. */
function awaitOutcome(
	outcome: Promise<"answered" | "cancelled" | "aborted" | "timeout">,
	signal: AbortSignal | undefined,
	timeoutMinutes: number,
): { promise: Promise<"answered" | "cancelled" | "aborted" | "timeout">; dispose: () => void } {
	let timer: ReturnType<typeof setTimeout> | undefined;
	let onAbort: (() => void) | undefined;
	if (signal?.aborted) {
		return { promise: Promise.resolve("aborted" as const), dispose: () => {} };
	}
	const racers: Array<Promise<"answered" | "cancelled" | "aborted" | "timeout">> = [outcome];
	if (signal) {
		racers.push(
			new Promise<"aborted">((resolve) => {
				onAbort = () => resolve("aborted");
				signal.addEventListener("abort", onAbort, { once: true });
			}),
		);
	}
	if (timeoutMinutes > 0) {
		racers.push(
			new Promise<"timeout">((resolve) => {
				timer = setTimeout(() => resolve("timeout"), timeoutMinutes * 60_000);
			}),
		);
	}
	const dispose = () => {
		if (timer !== undefined) clearTimeout(timer);
		if (onAbort && signal) signal.removeEventListener("abort", onAbort);
	};
	return { promise: Promise.race(racers).finally(dispose), dispose };
}
