import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getJakartaMonthYear } from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Category, MonthlyBudgetProgress } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const monthYear = getJakartaMonthYear();

    const [progressRes, categoriesRes] = await Promise.all([
      supabase.from('monthly_budget_progress').select('*').eq('month_year', monthYear),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    const firstError = progressRes.error || categoriesRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const rawProgress = (progressRes.data ?? []) as MonthlyBudgetProgress[];
    const categories = (categoriesRes.data ?? []) as Category[];
    const progressByCategory = new Map(rawProgress.map((r) => [r.category_id, r]));

    // Ensure every non-pemasukan category shows up even if no row exists yet in monthly_budgets
    const items: MonthlyBudgetProgress[] = categories
      .filter((c) => c.bucket !== 'pemasukan')
      .map((c) => {
        const existing = progressByCategory.get(c.id);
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

    return NextResponse.json({ monthYear, items });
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
    const month_year =
      typeof body.month_year === 'string' && /^\d{4}-\d{2}$/.test(body.month_year)
        ? body.month_year
        : getJakartaMonthYear();
    const limit_amount = Number(body.limit_amount);

    if (!category_id) {
      return NextResponse.json({ error: 'category_id wajib diisi.' }, { status: 400 });
    }
    if (!Number.isFinite(limit_amount) || limit_amount < 0) {
      return NextResponse.json({ error: 'Batas budget harus >= 0.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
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
