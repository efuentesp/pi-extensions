// Integración del relay contra una API de pi-telegram falsa: fija el contrato
// completo del flujo — passthrough cuando no hay turno de Telegram, blocking
// con reason cuando sí, avance multi-pregunta, multiSelect, texto libre,
// cancel, timeout, abort y aislamiento por chat/callback.

import { describe, expect, it, vi } from "vitest";
import { DEFAULT_RELAY_CONFIG, type RelayConfig } from "../config";
import { AskRelay, type ToolCallLike } from "../relay";
import type {
	TelegramBridgeApi,
	TelegramDeliveryHandle,
	TelegramDeliveryResult,
	TelegramDeliveryTarget,
	TelegramDeliveryView,
	TelegramUpdateHandler,
} from "../telegram-api";

type SendOptions = { scope: unknown };
type FakeHandler = (update: unknown) => "consume" | "pass" | Promise<"consume" | "pass">;

class FakeApi implements TelegramBridgeApi {
	sent: Array<{ view: TelegramDeliveryView; options: SendOptions }> = [];
	edited: Array<{ handle: TelegramDeliveryHandle; view: TelegramDeliveryView }> = [];
	deleted: TelegramDeliveryHandle[] = [];
	registered: number = 0;
	/** Simula "no hay turno activo de Telegram" si true. */
	failSend = false;

	private nextId = 100;
	private handleCounter = 0;

	sendTelegramView(view: TelegramDeliveryView, options: SendOptions): Promise<TelegramDeliveryResult<TelegramDeliveryHandle>> {
		this.sent.push({ view, options });
		if (this.failSend) {
			return Promise.resolve({ ok: false, reason: "target-unavailable", message: "no active turn" });
		}
		return Promise.resolve({ ok: true, value: this.newHandle() });
	}

	editTelegramView(handle: TelegramDeliveryHandle, view: TelegramDeliveryView): Promise<TelegramDeliveryResult<TelegramDeliveryHandle>> {
		this.edited.push({ handle, view });
		return Promise.resolve({ ok: true, value: this.newHandle() });
	}

	deleteTelegramView(handle: TelegramDeliveryHandle): Promise<TelegramDeliveryResult<void>> {
		this.deleted.push(handle);
		return Promise.resolve({ ok: true, value: undefined });
	}

	registerTelegramUpdateHandler(handler: TelegramUpdateHandler): () => void {
		this.registered += 1;
		this.handler = handler as FakeHandler;
		return () => {
			this.registered -= 1;
		};
	}

	 handler: FakeHandler | null = null;

	private newHandle(): TelegramDeliveryHandle {
		this.handleCounter += 1;
		return { target: this.target, messageIds: [this.nextId++], generation: `g${this.handleCounter}` };
	}

	target: TelegramDeliveryTarget = { chatId: 42 };
}

const SINGLE: ToolCallLike = {
	toolCallId: "tc1",
	toolName: "ask_user_question",
	input: {
		questions: [
			{
				question: "¿Auth?",
				header: "Auth",
				options: [
					{ label: "OAuth", description: "estándar" },
					{ label: "API key" },
				],
			},
		],
	},
};

const TWO_QUESTIONS: ToolCallLike = {
	toolCallId: "tc2",
	toolName: "ask_user_question",
	input: {
		questions: [
			{ question: "¿Uno?", header: "Uno", options: [{ label: "A" }, { label: "B" }] },
			{ question: "¿Dos?", header: "Dos", multiSelect: true, options: [{ label: "X" }, { label: "Y" }] },
		],
	},
};

function makeRelay(api: FakeApi, config: Partial<RelayConfig> = {}) {
	const cfg: RelayConfig = { ...DEFAULT_RELAY_CONFIG, ...config };
	const relay = new AskRelay({ api, getConfig: () => cfg, newKey: () => "testkey" });
	const dispose = relay.registerUpdateHandler();
	return { relay, dispose, api };
}

function click(action: string, key = "testkey", chatId = 42) {
	return {
		callback_query: {
			data: `askrelay:${key}:${action}`,
			message: { chat: { id: chatId } },
		},
	};
}

function clickIndex(action: string, index: number, key = "testkey", chatId = 42) {
	return {
		callback_query: {
			data: `askrelay:${key}:${action}:${index}`,
			message: { chat: { id: chatId } },
		},
	};
}

function textMessage(text: string, chatId = 42) {
	return { message: { text, chat: { id: chatId } } };
}

