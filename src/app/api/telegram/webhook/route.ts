import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import { buildBucketSummaries } from '@/lib/dashboard-helpers';
import {
  advanceDateByOneMonth,
  formatDateID,
  formatIDR,
  getActiveBudgetCycle,
  getBucketLabel,
  getCreditUsage,
  getDaysUntilDueDay,
  getDaysUntilNextDue,
  getJakartaDateString,
  isLiquidWalletType,
  parseIndonesianAmount,
  shiftJakartaDate,
} from '@/lib/format';
import {
  downgradeInvalidTransferToExpense,
  isAmbiguousShopeeText,
  matchCategoryExactOrPartial,
  matchWalletByName,
  parseReceiptImageWithGemini,
  routeTelegramMessageWithGemini,
  type ActivePendingDraftContext,
  type AmbiguityPrompt,
  type MatchedTransactionDraft,
  type RecentTransactionContext,
} from '@/lib/gemini-parser';
import { fetchActiveCycleBudgetData, getBudgetCycleStartDay } from '@/lib/settings-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import {
  answerCallbackQuery,
  downloadTelegramFileAsBase64,
  editTelegramMessage,
  escapeHtml,
  sendTelegramChatAction,
  sendTelegramMessage,
  type TelegramForceReply,
  type TelegramInlineButton,
  type TelegramReplyMarkup,
} from '@/lib/telegram';
import type {
  BotActionType,
  BotPendingAction,
  BucketType,
  Category,
  DailyCashflow,
  Installment,
  Transaction,
  Wallet,
  WalletBalance,
} from '@/types/finance';

export const dynamic = 'force-dynamic';

interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

interface TelegramPhotoSize {
  file_id: string;
  file_unique_id?: string;
  width?: number;
  height?: number;
  file_size?: number;
}

interface TelegramDocument {
  file_id: string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: { id: number };
  text?: string;
  caption?: string;
  photo?: TelegramPhotoSize[];
  document?: TelegramDocument;
  reply_to_message?: {
    message_id: number;
    text?: string;
    caption?: string;
  };
  reply_markup?: TelegramReplyMarkup;
}

interface TelegramCallbackQuery {
  id: string;
  from: TelegramUser;
  message?: TelegramMessage;
  data?: string;
}

interface TelegramUpdate {
  update_id?: number;
  message?: TelegramMessage;
  callback_query?: TelegramCallbackQuery;
}

function shortenLabel(input: string, maxLen = 22): string {
  const clean = input.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function parseCallbackData(data: string): { action: string; targetId: string; extra: string } {
  const parts = data.split(':');
  return {
    action: parts[0] ?? '',
    targetId: parts[1] ?? '',
    extra: parts.slice(2).join(':'),
  };
}

function buildPendingTransactionKeyboard(txId: string): TelegramReplyMarkup {
  return {
    inline_keyboard: [
      [
        { text: '✅ Setujui', callback_data: `approve:${txId}` },
        { text: '❌ Buang', callback_data: `discard:${txId}` },
      ],
      [{ text: '✏️ Edit Draf', callback_data: `ed_menu:${txId}` }],
    ],
  };
}

function buildEditMenuKeyboard(txId: string): TelegramReplyMarkup {
  return {
    inline_keyboard: [
      [
        { text: '🏷️ Kategori', callback_data: `ed_cat:${txId}` },
        { text: '🏦 Dompet', callback_data: `ed_wal:${txId}` },
      ],
      [
        { text: '📝 Judul', callback_data: `ed_ttl:${txId}` },
        { text: '💰 Nominal', callback_data: `ed_amt:${txId}` },
      ],
      [
        { text: '🔄 Tipe', callback_data: `ed_typ:${txId}` },
        { text: '📅 Tanggal', callback_data: `ed_dat:${txId}` },
      ],
      [{ text: '⬅️ Kembali', callback_data: `ed_back:${txId}` }],
    ],
  };
}

function parseTelegramDateInput(raw: string): string | null {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return null;

  if (cleaned === 'hari ini' || cleaned === 'today' || cleaned === 'sekarang' || cleaned === 'skrg') {
    return getJakartaDateString();
  }
  if (cleaned === 'kemarin' || cleaned === 'yesterday') {
    return shiftJakartaDate(-1);
  }
  if (cleaned === 'kemarin lusa') {
    return shiftJakartaDate(-2);
  }

  let y = 0;
  let m = 0;
  let d = 0;

  const isoMatch = cleaned.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmyMatch = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);

  if (isoMatch) {
    y = Number(isoMatch[1]);
    m = Number(isoMatch[2]);
    d = Number(isoMatch[3]);
  } else if (dmyMatch) {
    d = Number(dmyMatch[1]);
    m = Number(dmyMatch[2]);
    y = Number(dmyMatch[3]);
  } else {
    return null;
  }

  if (m < 1 || m > 12 || d < 1 || d > 31 || y < 2000 || y > 2100) {
    return null;
  }

  // Round-trip calendar check to reject dates like 2026-02-31
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() + 1 !== m ||
    dt.getUTCDate() !== d
  ) {
    return null;
  }

  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function buildForceReplyPrompt(
  field: 'Judul' | 'Nominal' | 'Tanggal',
  txId: string,
  errorPrefix?: string
): { html: string; reply_markup: TelegramForceReply } {
  const shortId = txId.slice(0, 8).toLowerCase();
  const prefixLine = errorPrefix ? `⚠️ ${escapeHtml(errorPrefix)}\n\n` : '';

  let body: string;
  if (field === 'Judul') {
    body = `<b>✏️ Edit Judul [#${shortId}]</b>\nBalas pesan ini dengan judul baru:`;
  } else if (field === 'Nominal') {
    body = `<b>💰 Edit Nominal [#${shortId}]</b>\nBalas pesan ini dengan nominal baru (contoh: <code>250000</code> atau <code>250rb</code>):`;
  } else {
    body = `<b>📅 Edit Tanggal [#${shortId}]</b>\nBalas pesan ini dengan tanggal (<code>YYYY-MM-DD</code>, atau ketik <code>hari ini</code> / <code>kemarin</code>):`;
  }

  return {
    html: `${prefixLine}${body}`,
    reply_markup: { force_reply: true, selective: true },
  };
}

function formatTransactionDraftCard(
  draft: {
    title: string;
    amount: number;
    type: 'expense' | 'income' | 'transfer';
    wallet_name: string;
    destination_wallet_name?: string | null;
    category_name?: string | null;
    transaction_date: string;
    ai_note?: string | null;
  },
  header = '🧾 Draf Transaksi Terdeteksi'
): string {
  const typeLabel =
    draft.type === 'income'
      ? '💚 Pemasukan'
      : draft.type === 'transfer'
        ? '🔄 Transfer'
        : '💸 Pengeluaran';

  const walletLine =
    draft.type === 'transfer' && draft.destination_wallet_name
      ? `${escapeHtml(draft.wallet_name)} → ${escapeHtml(draft.destination_wallet_name)}`
      : escapeHtml(draft.wallet_name);

  const lines = [
    `<b>${header}</b>`,
    '',
    `<b>Judul:</b> ${escapeHtml(draft.title)}`,
    `<b>Nominal:</b> ${formatIDR(Number(draft.amount))}`,
    `<b>Tipe:</b> ${typeLabel}`,
    `<b>Dompet:</b> ${walletLine}`,
    ...(draft.category_name ? [`<b>Kategori:</b> ${escapeHtml(draft.category_name)}`] : []),
    `<b>Tanggal:</b> ${draft.transaction_date}`,
    ...(draft.ai_note ? [`\n<i>🤖 ${escapeHtml(draft.ai_note)}</i>`] : []),
  ];

  return lines.join('\n');
}

function formatDueHint(dueDay: number, today: string): string {
  const daysLeft = getDaysUntilDueDay(dueDay, today);
  if (daysLeft === 0) return 'hari ini';
  if (daysLeft <= 3) return `H-${daysLeft}`;
  return `${daysLeft} hari lagi`;
}

async function buildNegativeBalanceWarning(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  walletIds: Array<string | null | undefined>
): Promise<{ html: string; button: TelegramInlineButton } | null> {
  const uniqueIds = Array.from(new Set(walletIds.filter((id): id is string => Boolean(id))));
  if (uniqueIds.length === 0) return null;

  const { data, error } = await supabase
    .from('wallet_balances')
    .select('id, name, type, current_balance')
    .in('id', uniqueIds);

  if (error || !data) return null;

  const negative = (data as Array<Pick<WalletBalance, 'id' | 'name' | 'type' | 'current_balance'>>).filter(
    (w) => isLiquidWalletType(w.type) && Number(w.current_balance ?? 0) < 0
  );

  if (negative.length === 0) return null;

  const lines = [
    '',
    '',
    '🚨 <b>[PRIORITAS 1] Saldo Dompet Kas Negatif!</b>',
    ...negative.map(
      (w) => `• <b>${escapeHtml(w.name)}</b>: ${formatIDR(Number(w.current_balance ?? 0))}`
    ),
    '<i>Cek apakah kamu lupa mencatat top-up/transfer masuk, atau perlu rekonsiliasi saldo.</i>',
  ];

  return {
    html: lines.join('\n'),
    button: { text: '💰 Cek /saldo', callback_data: 'cmd_saldo:1' },
  };
}

async function sendSaldoSummary(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  chatId: number | string
) {
  const { data, error } = await supabase
    .from('wallet_balances')
    .select('*')
    .order('name', { ascending: true });

  if (error) {
    await sendTelegramMessage(chatId, `Gagal mengambil saldo: ${escapeHtml(error.message)}`);
    return;
  }

  const wallets = (data ?? []) as WalletBalance[];
  const liquid = wallets.filter((w) => isLiquidWalletType(w.type));
  const credits = wallets.filter((w) => w.type === 'credit_card' || w.type === 'paylater');
  const totalLiquid = liquid.reduce((sum, w) => sum + Number(w.current_balance ?? 0), 0);

  const lines: string[] = ['<b>💰 Ringkasan Saldo Kantongin</b>', ''];
  lines.push('<b>Bank &amp; E-Wallet</b>');
  for (const w of liquid) {
    const bal = Number(w.current_balance ?? 0);
    const flag = bal < 0 ? ' 🚨' : '';
    lines.push(`• ${escapeHtml(w.name)}: <b>${formatIDR(bal)}</b>${flag}`);
  }
  lines.push(`Total Dana Cair: <b>${formatIDR(totalLiquid)}</b>`);

  if (credits.length > 0) {
    lines.push('', '<b>Kartu Kredit &amp; PayLater</b>');
    for (const w of credits) {
      const { used, remaining, limit } = getCreditUsage(w);
      const dueSuffix = w.due_date ? ` • JT tgl ${w.due_date}` : '';
      lines.push(
        `• ${escapeHtml(w.name)}: terpakai ${formatIDR(used)} • sisa limit <b>${formatIDR(remaining)}</b> (dari ${formatIDR(limit)})${dueSuffix}`
      );
    }
  }

  await sendTelegramMessage(chatId, lines.join('\n'));
}

function findMatchingTransaction(
  recent: RecentTransactionContext[],
  matchedId: string | null,
  query: string | null,
  deleteLatest: boolean
): RecentTransactionContext | null {
  if (recent.length === 0) return null;

  if (matchedId) {
    const exact = recent.find((tx) => tx.id === matchedId);
    if (exact) return exact;
  }

  if (deleteLatest && !query) {
    return recent[0];
  }

  if (query) {
    const q = query.trim().toLowerCase();
    const direct = recent.find(
      (tx) =>
        tx.title.toLowerCase().includes(q) ||
        tx.wallet_name.toLowerCase().includes(q)
    );
    if (direct) return direct;

    const tokens = q.split(/\s+/).filter((t) => t.length >= 2);
    if (tokens.length > 0) {
      let best: { tx: RecentTransactionContext; score: number } | null = null;
      for (const tx of recent) {
        const hay = `${tx.title} ${tx.wallet_name}`.toLowerCase();
        const score = tokens.reduce((acc, tok) => acc + (hay.includes(tok) ? 1 : 0), 0);
        if (score > 0 && (!best || score > best.score)) {
          best = { tx, score };
        }
      }
      if (best) return best.tx;
    }
  }

  return deleteLatest ? recent[0] : null;
}

async function createPendingAction(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  actionType: BotActionType,
  payload: Record<string, unknown>
): Promise<{ id: string } | { error: string }> {
  const { data, error } = await supabase
    .from('bot_pending_actions')
    .insert({
      action_type: actionType,
      payload,
      status: 'pending',
    })
    .select('id')
    .single();

  if (error || !data) {
    return { error: error?.message ?? 'Gagal membuat aksi konfirmasi.' };
  }
  return { id: String(data.id) };
}

