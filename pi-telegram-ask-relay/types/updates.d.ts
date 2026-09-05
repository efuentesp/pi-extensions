// Stub de tipos para "@llblab/pi-telegram/updates" (tsconfig paths → aquí).
// Superficie verificada contra @llblab/pi-telegram 0.43.0 (lib/updates.ts).

export type TelegramUpdateHandlerVerdict = "consume" | "pass";

export type TelegramUpdateHandler = (
	update: unknown,
	execution?: unknown,
) => TelegramUpdateHandlerVerdict | void | Promise<TelegramUpdateHandlerVerdict | void>;

export declare function registerTelegramUpdateHandler(handler: TelegramUpdateHandler): () => void;
