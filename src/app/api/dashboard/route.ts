import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { buildDashboardData, getNegativeLiquidWallets } from '@/lib/dashboard-helpers';
import { getJakartaDateString } from '@/lib/format';
import { fetchActiveCycleBudgetData } from '@/lib/settings-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { DailyCashflow, Transaction, WalletBalance } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const todayDate = getJakartaDateString();

    const [cycleData, cashflowRes, walletsRes, recentApprovedRes, pendingRes] =
      await Promise.all([
        fetchActiveCycleBudgetData(supabase),
        supabase
          .from('daily_cashflow')
          .select('*')
          .order('transaction_date', { ascending: false })
          .limit(60),
        supabase.from('wallet_balances').select('*').order('name', { ascending: true }),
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
      cashflowRes.error || walletsRes.error || recentApprovedRes.error || pendingRes.error;

    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const walletBalances = (walletsRes.data ?? []) as WalletBalance[];
    const negativeLiquidWallets = getNegativeLiquidWallets(walletBalances);

    const data = buildDashboardData({
      todayDate,
      cycle: cycleData.cycle,
      progressRows: cycleData.progressRows,
      dailyCashflowRows: (cashflowRes.data ?? []) as DailyCashflow[],
      wallets: walletBalances,
      negativeLiquidWallets,
      categories: cycleData.categories,
      recentApprovedTransactions: (recentApprovedRes.data ?? []) as Transaction[],
      pendingTransactions: (pendingRes.data ?? []) as Transaction[],
    });

    return NextResponse.json(data);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat dashboard.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
