import type {
  BucketSummary,
  BucketType,
  Category,
  DailyCashflow,
  DashboardData,
  EnrichedSubscription,
  EnrichedTransaction,
  MonthlyBudgetProgress,
  RecurringSubscription,
  Transaction,
  Wallet,
} from '@/types/finance';
import { getBucketLabel, getBudgetStatus, getRemainingDaysInMonth } from './format';

export function enrichTransactions(
  transactions: Transaction[],
  wallets: Wallet[],
  categories: Category[]
): EnrichedTransaction[] {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  return transactions.map((tx) => {
    const wallet = walletMap.get(tx.wallet_id);
    const dest = tx.destination_wallet_id ? walletMap.get(tx.destination_wallet_id) : undefined;
    const category = tx.category_id ? categoryMap.get(tx.category_id) : undefined;

    return {
      ...tx,
      amount: Number(tx.amount),
      wallet_name: wallet?.name ?? 'Dompet',
      wallet_type: wallet?.type ?? null,
      destination_wallet_name: dest?.name ?? null,
      category_name: category?.name ?? null,
      category_bucket: category?.bucket ?? null,
      category_icon: category?.icon ?? null,
    };
  });
}

export function enrichSubscriptions(
  subscriptions: RecurringSubscription[],
  wallets: Wallet[],
  categories: Category[]
): EnrichedSubscription[] {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const categoryMap = new Map(categories.map((c) => [c.id, c]));

  return subscriptions.map((sub) => ({
    ...sub,
    amount: Number(sub.amount),
    wallet_name: walletMap.get(sub.wallet_id)?.name ?? 'Dompet',
    category_name: sub.category_id ? (categoryMap.get(sub.category_id)?.name ?? null) : null,
  }));
}

export function buildBucketSummaries(progressRows: MonthlyBudgetProgress[]): BucketSummary[] {
  const buckets: Exclude<BucketType, 'pemasukan'>[] = ['kebutuhan', 'keinginan', 'tabungan'];
  return buckets.map((bucket) => {
    const rows = progressRows.filter((r) => r.bucket === bucket);
    const budget_limit = rows.reduce((sum, r) => sum + Number(r.budget_limit || 0), 0);
    const spent_amount = rows.reduce((sum, r) => sum + Number(r.spent_amount || 0), 0);
    const remaining_amount = budget_limit - spent_amount;
    const usage_pct = budget_limit > 0 ? Math.round((spent_amount / budget_limit) * 1000) / 10 : 0;
    const status = getBudgetStatus(usage_pct);
    return {
      bucket,
      label: getBucketLabel(bucket),
      budget_limit,
      spent_amount,
      remaining_amount,
      usage_pct,
      status_label: status.label,
      tone: status.tone,
    };
  });
}

export function buildDashboardData(params: {
  todayDate: string;
  monthYear: string;
  progressRows: MonthlyBudgetProgress[];
  dailyCashflowRows: DailyCashflow[];
  wallets: Wallet[];
  categories: Category[];
  recentApprovedTransactions: Transaction[];
  pendingTransactions: Transaction[];
}): DashboardData {
  const {
    todayDate,
    monthYear,
    progressRows,
    dailyCashflowRows,
    wallets,
    categories,
    recentApprovedTransactions,
    pendingTransactions,
  } = params;

  const remainingDays = getRemainingDaysInMonth(todayDate);
  const buckets = buildBucketSummaries(progressRows);

  const expenseBuckets = buckets.filter(
    (b) => b.bucket === 'kebutuhan' || b.bucket === 'keinginan'
  );
  const monthlyExpenseBudget = expenseBuckets.reduce((sum, b) => sum + b.budget_limit, 0);
  const monthlyExpenseSpent = expenseBuckets.reduce((sum, b) => sum + b.spent_amount, 0);
  const remainingDailyBudget = (monthlyExpenseBudget - monthlyExpenseSpent) / remainingDays;

  const todayRow = dailyCashflowRows.find((r) => r.transaction_date === todayDate);
  const todayIncome = Number(todayRow?.total_income ?? 0);
  const todayExpense = Number(todayRow?.total_expense ?? 0);

  return {
    todayDate,
    monthYear,
    remainingDays,
    remainingDailyBudget,
    monthlyExpenseBudget,
    monthlyExpenseSpent,
    todayIncome,
    todayExpense,
    buckets,
    recentTransactions: enrichTransactions(recentApprovedTransactions.slice(0, 5), wallets, categories),
    pendingTransactions: enrichTransactions(pendingTransactions, wallets, categories),
    wallets,
    categories,
  };
}