async function loadTransactionCardData(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  txId: string,
  header = '🧾 Draf Transaksi Terdeteksi'
): Promise<{ html: string; tx: Transaction } | null> {
  const [txRes, walletsRes, categoriesRes] = await Promise.all([
    supabase.from('transactions').select('*').eq('id', txId).maybeSingle(),
    supabase.from('wallets').select('id, name'),
    supabase.from('categories').select('id, name'),
  ]);

  if (txRes.error || !txRes.data) return null;
  const tx = txRes.data as Transaction;
  const walletMap = new Map(
    ((walletsRes.data ?? []) as Array<{ id: string; name: string }>).map((w) => [w.id, w.name])
  );
  const categoryMap = new Map(
    ((categoriesRes.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name])
  );

  const html = formatTransactionDraftCard(
    {
      title: tx.title,
      amount: Number(tx.amount),
      type: tx.type,
      wallet_name: walletMap.get(tx.wallet_id) ?? 'Dompet',
      destination_wallet_name: tx.destination_wallet_id
        ? (walletMap.get(tx.destination_wallet_id) ?? null)
        : null,
      category_name: tx.category_id ? (categoryMap.get(tx.category_id) ?? null) : null,
      transaction_date: tx.transaction_date,
      ai_note: tx.ai_note,
    },
    header
  );

  return { html, tx };
}

async function sendAmbiguityPrompt(params: {
  supabase: ReturnType<typeof getSupabaseAdmin>;
  chatId: number | string;
  ambiguity: AmbiguityPrompt;
  draft: MatchedTransactionDraft;
  rawInput: string;
  reviseTransactionId?: string | null;
}) {
  const { supabase, chatId, ambiguity, draft, rawInput, reviseTransactionId } = params;
  const pending = await createPendingAction(supabase, 'resolve_ambiguity', {
    field: ambiguity.field,
    options: ambiguity.options,
    question: ambiguity.question,
    draft,
    raw_input: rawInput,
    revise_transaction_id: reviseTransactionId ?? null,
  });

  if ('error' in pending) {
    await sendTelegramMessage(chatId, `Gagal menyiapkan klarifikasi: ${escapeHtml(pending.error)}`);
    return;
  }

  const rows: TelegramInlineButton[][] = [];
  for (let i = 0; i < ambiguity.options.length; i += 2) {
    const chunk = ambiguity.options.slice(i, i + 2).map((opt, offset) => ({
      text: shortenLabel(opt, 24),
      callback_data: `amb:${pending.id}:${i + offset}`,
    }));
    rows.push(chunk);
  }
  rows.push([{ text: '❌ Batal', callback_data: `act_no:${pending.id}` }]);

  const lines = [
    '<b>❓ Mohon Konfirmasi Dompet</b>',
    '',
    escapeHtml(ambiguity.question),
    '',
    `<i>Draf: ${escapeHtml(draft.title)} — ${formatIDR(draft.amount)} (${draft.transaction_date})</i>`,
  ];

  await sendTelegramMessage(chatId, lines.join('\n'), {
    reply_markup: { inline_keyboard: rows },
  });
}

async function handleManualCommand(
  supabase: ReturnType<typeof getSupabaseAdmin>,
  chatId: number | string,
  rawText: string
) {
  const afterCommand = rawText.replace(/^\/manual(@\w+)?\s*/i, '').trim();
  const usageMsg = [
    '<b>Format /manual (tanpa AI):</b>',
    '• <code>/manual keluar | &lt;nominal&gt; | &lt;dompet&gt; | &lt;kategori&gt; | &lt;judul&gt;</code>',
    '• <code>/manual masuk | &lt;nominal&gt; | &lt;dompet&gt; | &lt;kategori&gt; | &lt;judul&gt;</code>',
    '• <code>/manual transfer | &lt;nominal&gt; | &lt;dompet_asal&gt; | &lt;dompet_tujuan&gt; | &lt;judul&gt;</code>',
    '',
    'Contoh: <code>/manual keluar | 25k | BCA | Makan | Mie Ayam</code>',
    'Contoh: <code>/manual transfer | 1,2jt | BCA | SPayLater | Bayar tagihan</code>',
  ].join('\n');

  if (!afterCommand) {
    await sendTelegramMessage(chatId, usageMsg);
    return;
  }

  const parts = afterCommand.split('|').map((p) => p.trim());
  if (parts.length < 4) {
    await sendTelegramMessage(chatId, `⚠️ Argumen kurang lengkap.\n\n${usageMsg}`);
    return;
  }

  const kindRaw = parts[0].toLowerCase();
  const txType: 'expense' | 'income' | 'transfer' | null =
    kindRaw === 'keluar' || kindRaw === 'expense'
      ? 'expense'
      : kindRaw === 'masuk' || kindRaw === 'income'
        ? 'income'
        : kindRaw === 'transfer' || kindRaw === 'tf'
          ? 'transfer'
          : null;

  if (!txType) {
    await sendTelegramMessage(
      chatId,
      `⚠️ Tipe <b>${escapeHtml(parts[0])}</b> tidak dikenal. Gunakan <code>keluar</code>, <code>masuk</code>, atau <code>transfer</code>.\n\n${usageMsg}`
    );
    return;
  }

  const amount = parseIndonesianAmount(parts[1]);
  if (!amount || amount <= 0) {
    await sendTelegramMessage(
      chatId,
      `⚠️ Nominal <b>${escapeHtml(parts[1])}</b> tidak valid. Contoh: <code>25000</code>, <code>25.000</code>, <code>25k</code>, <code>1,2jt</code>.`
    );
    return;
  }

  const [walletsRes, categoriesRes] = await Promise.all([
    supabase.from('wallets').select('*').order('name', { ascending: true }),
    supabase.from('categories').select('*').order('name', { ascending: true }),
  ]);

  if (walletsRes.error || categoriesRes.error) {
    await sendTelegramMessage(chatId, 'Gagal memuat daftar dompet/kategori dari database.');
    return;
  }

  const wallets = (walletsRes.data ?? []) as Wallet[];
  const categories = (categoriesRes.data ?? []) as Category[];

  const walletRaw = parts[2];
  if (isAmbiguousShopeeText(walletRaw)) {
    await sendTelegramMessage(
      chatId,
      `⚠️ Dompet <b>${escapeHtml(walletRaw)}</b> ambigu. Tulis jelas <code>ShopeePay</code> atau <code>SPayLater</code>.`
    );
    return;
  }
  const sourceWallet = matchWalletByName(walletRaw, wallets);
  if (!sourceWallet) {
    const list = wallets.map((w) => w.name).join(', ') || '(kosong)';
    await sendTelegramMessage(
      chatId,
      `⚠️ Dompet <b>${escapeHtml(walletRaw)}</b> tidak ditemukan.\nDompet tersedia: ${escapeHtml(list)}`
    );
    return;
  }

  let destinationWallet: Wallet | null = null;
  let matchedCategory: Category | null = null;
  const title = (parts[4] ?? '').trim() || `Manual ${txType === 'income' ? 'Pemasukan' : txType === 'transfer' ? 'Transfer' : 'Pengeluaran'}`;

  if (txType === 'transfer') {
    const destRaw = parts[3];
    if (isAmbiguousShopeeText(destRaw)) {
      await sendTelegramMessage(
        chatId,
        `⚠️ Dompet tujuan <b>${escapeHtml(destRaw)}</b> ambigu. Tulis jelas <code>ShopeePay</code> atau <code>SPayLater</code>.`
      );
      return;
    }
    destinationWallet = matchWalletByName(destRaw, wallets);
    if (!destinationWallet) {
      const list = wallets.map((w) => w.name).join(', ') || '(kosong)';
      await sendTelegramMessage(
        chatId,
        `⚠️ Dompet tujuan <b>${escapeHtml(destRaw)}</b> tidak ditemukan.\nDompet tersedia: ${escapeHtml(list)}`
      );
      return;
    }
    if (destinationWallet.id === sourceWallet.id) {
      await sendTelegramMessage(chatId, '⚠️ Dompet asal dan tujuan tidak boleh sama.');
      return;
    }
  } else {
    const catRaw = parts[3];
    const pool =
      txType === 'income'
        ? categories.filter((c) => c.bucket === 'pemasukan')
        : categories.filter((c) => c.bucket !== 'pemasukan');
    matchedCategory = matchCategoryExactOrPartial(catRaw, pool) ?? matchCategoryExactOrPartial(catRaw, categories);
    if (!matchedCategory && catRaw && catRaw !== '-') {
      const list = pool.map((c) => c.name).join(', ') || '(kosong)';
      await sendTelegramMessage(
        chatId,
        `⚠️ Kategori <b>${escapeHtml(catRaw)}</b> tidak ditemukan.\nKategori tersedia: ${escapeHtml(list)}`
      );
      return;
    }
  }

  const today = getJakartaDateString();
  const { data: inserted, error: insertError } = await supabase
    .from('transactions')
    .insert({
      title: title.slice(0, 120),
      amount,
      type: txType,
      wallet_id: sourceWallet.id,
      destination_wallet_id: destinationWallet?.id ?? null,
      category_id: matchedCategory?.id ?? null,
      transaction_date: today,
      status: 'approved',
      source: 'telegram',
      raw_input: rawText,
      ai_note: 'Dicatat manual via /manual (tanpa AI)',
    })
    .select('id')
    .single();

  if (insertError || !inserted) {
    await sendTelegramMessage(
      chatId,
      `Gagal menyimpan transaksi manual: ${escapeHtml(insertError?.message ?? 'Unknown error')}`
    );
    return;
  }

  const walletLine =
    txType === 'transfer' && destinationWallet
      ? `${escapeHtml(sourceWallet.name)} → ${escapeHtml(destinationWallet.name)}`
      : escapeHtml(sourceWallet.name);
  const typeLabel =
    txType === 'income' ? '💚 Pemasukan' : txType === 'transfer' ? '🔄 Transfer' : '💸 Pengeluaran';

  let reply = [
    '<b>✅ Transaksi Manual Tersimpan</b>',
    '',
    `<b>Judul:</b> ${escapeHtml(title)}`,
    `<b>Nominal:</b> ${formatIDR(amount)}`,
    `<b>Tipe:</b> ${typeLabel}`,
    `<b>Dompet:</b> ${walletLine}`,
    ...(matchedCategory ? [`<b>Kategori:</b> ${escapeHtml(matchedCategory.name)}`] : []),
    `<b>Tanggal:</b> ${today}`,
  ].join('\n');

  const negWarning = await buildNegativeBalanceWarning(supabase, [
    sourceWallet.id,
    destinationWallet?.id,
  ]);
  if (negWarning) {
    reply += negWarning.html;
    await sendTelegramMessage(chatId, reply, {
      reply_markup: { inline_keyboard: [[negWarning.button]] },
    });
    return;
  }

  await sendTelegramMessage(chatId, reply);
}

