// Stub de tipos para "@llblab/pi-telegram/keyboard" (tsconfig paths → aquí).
// Superficie verificada contra @llblab/pi-telegram 0.43.0 (lib/keyboard.ts).

export type TelegramInlineKeyboardButtonStyle = "danger" | "success" | "primary";

export type TelegramInlineKeyboardButton = {
	text: string;
	style?: TelegramInlineKeyboardButtonStyle;
} & (
	| { callback_data: string; disabled?: never }
	| { disabled: Record<string, never>; callback_data?: never }
);

export interface TelegramInlineKeyboardMarkup {
	inline_keyboard: TelegramInlineKeyboardButton[][];
}
