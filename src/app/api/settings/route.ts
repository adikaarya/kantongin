import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getActiveBudgetCycle } from '@/lib/format';
import { getBudgetCycleStartDay, setBudgetCycleStartDay } from '@/lib/settings-server';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { BudgetCycleStartDay } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const startDay = await getBudgetCycleStartDay(supabase);
    const cycle = getActiveBudgetCycle(startDay);
    return NextResponse.json({
      budget_cycle_start_day: startDay,
      cycle,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat pengaturan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const raw = body.budget_cycle_start_day;
    if (raw !== 1 && raw !== 25) {
      return NextResponse.json(
        { error: 'budget_cycle_start_day harus bernilai 1 atau 25.' },
        { status: 400 }
      );
    }

    const startDay = raw as BudgetCycleStartDay;
    const supabase = getSupabaseAdmin();
    await setBudgetCycleStartDay(supabase, startDay);
    const cycle = getActiveBudgetCycle(startDay);

    return NextResponse.json({
      budget_cycle_start_day: startDay,
      cycle,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menyimpan pengaturan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