describe("AskRelay.handleToolCall", () => {
	it("ignora otras tools, config deshabilitada e input inválido (sin tocar Telegram)", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		expect(await relay.handleToolCall({ toolCallId: "x", toolName: "bash", input: {} }, {})).toBeUndefined();
		expect(
			await relay.handleToolCall({ toolCallId: "x", toolName: "ask_user_question", input: {} }, {}),
		).toBeUndefined();
		const disabled = makeRelay(new FakeApi(), { enabled: false });
		expect(await disabled.relay.handleToolCall(SINGLE, {})).toBeUndefined();
		expect(api.sent).toHaveLength(0);
	});

	it("passthrough cuando sendTelegramView falla (turno local, sin block)", async () => {
		const api = new FakeApi();
		api.failSend = true;
		const { relay } = makeRelay(api);
		const result = await relay.handleToolCall(SINGLE, {});
		expect(result).toBeUndefined();
	});

	it("happy path single: envía con scope active-turn, pick → consume, block con reason", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		const pending = relay.handleToolCall(SINGLE, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		expect(api.sent[0]?.options.scope).toEqual({ kind: "active-turn" });
		expect(api.sent[0]?.view.text).toContain("¿Auth?");

		const verdict = await api.handler!(clickIndex("pick", 1));
		expect(verdict).toBe("consume");
		const result = await pending;
		expect(result).toEqual({ block: true, reason: expect.stringContaining("→ API key") });
		expect(result?.reason).toContain("NO es un error");
	});

	it("dos preguntas: pick en la primera envía la segunda; texto libre cierra", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		const pending = relay.handleToolCall(TWO_QUESTIONS, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));

		expect(await api.handler!(clickIndex("pick", 0))).toBe("consume");
		await vi.waitFor(() => expect(api.sent).toHaveLength(2));
		expect(api.sent[1]?.options.scope).toEqual({ kind: "target", target: { chatId: 42 } });
		expect(api.sent[1]?.view.text).toContain("¿Dos?");

		expect(await api.handler!(textMessage("de las dos, X y Y"))).toBe("consume");
		const result = await pending;
		expect(result?.reason).toContain("→ A");
		expect(result?.reason).toContain("respuesta libre: «de las dos, X y Y»");
	});

	it("multiSelect: toggles re-renderizan (edit), done confirma", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		const pending = relay.handleToolCall(TWO_QUESTIONS, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		await api.handler!(clickIndex("pick", 0));

		expect(await api.handler!(clickIndex("toggle", 1))).toBe("consume");
		expect(await api.handler!(clickIndex("toggle", 0))).toBe("consume");
		await vi.waitFor(() => expect(api.edited.length).toBeGreaterThanOrEqual(3)); // answered + 2 toggles
		expect(api.edited.at(-1)?.view.text).toContain("✅");

		expect(await api.handler!(click("done"))).toBe("consume");
		const result = await pending;
		expect(result?.reason).toContain("X, Y");
	});

	it("cancel → reason de cancelación", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		const pending = relay.handleToolCall(SINGLE, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		await api.handler!(click("cancel"));
		const result = await pending;
		expect(result?.reason).toContain("CANCELÓ");
	});

	it("callbacks ajenos y chats ajenos pasan; sin relay pendiente todo pasa", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		expect(await api.handler!(textMessage("hola"))).toBe("pass");
		expect(await api.handler!(click("pick", "otrokey"))).toBe("pass");
		expect(await api.handler!({ callback_query: { data: "menu:algo", message: { chat: { id: 42 } } } })).toBe("pass");

		const pending = relay.handleToolCall(SINGLE, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		expect(await api.handler!(textMessage("hola", 999))).toBe("pass"); // otro chat
		expect(await api.handler!(clickIndex("pick", 0, "testkey", 999))).toBe("pass");
		expect(await api.handler!(clickIndex("pick", 0))).toBe("consume");
		expect((await pending)?.reason).toContain("OAuth");
	});

	it("relayLocalTurns usa scope instance", async () => {
		const { relay, api } = makeRelay(new FakeApi(), { relayLocalTurns: true });
		const pending = relay.handleToolCall(SINGLE, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		expect(api.sent[0]?.options.scope).toEqual({ kind: "instance" });
		await api.handler!(clickIndex("pick", 0));
		expect((await pending)?.reason).toContain("OAuth");
	});

	it("timeout: sin block (passthrough a TUI) y avisa en la vista", async () => {
		vi.useFakeTimers();
		try {
			const { relay, api } = makeRelay(new FakeApi(), { timeoutMinutes: 0.01 });
			const pending = relay.handleToolCall(SINGLE, {});
			await vi.waitFor(() => expect(api.sent).toHaveLength(1));
			await vi.advanceTimersByTimeAsync(60 * 1000 + 10);
			expect(await pending).toBeUndefined();
			expect(api.edited.at(-1)?.view.text).toContain("Sin respuesta");
		} finally {
			vi.useRealTimers();
		}
	});

	it("abort del run: sin block y vista descartada", async () => {
		const controller = new AbortController();
		const { relay, api } = makeRelay(new FakeApi());
		const pending = relay.handleToolCall(SINGLE, { signal: controller.signal });
		await vi.waitFor(() => expect(api.sent).toHaveLength(1));
		controller.abort();
		expect(await pending).toBeUndefined();
		expect(api.edited.at(-1)?.view.text).toContain("descartado");
	});

	it("serializa dos llamadas simultáneas", async () => {
		const { relay, api } = makeRelay(new FakeApi());
		const first = relay.handleToolCall(SINGLE, {});
		const second = relay.handleToolCall({ ...SINGLE, toolCallId: "tc3" }, {});
		await vi.waitFor(() => expect(api.sent).toHaveLength(1)); // sólo la primera se envía
		await api.handler!(clickIndex("pick", 0));
		expect((await first)?.reason).toContain("OAuth");
		await vi.waitFor(() => expect(api.sent.length).toBeGreaterThanOrEqual(2)); // summary + Q1 de la segunda
		await api.handler!(clickIndex("pick", 1));
		expect((await second)?.reason).toContain("API key");
	});
});
