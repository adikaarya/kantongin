import type {
  BudgetCycleInfo,
  BudgetCycleStartDay,
  BucketType,
  WalletBalance,
  WalletType,
} from '@/types/finance';

const JAKARTA_TZ = 'Asia/Jakarta';

export function getJakartaDateString(date: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: JAKARTA_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

export function getJakartaMonthYear(date: Date = new Date()): string {
  return getJakartaDateString(date).slice(0, 7);
}

export function shiftJakartaDate(daysDelta: number, baseDateStr?: string): string {
  const base = baseDateStr ?? getJakartaDateString();
  const [y, m, d] = base.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + daysDelta));
  return dt.toISOString().slice(0, 10);
}

/**
 * Clamp a day offset to remain inside the given month so demo data
 * always lands neatly in the current YYYY-MM.
 */
export function clampDayInMonth(monthYear: string, targetDay: number): string {
  const [y, m] = monthYear.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const safeDay = Math.min(Math.max(1, targetDay), daysInMonth);
  return `${monthYear}-${String(safeDay).padStart(2, '0')}`;
}

export function getRemainingDaysInMonth(dateStr?: string): number {
  const target = dateStr ?? getJakartaDateString();
  const [y, m, d] = target.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.max(1, daysInMonth - d + 1);
}

export function formatIDR(
  amount: number,
  opts?: { signed?: boolean; forcePlus?: boolean }
): string {
  const safeAmount = Number.isFinite(amount) ? Math.round(amount) : 0;
  const abs = Math.abs(safeAmount);
  const formatted = new Intl.NumberFormat('id-ID').format(abs);
  if (safeAmount < 0) {
    return `-Rp${formatted}`;
  }
  if ((opts?.signed || opts?.forcePlus) && safeAmount > 0) {
    return `+Rp${formatted}`;
  }
  return `Rp${formatted}`;
}

export function formatCompactIDR(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? '-' : '';
  if (abs >= 1_000_000_000) {
    return `${sign}Rp${(abs / 1_000_000_000).toFixed(1).replace('.', ',')}M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}Rp${(abs / 1_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')}jt`;
  }
  if (abs >= 1_000) {
    return `${sign}Rp${Math.round(abs / 1_000)}rb`;
  }
  return formatIDR(amount);
}

