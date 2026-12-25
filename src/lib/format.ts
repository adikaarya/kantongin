import type { BucketType, WalletBalance } from '@/types/finance';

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
