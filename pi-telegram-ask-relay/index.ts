// pi-telegram-ask-relay — contesta ask_user_question desde Telegram.
//
// Problema: rpiv-ask-user-question renderiza su cuestionario con
// ctx.ui.custom() (overlay TUI bloqueante). pi-telegram proyecta mensajes del
// asistente/razonamiento/evidencia de tools, pero NO overlays de UI: en un
// turno nacido en Telegram la pregunta nunca llega al chat y el run queda
// colgado esperando la terminal.
//
// Solución (sin bifurcar nada): interceptar el tool_call ANTES de que la tool
// ejecute (pi permite bloquear con { block, reason }), proyectar las preguntas
// al chat del turno con botones inline (Delivery API de pi-telegram, scope
// "active-turn" — si no hay turno de Telegram el envío falla y pasamos a
// passthrough: el cuestionario TUI original se abre como hoy), absorber la
// respuesta con un raw update handler (namespace `askrelay:`, texto libre del
// chat) y devolverla como `reason` del bloqueo. El reason se redacta para que
// el modelo sepa que son RESPUESTAS, no un error (pi marca los bloqueos como
// error).
//
// Ciclo de vida: el update handler se registra en session_start y se retira en
// session_shutdown (patrón documentado por pi-telegram para companions). La
// carga de la API del bridge es perezosa y resiliente (telegram-api.ts); si no
// se resuelve, la extensión se auto-desactiva con un aviso — nunca rompe la
// tool original.

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { loadRelayConfig } from "./config";
import { AskRelay, ASK_USER_QUESTION_TOOL } from "./relay";
import { loadTelegramBridgeApi } from "./telegram-api";

export { ASK_USER_QUESTION_TOOL };
export { AskRelay };

export default function telegramAskRelay(pi: ExtensionAPI): void {
	let relay: AskRelay | null = null;
	let apiMissingWarned = false;
	let unregisterUpdates: (() => void) | undefined;

	const ensureRelay = async (notify?: (message: string, level?: "info" | "error") => void): Promise<AskRelay | null> => {
		if (relay) return relay;
		const api = await loadTelegramBridgeApi();
		if (!api) {
			if (!apiMissingWarned) {
				apiMissingWarned = true;
				const message =
					"pi-telegram-ask-relay: no encontré @llblab/pi-telegram (ni en node_modules ni bajo el dir de pi) — relay inactivo, ask_user_question queda como siempre.";
				if (notify) notify(message, "info");
				else console.error(message);
			}
			return null;
		}
		relay = new AskRelay({ api, getConfig: () => loadRelayConfig() });
		return relay;
	};

	pi.on("session_start", async (_event, ctx) => {
		const instance = await ensureRelay((message, level) => ctx.ui.notify(message, level ?? "info"));
		if (!instance) return;
		unregisterUpdates?.();
		unregisterUpdates = instance.registerUpdateHandler();
	});

	pi.on("session_shutdown", async () => {
		unregisterUpdates?.();
		unregisterUpdates = undefined;
	});

	pi.on("tool_call", async (event, ctx) => {
		if (event.toolName !== ASK_USER_QUESTION_TOOL) return undefined;
		const instance = await ensureRelay();
		if (!instance) return undefined;
		return instance.handleToolCall(event, ctx);
	});
}
