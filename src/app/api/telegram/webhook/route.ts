import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import { buildBucketSummaries } from '@/lib/dashboard-helpers';
import {
  formatIDR,
  getCreditUsage,
  getJakartaDateString,
  getJakartaMonthYear,
  getRemainingDaysInMonth,
} from '@/lib/format';
import { parseTransactionWithGemini } from '@/lib/gemini-parser';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import {
  answerCallbackQuery,
  editTelegramMessage,
  escapeHtml,
  sendTelegramMessage,
} from '@/lib/telegram';
import type {
  Category,
  DailyCashflow,
  MonthlyBudgetProgress,
  Wallet,
  WalletBalance,
} from '@/types/finance';

export const dynamic = 'force-dynamic';

interface TelegramUser {
  id: number;
  first_name?: string;
  username?: string;
}

interface TelegramMessage {
  message_id: number;
  from?: TelegramUser;
  chat: { id: number };
  text?: string;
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

    const data = cb.data ?? '';
    const [action, txId] = data.split(':');
    if (!txId || (action !== 'approve' && action !== 'discard')) {
      await answerCallbackQuery(cb.id, 'Aksi tidak dikenali.');
      return NextResponse.json({ ok: true });
    }

    try {
      const supabase = getSupabaseAdmin();
      const nextStatus = action === 'approve' ? 'approved' : 'discarded';
      const { error } = await supabase
        .from('transactions')
        .update({ status: nextStatus })
        .eq('id', txId);

      if (error) {
        await answerCallbackQuery(cb.id, 'Gagal memperbarui transaksi.');
        return NextResponse.json({ ok: true });
      }

      const originalText = cb.message?.text ? escapeHtml(cb.message.text) : '<b>Transaksi Kantongin</b>';
      const statusLine =
        action === 'approve'
          ? '\n\n✅ Disetujui & tersimpan di Kantongin'
          : '\n\n🗑️ Transaksi dibuang';

      await answerCallbackQuery(
        cb.id,
        action === 'approve' ? 'Transaksi disetujui!' : 'Transaksi dibuang.'
      );

      if (cb.message) {
        await editTelegramMessage(cb.message.chat.id, cb.message.message_id, `${originalText}${statusLine}`);
      }
    } catch (err) {
      console.error('Telegram callback error:', err);
      await answerCallbackQuery(cb.id, 'Terjadi kendala server.');
    }

