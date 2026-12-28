import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getActiveBudgetCycle } from '@/lib/format';
import { fetchActiveCycleBudgetData, getBudgetCycleStartDay } from '@/lib/settings-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { startDay, cycle, progressRows } = await fetchActiveCycleBudgetData(supabase);

    return NextResponse.json({
      monthYear: cycle.monthYearKey,
      budgetCycleStartDay: startDay,
      cycle,
      items: progressRows,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat budget.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const category_id = typeof body.category_id === 'string' ? body.category_id.trim() : '';
    const limit_amount = Number(body.limit_amount);

    if (!category_id) {
      return NextResponse.json({ error: 'category_id wajib diisi.' }, { status: 400 });
    }
    if (!Number.isFinite(limit_amount) || limit_amount < 0) {
      return NextResponse.json({ error: 'Batas budget harus >= 0.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const month_year =
      typeof body.month_year === 'string' && /^\d{4}-\d{2}$/.test(body.month_year)
        ? body.month_year
        : getActiveBudgetCycle(await getBudgetCycleStartDay(supabase)).monthYearKey;

    const { data, error } = await supabase
      .from('monthly_budgets')
      .upsert(
        {
          category_id,
          month_year,
          limit_amount: Math.round(limit_amount),
        },
        { onConflict: 'category_id,month_year' }
      )
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ budget: data });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan budget.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