export function formatDateID(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function formatRelativeDateHeader(dateStr: string): string {
  const today = getJakartaDateString();
  const yesterday = shiftJakartaDate(-1, today);
  const pretty = formatDateID(dateStr);
  if (dateStr === today) return `Hari Ini • ${pretty}`;
  if (dateStr === yesterday) return `Kemarin • ${pretty}`;
  return pretty;
}

export function formatMonthYearID(monthYear: string): string {
  const [y, m] = monthYear.split('-').map(Number);
  if (!y || !m) return monthYear;
  const dt = new Date(Date.UTC(y, m - 1, 1, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(dt);
}

export function getBudgetStatus(pct: number): {
  label: 'Masih aman' | 'Waspada' | 'Overbudget';
  tone: 'emerald' | 'amber' | 'rose';
} {
  if (pct > 100) {
    return { label: 'Overbudget', tone: 'rose' };
  }
  if (pct >= 80) {
    return { label: 'Waspada', tone: 'amber' };
  }
  return { label: 'Masih aman', tone: 'emerald' };
}

export function getBucketLabel(bucket: BucketType): string {
  switch (bucket) {
    case 'kebutuhan':
      return 'Kebutuhan';
    case 'keinginan':
      return 'Keinginan';
    case 'tabungan':
      return 'Tabungan';
    case 'pemasukan':
      return 'Pemasukan';
  }
}

export function getCreditUsage(wallet: WalletBalance): {
  limit: number;
  remaining: number;
  used: number;
  usagePct: number;
} {
  const limit = Number(wallet.credit_limit ?? 0);
  const hasRemaining = wallet.remaining_limit !== null && wallet.remaining_limit !== undefined;
  const remaining = hasRemaining
    ? Math.max(0, Number(wallet.remaining_limit))
    : Math.max(0, limit + Number(wallet.current_balance ?? 0));
  const used = Math.max(0, limit - remaining);
  const usagePct = limit > 0 ? Math.min(100, (used / limit) * 100) : 0;
  return { limit, remaining, used, usagePct };
}

export function isLiquidWalletType(type: WalletType): boolean {
  return type === 'bank' || type === 'ewallet' || type === 'cash';
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function formatShortDateID(dateStr: string, includeYear: boolean): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  if (!y || !m || !d) return dateStr;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return new Intl.DateTimeFormat('id-ID', {
    day: 'numeric',
    month: 'short',
    ...(includeYear ? { year: 'numeric' } : {}),
    timeZone: 'UTC',
  }).format(dt);
}

export function getActiveBudgetCycle(
  startDay: BudgetCycleStartDay = 25,
  nowInJakarta: Date | string = new Date()
): BudgetCycleInfo {
  const todayStr =
    typeof nowInJakarta === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(nowInJakarta)
      ? nowInJakarta
      : getJakartaDateString(typeof nowInJakarta === 'string' ? new Date(nowInJakarta) : nowInJakarta);

  const [y, m, d] = todayStr.split('-').map(Number);

  let startDate: string;
  let endDate: string;
  let monthYearKey: string;

  if (startDay === 1) {
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    startDate = `${y}-${pad2(m)}-01`;
    endDate = `${y}-${pad2(m)}-${pad2(daysInMonth)}`;
    monthYearKey = `${y}-${pad2(m)}`;
  } else if (d >= 25) {
    const nextY = m === 12 ? y + 1 : y;
    const nextM = m === 12 ? 1 : m + 1;
    startDate = `${y}-${pad2(m)}-25`;
    endDate = `${nextY}-${pad2(nextM)}-24`;
    monthYearKey = `${nextY}-${pad2(nextM)}`;
  } else {
    const prevY = m === 1 ? y - 1 : y;
    const prevM = m === 1 ? 12 : m - 1;
    startDate = `${prevY}-${pad2(prevM)}-25`;
    endDate = `${y}-${pad2(m)}-24`;
    monthYearKey = `${y}-${pad2(m)}`;
  }

  const todayMs = Date.UTC(y, m - 1, d);
  const [endY, endM, endD] = endDate.split('-').map(Number);
  const endMs = Date.UTC(endY, endM - 1, endD);
  const remainingDays = Math.max(1, Math.round((endMs - todayMs) / 86_400_000) + 1);

  const startYear = Number(startDate.slice(0, 4));
  const cycleLabel =
    startDay === 1
      ? `1 – ${formatShortDateID(endDate, true)}`
      : `${formatShortDateID(startDate, startYear !== endY)} – ${formatShortDateID(endDate, true)}`;

  return {
    startDay,
    startDate,
    endDate,
    remainingDays,
    cycleLabel,
    monthYearKey,
  };
}

/**
 * Returns number of days from today (Asia/Jakarta) until the next occurrence
 * of dueDay (1..31), clamping to the last day of shorter months.
 */
export function getDaysUntilDueDay(dueDay: number, todayDateStr?: string): number {
  const safeDueDay = Math.min(31, Math.max(1, Math.round(dueDay)));
  const todayStr = todayDateStr ?? getJakartaDateString();
  const [y, m, d] = todayStr.split('-').map(Number);

  const daysInThisMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const clampedThisMonth = Math.min(safeDueDay, daysInThisMonth);

  if (clampedThisMonth >= d) {
    return clampedThisMonth - d;
  }

  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const daysInNextMonth = new Date(Date.UTC(nextY, nextM, 0)).getUTCDate();
  const clampedNextMonth = Math.min(safeDueDay, daysInNextMonth);

  const todayMs = Date.UTC(y, m - 1, d);
  const dueMs = Date.UTC(nextY, nextM - 1, clampedNextMonth);
  return Math.max(0, Math.round((dueMs - todayMs) / 86_400_000));
}

/**
 * Deterministic Indonesian amount parser supporting:
 * 25000, 25.000, 25,000, Rp 25.000, 25k, 25rb, 25ribu, 25,5k, 1,2jt, 1.2jt, 1,2 juta, 1m
 */
export function parseIndonesianAmount(raw: string): number | null {
  if (!raw) return null;
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/rp\.?/gi, '')
    .replace(/\s+/g, '');

  if (!cleaned) return null;

  const suffixMatch = cleaned.match(/^([\d.,]+)(ribu|rb|k|juta|jt|miliar|m)$/i);
  if (suffixMatch) {
    const numStr = suffixMatch[1];
    const suffix = suffixMatch[2].toLowerCase();
    const normalized = numStr.replace(/,/g, '.');
    const base = Number(normalized);
    if (!Number.isFinite(base) || base <= 0) return null;

    let multiplier = 1;
    if (suffix === 'k' || suffix === 'rb' || suffix === 'ribu') {
      multiplier = 1_000;
    } else if (suffix === 'jt' || suffix === 'juta') {
      multiplier = 1_000_000;
    } else if (suffix === 'm' || suffix === 'miliar') {
      multiplier = 1_000_000_000;
    }
    const result = Math.round(base * multiplier);
    return Number.isFinite(result) && result > 0 ? result : null;
  }

  let numericStr = cleaned;
  if (/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(numericStr)) {
    numericStr = numericStr.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(numericStr)) {
    numericStr = numericStr.replace(/,/g, '');
  } else if (/^\d+,\d{1,2}$/.test(numericStr)) {
    numericStr = numericStr.replace(',', '.');
  } else {
    numericStr = numericStr.replace(/[.,]/g, '');
  }

  const value = Number(numericStr);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}
