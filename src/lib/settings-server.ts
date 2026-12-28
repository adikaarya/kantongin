import 'server-only';
import type { SupabaseClient } from '@supabase/supabase-js';
import type {
  BudgetCycleInfo,
  BudgetCycleStartDay,
  Category,
  MonthlyBudget,
  MonthlyBudgetProgress,
  Transaction,
} from '@/types/finance';
import { computeCycleBudgetProgress } from './dashboard-helpers';
import { getActiveBudgetCycle } from './format';

const BUDGET_CYCLE_KEY = 'budget_cycle_start_day';

export function parseBudgetCycleStartDay(raw: unknown): BudgetCycleStartDay {
  if (raw === 1 || raw === '1') return 1;
  if (raw === 25 || raw === '25') return 25;

  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    const candidate = obj.day ?? obj.value ?? obj.start_day;
    if (candidate === 1 || candidate === '1') return 1;
    if (candidate === 25 || candidate === '25') return 25;
  }

  return 25;
}

export async function getBudgetCycleStartDay(
  supabase: SupabaseClient
): Promise<BudgetCycleStartDay> {
  const { data, error } = await supabase
    .from('app_settings')
    .select('value')
    .eq('key', BUDGET_CYCLE_KEY)
    .maybeSingle();

  if (error || !data) {
    return 25;
  }

  return parseBudgetCycleStartDay(data.value);
}

export async function setBudgetCycleStartDay(
  supabase: SupabaseClient,
  startDay: BudgetCycleStartDay
): Promise<void> {
  const { error } = await supabase
    .from('app_settings')
    .upsert({ key: BUDGET_CYCLE_KEY, value: startDay }, { onConflict: 'key' });

  if (error) {
    throw new Error(error.message);
  }
}

export async function fetchActiveCycleBudgetData(supabase: SupabaseClient): Promise<{
  startDay: BudgetCycleStartDay;
  cycle: BudgetCycleInfo;
  categories: Category[];
  progressRows: MonthlyBudgetProgress[];
}> {
  const startDay = await getBudgetCycleStartDay(supabase);
  const cycle = getActiveBudgetCycle(startDay);

  const [categoriesRes, budgetsRes, txRes] = await Promise.all([
    supabase.from('categories').select('*').order('name', { ascending: true }),
    supabase.from('monthly_budgets').select('*').eq('month_year', cycle.monthYearKey),
    supabase
      .from('transactions')
      .select('*')
      .eq('status', 'approved')
      .gte('transaction_date', cycle.startDate)
      .lte('transaction_date', cycle.endDate),
  ]);

  const firstError = categoriesRes.error || budgetsRes.error || txRes.error;
  if (firstError) {
    throw new Error(firstError.message);
  }

  const categories = (categoriesRes.data ?? []) as Category[];
  const monthlyBudgets = (budgetsRes.data ?? []) as MonthlyBudget[];
  const approvedCycleTransactions = (txRes.data ?? []) as Transaction[];

  const progressRows = computeCycleBudgetProgress({
    categories,
    monthlyBudgets,
    approvedCycleTransactions,
    cycle,
  });

  return {
    startDay,
    cycle,
    categories,
    progressRows,
  };
}
