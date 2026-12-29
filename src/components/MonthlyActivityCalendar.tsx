'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { MoneyText } from '@/components/MoneyText';
import { TransactionRow } from '@/components/TransactionRow';
import { useApp } from '@/context/AppContext';
import { enrichTransactions } from '@/lib/dashboard-helpers';
import { computeDemoDailyCashflow } from '@/lib/demo-analytics';
import {
  formatCalendarCashflow,
  formatDateID,
  formatMonthYearID,
  getMonthDateRange,
  shiftMonthYear,
} from '@/lib/format';
import type { CalendarMonthData, DailyCashflow } from '@/types/finance';

const WEEKDAYS = ['SN', 'SL', 'RB', 'KM', 'JM', 'SB', 'MG'] as const;

interface MonthlyActivityCalendarProps {
  todayDate: string;
}

function getCellToneClass(
  row: DailyCashflow | undefined,
  maxDailyExpense: number,
  isToday: boolean
): string {
  const todayRing = isToday
    ? 'border-[#7C3AED] ring-1 ring-[#7C3AED]/70'
    : 'border-[#242433]/80 hover:border-[#3A3A52]';

  if (!row || row.transaction_count === 0) {
    return `bg-[#111119] hover:bg-[#191926] ${todayRing}`;
  }

  const net = Number(row.net_cashflow ?? 0);
  const expense = Number(row.total_expense ?? 0);

  if (net > 0) {
    return `bg-emerald-500/12 hover:bg-emerald-500/20 ${todayRing}`;
  }

  if (net < 0) {
    const ratio = maxDailyExpense > 0 ? expense / maxDailyExpense : 0.4;
    if (ratio >= 0.65) {
      return `bg-rose-500/25 hover:bg-rose-500/32 ${todayRing}`;
    }
    if (ratio >= 0.3) {
      return `bg-rose-500/15 hover:bg-rose-500/22 ${todayRing}`;
    }
    return `bg-rose-500/8 hover:bg-rose-500/15 ${todayRing}`;
  }

  return `bg-sky-500/10 hover:bg-sky-500/18 ${todayRing}`;
}