    return NextResponse.json({ ok: true });
  }

  // 3. Handle incoming text messages
  const message = update.message;
  if (!message || !message.text) {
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

  const text = message.text.trim();
  const command = text.split(/\s+/)[0].split('@')[0].toLowerCase();

  try {
    const supabase = getSupabaseAdmin();

    // /start
    if (command === '/start') {
      const welcome = [
        '<b>Halo! Selamat datang di Kantongin (@UncGoberBot)</b> 👋',
        '',
        'Catat transaksi langsung dengan bahasa sehari-hari. AI akan merapikannya dan meminta konfirmasi sebelum disimpan.',
        '',
        '<b>Contoh pesan:</b>',
        '• <code>mie ayam 25k spay</code>',
        '• <code>gojek kantor 18rb</code>',
        '• <code>netflix 186rb cc</code>',
        '• <code>transfer 1jt bca ke blu</code>',
        '• <code>bayar cc 500k dari bca</code>',
        '',
        '<b>Perintah cepat:</b>',
        '• /saldo — Cek saldo dompet & sisa limit CC/PayLater',
        '• /hariini — Cek pengeluaran hari ini & sisa budget harian',
      ].join('\n');

      await sendTelegramMessage(chatId, welcome);
      return NextResponse.json({ ok: true });
    }

    // /saldo
    if (command === '/saldo') {
      const { data, error } = await supabase
        .from('wallet_balances')
        .select('*')
        .order('name', { ascending: true });

      if (error) {
        await sendTelegramMessage(chatId, `Gagal mengambil saldo: ${escapeHtml(error.message)}`);
        return NextResponse.json({ ok: true });
      }

      const wallets = (data ?? []) as WalletBalance[];
      const liquid = wallets.filter(
        (w) => w.type === 'bank' || w.type === 'ewallet' || w.type === 'cash'
      );
      const credits = wallets.filter((w) => w.type === 'credit_card' || w.type === 'paylater');
      const totalLiquid = liquid.reduce((sum, w) => sum + Number(w.current_balance ?? 0), 0);

      const lines: string[] = ['<b>💰 Ringkasan Saldo Kantongin</b>', ''];
      lines.push('<b>Bank &amp; E-Wallet</b>');
      for (const w of liquid) {
        lines.push(`• ${escapeHtml(w.name)}: <b>${formatIDR(Number(w.current_balance ?? 0))}</b>`);
      }
      lines.push(`Total Dana Cair: <b>${formatIDR(totalLiquid)}</b>`);

      if (credits.length > 0) {
        lines.push('', '<b>Kartu Kredit &amp; PayLater</b>');
        for (const w of credits) {
          const { used, remaining, limit } = getCreditUsage(w);
          lines.push(
            `• ${escapeHtml(w.name)}: terpakai ${formatIDR(used)} • sisa limit <b>${formatIDR(remaining)}</b> (dari ${formatIDR(limit)})`
          );
        }
      }

      await sendTelegramMessage(chatId, lines.join('\n'));
      return NextResponse.json({ ok: true });
    }

    // /hariini
    if (command === '/hariini') {
      const today = getJakartaDateString();
      const monthYear = getJakartaMonthYear();
      const remainingDays = getRemainingDaysInMonth(today);

      const [cashflowRes, progressRes] = await Promise.all([
        supabase.from('daily_cashflow').select('*').eq('transaction_date', today).maybeSingle(),
        supabase.from('monthly_budget_progress').select('*').eq('month_year', monthYear),
      ]);

      if (cashflowRes.error || progressRes.error) {
        const msg = cashflowRes.error?.message || progressRes.error?.message || 'Unknown error';
        await sendTelegramMessage(chatId, `Gagal mengambil ringkasan hari ini: ${escapeHtml(msg)}`);
        return NextResponse.json({ ok: true });
      }

      const todayRow = cashflowRes.data as DailyCashflow | null;
      const todayExpense = Number(todayRow?.total_expense ?? 0);
      const todayIncome = Number(todayRow?.total_income ?? 0);

      const buckets = buildBucketSummaries((progressRes.data ?? []) as MonthlyBudgetProgress[]);
      const expBuckets = buckets.filter((b) => b.bucket === 'kebutuhan' || b.bucket === 'keinginan');
      const totalLimit = expBuckets.reduce((s, b) => s + b.budget_limit, 0);
      const totalSpent = expBuckets.reduce((s, b) => s + b.spent_amount, 0);
      const remainingDaily = (totalLimit - totalSpent) / remainingDays;

      const reply = [
        `<b>📊 Ringkasan Hari Ini (${today})</b>`,
        '',
        `• Pengeluaran Hari Ini: <b>${formatIDR(todayExpense)}</b>`,
        `• Pemasukan Hari Ini: <b>${formatIDR(todayIncome)}</b>`,
        `• Sisa Budget Harian: <b>${formatIDR(remainingDaily)}</b>`,
        `<i>Dihitung dari sisa budget Kebutuhan + Keinginan dibagi ${remainingDays} hari tersisa bulan ini.</i>`,
      ].join('\n');

      await sendTelegramMessage(chatId, reply);
      return NextResponse.json({ ok: true });
    }

    // Natural language transaction logging via Gemini
    const [walletsRes, categoriesRes] = await Promise.all([
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    if (walletsRes.error || categoriesRes.error) {
      await sendTelegramMessage(chatId, 'Gagal membaca data dompet/kategori dari database.');
      return NextResponse.json({ ok: true });
    }

    const wallets = (walletsRes.data ?? []) as Wallet[];
    const categories = (categoriesRes.data ?? []) as Category[];

    const parsed = await parseTransactionWithGemini(text, wallets, categories);

    if (parsed.type === 'transfer' && !parsed.destination_wallet_id) {
      await sendTelegramMessage(
        chatId,
        '⚠️ Sepertinya ini transaksi transfer, tapi dompet tujuan belum terbaca. Coba tulis lebih jelas, misalnya: <code>transfer 1jt bca ke blu</code>'
      );
      return NextResponse.json({ ok: true });
    }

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

    const typeLabel =
      parsed.type === 'income'
        ? '💚 Pemasukan'
        : parsed.type === 'transfer'
          ? '🔄 Transfer'
          : '💸 Pengeluaran';

    const walletLine =
      parsed.type === 'transfer' && parsed.destination_wallet_name
        ? `${escapeHtml(parsed.wallet_name)} → ${escapeHtml(parsed.destination_wallet_name)}`
        : escapeHtml(parsed.wallet_name);

    const cardLines = [
      '<b>🧾 Draf Transaksi Terdeteksi</b>',
      '',
      `<b>Judul:</b> ${escapeHtml(parsed.title)}`,
      `<b>Nominal:</b> ${formatIDR(parsed.amount)}`,
      `<b>Tipe:</b> ${typeLabel}`,
      `<b>Dompet:</b> ${walletLine}`,
      ...(parsed.category_name ? [`<b>Kategori:</b> ${escapeHtml(parsed.category_name)}`] : []),
      `<b>Tanggal:</b> ${parsed.transaction_date}`,
      ...(parsed.ai_note ? [`\n<i>🤖 ${escapeHtml(parsed.ai_note)}</i>`] : []),
    ];

    await sendTelegramMessage(chatId, cardLines.join('\n'), {
      reply_markup: {
        inline_keyboard: [
          [
            { text: '✅ Setujui', callback_data: `approve:${inserted.id}` },
            { text: '❌ Buang', callback_data: `discard:${inserted.id}` },
          ],
        ],
      },
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error('Telegram webhook processing error:', err);
    const messageText =
      err instanceof Error ? err.message : 'Gagal memproses pesan dengan AI.';
    await sendTelegramMessage(
      chatId,
      `⚠️ Maaf, belum bisa mencatat pesan ini: ${escapeHtml(messageText)}\nCoba contoh: <code>mie ayam 25k spay</code>`
    );
    return NextResponse.json({ ok: true });
  }
}
