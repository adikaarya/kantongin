import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { buildDashboardData } from '@/lib/dashboard-helpers';
import { getJakartaDateString, getJakartaMonthYear } from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type {
  Category,
  DailyCashflow,
  MonthlyBudgetProgress,
  Transaction,
  Wallet,
} from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const todayDate = getJakartaDateString();
    const monthYear = getJakartaMonthYear();

    const [
      progressRes,
      cashflowRes,
      walletsRes,
      categoriesRes,
      recentApprovedRes,
      pendingRes,
    ] = await Promise.all([
      supabase.from('monthly_budget_progress').select('*').eq('month_year', monthYear),
      supabase
        .from('daily_cashflow')
        .select('*')
        .order('transaction_date', { ascending: false })
        .limit(60),
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
      supabase
        .from('transactions')
        .select('*')
        .eq('status', 'approved')
        .order('transaction_date', { ascending: false })
        .order('id', { ascending: false })
        .limit(5),
      supabase
        .from('transactions')
        .select('*')
        .eq('status', 'pending')
        .order('transaction_date', { ascending: false })
        .order('id', { ascending: false }),
    ]);

    const firstError =
      progressRes.error ||
      cashflowRes.error ||
      walletsRes.error ||
      categoriesRes.error ||
      recentApprovedRes.error ||
      pendingRes.error;

    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const data = buildDashboardData({
      todayDate,
      monthYear,
      progressRows: (progressRes.data ?? []) as MonthlyBudgetProgress[],
      dailyCashflowRows: (cashflowRes.data ?? []) as DailyCashflow[],
      wallets: (walletsRes.data ?? []) as Wallet[],
      categories: (categoriesRes.data ?? []) as Category[],
      recentApprovedTransactions: (recentApprovedRes.data ?? []) as Transaction[],
      pendingTransactions: (pendingRes.data ?? []) as Transaction[],
    });

    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat dashboard.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
