export type WalletType = 'bank' | 'ewallet' | 'cash' | 'credit_card' | 'paylater';
export type BucketType = 'kebutuhan' | 'keinginan' | 'tabungan' | 'pemasukan';
export type TransactionType = 'expense' | 'income' | 'transfer';
export type TransactionStatus = 'pending' | 'approved' | 'discarded';
export type TransactionSource = 'telegram' | 'web';
export type BillingCycle = 'monthly' | 'yearly';
export type BudgetCycleStartDay = 1 | 25;
export type InstallmentStatus = 'active' | 'paid_off';

export interface BudgetCycleInfo {
  startDay: BudgetCycleStartDay;
  startDate: string;
  endDate: string;
  remainingDays: number;
  cycleLabel: string;
  monthYearKey: string;
}

export interface Wallet {
  id: string;
  name: string;
  type: WalletType;
  purpose: string | null;
  initial_balance: number;
  credit_limit: number | null;
  billing_date: number | null;
  due_date: number | null;
  next_due_date?: string | null;
  icon: string | null;
}

export interface WalletBalance extends Wallet {
  total_income: number;
  total_expense: number;
  current_balance: number;
  remaining_limit: number | null;
}

export interface Installment {
  id: string;
  name: string;
  wallet_id: string;
  total_amount: number;
  monthly_amount: number;
  total_months: number;
  paid_months: number;
  due_day: number;
  next_due_date?: string | null;
  status: InstallmentStatus;
  notes: string | null;
}

export interface EnrichedInstallment extends Installment {
  wallet_name: string;
  wallet_type: WalletType | null;
  remaining_months: number;
  remaining_amount: number;
  progress_pct: number;
}

export interface Category {
  id: string;
  name: string;
  bucket: BucketType;
  icon: string | null;
  default_budget: number;
}

export interface MonthlyBudget {
  id: string;
  category_id: string;
  month_year: string;
  limit_amount: number;
}

export interface MonthlyBudgetProgress {
  category_id: string;
  category_name: string;
  bucket: BucketType;
  icon: string | null;
  month_year: string;
  budget_limit: number;
  spent_amount: number;
  remaining_amount: number;
  usage_pct: number;
}

export interface Transaction {
  id: string;
  title: string;
  amount: number;
  type: TransactionType;
  wallet_id: string;
  destination_wallet_id: string | null;
  category_id: string | null;
  transaction_date: string;
  status: TransactionStatus;
  source: TransactionSource;
  raw_input: string | null;
  ai_note: string | null;
  created_at?: string;
}

export interface EnrichedTransaction extends Transaction {
  wallet_name: string;
  wallet_type: WalletType | null;
  destination_wallet_name: string | null;
  category_name: string | null;
  category_bucket: BucketType | null;
  category_icon: string | null;
}

export interface DailyCashflow {
  transaction_date: string;
  total_income: number;
  total_expense: number;
  net_cashflow: number;
  transaction_count: number;
}

export interface RecurringSubscription {
  id: string;
  name: string;
  amount: number;
  billing_cycle: BillingCycle;
  billing_day: number;
  wallet_id: string;
  category_id: string | null;
  is_active: boolean;
}

export interface EnrichedSubscription extends RecurringSubscription {
  wallet_name: string;
  category_name: string | null;
}

export interface BucketSummary {
  bucket: Exclude<BucketType, 'pemasukan'>;
  label: string;
  budget_limit: number;
  spent_amount: number;
  remaining_amount: number;
  usage_pct: number;
  status_label: 'Masih aman' | 'Waspada' | 'Overbudget';
  tone: 'emerald' | 'amber' | 'rose';
}

export interface DashboardData {
  todayDate: string;
  monthYear: string;
  budgetCycleStartDay: BudgetCycleStartDay;
  cycle: BudgetCycleInfo;
  remainingDays: number;
  remainingDailyBudget: number;
  monthlyExpenseBudget: number;
  monthlyExpenseSpent: number;
  todayIncome: number;
  todayExpense: number;
  buckets: BucketSummary[];
  recentTransactions: EnrichedTransaction[];
  pendingTransactions: EnrichedTransaction[];
  negativeLiquidWallets: WalletBalance[];
  wallets: Wallet[];
  categories: Category[];
}

export interface DemoState {
  budgetCycleStartDay: BudgetCycleStartDay;
  wallets: Wallet[];
  categories: Category[];
  monthlyBudgets: MonthlyBudget[];
  transactions: Transaction[];
  subscriptions: RecurringSubscription[];
  installments: Installment[];
}

export type BotActionType =
  | 'update_budget'
  | 'create_category'
  | 'delete_category'
  | 'delete_transaction'
  | 'reconcile_wallet'
  | 'resolve_ambiguity'
  | 'create_installment';

export interface BotPendingAction {
  id: string;
  action_type: BotActionType;
  payload: Record<string, unknown>;
  status: 'pending' | 'confirmed' | 'cancelled';
  created_at?: string;
}

export interface ReportKpiSummary {
  income: number;
  expense: number;
  saved: number;
  savingsRate: number;
  prevIncome: number;
  prevExpense: number;
  prevSaved: number;
  prevSavingsRate: number;
  incomeChangePct: number | null;
  expenseChangePct: number | null;
  savedChangePct: number | null;
  savingsRateDeltaPts: number;
}

export interface ReportBreakdownItem {
  id: string;
  name: string;
  icon: string | null;
  bucket?: BucketType | null;
  walletType?: WalletType | null;
  amount: number;
  percentage: number;
  count: number;
  color: string;
}

export interface ReportBudgetSummary {
  totalCategories: number;
  safeCount: number;
  warningCount: number;
  overCount: number;
  totalLimit: number;
  totalSpent: number;
}

export interface ReportData {
  budgetCycleStartDay: BudgetCycleStartDay;
  period: {
    startDate: string;
    endDate: string;
    label: string;
    monthYearKey: string;
  };
  previousPeriod: {
    startDate: string;
    endDate: string;
    label: string;
  };
  kpi: ReportKpiSummary;
  incomeByCategory: ReportBreakdownItem[];
  expenseByCategory: ReportBreakdownItem[];
  expenseByWallet: ReportBreakdownItem[];
  budgetSummary: ReportBudgetSummary;
  transactions: EnrichedTransaction[];
}

export interface CalendarMonthData {
  month: string;
  dailyCashflow: DailyCashflow[];
  transactions: EnrichedTransaction[];
}
