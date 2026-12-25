import type {
  DailyCashflow,
  DashboardData,
  DemoState,
  MonthlyBudgetProgress,
  WalletBalance,
} from '@/types/finance';
import { buildDashboardData } from './dashboard-helpers';
import { getJakartaDateString, getJakartaMonthYear } from './format';

export function computeDemoWalletBalances(state: DemoState): WalletBalance[] {
  const approved = state.transactions.filter((t) => t.status === 'approved');

  return state.wallets.map((w) => {
    let totalIncome = 0;
    let totalExpense = 0;

    for (const tx of approved) {
      const amount = Number(tx.amount);
      if (tx.type === 'income' && tx.wallet_id === w.id) {
        totalIncome += amount;
      } else if (tx.type === 'expense' && tx.wallet_id === w.id) {
        totalExpense += amount;
      } else if (tx.type === 'transfer') {
        if (tx.wallet_id === w.id) totalExpense += amount;
        if (tx.destination_wallet_id === w.id) totalIncome += amount;
      }
    }

    const currentBalance = Number(w.initial_balance) + totalIncome - totalExpense;
    const isCredit = w.type === 'credit_card' || w.type === 'paylater';
    const remainingLimit = isCredit
      ? Math.max(0, Number(w.credit_limit ?? 0) + currentBalance)
      : null;

    return {
      ...w,
      total_income: totalIncome,
      total_expense: totalExpense,
      current_balance: currentBalance,
      remaining_limit: remainingLimit,
    };
  });
}

export function computeDemoMonthlyBudgetProgress(
  state: DemoState,
  monthYear: string = getJakartaMonthYear()
): MonthlyBudgetProgress[] {
  const approvedInMonth = state.transactions.filter(
    (t) => t.status === 'approved' && t.transaction_date.startsWith(monthYear)
  );

  return state.categories
    .filter((c) => c.bucket !== 'pemasukan')
    .map((c) => {
      const override = state.monthlyBudgets.find(
        (mb) => mb.category_id === c.id && mb.month_year === monthYear
      );
      const budgetLimit = Number(override ? override.limit_amount : c.default_budget);

      // For tabungan bucket, count expenses or transfers assigned to the category
      const spentAmount = approvedInMonth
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
        month_year: monthYear,
        budget_limit: budgetLimit,
        spent_amount: spentAmount,
        remaining_amount: remainingAmount,
        usage_pct: usagePct,
      };
    });
}

export function computeDemoDailyCashflow(state: DemoState): DailyCashflow[] {
  const approved = state.transactions.filter((t) => t.status === 'approved');
  const map = new Map<string, DailyCashflow>();

  for (const tx of approved) {
    const existing = map.get(tx.transaction_date) ?? {
      transaction_date: tx.transaction_date,
      total_income: 0,
      total_expense: 0,
      net_cashflow: 0,
      transaction_count: 0,
    };

    const amount = Number(tx.amount);
    if (tx.type === 'income') {
      existing.total_income += amount;
      existing.net_cashflow += amount;
    } else if (tx.type === 'expense') {
      existing.total_expense += amount;
      existing.net_cashflow -= amount;
    }
    existing.transaction_count += 1;
    map.set(tx.transaction_date, existing);
  }

  return Array.from(map.values()).sort((a, b) =>
    b.transaction_date.localeCompare(a.transaction_date)
  );
}

export function computeDemoDashboardData(state: DemoState): DashboardData {
  const todayDate = getJakartaDateString();
  const monthYear = getJakartaMonthYear();
  const progressRows = computeDemoMonthlyBudgetProgress(state, monthYear);
  const dailyCashflowRows = computeDemoDailyCashflow(state);

  const sorted = [...state.transactions].sort((a, b) => {
    if (a.transaction_date !== b.transaction_date) {
      return b.transaction_date.localeCompare(a.transaction_date);
    }
    return b.id.localeCompare(a.id);
  });

  const recentApprovedTransactions = sorted.filter((t) => t.status === 'approved').slice(0, 5);
  const pendingTransactions = sorted.filter((t) => t.status === 'pending');

  return buildDashboardData({
    todayDate,
    monthYear,
    progressRows,
    dailyCashflowRows,
    wallets: state.wallets,
    categories: state.categories,
    recentApprovedTransactions,
    pendingTransactions,
  });
}
