import 'server-only';

export interface TelegramInlineButton {
  text: string;
  callback_data: string;
}

export interface TelegramReplyMarkup {
  inline_keyboard: TelegramInlineButton[][];
}

export interface TelegramForceReply {
  force_reply: true;
  selective?: boolean;
  input_field_placeholder?: string;
}

interface TelegramSendOptions {
  reply_markup?: TelegramReplyMarkup | TelegramForceReply;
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

export async function sendTelegramChatAction(
  chatId: number | string,
  action: 'typing' = 'typing'
) {
  return callTelegram('sendChatAction', {
    chat_id: chatId,
    action,
  });
}

const MAX_TELEGRAM_IMAGE_BYTES = 15 * 1024 * 1024;

function inferImageMimeType(
  filePath: string,
  fallbackMimeType?: string,
  headerContentType?: string | null
): string {
  if (fallbackMimeType && fallbackMimeType.toLowerCase().startsWith('image/')) {
    return fallbackMimeType.toLowerCase().split(';')[0].trim();
  }

  const lower = filePath.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';

  if (headerContentType && headerContentType.toLowerCase().startsWith('image/')) {
    return headerContentType.toLowerCase().split(';')[0].trim();
  }

  return 'image/jpeg';
}

export async function downloadTelegramFileAsBase64(
  fileId: string,
  fallbackMimeType?: string
): Promise<{ base64: string; mimeType: string; filePath: string }> {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  if (!token) {
    throw new Error('TELEGRAM_BOT_TOKEN belum dikonfigurasi.');
  }

  const meta = (await callTelegram('getFile', { file_id: fileId })) as {
    ok?: boolean;
    result?: { file_path?: string; file_size?: number };
    description?: string;
  } | null;

  const filePath = meta?.result?.file_path;
  if (!meta?.ok || !filePath) {
    throw new Error(meta?.description || 'Gagal mendapatkan path file dari Telegram.');
  }

  if (meta.result?.file_size && meta.result.file_size > MAX_TELEGRAM_IMAGE_BYTES) {
    throw new Error('Ukuran gambar terlalu besar (maksimal 15 MB).');
  }

  const fileUrl = `https://api.telegram.org/file/bot${token}/${filePath}`;
  const res = await fetch(fileUrl);
  if (!res.ok) {
    throw new Error(`Gagal mengunduh gambar dari Telegram (HTTP ${res.status}).`);
  }

  const arrayBuffer = await res.arrayBuffer();
  if (arrayBuffer.byteLength === 0) {
    throw new Error('File gambar yang diunduh kosong.');
  }
  if (arrayBuffer.byteLength > MAX_TELEGRAM_IMAGE_BYTES) {
    throw new Error('Ukuran gambar terlalu besar (maksimal 15 MB).');
  }

  const mimeType = inferImageMimeType(filePath, fallbackMimeType, res.headers.get('content-type'));
  const base64 = Buffer.from(arrayBuffer).toString('base64');

  return { base64, mimeType, filePath };
}
