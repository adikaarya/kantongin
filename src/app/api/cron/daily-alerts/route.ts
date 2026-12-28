import { NextResponse } from 'next/server';
import { safeEqual } from '@/lib/auth';
import {
  formatIDR,
  getCreditUsage,
  getDaysUntilDueDay,
  getJakartaDateString,
  isLiquidWalletType,
} from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import { escapeHtml, sendTelegramMessage } from '@/lib/telegram';
import type { Installment, WalletBalance } from '@/types/finance';

export const dynamic = 'force-dynamic';

const REMINDER_DAYS = new Set([0, 1, 3]);

function formatDueBadge(daysLeft: number): string {
  if (daysLeft === 0) return 'H-0 (HARI INI)';
  return `H-${daysLeft}`;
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

    // Check 2: Unpaid CC/PayLater bills with due_date H-3, H-1, or H-0
    const dueCreditBills = wallets
      .filter(
        (w) =>
          (w.type === 'credit_card' || w.type === 'paylater') &&
          Number(w.current_balance ?? 0) < 0 &&
          w.due_date !== null &&
          w.due_date !== undefined
      )
      .map((w) => ({
        wallet: w,
        daysLeft: getDaysUntilDueDay(Number(w.due_date), today),
      }))
      .filter((item) => REMINDER_DAYS.has(item.daysLeft));

    // Check 3: Active installments with due_day H-3, H-1, or H-0
    const dueInstallments = activeInstallments
      .map((inst) => ({
        inst,
        daysLeft: getDaysUntilDueDay(Number(inst.due_day), today),
      }))
      .filter((item) => REMINDER_DAYS.has(item.daysLeft));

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
        sections.push(
          `• <b>${escapeHtml(wallet.name)}</b> — ${formatIDR(used)} • jatuh tempo tgl ${wallet.due_date} (<b>${formatDueBadge(daysLeft)}</b>)`
        );
      }
    }

    if (dueInstallments.length > 0) {
      sections.push('', '<b>📆 Pengingat Cicilan Aktif</b>');
      for (const { inst, daysLeft } of dueInstallments) {
        const wName = walletMap.get(inst.wallet_id) ?? 'Dompet';
        sections.push(
          `• <b>${escapeHtml(inst.name)}</b> (${escapeHtml(wName)}) — ${formatIDR(Number(inst.monthly_amount))} • cicilan ${inst.paid_months}/${inst.total_months} • tgl ${inst.due_day} (<b>${formatDueBadge(daysLeft)}</b>)`
        );
      }
    }

    await sendTelegramMessage(chatId, sections.join('\n'));
    return NextResponse.json({ ok: true, sent: true, counts });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menjalankan cron daily-alerts.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
