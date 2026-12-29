import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import {
  formatDateID,
  formatIDR,
  getCreditUsage,
  getDaysUntilNextDue,
  getJakartaDateString,
  isLiquidWalletType,
} from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { escapeHtml, sendTelegramMessage, type TelegramInlineButton } from '@/lib/telegram';
import type { Installment, WalletBalance } from '@/types/finance';

export const dynamic = 'force-dynamic';

const REMINDER_DAYS = new Set([0, 1, 3]);

function formatDueBadge(daysLeft: number): string {
  if (daysLeft === 0) return 'H-0 (HARI INI)';
  return `H-${daysLeft}`;
}

function shortenLabel(input: string, maxLen = 18): string {
  const clean = input.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET?.trim();
  const authHeader = request.headers.get('authorization') ?? '';
  const expectedHeader = cronSecret ? `Bearer ${cronSecret}` : '';

  if (!cronSecret || !safeEqual(authHeader, expectedHeader)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const today = getJakartaDateString();

    const [walletsRes, installmentsRes] = await Promise.all([
      supabase.from('wallet_balances').select('*').order('name', { ascending: true }),
      supabase
        .from('installments')
        .select('*')
        .eq('status', 'active')
        .order('due_day', { ascending: true }),
    ]);

    const firstError = walletsRes.error || installmentsRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const wallets = (walletsRes.data ?? []) as WalletBalance[];
    const walletMap = new Map(wallets.map((w) => [w.id, w.name]));
    const activeInstallments = (installmentsRes.data ?? []) as Installment[];

    // Check 1: Negative liquid wallets (bank, ewallet, cash ONLY)
    const negativeLiquid = wallets.filter(
      (w) => isLiquidWalletType(w.type) && Number(w.current_balance ?? 0) < 0
    );

    // Check 2: Unpaid CC/PayLater bills with next_due_date (or fallback due_date) in H-3, H-1, H-0
    const dueCreditBills = wallets
      .filter(
        (w) =>
          (w.type === 'credit_card' || w.type === 'paylater') &&
          Number(w.current_balance ?? 0) < 0 &&
          (Boolean(w.next_due_date) || (w.due_date !== null && w.due_date !== undefined))
      )
      .map((w) => ({
        wallet: w,
        daysLeft: getDaysUntilNextDue(w.next_due_date, w.due_date, today),
      }))
      .filter((item): item is { wallet: WalletBalance; daysLeft: number } =>
        item.daysLeft !== null && REMINDER_DAYS.has(item.daysLeft)
      );

    // Check 3: Active installments with next_due_date (or fallback due_day) in H-3, H-1, H-0
    const dueInstallments = activeInstallments
      .map((inst) => ({
        inst,
        daysLeft: getDaysUntilNextDue(inst.next_due_date, inst.due_day, today),
      }))
      .filter((item): item is { inst: Installment; daysLeft: number } =>
        item.daysLeft !== null && REMINDER_DAYS.has(item.daysLeft)
      );

    const counts = {
      negative_wallets: negativeLiquid.length,
      due_credit_bills: dueCreditBills.length,
      due_installments: dueInstallments.length,
    };

    if (
      negativeLiquid.length === 0 &&
      dueCreditBills.length === 0 &&
      dueInstallments.length === 0
    ) {
      return NextResponse.json({ ok: true, sent: false, counts });
    }

    const chatId = process.env.TELEGRAM_ALLOWED_USER_ID?.trim();
    if (!chatId) {
      return NextResponse.json(
        { error: 'TELEGRAM_ALLOWED_USER_ID belum dikonfigurasi.' },
        { status: 500 }
      );
    }

    const sections: string[] = [`<b>🔔 Pengingat Harian Kantongin (${today})</b>`];
    const keyboard: TelegramInlineButton[][] = [];

    if (negativeLiquid.length > 0) {
      sections.push('', '<b>🚨 [PRIORITAS 1] Saldo Negatif Dompet Kas</b>');
      for (const w of negativeLiquid) {
        sections.push(
          `• <b>${escapeHtml(w.name)}</b>: ${formatIDR(Number(w.current_balance ?? 0))}`
        );
      }
      sections.push('<i>Cek apakah ada top-up/transfer yang belum dicatat atau perlu rekonsiliasi saldo.</i>');
    }

    if (dueCreditBills.length > 0) {
      sections.push('', '<b>💳 Pengingat Tagihan CC / PayLater</b>');
      for (const { wallet, daysLeft } of dueCreditBills) {
        const { used } = getCreditUsage(wallet);
        const dueLabel = wallet.next_due_date
          ? formatDateID(wallet.next_due_date)
          : `tgl ${wallet.due_date}`;
        sections.push(
          `• <b>${escapeHtml(wallet.name)}</b> — ${formatIDR(used)} • jatuh tempo ${escapeHtml(dueLabel)} (<b>${formatDueBadge(daysLeft)}</b>)`
        );
        keyboard.push([
          {
            text: `✅ Sudah Bayar: ${shortenLabel(wallet.name, 18)} (Geser Bulan Depan)`,
            callback_data: `snooze_w:${wallet.id.slice(0, 8)}`,
          },
        ]);
      }
    }

    if (dueInstallments.length > 0) {
      sections.push('', '<b>📆 Pengingat Cicilan Aktif</b>');
      for (const { inst, daysLeft } of dueInstallments) {
        const wName = walletMap.get(inst.wallet_id) ?? 'Dompet';
        const dueLabel = inst.next_due_date
          ? formatDateID(inst.next_due_date)
          : `tgl ${inst.due_day}`;
        sections.push(
          `• <b>${escapeHtml(inst.name)}</b> (${escapeHtml(wName)}) — ${formatIDR(Number(inst.monthly_amount))} • cicilan ${inst.paid_months}/${inst.total_months} • ${escapeHtml(dueLabel)} (<b>${formatDueBadge(daysLeft)}</b>)`
        );
        keyboard.push([
          {
            text: `✅ Sudah Bayar: ${shortenLabel(inst.name, 18)} (Geser Bulan Depan)`,
            callback_data: `snooze_i:${inst.id.slice(0, 8)}`,
          },
        ]);
      }
    }

    await sendTelegramMessage(
      chatId,
      sections.join('\n'),
      keyboard.length > 0 ? { reply_markup: { inline_keyboard: keyboard } } : undefined
    );
    return NextResponse.json({ ok: true, sent: true, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan cron daily-alerts.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
