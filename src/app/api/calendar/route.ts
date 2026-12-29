import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { enrichTransactions } from '@/lib/dashboard-helpers';
import { getJakartaMonthYear, getMonthDateRange } from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Category, DailyCashflow, Transaction, Wallet } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const rawMonth = (searchParams.get('month') ?? '').trim();
    const month = rawMonth || getJakartaMonthYear();

    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
      return NextResponse.json(
        { error: 'Parameter month harus berformat YYYY-MM.' },
        { status: 400 }
      );
    }

    const { startDate, endDate } = getMonthDateRange(month);
    const supabase = getSupabaseAdmin();

    const [cashflowRes, txRes, walletsRes, categoriesRes] = await Promise.all([
      supabase
        .from('daily_cashflow')
        .select('*')
        .gte('transaction_date', startDate)
        .lte('transaction_date', endDate)
        .order('transaction_date', { ascending: true }),
      supabase
        .from('transactions')
        .select('*')
        .eq('status', 'approved')
        .gte('transaction_date', startDate)
        .lte('transaction_date', endDate)
        .order('transaction_date', { ascending: false })
        .order('id', { ascending: false }),
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    const firstError =
      cashflowRes.error || txRes.error || walletsRes.error || categoriesRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const wallets = (walletsRes.data ?? []) as Wallet[];
    const categories = (categoriesRes.data ?? []) as Category[];
    const dailyCashflow = (cashflowRes.data ?? []) as DailyCashflow[];
    const transactions = enrichTransactions(
      (txRes.data ?? []) as Transaction[],
      wallets,
      categories
    );

    return NextResponse.json({
      month,
      dailyCashflow,
      transactions,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat kalender aktivitas.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