export async function POST(request: Request) {
  // 1. Validate secret webhook header
  const expectedSecret = process.env.TELEGRAM_WEBHOOK_SECRET;
  const providedSecret = request.headers.get('x-telegram-bot-api-secret-token') ?? '';
  if (!expectedSecret || !safeEqual(providedSecret, expectedSecret)) {
    return NextResponse.json({ error: 'Unauthorized webhook request' }, { status: 401 });
  }

  let update: TelegramUpdate;
  try {
    update = (await request.json()) as TelegramUpdate;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON payload' }, { status: 400 });
  }

  const allowedUserId = String(process.env.TELEGRAM_ALLOWED_USER_ID ?? '').trim();

  // 2. Handle inline keyboard callback queries
  if (update.callback_query) {
    const cb = update.callback_query;
    const senderId = String(cb.from?.id ?? '');
    if (!allowedUserId || senderId !== allowedUserId) {
      await answerCallbackQuery(cb.id, 'Akses ditolak. Bot ini bersifat pribadi.');
      return NextResponse.json({ ok: true });
    }

    const { action, targetId, extra } = parseCallbackData(cb.data ?? '');
    const originalText = cb.message?.text
      ? escapeHtml(cb.message.text)
      : '<b>Kantongin Bot</b>';

    const editIfPossible = async (html: string, replyMarkup?: TelegramReplyMarkup) => {
      if (cb.message) {
        await editTelegramMessage(cb.message.chat.id, cb.message.message_id, html, replyMarkup);
      }
    };

    try {
      const supabase = getSupabaseAdmin();

      // 2a. Quick /saldo button callback
      if (action === 'cmd_saldo') {
        await answerCallbackQuery(cb.id, 'Memuat saldo...');
        if (cb.message) {
          await sendSaldoSummary(supabase, cb.message.chat.id);
        }
        return NextResponse.json({ ok: true });
      }

      // 2b. Transaction approve / discard
      if (action === 'approve' || action === 'discard') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const nextStatus = action === 'approve' ? 'approved' : 'discarded';
        const { data: updatedTx, error } = await supabase
          .from('transactions')
          .update({ status: nextStatus })
          .eq('id', targetId)
          .select('id, wallet_id, destination_wallet_id')
          .maybeSingle();

        if (error || !updatedTx) {
          await answerCallbackQuery(cb.id, 'Gagal memperbarui transaksi.');
          return NextResponse.json({ ok: true });
        }

        let statusLine =
          action === 'approve'
            ? '\n\n✅ Disetujui &amp; tersimpan di Kantongin'
            : '\n\n🗑️ Transaksi dibuang';
        let replyMarkup: TelegramReplyMarkup | undefined;

        if (action === 'approve') {
          const negWarning = await buildNegativeBalanceWarning(supabase, [
            updatedTx.wallet_id as string | null,
            updatedTx.destination_wallet_id as string | null,
          ]);
          if (negWarning) {
            statusLine += negWarning.html;
            replyMarkup = { inline_keyboard: [[negWarning.button]] };
          }
        }

        await answerCallbackQuery(
          cb.id,
          action === 'approve' ? 'Transaksi disetujui!' : 'Transaksi dibuang.'
        );
        await editIfPossible(`${originalText}${statusLine}`, replyMarkup);
        return NextResponse.json({ ok: true });
      }

      // 2c. Open Edit Draf sub-menu
      if (action === 'ed_menu') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const card = await loadTransactionCardData(supabase, targetId);
        if (!card || card.tx.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Draf tidak ditemukan atau sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        await answerCallbackQuery(cb.id, 'Pilih bagian yang ingin diedit');
        await editIfPossible(
          `${card.html}\n\n<i>Pilih bagian yang ingin diedit:</i>`,
          buildEditMenuKeyboard(targetId)
        );
        return NextResponse.json({ ok: true });
      }

      // 2d. Return to main pending confirmation card
      if (action === 'ed_back' || action === 'back_tx') {
        const card = await loadTransactionCardData(supabase, targetId);
        await answerCallbackQuery(cb.id);
        if (card) {
          await editIfPossible(card.html, buildPendingTransactionKeyboard(targetId));
        }
        return NextResponse.json({ ok: true });
      }

      // 2e. Open quick wallet switcher (supports ed_wal and legacy chg_w)
      if (action === 'ed_wal' || action === 'chg_w') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const [card, walletsRes] = await Promise.all([
          loadTransactionCardData(supabase, targetId),
          supabase
            .from('wallets')
            .select('id, name')
            .order('name', { ascending: true })
            .order('id', { ascending: true }),
        ]);

        if (!card || card.tx.status !== 'pending' || walletsRes.error) {
          await answerCallbackQuery(cb.id, 'Gagal memuat daftar dompet.');
          return NextResponse.json({ ok: true });
        }

        const walletList = (walletsRes.data ?? []) as Array<{ id: string; name: string }>;
        const rows: TelegramInlineButton[][] = [];
        for (let i = 0; i < walletList.length; i += 2) {
          rows.push(
            walletList.slice(i, i + 2).map((w, offset) => ({
              text: shortenLabel(w.name, 20),
              callback_data: `sw:${targetId}:${i + offset}`,
            }))
          );
        }
        rows.push([
          {
            text: '⬅️ Kembali',
            callback_data: action === 'ed_wal' ? `ed_menu:${targetId}` : `ed_back:${targetId}`,
          },
        ]);

        await answerCallbackQuery(cb.id, 'Pilih dompet baru');
        await editIfPossible(
          `${card.html}\n\n<i>Pilih dompet baru di bawah:</i>`,
          { inline_keyboard: rows }
        );
        return NextResponse.json({ ok: true });
      }

      // 2f. Apply swapped wallet to pending transaction
      if (action === 'sw') {
        const walletIdx = Number(extra);
        if (!targetId || !Number.isInteger(walletIdx) || walletIdx < 0) {
          await answerCallbackQuery(cb.id, 'Pilihan dompet tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const [txRes, walletsRes] = await Promise.all([
          supabase.from('transactions').select('id, type, wallet_id, destination_wallet_id, status').eq('id', targetId).maybeSingle(),
          supabase
            .from('wallets')
            .select('id, name')
            .order('name', { ascending: true })
            .order('id', { ascending: true }),
        ]);

        const txRow = txRes.data as Pick<Transaction, 'id' | 'type' | 'wallet_id' | 'destination_wallet_id' | 'status'> | null;
        const walletList = (walletsRes.data ?? []) as Array<{ id: string; name: string }>;
        const chosen = walletList[walletIdx];
        if (txRes.error || !txRow || txRow.status !== 'pending' || walletsRes.error || !chosen) {
          await answerCallbackQuery(cb.id, 'Dompet atau draf tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const walletUpdates: Record<string, unknown> =
          txRow.type === 'transfer' && chosen.id === txRow.destination_wallet_id
            ? { wallet_id: chosen.id, destination_wallet_id: txRow.wallet_id }
            : { wallet_id: chosen.id };

        const { error: updErr } = await supabase
          .from('transactions')
          .update(walletUpdates)
          .eq('id', targetId);

        if (updErr) {
          await answerCallbackQuery(cb.id, 'Gagal mengganti dompet.');
          return NextResponse.json({ ok: true });
        }

        const card = await loadTransactionCardData(supabase, targetId, '✏️ Draf Transaksi Diperbarui');
        await answerCallbackQuery(cb.id, `Dompet diubah ke ${chosen.name}`);
        if (card) {
          await editIfPossible(card.html, buildPendingTransactionKeyboard(targetId));
        }
        return NextResponse.json({ ok: true });
      }

      // 2g. Open Category picker for pending transaction
      if (action === 'ed_cat') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const [card, categoriesRes] = await Promise.all([
          loadTransactionCardData(supabase, targetId),
          supabase
            .from('categories')
            .select('id, name, bucket')
            .order('name', { ascending: true })
            .order('id', { ascending: true }),
        ]);

        if (!card || card.tx.status !== 'pending' || categoriesRes.error) {
          await answerCallbackQuery(cb.id, 'Gagal memuat daftar kategori.');
          return NextResponse.json({ ok: true });
        }

        const allCategories = (categoriesRes.data ?? []) as Array<{
          id: string;
          name: string;
          bucket: BucketType;
        }>;
        const filteredCats =
          card.tx.type === 'income'
            ? allCategories.filter((c) => c.bucket === 'pemasukan')
            : card.tx.type === 'transfer'
              ? allCategories.filter((c) => c.bucket === 'tabungan')
              : allCategories.filter((c) => c.bucket !== 'pemasukan');

        const rows: TelegramInlineButton[][] = [];
        for (let i = 0; i < filteredCats.length; i += 2) {
          rows.push(
            filteredCats.slice(i, i + 2).map((c) => ({
              text: shortenLabel(c.name, 20),
              callback_data: `set_cat:${targetId}:${c.id.slice(0, 8)}`,
            }))
          );
        }
        rows.push([
          { text: '➖ Tanpa Kategori', callback_data: `set_cat:${targetId}:none` },
          { text: '⬅️ Kembali', callback_data: `ed_menu:${targetId}` },
        ]);

        await answerCallbackQuery(cb.id, 'Pilih kategori baru');
        await editIfPossible(
          `${card.html}\n\n<i>Pilih kategori baru di bawah:</i>`,
          { inline_keyboard: rows }
        );
        return NextResponse.json({ ok: true });
      }

      // 2h. Apply selected Category to pending transaction
      if (action === 'set_cat') {
        if (!targetId || !extra) {
          await answerCallbackQuery(cb.id, 'Pilihan kategori tidak valid.');
          return NextResponse.json({ ok: true });
        }

        let categoryId: string | null = null;
        let toastLabel = 'Kategori dikosongkan';

        if (extra !== 'none') {
          const { data: catsData, error: cErr } = await supabase
            .from('categories')
            .select('id, name');
          if (cErr) {
            await answerCallbackQuery(cb.id, 'Gagal memuat kategori.');
            return NextResponse.json({ ok: true });
          }
          const matched = ((catsData ?? []) as Array<{ id: string; name: string }>).find((c) =>
            c.id.toLowerCase().startsWith(extra.toLowerCase())
          );
          if (!matched) {
            await answerCallbackQuery(cb.id, 'Kategori tidak ditemukan.');
            return NextResponse.json({ ok: true });
          }
          categoryId = matched.id;
          toastLabel = `Kategori diubah ke ${matched.name}`;
        }

        const { error: updErr } = await supabase
          .from('transactions')
          .update({ category_id: categoryId })
          .eq('id', targetId);

        if (updErr) {
          await answerCallbackQuery(cb.id, 'Gagal memperbarui kategori.');
          return NextResponse.json({ ok: true });
        }

        const card = await loadTransactionCardData(supabase, targetId, '✏️ Draf Transaksi Diperbarui');
        await answerCallbackQuery(cb.id, toastLabel);
        if (card) {
          await editIfPossible(card.html, buildPendingTransactionKeyboard(targetId));
        }
        return NextResponse.json({ ok: true });
      }

      // 2i. Open Type picker for pending transaction
      if (action === 'ed_typ') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const card = await loadTransactionCardData(supabase, targetId);
        if (!card || card.tx.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Draf tidak ditemukan atau sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        const rows: TelegramInlineButton[][] = [
          [
            { text: '💸 Pengeluaran', callback_data: `set_typ:${targetId}:expense` },
            { text: '💵 Pemasukan', callback_data: `set_typ:${targetId}:income` },
          ],
          [{ text: '🔁 Transfer', callback_data: `set_typ:${targetId}:transfer` }],
          [{ text: '⬅️ Kembali', callback_data: `ed_menu:${targetId}` }],
        ];

        await answerCallbackQuery(cb.id, 'Pilih tipe transaksi');
        await editIfPossible(
          `${card.html}\n\n<i>Pilih tipe transaksi baru:</i>`,
          { inline_keyboard: rows }
        );
        return NextResponse.json({ ok: true });
      }

      // 2j. Apply selected Type (or prompt destination wallet for Transfer)
      if (action === 'set_typ') {
        if (!targetId || (extra !== 'expense' && extra !== 'income' && extra !== 'transfer')) {
          await answerCallbackQuery(cb.id, 'Tipe transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const card = await loadTransactionCardData(supabase, targetId);
        if (!card || card.tx.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Draf tidak ditemukan atau sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        if (extra === 'transfer') {
          const { data: walletsData, error: wErr } = await supabase
            .from('wallets')
            .select('id, name')
            .order('name', { ascending: true })
            .order('id', { ascending: true });

          if (wErr) {
            await answerCallbackQuery(cb.id, 'Gagal memuat daftar dompet.');
            return NextResponse.json({ ok: true });
          }

          const destOptions = ((walletsData ?? []) as Array<{ id: string; name: string }>).filter(
            (w) => w.id !== card.tx.wallet_id
          );
          if (destOptions.length === 0) {
            await answerCallbackQuery(cb.id, 'Minimal butuh 2 dompet untuk transfer.');
            return NextResponse.json({ ok: true });
          }

          const rows: TelegramInlineButton[][] = [];
          for (let i = 0; i < destOptions.length; i += 2) {
            rows.push(
              destOptions.slice(i, i + 2).map((w) => ({
                text: shortenLabel(w.name, 20),
                callback_data: `set_dst:${targetId}:${w.id.slice(0, 8)}`,
              }))
            );
          }
          rows.push([{ text: '⬅️ Kembali', callback_data: `ed_typ:${targetId}` }]);

          await answerCallbackQuery(cb.id, 'Pilih dompet tujuan transfer');
          await editIfPossible(
            `${card.html}\n\n<i>Pilih dompet tujuan transfer:</i>`,
            { inline_keyboard: rows }
          );
          return NextResponse.json({ ok: true });
        }

        // Switching to expense or income: clear destination_wallet_id and clear incompatible category
        const updates: Record<string, unknown> = {
          type: extra,
          destination_wallet_id: null,
        };
        if (card.tx.category_id) {
          const { data: catRow } = await supabase
            .from('categories')
            .select('bucket')
            .eq('id', card.tx.category_id)
            .maybeSingle();
          const bucket = (catRow as { bucket?: BucketType } | null)?.bucket;
          if (
            (extra === 'income' && bucket && bucket !== 'pemasukan') ||
            (extra === 'expense' && bucket === 'pemasukan')
          ) {
            updates.category_id = null;
          }
        }

        const { error: updErr } = await supabase
          .from('transactions')
          .update(updates)
          .eq('id', targetId);

        if (updErr) {
          await answerCallbackQuery(cb.id, 'Gagal mengubah tipe transaksi.');
          return NextResponse.json({ ok: true });
        }

        const refreshed = await loadTransactionCardData(
          supabase,
          targetId,
          '✏️ Draf Transaksi Diperbarui'
        );
        await answerCallbackQuery(
          cb.id,
          extra === 'income' ? 'Tipe diubah ke Pemasukan' : 'Tipe diubah ke Pengeluaran'
        );
        if (refreshed) {
          await editIfPossible(refreshed.html, buildPendingTransactionKeyboard(targetId));
        }
        return NextResponse.json({ ok: true });
      }

      // 2k. Set destination wallet and atomically switch type to transfer
      if (action === 'set_dst') {
        if (!targetId || !extra) {
          await answerCallbackQuery(cb.id, 'Dompet tujuan tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const [card, walletsRes] = await Promise.all([
          loadTransactionCardData(supabase, targetId),
          supabase.from('wallets').select('id, name'),
        ]);
        if (!card || card.tx.status !== 'pending' || walletsRes.error) {
          await answerCallbackQuery(cb.id, 'Draf atau daftar dompet tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const dest = ((walletsRes.data ?? []) as Array<{ id: string; name: string }>).find((w) =>
          w.id.toLowerCase().startsWith(extra.toLowerCase())
        );
        if (!dest || dest.id === card.tx.wallet_id) {
          await answerCallbackQuery(cb.id, 'Dompet tujuan harus berbeda dari dompet sumber.');
          return NextResponse.json({ ok: true });
        }

        const { error: updErr } = await supabase
          .from('transactions')
          .update({
            type: 'transfer',
            destination_wallet_id: dest.id,
            category_id: null,
          })
          .eq('id', targetId);

        if (updErr) {
          await answerCallbackQuery(cb.id, 'Gagal mengubah ke transfer.');
          return NextResponse.json({ ok: true });
        }

        const refreshed = await loadTransactionCardData(
          supabase,
          targetId,
          '✏️ Draf Transaksi Diperbarui'
        );
        await answerCallbackQuery(cb.id, `Diubah ke Transfer → ${dest.name}`);
        if (refreshed) {
          await editIfPossible(refreshed.html, buildPendingTransactionKeyboard(targetId));
        }
        return NextResponse.json({ ok: true });
      }

      // 2l. ForceReply prompts for Title, Amount, and Date
      if (action === 'ed_ttl' || action === 'ed_amt' || action === 'ed_dat') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const { data: txRow, error: txErr } = await supabase
          .from('transactions')
          .select('id, status')
          .eq('id', targetId)
          .maybeSingle();

        if (txErr || !txRow || txRow.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Draf tidak ditemukan atau sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        const field: 'Judul' | 'Nominal' | 'Tanggal' =
          action === 'ed_ttl' ? 'Judul' : action === 'ed_amt' ? 'Nominal' : 'Tanggal';
        const prompt = buildForceReplyPrompt(field, targetId);

        await answerCallbackQuery(cb.id, `Balas pesan untuk edit ${field.toLowerCase()}`);
        if (cb.message) {
          await sendTelegramMessage(cb.message.chat.id, prompt.html, {
            reply_markup: prompt.reply_markup,
          });
        }
        return NextResponse.json({ ok: true });
      }

      // 2m. Snooze reminder for wallet (snooze_w) or installment (snooze_i) by +1 month
      if (action === 'snooze_w' || action === 'snooze_i') {
        const prefix = targetId.trim().toLowerCase();
        if (!prefix) {
          await answerCallbackQuery(cb.id, 'ID pengingat tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const remainingKeyboard: TelegramReplyMarkup = {
          inline_keyboard: (cb.message?.reply_markup?.inline_keyboard ?? [])
            .map((row) => row.filter((btn) => btn.callback_data !== cb.data))
            .filter((row) => row.length > 0),
        };

        if (action === 'snooze_w') {
          const { data: walletsData, error: wErr } = await supabase
            .from('wallets')
            .select('id, name, due_date, next_due_date');
          if (wErr) {
            await answerCallbackQuery(cb.id, 'Gagal memuat data dompet.');
            return NextResponse.json({ ok: true });
          }

          const wallet = (
            (walletsData ?? []) as Array<{
              id: string;
              name: string;
              due_date: number | null;
              next_due_date?: string | null;
            }>
          ).find((w) => w.id.toLowerCase().startsWith(prefix));

          if (!wallet) {
            await answerCallbackQuery(cb.id, 'Dompet tidak ditemukan.');
            return NextResponse.json({ ok: true });
          }

          const nextDueDate = advanceDateByOneMonth(wallet.next_due_date, wallet.due_date);
          const { error: updErr } = await supabase
            .from('wallets')
            .update({ next_due_date: nextDueDate })
            .eq('id', wallet.id);

          if (updErr) {
            await answerCallbackQuery(cb.id, `Gagal menggeser pengingat: ${updErr.message.slice(0, 60)}`);
            return NextResponse.json({ ok: true });
          }

          await answerCallbackQuery(cb.id, `Digeser ke ${nextDueDate}`);
          await editIfPossible(
            `${originalText}\n\n✅ Pengingat <b>${escapeHtml(wallet.name)}</b> digeser ke <b>${nextDueDate}</b>`,
            remainingKeyboard
          );
          return NextResponse.json({ ok: true });
        }

        // snooze_i
        const { data: instData, error: iErr } = await supabase
          .from('installments')
          .select('id, name, due_day, next_due_date');
        if (iErr) {
          await answerCallbackQuery(cb.id, 'Gagal memuat data cicilan.');
          return NextResponse.json({ ok: true });
        }

        const inst = (
          (instData ?? []) as Array<{
            id: string;
            name: string;
            due_day: number;
            next_due_date?: string | null;
          }>
        ).find((item) => item.id.toLowerCase().startsWith(prefix));

        if (!inst) {
          await answerCallbackQuery(cb.id, 'Cicilan tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const nextDueDate = advanceDateByOneMonth(inst.next_due_date, inst.due_day);
        const { error: updErr } = await supabase
          .from('installments')
          .update({ next_due_date: nextDueDate })
          .eq('id', inst.id);

        if (updErr) {
          await answerCallbackQuery(cb.id, `Gagal menggeser pengingat: ${updErr.message.slice(0, 60)}`);
          return NextResponse.json({ ok: true });
        }

        await answerCallbackQuery(cb.id, `Digeser ke ${nextDueDate}`);
        await editIfPossible(
          `${originalText}\n\n✅ Pengingat <b>${escapeHtml(inst.name)}</b> digeser ke <b>${nextDueDate}</b>`,
          remainingKeyboard
        );
        return NextResponse.json({ ok: true });
      }

      // 2f. Resolve ambiguity inline button
      if (action === 'amb') {
        const optionIdx = Number(extra);
        if (!targetId || !Number.isInteger(optionIdx) || optionIdx < 0) {
          await answerCallbackQuery(cb.id, 'Pilihan tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const { data: pending, error: fetchErr } = await supabase
          .from('bot_pending_actions')
          .select('*')
          .eq('id', targetId)
          .maybeSingle();

        if (fetchErr || !pending) {
          await answerCallbackQuery(cb.id, 'Aksi klarifikasi tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const row = pending as BotPendingAction;
        if (row.status !== 'pending' || row.action_type !== 'resolve_ambiguity') {
          await answerCallbackQuery(cb.id, 'Klarifikasi ini sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        const payload = (row.payload ?? {}) as Record<string, unknown>;
        const options = Array.isArray(payload.options) ? (payload.options as string[]) : [];
        const chosenOption = options[optionIdx];
        if (!chosenOption) {
          await answerCallbackQuery(cb.id, 'Opsi dompet tidak valid.');
          return NextResponse.json({ ok: true });
        }

        const { data: walletsData } = await supabase
          .from('wallets')
          .select('*')
          .order('name', { ascending: true });
        const wallets = (walletsData ?? []) as Wallet[];
        const chosenWallet =
          wallets.find((w) => w.name.toLowerCase() === chosenOption.toLowerCase()) ??
          matchWalletByName(chosenOption, wallets);

        if (!chosenWallet) {
          await answerCallbackQuery(cb.id, `Dompet ${chosenOption} tidak ditemukan.`);
          return NextResponse.json({ ok: true });
        }

        const field =
          payload.field === 'destination_wallet' ? 'destination_wallet' : 'wallet';
        const draft = (payload.draft ?? {}) as MatchedTransactionDraft;
        const rawInput = String(payload.raw_input ?? '');
        const reviseTxId =
          typeof payload.revise_transaction_id === 'string' && payload.revise_transaction_id
            ? payload.revise_transaction_id
            : null;

        const nextDraft: MatchedTransactionDraft = { ...draft };
        if (field === 'destination_wallet') {
          nextDraft.destination_wallet_id = chosenWallet.id;
          nextDraft.destination_wallet_name = chosenWallet.name;
          nextDraft.type = 'transfer';
          nextDraft.category_id = null;
          nextDraft.category_name = null;
        } else {
          nextDraft.wallet_id = chosenWallet.id;
          nextDraft.wallet_name = chosenWallet.name;
        }

        let txId: string;
        if (reviseTxId) {
          const { error: updErr } = await supabase
            .from('transactions')
            .update({
              title: nextDraft.title,
              amount: nextDraft.amount,
              type: nextDraft.type,
              wallet_id: nextDraft.wallet_id,
              destination_wallet_id: nextDraft.destination_wallet_id,
              category_id: nextDraft.category_id,
              transaction_date: nextDraft.transaction_date,
              ai_note: nextDraft.ai_note,
            })
            .eq('id', reviseTxId);
          if (updErr) {
            await answerCallbackQuery(cb.id, 'Gagal memperbarui draf transaksi.');
            return NextResponse.json({ ok: true });
          }
          txId = reviseTxId;
        } else {
          const { data: inserted, error: insErr } = await supabase
            .from('transactions')
            .insert({
              title: nextDraft.title,
              amount: nextDraft.amount,
              type: nextDraft.type,
              wallet_id: nextDraft.wallet_id,
              destination_wallet_id: nextDraft.destination_wallet_id,
              category_id: nextDraft.category_id,
              transaction_date: nextDraft.transaction_date,
              status: 'pending',
              source: 'telegram',
              raw_input: rawInput,
              ai_note: nextDraft.ai_note,
            })
            .select('id')
            .single();

          if (insErr || !inserted) {
            await answerCallbackQuery(cb.id, 'Gagal menyimpan draf transaksi.');
            return NextResponse.json({ ok: true });
          }
          txId = String(inserted.id);
        }

        await supabase
          .from('bot_pending_actions')
          .update({ status: 'confirmed' })
          .eq('id', targetId);

        await answerCallbackQuery(cb.id, `Dipilih: ${chosenWallet.name}`);
        await editIfPossible(`${originalText}\n\n✅ <b>Dipilih:</b> ${escapeHtml(chosenWallet.name)}`);

        if (cb.message) {
          const cardHtml = formatTransactionDraftCard(
            nextDraft,
            reviseTxId ? '✏️ Draf Transaksi Diperbarui' : '🧾 Draf Transaksi Terdeteksi'
          );
          await sendTelegramMessage(cb.message.chat.id, cardHtml, {
            reply_markup: buildPendingTransactionKeyboard(txId),
          });
        }
        return NextResponse.json({ ok: true });
      }

      // 2g. Quick delete transaction button from /recent
      if (action === 'act_del_tx') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const { data: txData, error: fetchErr } = await supabase
          .from('transactions')
          .select('id, title, amount')
          .eq('id', targetId)
          .maybeSingle();

        if (fetchErr || !txData) {
          await answerCallbackQuery(cb.id, 'Transaksi sudah tidak ditemukan.');
          await editIfPossible(`${originalText}\n\nℹ️ <i>Transaksi sudah tidak tersedia atau sudah dihapus.</i>`);
          return NextResponse.json({ ok: true });
        }

        const { error: delErr } = await supabase
          .from('transactions')
          .delete()
          .eq('id', targetId);

        if (delErr) {
          await answerCallbackQuery(cb.id, 'Gagal menghapus transaksi.');
          return NextResponse.json({ ok: true });
        }

        await answerCallbackQuery(cb.id, 'Transaksi dihapus!');
        await editIfPossible(
          `${originalText}\n\n🗑️ <b>Transaksi dihapus:</b> ${escapeHtml(String(txData.title))} (${formatIDR(Number(txData.amount ?? 0))})`
        );
        return NextResponse.json({ ok: true });
      }

      // 2h. Cancel pending bot action
      if (action === 'act_no') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID aksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const { data: pending, error: fetchErr } = await supabase
          .from('bot_pending_actions')
          .select('*')
          .eq('id', targetId)
          .maybeSingle();

        if (fetchErr || !pending) {
          await answerCallbackQuery(cb.id, 'Aksi tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const row = pending as BotPendingAction;
        if (row.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Aksi ini sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        const { error: updErr } = await supabase
          .from('bot_pending_actions')
          .update({ status: 'cancelled' })
          .eq('id', targetId);

        if (updErr) {
          await answerCallbackQuery(cb.id, 'Gagal membatalkan aksi.');
          return NextResponse.json({ ok: true });
        }

        await answerCallbackQuery(cb.id, 'Aksi dibatalkan.');
        await editIfPossible(`${originalText}\n\n❌ <b>Aksi dibatalkan</b>`);
        return NextResponse.json({ ok: true });
      }

      // 2i. Confirm & execute pending bot action
      if (action === 'act_ok') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID aksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const { data: pending, error: fetchErr } = await supabase
          .from('bot_pending_actions')
          .select('*')
          .eq('id', targetId)
          .maybeSingle();

        if (fetchErr || !pending) {
          await answerCallbackQuery(cb.id, 'Aksi tidak ditemukan.');
          return NextResponse.json({ ok: true });
        }

        const row = pending as BotPendingAction;
        if (row.status !== 'pending') {
          await answerCallbackQuery(cb.id, 'Aksi ini sudah diproses.');
          return NextResponse.json({ ok: true });
        }

        const payload = (row.payload ?? {}) as Record<string, unknown>;
        let statusLine = '\n\n✅ <b>Berhasil dijalankan!</b>';
        let toastText = 'Berhasil!';

        if (row.action_type === 'update_budget') {
          const category_id = String(payload.category_id ?? '');
          const month_year = String(payload.month_year ?? '');
          const limit_amount = Math.round(Number(payload.limit_amount ?? 0));
          const category_name = String(payload.category_name ?? 'Kategori');

          const { error: upsertErr } = await supabase
            .from('monthly_budgets')
            .upsert(
              { category_id, month_year, limit_amount },
              { onConflict: 'category_id,month_year' }
            );

          if (upsertErr) {
            await answerCallbackQuery(cb.id, 'Gagal memperbarui budget.');
            await editIfPossible(
              `${originalText}\n\n⚠️ <b>Gagal:</b> ${escapeHtml(upsertErr.message)}`
            );
            return NextResponse.json({ ok: true });
          }
          toastText = 'Budget diperbarui!';
          statusLine = `\n\n✅ <b>Budget diperbarui:</b> ${escapeHtml(category_name)} → ${formatIDR(limit_amount)} (${month_year})`;
        } else if (row.action_type === 'create_category') {
          const name = String(payload.name ?? '').trim();
          const bucket = String(payload.bucket ?? 'keinginan') as BucketType;
          const icon = String(payload.icon ?? 'tag');
          const default_budget = Math.round(Number(payload.default_budget ?? 0));

          const { error: insErr } = await supabase
            .from('categories')
            .insert({ name, bucket, icon, default_budget });

          if (insErr) {
            await answerCallbackQuery(cb.id, 'Gagal membuat kategori.');
            await editIfPossible(
              `${originalText}\n\n⚠️ <b>Gagal:</b> ${escapeHtml(insErr.message)}`
            );
            return NextResponse.json({ ok: true });
          }
          toastText = 'Kategori dibuat!';
          statusLine = `\n\n✅ <b>Kategori ditambahkan:</b> ${escapeHtml(name)} (${getBucketLabel(bucket)} • ${formatIDR(default_budget)})`;
        } else if (row.action_type === 'delete_category') {
          const category_id = String(payload.category_id ?? '');
          const category_name = String(payload.category_name ?? 'Kategori');

          const { error: delErr } = await supabase
            .from('categories')
            .delete()
            .eq('id', category_id);

          if (delErr) {
            const msg =
              delErr.code === '23503'
                ? 'Kategori masih dipakai di transaksi/budget lain.'
                : delErr.message;
            await answerCallbackQuery(cb.id, 'Kategori tidak bisa dihapus.');
            await editIfPossible(`${originalText}\n\n⚠️ <b>Gagal menghapus:</b> ${escapeHtml(msg)}`);
            return NextResponse.json({ ok: true });
          }
          toastText = 'Kategori dihapus!';
          statusLine = `\n\n🗑️ <b>Kategori dihapus:</b> ${escapeHtml(category_name)}`;
        } else if (row.action_type === 'delete_transaction') {
          const transaction_id = String(payload.transaction_id ?? '');
          const title = String(payload.title ?? 'Transaksi');
          const amount = Number(payload.amount ?? 0);

          const { error: delErr } = await supabase
            .from('transactions')
            .delete()
            .eq('id', transaction_id);

          if (delErr) {
            await answerCallbackQuery(cb.id, 'Gagal menghapus transaksi.');
            await editIfPossible(
              `${originalText}\n\n⚠️ <b>Gagal menghapus:</b> ${escapeHtml(delErr.message)}`
            );
            return NextResponse.json({ ok: true });
          }
          toastText = 'Transaksi dihapus!';
          statusLine = `\n\n🗑️ <b>Transaksi dihapus:</b> ${escapeHtml(title)} (${formatIDR(amount)})`;
        } else if (row.action_type === 'reconcile_wallet') {
          const wallet_id = String(payload.wallet_id ?? '');
          const wallet_name = String(payload.wallet_name ?? 'Dompet');
          const delta = Number(payload.delta ?? 0);
          const target_balance = Number(payload.target_balance ?? 0);

          const { data: walletRow, error: wFetchErr } = await supabase
            .from('wallets')
            .select('initial_balance')
            .eq('id', wallet_id)
            .single();

          if (wFetchErr || !walletRow) {
            await answerCallbackQuery(cb.id, 'Dompet tidak ditemukan.');
            await editIfPossible(`${originalText}\n\n⚠️ <b>Gagal:</b> Dompet tidak ditemukan.`);
            return NextResponse.json({ ok: true });
          }

          const nextInitialBalance = Number(walletRow.initial_balance ?? 0) + delta;
          const { error: wUpdErr } = await supabase
            .from('wallets')
            .update({ initial_balance: nextInitialBalance })
            .eq('id', wallet_id);

          if (wUpdErr) {
            await answerCallbackQuery(cb.id, 'Gagal menyesuaikan saldo.');
            await editIfPossible(
              `${originalText}\n\n⚠️ <b>Gagal:</b> ${escapeHtml(wUpdErr.message)}`
            );
            return NextResponse.json({ ok: true });
          }
          toastText = 'Saldo dikoreksi!';
          statusLine = `\n\n✅ <b>Saldo ${escapeHtml(wallet_name)} diperbarui ke ${formatIDR(target_balance)}</b> (delta ${formatIDR(delta, { signed: true })})`;
        } else if (row.action_type === 'create_installment') {
          const name = String(payload.name ?? '').trim();
          const wallet_id = String(payload.wallet_id ?? '').trim();
          const total_amount = Math.round(Number(payload.total_amount ?? 0));
          const monthly_amount = Math.round(Number(payload.monthly_amount ?? 0));
          const total_months = Math.max(1, Math.round(Number(payload.total_months ?? 1)));
          const paid_months = Math.min(total_months, Math.max(0, Math.round(Number(payload.paid_months ?? 0))));
          const due_day = Math.min(31, Math.max(1, Math.round(Number(payload.due_day ?? 1))));
          const notes = typeof payload.notes === 'string' && payload.notes.trim() ? payload.notes.trim() : null;
          const status = paid_months >= total_months ? 'paid_off' : 'active';

          const { error: insErr } = await supabase.from('installments').insert({
            name,
            wallet_id,
            total_amount,
            monthly_amount,
            total_months,
            paid_months,
            due_day,
            status,
            notes,
          });

          if (insErr) {
            await answerCallbackQuery(cb.id, 'Gagal menyimpan cicilan.');
            await editIfPossible(
              `${originalText}\n\n⚠️ <b>Gagal:</b> ${escapeHtml(insErr.message)}`
            );
            return NextResponse.json({ ok: true });
          }
          toastText = 'Cicilan disimpan!';
          statusLine = `\n\n✅ <b>Cicilan ditambahkan:</b> ${escapeHtml(name)} (${formatIDR(monthly_amount)}/bln × ${total_months} bln, JT tgl ${due_day})`;
        } else {
          await answerCallbackQuery(cb.id, 'Tipe aksi tidak didukung.');
          return NextResponse.json({ ok: true });
        }

        await supabase
          .from('bot_pending_actions')
          .update({ status: 'confirmed' })
          .eq('id', targetId);

        await answerCallbackQuery(cb.id, toastText);
        await editIfPossible(`${originalText}${statusLine}`);
        return NextResponse.json({ ok: true });
      }

      await answerCallbackQuery(cb.id, 'Aksi tidak dikenali.');
    } catch (err) {
      console.error('Telegram callback error:', err);
      await answerCallbackQuery(cb.id, 'Terjadi kendala server.');
    }

    return NextResponse.json({ ok: true });
  }

  // 3. Handle incoming text, photo, or image document messages
  const message = update.message;
  if (!message) {
    return NextResponse.json({ ok: true });
  }

  const largestPhoto =
    Array.isArray(message.photo) && message.photo.length > 0
      ? message.photo[message.photo.length - 1]
      : null;
  const imageDocument =
    message.document?.mime_type?.toLowerCase().startsWith('image/')
      ? message.document
      : null;
  const hasImage = Boolean(largestPhoto || imageDocument);
  const hasText = Boolean(message.text && message.text.trim());

  if (!hasImage && !hasText) {
    return NextResponse.json({ ok: true });
  }

  const chatId = message.chat.id;
  const senderId = String(message.from?.id ?? '');

  if (!allowedUserId || senderId !== allowedUserId) {
    await sendTelegramMessage(
      chatId,
      'Maaf, bot <b>Kantongin (@UncGoberBot)</b> ini bersifat pribadi dan hanya dapat digunakan oleh pemilik akun.'
    );
    return NextResponse.json({ ok: true });
  }

  // 3a. Handle receipt photo or payment screenshot
  if (hasImage) {
    try {
      void sendTelegramChatAction(chatId, 'typing').catch(() => {});
      const supabase = getSupabaseAdmin();
      const [walletsRes, categoriesRes] = await Promise.all([
        supabase.from('wallets').select('*').order('name', { ascending: true }),
        supabase.from('categories').select('*').order('name', { ascending: true }),
      ]);

      if (walletsRes.error || categoriesRes.error) {
        await sendTelegramMessage(
          chatId,
          'Gagal membaca data dompet/kategori dari database.'
        );
        return NextResponse.json({ ok: true });
      }

      const wallets = (walletsRes.data ?? []) as Wallet[];
      const categories = (categoriesRes.data ?? []) as Category[];
      const fileId = largestPhoto ? largestPhoto.file_id : imageDocument!.file_id;
      const { base64, mimeType } = await downloadTelegramFileAsBase64(
        fileId,
        imageDocument?.mime_type
      );

      const caption = (message.caption ?? '').trim();
      const rawInput = caption || '[Foto Struk]';
      const result = await parseReceiptImageWithGemini({
        base64,
        mimeType,
        caption,
        wallets,
        categories,
      });

      if (result.ambiguity && result.ambiguity.is_ambiguous) {
        await sendAmbiguityPrompt({
          supabase,
          chatId,
          ambiguity: result.ambiguity,
          draft: result.transaction,
          rawInput,
        });
        return NextResponse.json({ ok: true });
      }

      const parsed =
        result.transaction.type === 'transfer' &&
        (!result.transaction.destination_wallet_id ||
          result.transaction.destination_wallet_id === result.transaction.wallet_id)
          ? downgradeInvalidTransferToExpense(result.transaction, categories)
          : result.transaction;

      const { data: inserted, error: insertError } = await supabase
        .from('transactions')
        .insert({
          title: parsed.title,
          amount: parsed.amount,
          type: parsed.type,
          wallet_id: parsed.wallet_id,
          destination_wallet_id: parsed.destination_wallet_id,
          category_id: parsed.category_id,
          transaction_date: parsed.transaction_date,
          status: 'pending',
          source: 'telegram',
          raw_input: rawInput,
          ai_note: parsed.ai_note,
        })
        .select('id')
        .single();

      if (insertError || !inserted) {
        await sendTelegramMessage(
          chatId,
          `Gagal menyimpan draf dari struk: ${escapeHtml(insertError?.message ?? 'Unknown error')}`
        );
        return NextResponse.json({ ok: true });
      }

      const cardHtml = formatTransactionDraftCard(parsed, '📸 Draf Transaksi dari Struk');
      await sendTelegramMessage(chatId, cardHtml, {
        reply_markup: buildPendingTransactionKeyboard(String(inserted.id)),
      });
      return NextResponse.json({ ok: true });
    } catch (err) {
      console.error('Telegram receipt OCR error:', err);
      const messageText =
        err instanceof Error ? err.message : 'Gagal membaca foto struk dengan AI.';
      await sendTelegramMessage(
        chatId,
        `⚠️ Maaf, belum bisa membaca foto struk ini: ${escapeHtml(messageText)}\nKamu bisa coba kirim foto yang lebih jelas, tambahkan caption, atau gunakan:\n<code>/manual keluar | nominal | dompet | kategori | judul</code>`
      );
      return NextResponse.json({ ok: true });
    }
  }

  const text = message.text!.trim();
  const command = text.split(/\s+/)[0].split('@')[0].toLowerCase();

  try {
    const supabase = getSupabaseAdmin();

    // Direct ForceReply editing for pending draft fields (bypasses Gemini completely)
    const replyText = message.reply_to_message?.text ?? '';
    const editMatch = replyText.match(/Edit (Judul|Nominal|Tanggal) \[#([a-f0-9]{8})\]/i);
    if (editMatch) {
      const rawField = editMatch[1].toLowerCase();
      const field: 'Judul' | 'Nominal' | 'Tanggal' =
        rawField === 'judul' ? 'Judul' : rawField === 'nominal' ? 'Nominal' : 'Tanggal';
      const prefix = editMatch[2].toLowerCase();

      const { data: pendingRows, error: fetchErr } = await supabase
        .from('transactions')
        .select('id, status')
        .eq('status', 'pending')
        .order('created_at', { ascending: false })
        .limit(50);

      if (fetchErr) {
        await sendTelegramMessage(
          chatId,
          `Gagal mencari draf transaksi: ${escapeHtml(fetchErr.message)}`
        );
        return NextResponse.json({ ok: true });
      }

      const targetTx = ((pendingRows ?? []) as Array<{ id: string; status: string }>).find((tx) =>
        tx.id.toLowerCase().startsWith(prefix)
      );

      if (!targetTx) {
        await sendTelegramMessage(
          chatId,
          '⚠️ Draf transaksi tidak ditemukan atau sudah disetujui/dibuang.'
        );
        return NextResponse.json({ ok: true });
      }

      const updates: Record<string, unknown> = {};
      if (field === 'Judul') {
        const nextTitle = text.trim().slice(0, 120);
        if (!nextTitle) {
          const retry = buildForceReplyPrompt('Judul', targetTx.id, 'Judul tidak boleh kosong.');
          await sendTelegramMessage(chatId, retry.html, { reply_markup: retry.reply_markup });
          return NextResponse.json({ ok: true });
        }
        updates.title = nextTitle;
      } else if (field === 'Nominal') {
        const nextAmount = parseIndonesianAmount(text);
        if (!nextAmount || nextAmount <= 0) {
          const retry = buildForceReplyPrompt(
            'Nominal',
            targetTx.id,
            'Nominal tidak valid. Gunakan angka positif (mis. 250000, 250rb, 1,2jt).'
          );
          await sendTelegramMessage(chatId, retry.html, { reply_markup: retry.reply_markup });
          return NextResponse.json({ ok: true });
        }
        updates.amount = nextAmount;
      } else {
        const nextDate = parseTelegramDateInput(text);
        if (!nextDate) {
          const retry = buildForceReplyPrompt(
            'Tanggal',
            targetTx.id,
            'Format tanggal tidak valid. Gunakan YYYY-MM-DD, DD/MM/YYYY, "hari ini", atau "kemarin".'
          );
          await sendTelegramMessage(chatId, retry.html, { reply_markup: retry.reply_markup });
          return NextResponse.json({ ok: true });
        }
        updates.transaction_date = nextDate;
      }

      const { error: updErr } = await supabase
        .from('transactions')
        .update(updates)
        .eq('id', targetTx.id);

      if (updErr) {
        await sendTelegramMessage(
          chatId,
          `Gagal memperbarui ${field.toLowerCase()}: ${escapeHtml(updErr.message)}`
        );
        return NextResponse.json({ ok: true });
      }

      const refreshed = await loadTransactionCardData(
        supabase,
        targetTx.id,
        '✏️ Draf Transaksi Diperbarui'
      );
      if (refreshed) {
        await sendTelegramMessage(chatId, refreshed.html, {
          reply_markup: buildPendingTransactionKeyboard(targetTx.id),
        });
      }
      return NextResponse.json({ ok: true });
    }

    // /start
    if (command === '/start') {
      const welcome = [
        '<b>Halo! Selamat datang di Kantongin (@UncGoberBot) v2.0</b> 👋',
        '',
        'Kelola keuangan langsung pakai bahasa sehari-hari atau foto struk. AI akan menyiapkan draf &amp; meminta konfirmasi sebelum mengubah database.',
        '',
        '<b>Scan Foto Struk &amp; Bukti Bayar (BARU!):</b>',
        '• Kirim langsung <b>foto struk belanja</b> atau <b>screenshot pembayaran QRIS / m-banking / e-wallet</b> (boleh pakai caption opsional, mis. <code>pakai bca</code>).',
        '',
        '<b>Contoh pesan natural:</b>',
        '• <code>mie ayam 25k shopeepay</code> (catat pengeluaran)',
        '• <code>bayar tagihan spaylater 1,2jt pakai bca</code> (bayar utang = transfer)',
        '• <code>ambil dari bca</code> / <code>ganti nominal 30rb</code> (revisi draf &lt; 15 mnt)',
        '• <code>cicilan hp 6jt cc 6x jatuh tempo tgl 20</code> (catat cicilan)',
        '• <code>ubah budget makan jadi 2jt</code>',
        '• <code>tambah kategori skincare 300k keinginan</code>',
        '• <code>hapus transaksi terakhir</code>',
        '• <code>update saldo bca jadi 5,2jt</code>',
        '',
        '<b>Input Manual Tanpa AI (darurat):</b>',
        '• <code>/manual keluar | nominal | dompet | kategori | judul</code>',
        '• <code>/manual masuk | nominal | dompet | kategori | judul</code>',
        '• <code>/manual transfer | nominal | asal | tujuan | judul</code>',
        '',
        '<b>Perintah cepat:</b>',
        '• /saldo — Cek saldo dompet &amp; sisa limit CC/PayLater',
        '• /hariini — Cek pengeluaran hari ini &amp; sisa budget harian',
        '• /budget — Ringkasan budget siklus aktif per kategori',
        '• /tagihan (alias /cicilan) — Tagihan CC/PayLater &amp; cicilan aktif',
        '• /recent — 5 transaksi terakhir + tombol hapus cepat',
      ].join('\n');

      await sendTelegramMessage(chatId, welcome);
      return NextResponse.json({ ok: true });
    }

    // /manual — deterministic override, bypasses Gemini completely
    if (command === '/manual') {
      await handleManualCommand(supabase, chatId, text);
      return NextResponse.json({ ok: true });
    }

    // /saldo
    if (command === '/saldo') {
      await sendSaldoSummary(supabase, chatId);
      return NextResponse.json({ ok: true });
    }

    // /hariini — uses active budget cycle
    if (command === '/hariini') {
      const today = getJakartaDateString();

      const [cashflowRes, cycleData] = await Promise.all([
        supabase.from('daily_cashflow').select('*').eq('transaction_date', today).maybeSingle(),
        fetchActiveCycleBudgetData(supabase),
      ]);

      if (cashflowRes.error) {
        await sendTelegramMessage(
          chatId,
          `Gagal mengambil ringkasan hari ini: ${escapeHtml(cashflowRes.error.message)}`
        );
        return NextResponse.json({ ok: true });
      }

      const todayRow = cashflowRes.data as DailyCashflow | null;
      const todayExpense = Number(todayRow?.total_expense ?? 0);
      const todayIncome = Number(todayRow?.total_income ?? 0);

      const { cycle, progressRows } = cycleData;
      const buckets = buildBucketSummaries(progressRows);
      const expBuckets = buckets.filter((b) => b.bucket === 'kebutuhan' || b.bucket === 'keinginan');
      const totalLimit = expBuckets.reduce((s, b) => s + b.budget_limit, 0);
      const totalSpent = expBuckets.reduce((s, b) => s + b.spent_amount, 0);
      const remainingDaily = (totalLimit - totalSpent) / Math.max(1, cycle.remainingDays);

      const reply = [
        `<b>📊 Ringkasan Hari Ini (${today})</b>`,
        `<i>Siklus aktif (tgl ${cycle.startDay}): ${escapeHtml(cycle.cycleLabel)}</i>`,
        '',
        `• Pengeluaran Hari Ini: <b>${formatIDR(todayExpense)}</b>`,
        `• Pemasukan Hari Ini: <b>${formatIDR(todayIncome)}</b>`,
        `• Sisa Budget Harian: <b>${formatIDR(remainingDaily)}</b>`,
        `<i>Dihitung dari sisa budget Kebutuhan + Keinginan (${formatIDR(totalLimit - totalSpent)}) dibagi ${cycle.remainingDays} hari tersisa di siklus aktif.</i>`,
      ].join('\n');

      await sendTelegramMessage(chatId, reply);
      return NextResponse.json({ ok: true });
    }

    // /budget — uses active budget cycle
    if (command === '/budget') {
      const { cycle, progressRows } = await fetchActiveCycleBudgetData(supabase);

      const lines: string[] = [
        `<b>📋 Ringkasan Budget (${escapeHtml(cycle.cycleLabel)})</b>`,
        `<i>Siklus tgl ${cycle.startDay} • ${cycle.remainingDays} hari tersisa</i>`,
      ];
      const groups: Array<{ key: Exclude<BucketType, 'pemasukan'>; title: string }> = [
        { key: 'kebutuhan', title: 'Kebutuhan' },
        { key: 'keinginan', title: 'Keinginan' },
        { key: 'tabungan', title: 'Tabungan' },
      ];

      let grandLimit = 0;
      let grandSpent = 0;

      for (const g of groups) {
        const rows = progressRows.filter((r) => r.bucket === g.key);
        if (rows.length === 0) continue;
        lines.push('', `<b>${g.title}</b>`);
        for (const r of rows) {
          grandLimit += r.budget_limit;
          grandSpent += r.spent_amount;
          const dot = r.usage_pct > 100 ? '🔴' : r.usage_pct >= 80 ? '🟡' : '🟢';
          lines.push(
            `${dot} ${escapeHtml(r.category_name)}: <b>${formatIDR(r.spent_amount)}</b> / ${formatIDR(r.budget_limit)} (${r.usage_pct.toFixed(0)}%)`
          );
        }
      }

      lines.push(
        '',
        `<b>Total:</b> ${formatIDR(grandSpent)} / ${formatIDR(grandLimit)}`,
        `<i>Sisa keseluruhan: ${formatIDR(grandLimit - grandSpent)}</i>`
      );

      await sendTelegramMessage(chatId, lines.join('\n'));
      return NextResponse.json({ ok: true });
    }

    // /tagihan (alias /cicilan)
    if (command === '/tagihan' || command === '/cicilan') {
      const today = getJakartaDateString();
      const [walletsRes, installmentsRes] = await Promise.all([
        supabase.from('wallet_balances').select('*').order('name', { ascending: true }),
        supabase
          .from('installments')
          .select('*')
          .eq('status', 'active')
          .order('due_day', { ascending: true }),
      ]);

      if (walletsRes.error || installmentsRes.error) {
        const msg = walletsRes.error?.message || installmentsRes.error?.message || 'Unknown error';
        await sendTelegramMessage(chatId, `Gagal memuat tagihan & cicilan: ${escapeHtml(msg)}`);
        return NextResponse.json({ ok: true });
      }

      const wallets = (walletsRes.data ?? []) as WalletBalance[];
      const walletMap = new Map(wallets.map((w) => [w.id, w.name]));
      const creditWallets = wallets.filter(
        (w) => w.type === 'credit_card' || w.type === 'paylater'
      );
      const activeInstallments = (installmentsRes.data ?? []) as Installment[];

      const lines: string[] = ['<b>📆 Tagihan &amp; Cicilan Aktif</b>', ''];

      lines.push('<b>Kartu Kredit &amp; PayLater</b>');
      if (creditWallets.length === 0) {
        lines.push('• Belum ada dompet CC/PayLater.');
      } else {
        for (const w of creditWallets) {
          const { used } = getCreditUsage(w);
          const hasUnpaid = Number(w.current_balance ?? 0) < 0;
          const daysLeft = getDaysUntilNextDue(w.next_due_date, w.due_date, today);
          const hint =
            daysLeft === null
              ? ''
              : daysLeft < 0
                ? `terlewat ${Math.abs(daysLeft)} hari`
                : daysLeft === 0
                  ? 'hari ini'
                  : daysLeft <= 3
                    ? `H-${daysLeft}`
                    : `${daysLeft} hari lagi`;
          const dueText = w.next_due_date
            ? ` • JT ${formatDateID(w.next_due_date)}${hint ? ` (${hint})` : ''}`
            : w.due_date
              ? ` • JT tgl ${w.due_date} (${formatDueHint(w.due_date, today)})`
              : '';
          if (hasUnpaid) {
            lines.push(`• <b>${escapeHtml(w.name)}</b>: ${formatIDR(used)}${dueText}`);
          } else {
            lines.push(`• ${escapeHtml(w.name)}: Lunas / Rp0${dueText}`);
          }
        }
      }

      lines.push('', '<b>Cicilan Aktif</b>');
      if (activeInstallments.length === 0) {
        lines.push('• Tidak ada cicilan aktif saat ini.');
      } else {
        let totalMonthly = 0;
        for (const inst of activeInstallments) {
          const wName = walletMap.get(inst.wallet_id) ?? 'Dompet';
          const monthly = Number(inst.monthly_amount ?? 0);
          totalMonthly += monthly;
          const remMonths = Math.max(0, inst.total_months - inst.paid_months);
          const remAmount = Math.max(0, Math.round(Number(inst.total_amount) - inst.paid_months * monthly));
          const daysLeft = getDaysUntilNextDue(inst.next_due_date, inst.due_day, today);
          const hint =
            daysLeft === null
              ? ''
              : daysLeft < 0
                ? `terlewat ${Math.abs(daysLeft)} hari`
                : daysLeft === 0
                  ? 'hari ini'
                  : daysLeft <= 3
                    ? `H-${daysLeft}`
                    : `${daysLeft} hari lagi`;
          const dueLabel = inst.next_due_date
            ? `JT ${formatDateID(inst.next_due_date)}${hint ? ` (${hint})` : ''}`
            : `JT tgl ${inst.due_day} (${formatDueHint(inst.due_day, today)})`;
          lines.push(
            `• <b>${escapeHtml(inst.name)}</b> (${escapeHtml(wName)})`,
            `  ${formatIDR(monthly)}/bln • Cicilan ${inst.paid_months}/${inst.total_months} • Sisa ${formatIDR(remAmount)} (${remMonths}x) • ${dueLabel}`
          );
        }
        lines.push('', `<b>Total Cicilan/Bulan:</b> ${formatIDR(totalMonthly)}`);
      }

      await sendTelegramMessage(chatId, lines.join('\n'));
      return NextResponse.json({ ok: true });
    }

    // /recent
    if (command === '/recent') {
      const [txRes, walletsRes, categoriesRes] = await Promise.all([
        supabase
          .from('transactions')
          .select('*')
          .eq('status', 'approved')
          .order('transaction_date', { ascending: false })
          .order('id', { ascending: false })
          .limit(5),
        supabase.from('wallets').select('id, name'),
        supabase.from('categories').select('id, name'),
      ]);

      if (txRes.error || walletsRes.error || categoriesRes.error) {
        await sendTelegramMessage(chatId, 'Gagal memuat transaksi terakhir.');
        return NextResponse.json({ ok: true });
      }

      const txs = (txRes.data ?? []) as Transaction[];
      if (txs.length === 0) {
        await sendTelegramMessage(chatId, 'Belum ada transaksi yang disetujui.');
        return NextResponse.json({ ok: true });
      }

      const walletMap = new Map(
        ((walletsRes.data ?? []) as Array<{ id: string; name: string }>).map((w) => [w.id, w.name])
      );
      const categoryMap = new Map(
        ((categoriesRes.data ?? []) as Array<{ id: string; name: string }>).map((c) => [c.id, c.name])
      );

      const lines: string[] = ['<b>🧾 5 Transaksi Terakhir</b>', ''];
      const keyboard: TelegramInlineButton[][] = [];

      txs.forEach((tx, idx) => {
        const num = idx + 1;
        const wName = walletMap.get(tx.wallet_id) ?? 'Dompet';
        const dName = tx.destination_wallet_id ? walletMap.get(tx.destination_wallet_id) : null;
        const cName = tx.category_id ? categoryMap.get(tx.category_id) : null;
        const walletLabel = tx.type === 'transfer' && dName ? `${wName} → ${dName}` : wName;
        const icon = tx.type === 'income' ? '💚' : tx.type === 'transfer' ? '🔄' : '💸';

        lines.push(
          `${num}. ${icon} <b>${escapeHtml(tx.title)}</b> — ${formatIDR(Number(tx.amount))}`,
          `   <i>${escapeHtml(walletLabel)}${cName ? ` • ${escapeHtml(cName)}` : ''} • ${tx.transaction_date}</i>`
        );

        keyboard.push([
          {
            text: `🗑️ Hapus #${num}: ${shortenLabel(tx.title, 20)}`,
            callback_data: `act_del_tx:${tx.id}`,
          },
        ]);
      });

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: { inline_keyboard: keyboard },
      });
      return NextResponse.json({ ok: true });
    }

    // Natural language multi-intent routing via Gemini
    const fifteenMinAgoIso = new Date(Date.now() - 15 * 60 * 1000).toISOString();
    const [walletsRes, categoriesRes, recentTxRes, pendingDraftRes, pendingAmbiguityRes] =
      await Promise.all([
        supabase.from('wallets').select('*').order('name', { ascending: true }),
        supabase.from('categories').select('*').order('name', { ascending: true }),
        supabase
          .from('transactions')
          .select('*')
          .neq('status', 'discarded')
          .order('transaction_date', { ascending: false })
          .order('id', { ascending: false })
          .limit(15),
        supabase
          .from('transactions')
          .select('*')
          .eq('status', 'pending')
          .gte('created_at', fifteenMinAgoIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        supabase
          .from('bot_pending_actions')
          .select('*')
          .eq('status', 'pending')
          .eq('action_type', 'resolve_ambiguity')
          .gte('created_at', fifteenMinAgoIso)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
      ]);

    if (walletsRes.error || categoriesRes.error || recentTxRes.error) {
      await sendTelegramMessage(chatId, 'Gagal membaca data dompet/kategori/transaksi dari database.');
      return NextResponse.json({ ok: true });
    }

    const wallets = (walletsRes.data ?? []) as Wallet[];
    const categories = (categoriesRes.data ?? []) as Category[];
    const walletMap = new Map(wallets.map((w) => [w.id, w.name]));
    const categoryMap = new Map(categories.map((c) => [c.id, c.name]));

    const recentContext: RecentTransactionContext[] = (
      (recentTxRes.data ?? []) as Transaction[]
    ).map((tx) => ({
      id: tx.id,
      title: tx.title,
      amount: Number(tx.amount),
      type: tx.type,
      wallet_name: walletMap.get(tx.wallet_id) ?? 'Dompet',
      transaction_date: tx.transaction_date,
      status: tx.status,
    }));

    const txRow =
      !pendingDraftRes.error && pendingDraftRes.data
        ? (pendingDraftRes.data as Transaction)
        : null;
    const ambRow =
      !pendingAmbiguityRes.error && pendingAmbiguityRes.data
        ? (pendingAmbiguityRes.data as BotPendingAction)
        : null;

    const ambPayload =
      ambRow && ambRow.payload && typeof ambRow.payload === 'object'
        ? (ambRow.payload as Record<string, unknown>)
        : null;
    const rawAmbDraft =
      ambPayload && ambPayload.draft && typeof ambPayload.draft === 'object'
        ? (ambPayload.draft as Partial<MatchedTransactionDraft>)
        : null;
    const hasValidAmbDraft = Boolean(
      ambRow &&
        rawAmbDraft &&
        typeof rawAmbDraft.title === 'string' &&
        rawAmbDraft.title.trim() &&
        Number.isFinite(Number(rawAmbDraft.amount)) &&
        Number(rawAmbDraft.amount) > 0
    );

    const ambTime = ambRow?.created_at ? Date.parse(ambRow.created_at) : 0;
    const txTime = txRow?.created_at ? Date.parse(txRow.created_at) : 0;

    let activePendingDraft: ActivePendingDraftContext | null = null;
    let activeAmbiguityActionId: string | null = null;
    let activeAmbiguityReviseTxId: string | null = null;
    let activeAmbiguityRawInput: string | null = null;

    if (hasValidAmbDraft && ambRow && ambPayload && rawAmbDraft && (!txRow || ambTime >= txTime)) {
      const draftType =
        rawAmbDraft.type === 'income' || rawAmbDraft.type === 'transfer'
          ? rawAmbDraft.type
          : 'expense';
      const draftWalletId =
        typeof rawAmbDraft.wallet_id === 'string' && rawAmbDraft.wallet_id
          ? rawAmbDraft.wallet_id
          : (wallets[0]?.id ?? '');
      const draftWalletName =
        typeof rawAmbDraft.wallet_name === 'string' && rawAmbDraft.wallet_name
          ? rawAmbDraft.wallet_name
          : (walletMap.get(draftWalletId) ?? 'Dompet');
      const draftDestId =
        typeof rawAmbDraft.destination_wallet_id === 'string' && rawAmbDraft.destination_wallet_id
          ? rawAmbDraft.destination_wallet_id
          : null;
      const draftDestName =
        typeof rawAmbDraft.destination_wallet_name === 'string' &&
        rawAmbDraft.destination_wallet_name
          ? rawAmbDraft.destination_wallet_name
          : draftDestId
            ? (walletMap.get(draftDestId) ?? null)
            : null;
      const draftCatId =
        typeof rawAmbDraft.category_id === 'string' && rawAmbDraft.category_id
          ? rawAmbDraft.category_id
          : null;
      const draftCatName =
        typeof rawAmbDraft.category_name === 'string' && rawAmbDraft.category_name
          ? rawAmbDraft.category_name
          : draftCatId
            ? (categoryMap.get(draftCatId) ?? null)
            : null;
      const draftDate =
        typeof rawAmbDraft.transaction_date === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(rawAmbDraft.transaction_date)
          ? rawAmbDraft.transaction_date
          : getJakartaDateString();

      activeAmbiguityActionId = ambRow.id;
      activeAmbiguityReviseTxId =
        typeof ambPayload.revise_transaction_id === 'string' && ambPayload.revise_transaction_id
          ? ambPayload.revise_transaction_id
          : null;
      activeAmbiguityRawInput =
        typeof ambPayload.raw_input === 'string' ? ambPayload.raw_input : null;

      activePendingDraft = {
        id: activeAmbiguityReviseTxId ?? ambRow.id,
        title: String(rawAmbDraft.title).trim(),
        amount: Number(rawAmbDraft.amount),
        type: draftType,
        wallet_id: draftWalletId,
        wallet_name: draftWalletName,
        destination_wallet_id: draftDestId,
        destination_wallet_name: draftDestName,
        category_id: draftCatId,
        category_name: draftCatName,
        transaction_date: draftDate,
        ai_note: typeof rawAmbDraft.ai_note === 'string' ? rawAmbDraft.ai_note : null,
        source_kind: 'resolve_ambiguity',
        pending_action_id: ambRow.id,
        ambiguity_question:
          typeof ambPayload.question === 'string' ? ambPayload.question : null,
        ambiguity_options: Array.isArray(ambPayload.options)
          ? ambPayload.options.map(String)
          : null,
        raw_input: activeAmbiguityRawInput,
      };
    } else if (txRow) {
      activePendingDraft = {
        id: txRow.id,
        title: txRow.title,
        amount: Number(txRow.amount),
        type: txRow.type,
        wallet_id: txRow.wallet_id,
        wallet_name: walletMap.get(txRow.wallet_id) ?? 'Dompet',
        destination_wallet_id: txRow.destination_wallet_id,
        destination_wallet_name: txRow.destination_wallet_id
          ? (walletMap.get(txRow.destination_wallet_id) ?? null)
          : null,
        category_id: txRow.category_id,
        category_name: txRow.category_id ? (categoryMap.get(txRow.category_id) ?? null) : null,
        transaction_date: txRow.transaction_date,
        ai_note: txRow.ai_note,
        source_kind: 'transaction',
      };
    }

    const routed = await routeTelegramMessageWithGemini(
      text,
      wallets,
      categories,
      recentContext,
      activePendingDraft
    );

    // Intent 1: log_transaction
    if (routed.intent === 'log_transaction') {
      if (routed.ambiguity && routed.ambiguity.is_ambiguous) {
        await sendAmbiguityPrompt({
          supabase,
          chatId,
          ambiguity: routed.ambiguity,
          draft: routed.transaction,
          rawInput: text,
        });
        return NextResponse.json({ ok: true });
      }

      const parsed =
        routed.transaction.type === 'transfer' &&
        (!routed.transaction.destination_wallet_id ||
          routed.transaction.destination_wallet_id === routed.transaction.wallet_id)
          ? downgradeInvalidTransferToExpense(routed.transaction, categories)
          : routed.transaction;

      const { data: inserted, error: insertError } = await supabase
        .from('transactions')
        .insert({
          title: parsed.title,
          amount: parsed.amount,
          type: parsed.type,
          wallet_id: parsed.wallet_id,
          destination_wallet_id: parsed.destination_wallet_id,
          category_id: parsed.category_id,
          transaction_date: parsed.transaction_date,
          status: 'pending',
          source: 'telegram',
          raw_input: text,
          ai_note: parsed.ai_note,
        })
        .select('id')
        .single();

      if (insertError || !inserted) {
        await sendTelegramMessage(
          chatId,
          `Gagal menyimpan draf transaksi: ${escapeHtml(insertError?.message ?? 'Unknown error')}`
        );
        return NextResponse.json({ ok: true });
      }

      const cardHtml = formatTransactionDraftCard(parsed);
      await sendTelegramMessage(chatId, cardHtml, {
        reply_markup: buildPendingTransactionKeyboard(String(inserted.id)),
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 2: revise_pending
    if (routed.intent === 'revise_pending') {
      const revised = routed.transaction;

      if (activeAmbiguityActionId) {
        await supabase
          .from('bot_pending_actions')
          .update({ status: 'cancelled' })
          .eq('id', activeAmbiguityActionId);
      }

      if (routed.ambiguity && routed.ambiguity.is_ambiguous) {
        await sendAmbiguityPrompt({
          supabase,
          chatId,
          ambiguity: routed.ambiguity,
          draft: revised,
          rawInput: activeAmbiguityActionId ? activeAmbiguityRawInput || text : text,
          reviseTransactionId: activeAmbiguityActionId
            ? activeAmbiguityReviseTxId
            : routed.transaction_id,
        });
        return NextResponse.json({ ok: true });
      }

      const finalRevised =
        revised.type === 'transfer' &&
        (!revised.destination_wallet_id || revised.destination_wallet_id === revised.wallet_id)
          ? downgradeInvalidTransferToExpense(revised, categories)
          : revised;

      if (activeAmbiguityActionId && !activeAmbiguityReviseTxId) {
        const { data: inserted, error: insertError } = await supabase
          .from('transactions')
          .insert({
            title: finalRevised.title,
            amount: finalRevised.amount,
            type: finalRevised.type,
            wallet_id: finalRevised.wallet_id,
            destination_wallet_id: finalRevised.destination_wallet_id,
            category_id: finalRevised.category_id,
            transaction_date: finalRevised.transaction_date,
            status: 'pending',
            source: 'telegram',
            raw_input: activeAmbiguityRawInput
              ? `${activeAmbiguityRawInput} | Revisi: ${text}`
              : text,
            ai_note: finalRevised.ai_note,
          })
          .select('id')
          .single();

        if (insertError || !inserted) {
          await sendTelegramMessage(
            chatId,
            `Gagal menyimpan draf transaksi: ${escapeHtml(insertError?.message ?? 'Unknown error')}`
          );
          return NextResponse.json({ ok: true });
        }

        const cardHtml = formatTransactionDraftCard(finalRevised, '🧾 Draf Transaksi Terdeteksi');
        await sendTelegramMessage(chatId, cardHtml, {
          reply_markup: buildPendingTransactionKeyboard(String(inserted.id)),
        });
        return NextResponse.json({ ok: true });
      }

      const targetTxId = activeAmbiguityReviseTxId ?? routed.transaction_id;
      const { error: updErr } = await supabase
        .from('transactions')
        .update({
          title: finalRevised.title,
          amount: finalRevised.amount,
          type: finalRevised.type,
          wallet_id: finalRevised.wallet_id,
          destination_wallet_id: finalRevised.destination_wallet_id,
          category_id: finalRevised.category_id,
          transaction_date: finalRevised.transaction_date,
          ai_note: finalRevised.ai_note,
        })
        .eq('id', targetTxId);

      if (updErr) {
        await sendTelegramMessage(
          chatId,
          `Gagal merevisi draf transaksi: ${escapeHtml(updErr.message)}`
        );
        return NextResponse.json({ ok: true });
      }

      const cardHtml = formatTransactionDraftCard(finalRevised, '✏️ Draf Transaksi Diperbarui');
      await sendTelegramMessage(chatId, cardHtml, {
        reply_markup: buildPendingTransactionKeyboard(targetTxId),
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 3: create_installment
    if (routed.intent === 'create_installment') {
      const inst = routed.installment;
      const pending = await createPendingAction(supabase, 'create_installment', {
        name: inst.name,
        wallet_id: inst.wallet_id,
        wallet_name: inst.wallet_name,
        total_amount: inst.total_amount,
        monthly_amount: inst.monthly_amount,
        total_months: inst.total_months,
        paid_months: inst.paid_months,
        due_day: inst.due_day,
        notes: inst.notes,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>📆 Konfirmasi Tambah Cicilan</b>',
        '',
        `<b>Nama:</b> ${escapeHtml(inst.name)}`,
        `<b>Dompet/Kartu:</b> ${escapeHtml(inst.wallet_name)}`,
        `<b>Total:</b> ${formatIDR(inst.total_amount)}`,
        `<b>Per Bulan:</b> ${formatIDR(inst.monthly_amount)}`,
        `<b>Tenor:</b> ${inst.paid_months}/${inst.total_months} bulan`,
        `<b>Jatuh Tempo:</b> tgl ${inst.due_day} setiap bulan`,
        ...(inst.notes ? [`<b>Catatan:</b> ${escapeHtml(inst.notes)}`] : []),
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 4: update_budget
    if (routed.intent === 'update_budget') {
      const budgetCategories = categories.filter((c) => c.bucket !== 'pemasukan');
      const matchedCat = matchCategoryExactOrPartial(routed.category_name, budgetCategories);

      if (!matchedCat) {
        const list = budgetCategories.map((c) => c.name).join(', ') || '(kosong)';
        await sendTelegramMessage(
          chatId,
          `⚠️ Kategori <b>${escapeHtml(routed.category_name)}</b> tidak ditemukan.\nKategori tersedia: ${escapeHtml(list)}`
        );
        return NextResponse.json({ ok: true });
      }

      const startDay = await getBudgetCycleStartDay(supabase);
      const monthYear = getActiveBudgetCycle(startDay).monthYearKey;
      const { data: budgetRow } = await supabase
        .from('monthly_budgets')
        .select('limit_amount')
        .eq('category_id', matchedCat.id)
        .eq('month_year', monthYear)
        .maybeSingle();

      const currentLimit = Number(budgetRow?.limit_amount ?? matchedCat.default_budget ?? 0);
      const pending = await createPendingAction(supabase, 'update_budget', {
        category_id: matchedCat.id,
        category_name: matchedCat.name,
        month_year: monthYear,
        limit_amount: routed.limit_amount,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>✏️ Konfirmasi Ubah Budget</b>',
        '',
        `<b>Kategori:</b> ${escapeHtml(matchedCat.name)} (${getBucketLabel(matchedCat.bucket)})`,
        `<b>Periode:</b> ${monthYear}`,
        `<b>Budget Saat Ini:</b> ${formatIDR(currentLimit)}`,
        `<b>Budget Baru:</b> ${formatIDR(routed.limit_amount)}`,
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 5: create_category
    if (routed.intent === 'create_category') {
      const exists = categories.some(
        (c) => c.name.toLowerCase() === routed.name.toLowerCase()
      );
      if (exists) {
        await sendTelegramMessage(
          chatId,
          `⚠️ Kategori <b>${escapeHtml(routed.name)}</b> sudah ada. Gunakan perintah ubah budget jika ingin mengganti nominalnya.`
        );
        return NextResponse.json({ ok: true });
      }

      const pending = await createPendingAction(supabase, 'create_category', {
        name: routed.name,
        bucket: routed.bucket,
        icon: routed.icon,
        default_budget: routed.default_budget,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>➕ Konfirmasi Tambah Kategori</b>',
        '',
        `<b>Nama:</b> ${escapeHtml(routed.name)}`,
        `<b>Bucket:</b> ${getBucketLabel(routed.bucket)}`,
        `<b>Ikon:</b> <code>${escapeHtml(routed.icon)}</code>`,
        `<b>Budget Default:</b> ${formatIDR(routed.default_budget)}`,
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 6: delete_category
    if (routed.intent === 'delete_category') {
      const matchedCat = matchCategoryExactOrPartial(routed.category_name, categories);
      if (!matchedCat) {
        const list = categories.map((c) => c.name).join(', ') || '(kosong)';
        await sendTelegramMessage(
          chatId,
          `⚠️ Kategori <b>${escapeHtml(routed.category_name)}</b> tidak ditemukan.\nKategori tersedia: ${escapeHtml(list)}`
        );
        return NextResponse.json({ ok: true });
      }

      const pending = await createPendingAction(supabase, 'delete_category', {
        category_id: matchedCat.id,
        category_name: matchedCat.name,
        bucket: matchedCat.bucket,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>⚠️ Konfirmasi Hapus Kategori</b>',
        '',
        `<b>Kategori:</b> ${escapeHtml(matchedCat.name)}`,
        `<b>Bucket:</b> ${getBucketLabel(matchedCat.bucket)}`,
        '',
        '<i>Pastikan tidak ada transaksi/budget penting yang terhubung ke kategori ini.</i>',
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 7: delete_transaction
    if (routed.intent === 'delete_transaction') {
      const matchedTx = findMatchingTransaction(
        recentContext,
        routed.matched_transaction_id,
        routed.transaction_query,
        routed.delete_latest
      );

      if (!matchedTx) {
        await sendTelegramMessage(
          chatId,
          '⚠️ Transaksi yang cocok tidak ditemukan di 15 transaksi terakhir.\nKetik /recent untuk melihat daftar transaksi dan menghapusnya langsung.'
        );
        return NextResponse.json({ ok: true });
      }

      const pending = await createPendingAction(supabase, 'delete_transaction', {
        transaction_id: matchedTx.id,
        title: matchedTx.title,
        amount: matchedTx.amount,
        wallet_name: matchedTx.wallet_name,
        transaction_date: matchedTx.transaction_date,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>🗑️ Konfirmasi Hapus Transaksi</b>',
        '',
        `<b>Judul:</b> ${escapeHtml(matchedTx.title)}`,
        `<b>Nominal:</b> ${formatIDR(matchedTx.amount)}`,
        `<b>Dompet:</b> ${escapeHtml(matchedTx.wallet_name)}`,
        `<b>Tanggal:</b> ${matchedTx.transaction_date}`,
        `<b>Status:</b> ${escapeHtml(matchedTx.status)}`,
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    // Intent 8: reconcile_wallet
    if (routed.intent === 'reconcile_wallet') {
      const matchedWallet = matchWalletByName(routed.wallet_name, wallets);
      if (!matchedWallet) {
        const list = wallets.map((w) => w.name).join(', ') || '(kosong)';
        await sendTelegramMessage(
          chatId,
          `⚠️ Dompet <b>${escapeHtml(routed.wallet_name)}</b> tidak ditemukan.\nDompet tersedia: ${escapeHtml(list)}`
        );
        return NextResponse.json({ ok: true });
      }

      const { data: balRow, error: balErr } = await supabase
        .from('wallet_balances')
        .select('current_balance')
        .eq('id', matchedWallet.id)
        .single();

      if (balErr || !balRow) {
        await sendTelegramMessage(
          chatId,
          `Gagal membaca saldo ${escapeHtml(matchedWallet.name)} saat ini.`
        );
        return NextResponse.json({ ok: true });
      }

      const oldBalance = Number(balRow.current_balance ?? 0);
      const targetBalance = routed.target_balance;
      const delta = targetBalance - oldBalance;

      if (delta === 0) {
        await sendTelegramMessage(
          chatId,
          `✅ Saldo <b>${escapeHtml(matchedWallet.name)}</b> sudah sesuai (${formatIDR(oldBalance)}). Tidak ada perubahan diperlukan.`
        );
        return NextResponse.json({ ok: true });
      }

      const pending = await createPendingAction(supabase, 'reconcile_wallet', {
        wallet_id: matchedWallet.id,
        wallet_name: matchedWallet.name,
        old_balance: oldBalance,
        target_balance: targetBalance,
        delta,
      });

      if ('error' in pending) {
        await sendTelegramMessage(chatId, `Gagal menyiapkan konfirmasi: ${escapeHtml(pending.error)}`);
        return NextResponse.json({ ok: true });
      }

      const lines = [
        '<b>⚖️ Konfirmasi Koreksi Saldo Dompet</b>',
        '',
        `<b>Dompet:</b> ${escapeHtml(matchedWallet.name)}`,
        `<b>Saldo Lama:</b> ${formatIDR(oldBalance)}`,
        `<b>Saldo Baru:</b> ${formatIDR(targetBalance)}`,
        `<b>Selisih (Delta):</b> ${formatIDR(delta, { signed: true })}`,
        '',
        '<i>Penyesuaian diterapkan ke initial_balance agar statistik pemasukan/pengeluaran bulanan tidak berubah.</i>',
      ];

      await sendTelegramMessage(chatId, lines.join('\n'), {
        reply_markup: {
          inline_keyboard: [
            [
              { text: '✅ Konfirmasi', callback_data: `act_ok:${pending.id}` },
              { text: '❌ Batal', callback_data: `act_no:${pending.id}` },
            ],
          ],
        },
      });
      return NextResponse.json({ ok: true });
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook processing error:', err);
    const messageText =
      err instanceof Error ? err.message : 'Gagal memproses pesan dengan AI.';
    await sendTelegramMessage(
      chatId,
      `⚠️ Maaf, belum bisa memproses pesan ini: ${escapeHtml(messageText)}\nKalau AI sedang gangguan, kamu bisa pakai:\n<code>/manual keluar | nominal | dompet | kategori | judul</code>`
    );
    return NextResponse.json({ ok: true });
  }
}
