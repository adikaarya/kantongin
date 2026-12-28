import 'server-only';

export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

interface TelegramSendOptions {
  reply_markup?: TelegramReplyMarkup;
  disable_web_page_preview?: boolean;
}

function getBotBaseUrl(): string {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN belum dikonfigurasi.');
  }
  return `https://api.telegram.org/bot${token}`;
}

export function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

async function callTelegram(method: string, payload: Record<string, unknown>) {
  const res = await fetch(`${getBotBaseUrl()}/${method}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    console.error(`Telegram API ${method} failed (${res.status}):`, errText);
  }
  return res.json().catch(() => null);
}

export async function sendTelegramMessage(
  chatId: number | string,
  htmlText: string,
  options?: TelegramSendOptions
) {
  return callTelegram('sendMessage', {
    chat_id: chatId,
    text: htmlText,
    parse_mode: 'HTML',
    disable_web_page_preview: options?.disable_web_page_preview ?? true,
    ...(options?.reply_markup ? { reply_markup: options.reply_markup } : {}),
  });
}

export async function editTelegramMessage(
  chatId: number | string,
  messageId: number,
  htmlText: string,
  replyMarkup?: TelegramReplyMarkup
) {
  return callTelegram('editMessageText', {
    chat_id: chatId,
    message_id: messageId,
    text: htmlText,
    parse_mode: 'HTML',
    reply_markup: replyMarkup ?? { inline_keyboard: [] },
  });
}

export async function answerCallbackQuery(callbackQueryId: string, text?: string) {
  return callTelegram('answerCallbackQuery', {
    callback_query_id: callbackQueryId,
    ...(text ? { text } : {}),
  });
}
