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

const ISO_DATE_SIMPLE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Signed integer number of days from today (Asia/Jakarta) to targetDateStr (YYYY-MM-DD).
 * Negative if overdue, 0 if today, positive if in the future.
 */
export function getDaysUntilDate(targetDateStr: string, todayDateStr?: string): number {
  const todayStr = todayDateStr ?? getJakartaDateString();
  const [ty, tm, td] = todayStr.split('-').map(Number);
  const [dy, dm, dd] = targetDateStr.split('-').map(Number);
  const todayMs = Date.UTC(ty, tm - 1, td);
  const targetMs = Date.UTC(dy, dm - 1, dd);
  return Math.round((targetMs - todayMs) / 86_400_000);
}

/**
 * Returns days until next_due_date if set (YYYY-MM-DD), otherwise falls back
 * to recurring due_date / due_day (1..31). Returns null if neither is available.
 */
export function getDaysUntilNextDue(
  nextDueDate: string | null | undefined,
  fallbackDueDay: number | null | undefined,
  todayDateStr?: string
): number | null {
  if (typeof nextDueDate === 'string' && ISO_DATE_SIMPLE_RE.test(nextDueDate)) {
    return getDaysUntilDate(nextDueDate, todayDateStr);
  }
  if (fallbackDueDay !== null && fallbackDueDay !== undefined && Number.isFinite(Number(fallbackDueDay))) {
    return getDaysUntilDueDay(Number(fallbackDueDay), todayDateStr);
  }
  return null;
}

/**
 * Advances a date string by +1 month, clamping the day to the target month's last day.
 * Falls back to the next occurrence of fallbackDueDay + 1 month, or today + 1 month.
 */
export function advanceDateByOneMonth(
  baseDateStr: string | null | undefined,
  fallbackDueDay?: number | null,
  todayDateStr?: string
): string {
  const todayStr = todayDateStr ?? getJakartaDateString();
  let anchorDate = todayStr;

  if (typeof baseDateStr === 'string' && ISO_DATE_SIMPLE_RE.test(baseDateStr)) {
    anchorDate = baseDateStr;
  } else if (
    fallbackDueDay !== null &&
    fallbackDueDay !== undefined &&
    Number.isFinite(Number(fallbackDueDay))
  ) {
    const daysAhead = getDaysUntilDueDay(Number(fallbackDueDay), todayStr);
    anchorDate = shiftJakartaDate(daysAhead, todayStr);
  }

  const [y, m, d] = anchorDate.split('-').map(Number);
  const nextY = m === 12 ? y + 1 : y;
  const nextM = m === 12 ? 1 : m + 1;
  const maxDayNextMonth = new Date(Date.UTC(nextY, nextM, 0)).getUTCDate();
  const clampedDay = Math.min(d, maxDayNextMonth);
  return `${nextY}-${pad2(nextM)}-${pad2(clampedDay)}`;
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

/**
 * Compact signed cashflow string without "Rp" prefix for narrow calendar cells.
 * Examples: 5_100_000 -> "+5,1 jt", -150_000 -> "-150 rb", 0 -> "0".
 */
export function formatCalendarCashflow(netAmount: number): string {
  const safe = Number.isFinite(netAmount) ? Math.round(netAmount) : 0;
  if (safe === 0) return '0';
  const sign = safe > 0 ? '+' : '-';
  const abs = Math.abs(safe);

  if (abs >= 1_000_000_000) {
    return `${sign}${(abs / 1_000_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')} M`;
  }
  if (abs >= 1_000_000) {
    return `${sign}${(abs / 1_000_000).toFixed(1).replace('.', ',').replace(/,0$/, '')} jt`;
  }
  if (abs >= 1_000) {
    return `${sign}${Math.round(abs / 1_000)} rb`;
  }
  return `${sign}${abs}`;
}

export function shiftMonthYear(monthYear: string, deltaMonths: number): string {
  const [y, m] = monthYear.split('-').map(Number);
  if (!y || !m) return monthYear;
  const total = y * 12 + (m - 1) + deltaMonths;
  const nextY = Math.floor(total / 12);
  const nextM = (total % 12 + 12) % 12 + 1;
  return `${nextY}-${pad2(nextM)}`;
}

export function getMonthDateRange(monthYear: string): {
  startDate: string;
  endDate: string;
  daysInMonth: number;
} {
  const [y, m] = monthYear.split('-').map(Number);
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    startDate: `${y}-${pad2(m)}-01`,
    endDate: `${y}-${pad2(m)}-${pad2(daysInMonth)}`,
    daysInMonth,
  };
}

