import type {
  BudgetCycleInfo,
  DailyCashflow,
  DashboardData,
  DemoState,
  MonthlyBudgetProgress,
  WalletBalance,
} from '@/types/finance';
import {
  buildDashboardData,
  computeCycleBudgetProgress,
  getNegativeLiquidWallets,
} from './dashboard-helpers';
import { getActiveBudgetCycle, getJakartaDateString } from './format';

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
      due_date: w.due_date ?? null,
      total_income: totalIncome,
      total_expense: totalExpense,
      current_balance: currentBalance,
      remaining_limit: remainingLimit,
    };
  });
}

export function computeDemoMonthlyBudgetProgress(
  state: DemoState,
  cycle?: BudgetCycleInfo
): MonthlyBudgetProgress[] {
  const activeCycle = cycle ?? getActiveBudgetCycle(state.budgetCycleStartDay ?? 25);
  return computeCycleBudgetProgress({
    categories: state.categories,
    monthlyBudgets: state.monthlyBudgets,
    approvedCycleTransactions: state.transactions,
    cycle: activeCycle,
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
  const cycle = getActiveBudgetCycle(state.budgetCycleStartDay ?? 25, todayDate);
  const progressRows = computeDemoMonthlyBudgetProgress(state, cycle);
  const dailyCashflowRows = computeDemoDailyCashflow(state);
  const walletBalances = computeDemoWalletBalances(state);
  const negativeLiquidWallets = getNegativeLiquidWallets(walletBalances);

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
    cycle,
    progressRows,
    dailyCashflowRows,
    wallets: walletBalances,
    negativeLiquidWallets,
    categories: state.categories,
    recentApprovedTransactions,
    pendingTransactions,
  });
}
