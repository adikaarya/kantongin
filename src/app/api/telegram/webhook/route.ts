import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import { buildBucketSummaries } from '@/lib/dashboard-helpers';
import {
  formatIDR,
  getBucketLabel,
  getCreditUsage,
  getJakartaDateString,
  getJakartaMonthYear,
  getRemainingDaysInMonth,
} from '@/lib/format';
import {
  matchCategoryExactOrPartial,
  matchWalletByName,
  routeTelegramMessageWithGemini,
  type RecentTransactionContext,
} from '@/lib/gemini-parser';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import {
  answerCallbackQuery,
  editTelegramMessage,
  escapeHtml,
  sendTelegramMessage,
} from '@/lib/telegram';
import type {
  BotActionType,
  BotPendingAction,
  BucketType,
  Category,
  DailyCashflow,
  MonthlyBudgetProgress,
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

function shortenLabel(input: string, maxLen = 22): string {
  const clean = input.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

function parseCallbackData(data: string): { action: string; targetId: string } {
  const sep = data.indexOf(':');
  if (sep === -1) return { action: data, targetId: '' };
  return {
    action: data.slice(0, sep),
    targetId: data.slice(sep + 1),
  };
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

    const { action, targetId } = parseCallbackData(cb.data ?? '');
    const originalText = cb.message?.text
      ? escapeHtml(cb.message.text)
      : '<b>Kantongin Bot</b>';

    const editIfPossible = async (html: string) => {
      if (cb.message) {
        await editTelegramMessage(cb.message.chat.id, cb.message.message_id, html);
      }
    };

    try {
      const supabase = getSupabaseAdmin();

      // 2a. Transaction approve / discard (existing flow)
      if (action === 'approve' || action === 'discard') {
        if (!targetId) {
          await answerCallbackQuery(cb.id, 'ID transaksi tidak valid.');
          return NextResponse.json({ ok: true });
        }
        const nextStatus = action === 'approve' ? 'approved' : 'discarded';
        const { error } = await supabase
          .from('transactions')
          .update({ status: nextStatus })
          .eq('id', targetId);

        if (error) {
          await answerCallbackQuery(cb.id, 'Gagal memperbarui transaksi.');
          return NextResponse.json({ ok: true });
        }

        const statusLine =
          action === 'approve'
            ? '\n\n✅ Disetujui &amp; tersimpan di Kantongin'
            : '\n\n🗑️ Transaksi dibuang';

        await answerCallbackQuery(
          cb.id,
          action === 'approve' ? 'Transaksi disetujui!' : 'Transaksi dibuang.'
        );
        await editIfPossible(`${originalText}${statusLine}`);
        return NextResponse.json({ ok: true });
      }

      // 2b. Quick delete transaction button from /recent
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

      // 2c. Cancel pending bot action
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

      // 2d. Confirm & execute pending bot action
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
          const month_year = String(payload.month_year ?? getJakartaMonthYear());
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

          // Re-read fresh initial_balance before applying delta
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
        'Kelola keuangan langsung pakai bahasa sehari-hari. AI akan menyiapkan draf &amp; meminta konfirmasi sebelum mengubah database.',
        '',
        '<b>Contoh pesan natural:</b>',
        '• <code>mie ayam 25k spay</code> (catat pengeluaran)',
        '• <code>transfer 1jt bca ke blu</code> (transfer antar dompet)',
        '• <code>ubah budget makan jadi 2jt</code> (update budget)',
        '• <code>tambah kategori skincare 300k keinginan</code>',
        '• <code>hapus kategori hiburan</code>',
        '• <code>hapus transaksi terakhir</code> / <code>hapus transaksi mie ayam</code>',
        '• <code>update saldo bca jadi 5,2jt</code> (koreksi saldo)',
        '',
        '<b>Perintah cepat:</b>',
        '• /saldo — Cek saldo dompet &amp; sisa limit CC/PayLater',
        '• /hariini — Cek pengeluaran hari ini &amp; sisa budget harian',
        '• /budget — Ringkasan budget bulan ini per kategori',
        '• /recent — 5 transaksi terakhir + tombol hapus cepat',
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

    // /budget
    if (command === '/budget') {
      const monthYear = getJakartaMonthYear();
      const [progressRes, categoriesRes] = await Promise.all([
        supabase.from('monthly_budget_progress').select('*').eq('month_year', monthYear),
        supabase.from('categories').select('*').order('name', { ascending: true }),
      ]);

      if (progressRes.error || categoriesRes.error) {
        const msg = progressRes.error?.message || categoriesRes.error?.message || 'Unknown error';
        await sendTelegramMessage(chatId, `Gagal mengambil data budget: ${escapeHtml(msg)}`);
        return NextResponse.json({ ok: true });
      }

      const rawProgress = (progressRes.data ?? []) as MonthlyBudgetProgress[];
      const categories = (categoriesRes.data ?? []) as Category[];
      const byCategory = new Map(rawProgress.map((r) => [r.category_id, r]));

      const merged: MonthlyBudgetProgress[] = categories
        .filter((c) => c.bucket !== 'pemasukan')
        .map((c) => {
          const existing = byCategory.get(c.id);
          if (existing) {
            return {
              ...existing,
              budget_limit: Number(existing.budget_limit ?? 0),
              spent_amount: Number(existing.spent_amount ?? 0),
              remaining_amount: Number(existing.remaining_amount ?? 0),
              usage_pct: Number(existing.usage_pct ?? 0),
            };
          }
          const limit = Number(c.default_budget ?? 0);
          return {
            category_id: c.id,
            category_name: c.name,
            bucket: c.bucket,
            icon: c.icon,
            month_year: monthYear,
            budget_limit: limit,
            spent_amount: 0,
            remaining_amount: limit,
            usage_pct: 0,
          };
        });

      const lines: string[] = [`<b>📋 Ringkasan Budget (${monthYear})</b>`];
      const groups: Array<{ key: Exclude<BucketType, 'pemasukan'>; title: string }> = [
        { key: 'kebutuhan', title: 'Kebutuhan' },
        { key: 'keinginan', title: 'Keinginan' },
        { key: 'tabungan', title: 'Tabungan' },
      ];

      let grandLimit = 0;
      let grandSpent = 0;

      for (const g of groups) {
        const rows = merged.filter((r) => r.bucket === g.key);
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
      const keyboard: Array<Array<{ text: string; callback_data: string }>> = [];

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

    // Natural language multi-intent routing via Gemini 2.5 Flash
    const [walletsRes, categoriesRes, recentTxRes] = await Promise.all([
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase
        .from('transactions')
        .select('*')
        .neq('status', 'discarded')
        .order('transaction_date', { ascending: false })
        .order('id', { ascending: false })
        .limit(15),
    ]);

    if (walletsRes.error || categoriesRes.error || recentTxRes.error) {
      await sendTelegramMessage(chatId, 'Gagal membaca data dompet/kategori/transaksi dari database.');
      return NextResponse.json({ ok: true });
    }

    const wallets = (walletsRes.data ?? []) as Wallet[];
    const categories = (categoriesRes.data ?? []) as Category[];
    const walletMap = new Map(wallets.map((w) => [w.id, w.name]));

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

    const routed = await routeTelegramMessageWithGemini(
      text,
      wallets,
      categories,
      recentContext
    );

    // Intent 1: log_transaction
    if (routed.intent === 'log_transaction') {
      const parsed = routed.transaction;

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
    }

    // Intent 2: update_budget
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

      const monthYear = getJakartaMonthYear();
      const { data: progRow } = await supabase
        .from('monthly_budget_progress')
        .select('budget_limit')
        .eq('category_id', matchedCat.id)
        .eq('month_year', monthYear)
        .maybeSingle();

      const currentLimit = Number(progRow?.budget_limit ?? matchedCat.default_budget ?? 0);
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
        `<b>Bulan:</b> ${monthYear}`,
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

    // Intent 3: create_category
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

    // Intent 4: delete_category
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

    // Intent 5: delete_transaction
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

    // Intent 6: reconcile_wallet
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
      `⚠️ Maaf, belum bisa memproses pesan ini: ${escapeHtml(messageText)}\nKetik /start untuk melihat contoh perintah.`
    );
    return NextResponse.json({ ok: true });
  }
}