export function formatPeriodLabel(
  startDate: string,
  endDate: string,
  startDay?: BudgetCycleStartDay
): string {
  const startY = Number(startDate.slice(0, 4));
  const endY = Number(endDate.slice(0, 4));
  const isFullCalendarMonth =
    startDate.slice(0, 7) === endDate.slice(0, 7) &&
    startDate.endsWith('-01') &&
    Number(endDate.slice(8, 10)) ===
      new Date(Date.UTC(endY, Number(endDate.slice(5, 7)), 0)).getUTCDate();

  if (isFullCalendarMonth && (startDay === 1 || startDay === undefined)) {
    return `1 – ${formatShortDateID(endDate, true)}`;
  }

  return `${formatShortDateID(startDate, startY !== endY)} – ${formatShortDateID(endDate, true)}`;
}

export function getBudgetCycleByOffset(
  startDay: BudgetCycleStartDay = 25,
  offsetMonths = 0,
  nowInJakarta: Date | string = new Date()
): BudgetCycleInfo {
  const active = getActiveBudgetCycle(startDay, nowInJakarta);
  if (offsetMonths === 0) return active;

  const targetMonthYear = shiftMonthYear(active.monthYearKey, offsetMonths);
  const [endY, endM] = targetMonthYear.split('-').map(Number);

  let startDate: string;
  let endDate: string;

  if (startDay === 1) {
    const daysInMonth = new Date(Date.UTC(endY, endM, 0)).getUTCDate();
    startDate = `${endY}-${pad2(endM)}-01`;
    endDate = `${endY}-${pad2(endM)}-${pad2(daysInMonth)}`;
  } else {
    const prevMonthYear = shiftMonthYear(targetMonthYear, -1);
    startDate = `${prevMonthYear}-25`;
    endDate = `${targetMonthYear}-24`;
  }

  const cycleLabel = formatPeriodLabel(startDate, endDate, startDay);

  let remainingDays = 0;
  if (offsetMonths > 0) {
    const [sY, sM, sD] = startDate.split('-').map(Number);
    const [eY, eM, eD] = endDate.split('-').map(Number);
    remainingDays = Math.max(
      1,
      Math.round((Date.UTC(eY, eM - 1, eD) - Date.UTC(sY, sM - 1, sD)) / 86_400_000) + 1
    );
  }

  return {
    startDay,
    startDate,
    endDate,
    remainingDays,
    cycleLabel,
    monthYearKey: targetMonthYear,
  };
}

export function getPreviousPeriodRange(
  startDate: string,
  endDate: string,
  startDay: BudgetCycleStartDay
): { startDate: string; endDate: string; label: string } {
  const [sY, sM, sD] = startDate.split('-').map(Number);
  const [eY, eM, eD] = endDate.split('-').map(Number);
  const endMonthDays = new Date(Date.UTC(eY, eM, 0)).getUTCDate();

  let prevStart: string;
  let prevEnd: string;

  const isFullCalendarMonth =
    sY === eY && sM === eM && sD === 1 && eD === endMonthDays;
  const isCycle25To24 =
    sD === 25 && eD === 24 && shiftMonthYear(startDate.slice(0, 7), 1) === endDate.slice(0, 7);

  if (isFullCalendarMonth) {
    const prevMY = shiftMonthYear(startDate.slice(0, 7), -1);
    const range = getMonthDateRange(prevMY);
    prevStart = range.startDate;
    prevEnd = range.endDate;
  } else if (isCycle25To24) {
    const prevStartMY = shiftMonthYear(startDate.slice(0, 7), -1);
    const prevEndMY = startDate.slice(0, 7);
    prevStart = `${prevStartMY}-25`;
    prevEnd = `${prevEndMY}-24`;
  } else {
    const lenDays =
      Math.max(1, Math.round((Date.UTC(eY, eM - 1, eD) - Date.UTC(sY, sM - 1, sD)) / 86_400_000) + 1);
    prevStart = shiftJakartaDate(-lenDays, startDate);
    prevEnd = shiftJakartaDate(-1, startDate);
  }

  return {
    startDate: prevStart,
    endDate: prevEnd,
    label: formatPeriodLabel(prevStart, prevEnd, startDay),
  };
}

export function inferPeriodMonthYearKey(
  startDate: string,
  endDate: string,
  startDay: BudgetCycleStartDay
): string {
  if (startDay === 25 && endDate.endsWith('-24')) {
    return endDate.slice(0, 7);
  }
  return startDate.slice(0, 7);
}

