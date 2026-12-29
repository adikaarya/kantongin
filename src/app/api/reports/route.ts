import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import {
  formatPeriodLabel,
  getActiveBudgetCycle,
  getPreviousPeriodRange,
  inferPeriodMonthYearKey,
} from '@/lib/format';
import { buildReportData } from '@/lib/report-helpers';
import { getBudgetCycleStartDay } from '@/lib/settings-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Category, MonthlyBudget, Transaction, Wallet } from '@/types/finance';

export const dynamic = 'force-dynamic';

const ISO_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export async function GET(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const startDay = await getBudgetCycleStartDay(supabase);
    const activeCycle = getActiveBudgetCycle(startDay);

    const { searchParams } = new URL(request.url);
    const rawStart = (searchParams.get('startDate') ?? '').trim();
    const rawEnd = (searchParams.get('endDate') ?? '').trim();

    let startDate = activeCycle.startDate;
    let endDate = activeCycle.endDate;

    if (rawStart || rawEnd) {
      if (!ISO_DATE_RE.test(rawStart) || !ISO_DATE_RE.test(rawEnd)) {
        return NextResponse.json(
          { error: 'startDate dan endDate harus berformat YYYY-MM-DD.' },
          { status: 400 }
        );
      }
      if (rawStart > rawEnd) {
        return NextResponse.json(
          { error: 'startDate tidak boleh lebih besar dari endDate.' },
          { status: 400 }
        );
      }
      startDate = rawStart;
      endDate = rawEnd;
    }

    const periodLabel = formatPeriodLabel(startDate, endDate, startDay);
    const monthYearKey = inferPeriodMonthYearKey(startDate, endDate, startDay);
    const previousPeriod = getPreviousPeriodRange(startDate, endDate, startDay);

    const minStart =
      previousPeriod.startDate < startDate ? previousPeriod.startDate : startDate;
    const maxEnd = previousPeriod.endDate > endDate ? previousPeriod.endDate : endDate;

    const [walletsRes, categoriesRes, budgetsRes, txRes] = await Promise.all([
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase.from('monthly_budgets').select('*').eq('month_year', monthYearKey),
      supabase
        .from('transactions')
        .select('*')
        .eq('status', 'approved')
        .gte('transaction_date', minStart)
        .lte('transaction_date', maxEnd)
        .order('transaction_date', { ascending: false })
        .order('id', { ascending: false }),
    ]);

    const firstError =
      walletsRes.error || categoriesRes.error || budgetsRes.error || txRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const report = buildReportData({
      budgetCycleStartDay: startDay,
      startDate,
      endDate,
      periodLabel,
      monthYearKey,
      previousPeriod,
      transactions: (txRes.data ?? []) as Transaction[],
      wallets: (walletsRes.data ?? []) as Wallet[],
      categories: (categoriesRes.data ?? []) as Category[],
      monthlyBudgets: (budgetsRes.data ?? []) as MonthlyBudget[],
    });

    return NextResponse.json(report);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat laporan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