export function MonthlyActivityCalendar({ todayDate }: MonthlyActivityCalendarProps) {
  const { mode, demoState, dataRevision, privacyHidden } = useApp();
  const [monthYear, setMonthYear] = useState(() => todayDate.slice(0, 7));
  const [realData, setRealData] = useState<CalendarMonthData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  const fetchRealMonth = useCallback(async (targetMonth: string) => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/calendar?month=${encodeURIComponent(targetMonth)}`, {
        cache: 'no-store',
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? 'Gagal memuat kalender.');
        return;
      }
      setRealData(json as CalendarMonthData);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealMonth(monthYear);
    }
  }, [mode, monthYear, dataRevision, fetchRealMonth]);

  const demoData = useMemo<CalendarMonthData>(() => {
    const { startDate, endDate } = getMonthDateRange(monthYear);
    const dailyCashflow = computeDemoDailyCashflow(demoState).filter(
      (r) => r.transaction_date >= startDate && r.transaction_date <= endDate
    );
    const approvedInMonth = demoState.transactions
      .filter(
        (t) =>
          t.status === 'approved' &&
          t.transaction_date >= startDate &&
          t.transaction_date <= endDate
      )
      .sort((a, b) => {
        if (a.transaction_date !== b.transaction_date) {
          return b.transaction_date.localeCompare(a.transaction_date);
        }
        return b.id.localeCompare(a.id);
      });

    return {
      month: monthYear,
      dailyCashflow,
      transactions: enrichTransactions(
        approvedInMonth,
        demoState.wallets,
        demoState.categories
      ),
    };
  }, [demoState, monthYear]);

  const activeData = mode === 'demo' ? demoData : realData;

  const { cashflowMap, maxDailyExpense, monthIncome, monthExpense, leadingEmpty, daysInMonth } =
    useMemo(() => {
      const [y, m] = monthYear.split('-').map(Number);
      const range = getMonthDateRange(monthYear);
      // Monday-first grid: Mon=0 .. Sun=6
      const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7;

      const map = new Map<string, DailyCashflow>();
      let maxExp = 0;
      let inc = 0;
      let exp = 0;

      for (const row of activeData?.dailyCashflow ?? []) {
        map.set(row.transaction_date, row);
        const rowExp = Number(row.total_expense ?? 0);
        const rowInc = Number(row.total_income ?? 0);
        if (rowExp > maxExp) maxExp = rowExp;
        inc += rowInc;
        exp += rowExp;
      }

      return {
        cashflowMap: map,
        maxDailyExpense: maxExp,
        monthIncome: inc,
        monthExpense: exp,
        leadingEmpty: lead,
        daysInMonth: range.daysInMonth,
      };
    }, [monthYear, activeData]);

  const selectedDayTransactions = useMemo(() => {
    if (!selectedDate) return [];
    return (activeData?.transactions ?? []).filter(
      (tx) => tx.transaction_date === selectedDate
    );
  }, [activeData, selectedDate]);

  const selectedDayRow = selectedDate ? cashflowMap.get(selectedDate) : undefined;
  const selectedDayIncome =
    selectedDayRow?.total_income ??
    selectedDayTransactions
      .filter((t) => t.type === 'income')
      .reduce((s, t) => s + Number(t.amount), 0);
  const selectedDayExpense =
    selectedDayRow?.total_expense ??
    selectedDayTransactions
      .filter((t) => t.type === 'expense')
      .reduce((s, t) => s + Number(t.amount), 0);

  return (
    <section className="rounded-3xl surface-card p-4 sm:p-6 space-y-4">
      {/* Header & Month Switcher */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/30 flex items-center justify-center text-violet-300 shrink-0">
            <CalendarDays className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-semibold text-white">
              Aktivitas Bulan Ini
            </h2>
            <p className="text-[11px] sm:text-xs text-[#8C8CA3] flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span>
                Masuk{' '}
                <MoneyText
                  amount={monthIncome}
                  className="text-emerald-400 font-semibold"
                />
              </span>
              <span className="text-[#45455E]">•</span>
              <span>
                Keluar{' '}
                <MoneyText
                  amount={monthExpense}
                  className="text-rose-400 font-semibold"
                />
              </span>
            </p>
          </div>
        </div>

        <div className="flex items-center justify-between sm:justify-end gap-1 rounded-xl border border-[#242433] bg-[#0E0E15] p-1">
          <button
            type="button"
            onClick={() => setMonthYear((m) => shiftMonthYear(m, -1))}
            aria-label="Bulan sebelumnya"
            className="rounded-lg p-1.5 text-[#A1A1B5] hover:bg-[#1D1D29] hover:text-white transition cursor-pointer"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <span className="px-2.5 text-xs sm:text-sm font-semibold text-white min-w-[128px] text-center">
            {formatMonthYearID(monthYear)}
          </span>
          <button
            type="button"
            onClick={() => setMonthYear((m) => shiftMonthYear(m, 1))}
            aria-label="Bulan berikutnya"
            className="rounded-lg p-1.5 text-[#A1A1B5] hover:bg-[#1D1D29] hover:text-white transition cursor-pointer"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </div>

      {error && mode === 'real' ? (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void fetchRealMonth(monthYear)}
            className="rounded-lg bg-rose-600/80 hover:bg-rose-500 px-3 py-1 font-semibold text-white cursor-pointer"
          >
            Coba Lagi
          </button>
        </div>
      ) : (
        <div className={loading && mode === 'real' ? 'opacity-65 transition-opacity' : ''}>
          {/* Weekday Labels */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
            {WEEKDAYS.map((day) => (
              <div
                key={day}
                className="text-center text-[10px] sm:text-xs font-semibold tracking-wider text-[#6E6E85] py-1"
              >
                {day}
              </div>
            ))}
          </div>

          {/* Calendar Grid */}
          <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
            {Array.from({ length: leadingEmpty }).map((_, idx) => (
              <div
                key={`empty-${idx}`}
                className="min-h-[54px] sm:min-h-[68px] rounded-xl bg-transparent"
                aria-hidden="true"
              />
            ))}

            {Array.from({ length: daysInMonth }).map((_, idx) => {
              const dayNum = idx + 1;
              const dateStr = `${monthYear}-${String(dayNum).padStart(2, '0')}`;
              const row = cashflowMap.get(dateStr);
              const isToday = dateStr === todayDate;
              const net = Number(row?.net_cashflow ?? 0);
              const txCount = Number(row?.transaction_count ?? 0);

              return (
                <button
                  key={dateStr}
                  type="button"
                  onClick={() => setSelectedDate(dateStr)}
                  className={`min-w-0 flex flex-col justify-between rounded-xl border p-1 sm:p-2 min-h-[54px] sm:min-h-[68px] text-left transition cursor-pointer ${getCellToneClass(
                    row,
                    maxDailyExpense,
                    isToday
                  )}`}
                >
                  <div className="flex items-center justify-between gap-1 w-full">
                    <span
                      className={`text-[10px] sm:text-xs font-semibold leading-none ${
                        isToday ? 'text-violet-300' : 'text-[#D4D4E4]'
                      }`}
                    >
                      {dayNum}
                    </span>
                    {txCount > 0 && (
                      <span
                        className={`hidden sm:inline-block w-1.5 h-1.5 rounded-full ${
                          net > 0
                            ? 'bg-emerald-400'
                            : net < 0
                              ? 'bg-rose-400'
                              : 'bg-sky-400'
                        }`}
                      />
                    )}
                  </div>

                  {txCount > 0 ? (
                    <span
                      className={`w-full truncate text-[9px] sm:text-[11px] font-semibold tabular-nums leading-tight ${
                        privacyHidden ? 'privacy-blur' : 'privacy-clear'
                      } ${
                        net > 0
                          ? 'text-emerald-400'
                          : net < 0
                            ? 'text-rose-400'
                            : 'text-sky-300'
                      }`}
                    >
                      {net === 0 ? 'Transfer' : formatCalendarCashflow(net)}
                    </span>
                  ) : (
                    <span className="text-[9px] sm:text-[10px] text-transparent select-none">
                      -
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <p className="mt-3 text-[11px] text-[#6E6E85] text-center sm:text-left">
            Ketuk tanggal untuk melihat seluruh transaksi yang disetujui pada hari tersebut.
          </p>
        </div>
      )}

      {/* Day Detail Modal */}
      <Modal
        open={Boolean(selectedDate)}
        onClose={() => setSelectedDate(null)}
        title={selectedDate ? formatDateID(selectedDate) : ''}
        subtitle={
          selectedDayTransactions.length > 0
            ? `${selectedDayTransactions.length} transaksi disetujui`
            : 'Tidak ada transaksi yang disetujui'
        }
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl border border-emerald-500/20 bg-emerald-500/10 p-3">
              <p className="text-[11px] text-emerald-200/80">Pemasukan</p>
              <p className="text-sm sm:text-base font-bold text-emerald-300 mt-0.5">
                <MoneyText amount={selectedDayIncome} />
              </p>
            </div>
            <div className="rounded-2xl border border-rose-500/20 bg-rose-500/10 p-3">
              <p className="text-[11px] text-rose-200/80">Pengeluaran</p>
              <p className="text-sm sm:text-base font-bold text-rose-300 mt-0.5">
                <MoneyText amount={selectedDayExpense} />
              </p>
            </div>
          </div>

          {selectedDayTransactions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-sm text-[#6E6E85]">
              Tidak ada transaksi disetujui pada tanggal ini.
            </div>
          ) : (
            <div className="divide-y divide-[#242433]/60">
              {selectedDayTransactions.map((tx) => (
                <TransactionRow key={tx.id} tx={tx} />
              ))}
            </div>
          )}
        </div>
      </Modal>
    </section>
  );
}
