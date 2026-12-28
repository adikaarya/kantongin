import type {
  BudgetCycleInfo,
  BucketSummary,
  BucketType,
  Category,
  DailyCashflow,
  DashboardData,
  EnrichedInstallment,
  EnrichedSubscription,
  EnrichedTransaction,
  Installment,
  MonthlyBudget,
  MonthlyBudgetProgress,
  RecurringSubscription,
  Transaction,
  Wallet,
  WalletBalance,
} from '@/types/finance';
import { getBucketLabel, getBudgetStatus, isLiquidWalletType } from './format';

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

export function enrichInstallments(
  installments: Installment[],
  wallets: Wallet[]
): EnrichedInstallment[] {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));

  return installments.map((inst) => {
    const wallet = walletMap.get(inst.wallet_id);
    const totalAmount = Number(inst.total_amount ?? 0);
    const monthlyAmount = Number(inst.monthly_amount ?? 0);
    const totalMonths = Math.max(1, Math.round(Number(inst.total_months ?? 1)));
    const paidMonths = Math.min(totalMonths, Math.max(0, Math.round(Number(inst.paid_months ?? 0))));
    const remainingMonths = Math.max(0, totalMonths - paidMonths);
    const remainingAmount =
      remainingMonths > 0 ? Math.max(0, Math.round(totalAmount - paidMonths * monthlyAmount)) : 0;
    const progressPct = Math.min(100, Math.round((paidMonths / totalMonths) * 1000) / 10);

    return {
      ...inst,
      total_amount: totalAmount,
      monthly_amount: monthlyAmount,
      total_months: totalMonths,
      paid_months: paidMonths,
      due_day: Math.min(31, Math.max(1, Math.round(Number(inst.due_day ?? 1)))),
      wallet_name: wallet?.name ?? 'Dompet',
      wallet_type: wallet?.type ?? null,
      remaining_months: remainingMonths,
      remaining_amount: remainingAmount,
      progress_pct: progressPct,
    };
  });
}

export function getNegativeLiquidWallets(wallets: WalletBalance[]): WalletBalance[] {
  return wallets.filter(
    (w) => isLiquidWalletType(w.type) && Number(w.current_balance ?? 0) < 0
  );
}

export function computeCycleBudgetProgress(params: {
  categories: Category[];
  monthlyBudgets: MonthlyBudget[];
  approvedCycleTransactions: Transaction[];
  cycle: BudgetCycleInfo;
}): MonthlyBudgetProgress[] {
  const { categories, monthlyBudgets, approvedCycleTransactions, cycle } = params;

  const inCycleApproved = approvedCycleTransactions.filter(
    (t) =>
      t.status === 'approved' &&
      t.transaction_date >= cycle.startDate &&
      t.transaction_date <= cycle.endDate
  );

  return categories
    .filter((c) => c.bucket !== 'pemasukan')
    .map((c) => {
      const override = monthlyBudgets.find(
        (mb) => mb.category_id === c.id && mb.month_year === cycle.monthYearKey
      );
      const budgetLimit = Number(override ? override.limit_amount : c.default_budget);

      const spentAmount = inCycleApproved
        .filter((t) => {
          if (t.category_id !== c.id) return false;
          if (t.type === 'expense') return true;
          if (t.type === 'transfer' && c.bucket === 'tabungan') return true;
          return false;
        })
        .reduce((sum, t) => sum + Number(t.amount), 0);

      const remainingAmount = budgetLimit - spentAmount;
      const usagePct =
        budgetLimit > 0 ? Math.round((spentAmount / budgetLimit) * 1000) / 10 : 0;

      return {
        category_id: c.id,
        category_name: c.name,
        bucket: c.bucket,
        icon: c.icon,
        month_year: cycle.monthYearKey,
        budget_limit: budgetLimit,
        spent_amount: spentAmount,
        remaining_amount: remainingAmount,
        usage_pct: usagePct,
      };
    });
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
  cycle: BudgetCycleInfo;
  progressRows: MonthlyBudgetProgress[];
  dailyCashflowRows: DailyCashflow[];
  wallets: Wallet[];
  negativeLiquidWallets: WalletBalance[];
  categories: Category[];
  recentApprovedTransactions: Transaction[];
  pendingTransactions: Transaction[];
}): DashboardData {
  const {
    todayDate,
    cycle,
    progressRows,
    dailyCashflowRows,
    wallets,
    negativeLiquidWallets,
    categories,
    recentApprovedTransactions,
    pendingTransactions,
  } = params;

  const remainingDays = Math.max(1, cycle.remainingDays);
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
    monthYear: cycle.monthYearKey,
    budgetCycleStartDay: cycle.startDay,
    cycle,
    remainingDays,
    remainingDailyBudget,
    monthlyExpenseBudget,
    monthlyExpenseSpent,
    todayIncome,
    todayExpense,
    buckets,
    recentTransactions: enrichTransactions(recentApprovedTransactions.slice(0, 5), wallets, categories),
    pendingTransactions: enrichTransactions(pendingTransactions, wallets, categories),
    negativeLiquidWallets,
    wallets,
    categories,
  };
}
