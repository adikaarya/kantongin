import type {
  BudgetCycleStartDay,
  Category,
  MonthlyBudget,
  ReportBreakdownItem,
  ReportData,
  Transaction,
  Wallet,
} from '@/types/finance';
import { computeCycleBudgetProgress, enrichTransactions } from './dashboard-helpers';

const INCOME_COLORS = [
  '#10b981',
  '#34d399',
  '#2dd4bf',
  '#38bdf8',
  '#818cf8',
  '#a78bfa',
  '#6ee7b7',
  '#06b6d4',
];

const EXPENSE_COLORS = [
  '#7c3aed',
  '#f43f5e',
  '#f59e0b',
  '#38bdf8',
  '#ec4899',
  '#14b8a6',
  '#8b5cf6',
  '#fb7185',
  '#f97316',
  '#06b6d4',
  '#a3e635',
  '#64748b',
];

function computePctDelta(curr: number, prev: number): number | null {
  if (prev === 0) {
    return curr === 0 ? 0 : null;
  }
  return Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
}

function buildCategoryBreakdown(
  txs: Transaction[],
  categories: Category[],
  palette: string[]
): ReportBreakdownItem[] {
  const categoryMap = new Map(categories.map((c) => [c.id, c]));
  const total = txs.reduce((sum, tx) => sum + Number(tx.amount), 0);
  const grouped = new Map<string, { amount: number; count: number }>();

  for (const tx of txs) {
    const key = tx.category_id ?? 'uncategorized';
    const current = grouped.get(key) ?? { amount: 0, count: 0 };
    current.amount += Number(tx.amount);
    current.count += 1;
    grouped.set(key, current);
  }

  return Array.from(grouped.entries())
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([id, entry], index) => {
      const cat = id === 'uncategorized' ? undefined : categoryMap.get(id);
      return {
        id,
        name: cat?.name ?? 'Tanpa Kategori',
        icon: cat?.icon ?? 'tag',
        bucket: cat?.bucket ?? null,
        amount: Math.round(entry.amount),
        percentage: total > 0 ? Math.round((entry.amount / total) * 1000) / 10 : 0,
        count: entry.count,
        color: palette[index % palette.length],
      };
    });
}

function buildWalletBreakdown(
  txs: Transaction[],
  wallets: Wallet[],
  palette: string[]
): ReportBreakdownItem[] {
  const walletMap = new Map(wallets.map((w) => [w.id, w]));
  const total = txs.reduce((sum, tx) => sum + Number(tx.amount), 0);
  const grouped = new Map<string, { amount: number; count: number }>();

  for (const tx of txs) {
    const key = tx.wallet_id;
    const current = grouped.get(key) ?? { amount: 0, count: 0 };
    current.amount += Number(tx.amount);
    current.count += 1;
    grouped.set(key, current);
  }

  return Array.from(grouped.entries())
    .sort((a, b) => b[1].amount - a[1].amount)
    .map(([id, entry], index) => {
      const wallet = walletMap.get(id);
      return {
        id,
        name: wallet?.name ?? 'Dompet',
        icon: wallet?.icon ?? null,
        walletType: wallet?.type ?? null,
        amount: Math.round(entry.amount),
        percentage: total > 0 ? Math.round((entry.amount / total) * 1000) / 10 : 0,
        count: entry.count,
        color: palette[index % palette.length],
      };
    });
}

export function buildReportData(params: {
  budgetCycleStartDay: BudgetCycleStartDay;
  startDate: string;
  endDate: string;
  periodLabel: string;
  monthYearKey: string;
  previousPeriod: { startDate: string; endDate: string; label: string };
  transactions: Transaction[];
  wallets: Wallet[];
  categories: Category[];
  monthlyBudgets: MonthlyBudget[];
}): ReportData {
  const {
    budgetCycleStartDay,
    startDate,
    endDate,
    periodLabel,
    monthYearKey,
    previousPeriod,
    transactions,
    wallets,
    categories,
    monthlyBudgets,
  } = params;

  const approved = transactions.filter((t) => t.status === 'approved');
  const currentTx = approved
    .filter((t) => t.transaction_date >= startDate && t.transaction_date <= endDate)
    .sort((a, b) => {
      if (a.transaction_date !== b.transaction_date) {
        return b.transaction_date.localeCompare(a.transaction_date);
      }
      return b.id.localeCompare(a.id);
    });

  const prevTx = approved.filter(
    (t) =>
      t.transaction_date >= previousPeriod.startDate &&
      t.transaction_date <= previousPeriod.endDate
  );

  const incomeTx = currentTx.filter((t) => t.type === 'income');
  const expenseTx = currentTx.filter((t) => t.type === 'expense');

  const income = Math.round(incomeTx.reduce((s, t) => s + Number(t.amount), 0));
  const expense = Math.round(expenseTx.reduce((s, t) => s + Number(t.amount), 0));
  const saved = income - expense;
  const savingsRate = income > 0 ? Math.round(((income - expense) / income) * 1000) / 10 : 0;

  const prevIncome = Math.round(
    prevTx.filter((t) => t.type === 'income').reduce((s, t) => s + Number(t.amount), 0)
  );
  const prevExpense = Math.round(
    prevTx.filter((t) => t.type === 'expense').reduce((s, t) => s + Number(t.amount), 0)
  );
  const prevSaved = prevIncome - prevExpense;
  const prevSavingsRate =
    prevIncome > 0 ? Math.round(((prevIncome - prevExpense) / prevIncome) * 1000) / 10 : 0;

  const incomeByCategory = buildCategoryBreakdown(incomeTx, categories, INCOME_COLORS);
  const expenseByCategory = buildCategoryBreakdown(expenseTx, categories, EXPENSE_COLORS);
  const expenseByWallet = buildWalletBreakdown(expenseTx, wallets, EXPENSE_COLORS);

  const progressRows = computeCycleBudgetProgress({
    categories,
    monthlyBudgets,
    approvedCycleTransactions: currentTx,
    cycle: {
      startDay: budgetCycleStartDay,
      startDate,
      endDate,
      remainingDays: 1,
      cycleLabel: periodLabel,
      monthYearKey,
    },
  });

  let safeCount = 0;
  let warningCount = 0;
  let overCount = 0;
  let totalLimit = 0;
  let totalSpent = 0;

  for (const row of progressRows) {
    totalLimit += Number(row.budget_limit || 0);
    totalSpent += Number(row.spent_amount || 0);
    if (row.usage_pct > 100) {
      overCount += 1;
    } else if (row.usage_pct >= 80) {
      warningCount += 1;
    } else {
      safeCount += 1;
    }
  }

  return {
    budgetCycleStartDay,
    period: {
      startDate,
      endDate,
      label: periodLabel,
      monthYearKey,
    },
    previousPeriod,
    kpi: {
      income,
      expense,
      saved,
      savingsRate,
      prevIncome,
      prevExpense,
      prevSaved,
      prevSavingsRate,
      incomeChangePct: computePctDelta(income, prevIncome),
      expenseChangePct: computePctDelta(expense, prevExpense),
      savedChangePct: computePctDelta(saved, prevSaved),
      savingsRateDeltaPts: Math.round((savingsRate - prevSavingsRate) * 10) / 10,
    },
    incomeByCategory,
    expenseByCategory,
    expenseByWallet,
    budgetSummary: {
      totalCategories: progressRows.length,
      safeCount,
      warningCount,
      overCount,
      totalLimit: Math.round(totalLimit),
      totalSpent: Math.round(totalSpent),
    },
    transactions: enrichTransactions(currentTx, wallets, categories),
  };
}
