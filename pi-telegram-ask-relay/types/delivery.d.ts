// Stub de tipos para "@llblab/pi-telegram/delivery" (ver cabecera de
// delivery.d.ts… ver README de la extensión: tsc resuelve por tsconfig paths).
// Superficie verificada contra @llblab/pi-telegram 0.43.0 (lib/delivery.ts).

import type { TelegramInlineKeyboardMarkup } from "./keyboard";

export type TelegramDeliveryParseMode = "plain" | "html" | "markdown";

export interface TelegramDeliveryView {
	text: string;
	parseMode?: TelegramDeliveryParseMode;
	replyMarkup?: TelegramInlineKeyboardMarkup;
}

export interface TelegramDeliveryTarget {
	chatId: number;
	threadId?: number;
}

export type TelegramDeliveryScope =
	| { kind: "active-turn" }
	| { kind: "instance" }
	| { kind: "aggregate" }
	| { kind: "target"; target: TelegramDeliveryTarget };

export interface TelegramDeliveryHandle {
	readonly target: TelegramDeliveryTarget;
	readonly messageIds: readonly number[];
	readonly generation: string;
}

export type TelegramDeliveryFailureReason =
	| "runtime-unavailable"
	| "target-unavailable"
	| "target-unauthorized"
	| "stale-handle"
	| "invalid-view"
	| "commit-unknown"
	| "transport-failed";

export type TelegramDeliveryResult<T> =
	| { ok: true; value: T }
	| { ok: false; reason: TelegramDeliveryFailureReason; message: string; partial?: T };

export interface SendTelegramViewOptions {
	scope: TelegramDeliveryScope;
	replyToMessageId?: number;
}

export declare function sendTelegramView(
	view: TelegramDeliveryView,
	options: SendTelegramViewOptions,
): Promise<TelegramDeliveryResult<TelegramDeliveryHandle>>;

export declare function editTelegramView(
	handle: TelegramDeliveryHandle,
	view: TelegramDeliveryView,
): Promise<TelegramDeliveryResult<TelegramDeliveryHandle>>;

export declare function deleteTelegramView(
	handle: TelegramDeliveryHandle,
): Promise<TelegramDeliveryResult<void>>;

export declare function sendTelegramChatAction(
	action: "typing" | "upload_document" | "upload_photo" | "record_voice",
	options: { scope: TelegramDeliveryScope },
): Promise<TelegramDeliveryResult<void>>;
