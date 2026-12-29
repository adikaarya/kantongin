'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Minus,
  RefreshCw,
  ShieldAlert,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import { CategoryGlyph, WalletGlyph } from '@/components/Icons';
import { MoneyText } from '@/components/MoneyText';
import { useApp } from '@/context/AppContext';
import {
  getBudgetCycleByOffset,
  getPreviousPeriodRange,
} from '@/lib/format';
import { buildReportData } from '@/lib/report-helpers';
import type { BudgetCycleStartDay, ReportBreakdownItem, ReportData } from '@/types/finance';

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatPctID(value: number): string {
  return `${Math.abs(value).toFixed(1).replace('.', ',')}%`;
}

function getDeltaDisplay(params: {
  value: number | null;
  unit: 'percent' | 'points';
  invertGood?: boolean;
}): {
  text: string;
  toneClass: string;
  icon: 'up' | 'down' | 'flat';
} {
  const { value, unit, invertGood = false } = params;
  if (value === null) {
    return {
      text: 'Baru vs periode lalu',
      toneClass: 'text-[#A1A1B5]',
      icon: 'flat',
    };
  }
  if (value === 0) {
    return {
      text: unit === 'points' ? '0 poin vs periode lalu' : '0% vs periode lalu',
      toneClass: 'text-[#8C8CA3]',
      icon: 'flat',
    };
  }

  const isUp = value > 0;
  const isGood = invertGood ? !isUp : isUp;
  const formatted =
    unit === 'points'
      ? `${isUp ? '+' : '-'}${Math.abs(value).toFixed(1).replace('.', ',')} poin vs periode lalu`
      : `${isUp ? '+' : '-'}${formatPctID(value)} vs periode lalu`;

  return {
    text: formatted,
    toneClass: isGood ? 'text-emerald-400' : 'text-rose-400',
    icon: isUp ? 'up' : 'down',
  };
}

function SegmentedBar({ items }: { items: ReportBreakdownItem[] }) {
  if (items.length === 0) {
    return <div className="h-3 w-full rounded-full bg-[#242433]" />;
  }

  return (
    <div className="flex h-3 w-full overflow-hidden rounded-full bg-[#242433] gap-0.5">
      {items.map((item) => (
        <div
          key={item.id}
          title={`${item.name}: ${formatPctID(item.percentage)}`}
          className="h-full first:rounded-l-full last:rounded-r-full transition-all duration-500"
          style={{
            width: `${Math.max(item.percentage, 1.5)}%`,
            backgroundColor: item.color,
          }}
        />
      ))}
    </div>
  );
}

export default function ReportsPage() {
  const { mode, demoState, dataRevision, showToast } = useApp();

  const [periodOffset, setPeriodOffset] = useState(0);
  const [expenseTab, setExpenseTab] = useState<'category' | 'wallet'>('category');
  const [realStartDay, setRealStartDay] = useState<BudgetCycleStartDay | null>(null);
  const [realData, setRealData] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demoData = useMemo<ReportData>(() => {
    const startDay = demoState.budgetCycleStartDay ?? 25;
    const cycle = getBudgetCycleByOffset(startDay, periodOffset);
    const previousPeriod = getPreviousPeriodRange(
      cycle.startDate,
      cycle.endDate,
      startDay
    );
    return buildReportData({
      budgetCycleStartDay: startDay,
      startDate: cycle.startDate,
      endDate: cycle.endDate,
      periodLabel: cycle.cycleLabel,
      monthYearKey: cycle.monthYearKey,
      previousPeriod,
      transactions: demoState.transactions,
      wallets: demoState.wallets,
      categories: demoState.categories,
      monthlyBudgets: demoState.monthlyBudgets,
    });
  }, [demoState, periodOffset]);

  const fetchRealReport = useCallback(
    async (offset: number, knownStartDay: BudgetCycleStartDay | null) => {
      setLoading(true);
      setError(null);
      try {
        let url = '/api/reports';
        if (offset !== 0 && knownStartDay !== null) {
          const cycle = getBudgetCycleByOffset(knownStartDay, offset);
          url = `/api/reports?startDate=${encodeURIComponent(
            cycle.startDate
          )}&endDate=${encodeURIComponent(cycle.endDate)}`;
        }
        const res = await fetch(url, { cache: 'no-store' });
        const json = await res.json();
        if (!res.ok) {
          setError(json.error ?? 'Gagal memuat laporan.');
          return;
        }
        const report = json as ReportData;
        setRealData(report);
        setRealStartDay(report.budgetCycleStartDay);
      } catch {
        setError('Gagal terhubung ke server.');
      } finally {
        setLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealReport(periodOffset, realStartDay);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, periodOffset, dataRevision, fetchRealReport]);

  const data = mode === 'demo' ? demoData : realData;

  const handleExportCsv = () => {
    if (!data) return;

    const header = [
      'Tanggal',
      'Judul',
      'Tipe',
      'Nominal',
      'Dompet',
      'Dompet Tujuan',
      'Kategori',
      'Sumber',
    ];

    const rows = data.transactions.map((tx) => {
      const tipeLabel =
        tx.type === 'income'
          ? 'Pemasukan'
          : tx.type === 'transfer'
            ? 'Transfer'
            : 'Pengeluaran';
      const sumberLabel = tx.source === 'telegram' ? 'Telegram' : 'Web';
      return [
        tx.transaction_date,
        tx.title,
        tipeLabel,
        Math.round(Number(tx.amount)),
        tx.wallet_name,
        tx.destination_wallet_name ?? '',
        tx.category_name ?? '',
        sumberLabel,
      ]
        .map(escapeCsvCell)
        .join(',');
    });

    const csvContent = '\uFEFF' + [header.join(','), ...rows].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);

    const periodSlug =
      data.budgetCycleStartDay === 1 &&
      data.period.startDate.endsWith('-01') &&
      data.period.startDate.slice(0, 7) === data.period.endDate.slice(0, 7)
        ? data.period.monthYearKey
        : `${data.period.startDate}_${data.period.endDate}`;

    const a = document.createElement('a');
    a.href = url;
    a.download = `kantongin-laporan-${periodSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);

    showToast(
      `CSV diekspor (${data.transactions.length} transaksi).`,
      'emerald'
    );
  };

  if (mode === 'real' && loading && !data) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-16 rounded-2xl bg-[#15151E] border border-[#242433]" />
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="h-32 rounded-3xl bg-[#15151E] border border-[#242433]" />
          <div className="h-32 rounded-3xl bg-[#15151E] border border-[#242433]" />
          <div className="h-32 rounded-3xl bg-[#15151E] border border-[#242433]" />
          <div className="h-32 rounded-3xl bg-[#15151E] border border-[#242433]" />
        </div>
        <div className="h-64 rounded-3xl bg-[#15151E] border border-[#242433]" />
      </div>
    );
  }

  if (mode === 'real' && error && !data) {
    return (
      <div className="rounded-3xl surface-card p-8 text-center space-y-3">
        <h1 className="text-lg font-semibold text-white">Gagal Memuat Laporan</h1>
        <p className="text-sm text-[#A1A1B5]">{error}</p>
        <button
          type="button"
          onClick={() => void fetchRealReport(periodOffset, realStartDay)}
          className="inline-flex items-center gap-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Coba Lagi</span>
        </button>
      </div>
    );
  }

  if (!data) return null;

  const savedDelta = getDeltaDisplay({
    value: data.kpi.savedChangePct,
    unit: 'percent',
  });
  const ratioDelta = getDeltaDisplay({
    value: data.kpi.savingsRateDeltaPts,
    unit: 'points',
  });
  const incomeDelta = getDeltaDisplay({
    value: data.kpi.incomeChangePct,
    unit: 'percent',
  });
  // For expense: decrease is good (emerald down-arrow), increase is bad (rose up-arrow)
  const expenseDelta = getDeltaDisplay({
    value: data.kpi.expenseChangePct,
    unit: 'percent',
    invertGood: true,
  });

  const activeExpenseList =
    expenseTab === 'category' ? data.expenseByCategory : data.expenseByWallet;

  const renderDelta = (delta: ReturnType<typeof getDeltaDisplay>) => (
    <div className={`flex items-center gap-1 text-[11px] font-medium ${delta.toneClass}`}>
      {delta.icon === 'up' ? (
        <ArrowUpRight className="w-3.5 h-3.5 shrink-0" />
      ) : delta.icon === 'down' ? (
        <ArrowDownRight className="w-3.5 h-3.5 shrink-0" />
      ) : (
        <Minus className="w-3.5 h-3.5 shrink-0" />
      )}
      <span className="truncate">{delta.text}</span>
    </div>
  );

  const budgetUsagePct =
    data.budgetSummary.totalLimit > 0
      ? Math.round(
          (data.budgetSummary.totalSpent / data.budgetSummary.totalLimit) * 1000
        ) / 10
      : 0;

  return (
    <div className="space-y-6">
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="min-w-0">
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            Analitik Keuangan
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Laporan &amp; Analitik
          </h1>
          <p className="text-xs text-[#8C8CA3] mt-1">
            Periode <span className="text-[#E2E2F0] font-medium">{data.period.label}</span>{' '}
            vs {data.previousPeriod.label}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Period Switcher */}
          <div className="flex items-center gap-1 rounded-xl border border-[#242433] bg-[#15151E] p-1">
            <button
              type="button"
              onClick={() => setPeriodOffset((p) => p - 1)}
              aria-label="Periode sebelumnya"
              className="rounded-lg p-1.5 text-[#A1A1B5] hover:bg-[#1D1D29] hover:text-white transition cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="px-2 text-xs font-semibold text-white whitespace-nowrap">
              {data.period.label}
            </span>
            <button
              type="button"
              onClick={() => setPeriodOffset((p) => Math.min(0, p + 1))}
              disabled={periodOffset >= 0}
              aria-label="Periode berikutnya"
              className="rounded-lg p-1.5 text-[#A1A1B5] hover:bg-[#1D1D29] hover:text-white disabled:opacity-35 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {mode === 'real' && (
            <button
              type="button"
              onClick={() => void fetchRealReport(periodOffset, realStartDay)}
              disabled={loading}
              aria-label="Muat ulang laporan"
              className="rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] p-2.5 text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white transition shadow-lg shadow-violet-950/50 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>
        </div>
      </div>

      {/* 4 KPI Cards */}
      <section
        className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 transition-opacity ${
          loading && mode === 'real' ? 'opacity-65' : ''
        }`}
      >
        {/* 1. Yang Ditabung */}
        <div className="rounded-3xl surface-card p-5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C8CA3]">
              Yang Ditabung
            </span>
            <div className="w-8 h-8 rounded-xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center text-violet-300 shrink-0">
              {data.kpi.saved >= 0 ? (
                <TrendingUp className="w-4 h-4" />
              ) : (
                <TrendingDown className="w-4 h-4 text-rose-300" />
              )}
            </div>
          </div>
          <div
            className={`text-xl sm:text-2xl font-extrabold tracking-tight ${
              data.kpi.saved >= 0 ? 'text-white' : 'text-rose-400'
            }`}
          >
            <MoneyText amount={data.kpi.saved} />
          </div>
          {renderDelta(savedDelta)}
        </div>

        {/* 2. Rasio Menabung */}
        <div className="rounded-3xl surface-card p-5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C8CA3]">
              Rasio Menabung
            </span>
            <span className="rounded-full border border-violet-500/30 bg-violet-500/15 px-2 py-0.5 text-[10px] font-semibold text-violet-200">
              {data.kpi.savingsRate >= 20 ? 'Sehat' : data.kpi.savingsRate > 0 ? 'Cukup' : 'Defisit'}
            </span>
          </div>
          <div
            className={`text-xl sm:text-2xl font-extrabold tracking-tight tabular-nums ${
              data.kpi.savingsRate >= 0 ? 'text-white' : 'text-rose-400'
            }`}
          >
            {data.kpi.savingsRate.toFixed(1).replace('.', ',')}%
          </div>
          {renderDelta(ratioDelta)}
        </div>

        {/* 3. Pemasukan */}
        <div className="rounded-3xl surface-card p-5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C8CA3]">
              Pemasukan
            </span>
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-emerald-400">
            <MoneyText amount={data.kpi.income} />
          </div>
          {renderDelta(incomeDelta)}
        </div>

        {/* 4. Pengeluaran */}
        <div className="rounded-3xl surface-card p-5 space-y-2.5 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#8C8CA3]">
              Pengeluaran
            </span>
            <span className="w-2.5 h-2.5 rounded-full bg-rose-400 shrink-0" />
          </div>
          <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-rose-400">
            <MoneyText amount={data.kpi.expense} />
          </div>
          {renderDelta(expenseDelta)}
        </div>
      </section>

      {/* Breakdown Cards: Dari mana uangmu & Ke mana uangmu */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Dari mana uangmu */}
        <section className="rounded-3xl surface-card p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-white">
                Dari mana uangmu
              </h2>
              <p className="text-xs text-[#6E6E85]">Rincian pemasukan per kategori</p>
            </div>
            <div className="text-right shrink-0">
              <p className="text-[10px] uppercase tracking-wider text-[#6E6E85]">Total</p>
              <p className="text-sm sm:text-base font-bold text-emerald-400">
                <MoneyText amount={data.kpi.income} />
              </p>
            </div>
          </div>

          <SegmentedBar items={data.incomeByCategory} />

          {data.incomeByCategory.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-xs sm:text-sm text-[#6E6E85]">
              Belum ada pemasukan yang disetujui pada periode ini.
            </div>
          ) : (
            <ul className="space-y-3">
              {data.incomeByCategory.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-[#111119] border border-[#242433]/70 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border border-white/10"
                      style={{ backgroundColor: `${item.color}22`, color: item.color }}
                    >
                      <CategoryGlyph icon={item.icon} className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-[#8C8CA3]">
                        {item.count} transaksi
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-white">
                      <MoneyText amount={item.amount} />
                    </p>
                    <p className="text-[11px] font-semibold tabular-nums text-emerald-400">
                      {formatPctID(item.percentage)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>

        {/* Ke mana uangmu */}
        <section className="rounded-3xl surface-card p-5 sm:p-6 space-y-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-base sm:text-lg font-semibold text-white">
                Ke mana uangmu
              </h2>
              <p className="text-xs text-[#6E6E85]">
                Total{' '}
                <MoneyText
                  amount={data.kpi.expense}
                  className="text-rose-400 font-semibold"
                />
              </p>
            </div>

            <div className="inline-flex items-center rounded-xl bg-[#0B0B10] border border-[#242433] p-1 shrink-0">
              <button
                type="button"
                onClick={() => setExpenseTab('category')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                  expenseTab === 'category'
                    ? 'bg-[#7C3AED] text-white'
                    : 'text-[#8C8CA3] hover:text-white'
                }`}
              >
                Per Kategori
              </button>
              <button
                type="button"
                onClick={() => setExpenseTab('wallet')}
                className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition cursor-pointer ${
                  expenseTab === 'wallet'
                    ? 'bg-[#7C3AED] text-white'
                    : 'text-[#8C8CA3] hover:text-white'
                }`}
              >
                Per Dompet
              </button>
            </div>
          </div>

          <SegmentedBar items={activeExpenseList} />

          {activeExpenseList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-xs sm:text-sm text-[#6E6E85]">
              Belum ada pengeluaran yang disetujui pada periode ini.
            </div>
          ) : (
            <ul className="space-y-3">
              {activeExpenseList.map((item) => (
                <li
                  key={item.id}
                  className="flex items-center justify-between gap-3 rounded-2xl bg-[#111119] border border-[#242433]/70 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border border-white/10"
                      style={{ backgroundColor: `${item.color}22`, color: item.color }}
                    >
                      {expenseTab === 'category' ? (
                        <CategoryGlyph icon={item.icon} className="w-4 h-4" />
                      ) : (
                        <WalletGlyph
                          icon={item.icon}
                          type={item.walletType}
                          className="w-4 h-4"
                        />
                      )}
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white truncate">{item.name}</p>
                      <p className="text-[11px] text-[#8C8CA3]">
                        {item.count} transaksi
                      </p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <p className="text-sm font-semibold text-white">
                      <MoneyText amount={item.amount} />
                    </p>
                    <p className="text-[11px] font-semibold tabular-nums text-rose-400">
                      {formatPctID(item.percentage)}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {/* Ringkasan Anggaran */}
      <section className="rounded-3xl surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-white">
              Ringkasan Anggaran
            </h2>
            <p className="text-xs text-[#6E6E85]">
              {data.budgetSummary.totalCategories} kategori • Terpakai{' '}
              <MoneyText
                amount={data.budgetSummary.totalSpent}
                className="text-white font-semibold"
              />{' '}
              dari{' '}
              <MoneyText
                amount={data.budgetSummary.totalLimit}
                className="text-[#E2E2F0] font-semibold"
              />{' '}
              ({budgetUsagePct.toFixed(0)}%)
            </p>
          </div>
          <Link
            href="/budget"
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#242433] bg-[#1D1D29] hover:bg-[#262637] px-3 py-2 text-xs font-medium text-violet-200 transition"
          >
            <span>Lihat Detail Anggaran</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-2xl border border-emerald-500/25 bg-emerald-500/10 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center text-emerald-300 shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-emerald-200/85">Aman</p>
              <p className="text-2xl font-extrabold text-emerald-300 tabular-nums leading-tight">
                {data.budgetSummary.safeCount}
              </p>
              <p className="text-[11px] text-emerald-200/65">&lt; 80% terpakai</p>
            </div>
          </div>

          <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 flex items-center justify-center text-amber-300 shrink-0">
              <AlertTriangle className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-amber-200/85">Waspada</p>
              <p className="text-2xl font-extrabold text-amber-300 tabular-nums leading-tight">
                {data.budgetSummary.warningCount}
              </p>
              <p className="text-[11px] text-amber-200/65">80% – 100% terpakai</p>
            </div>
          </div>

          <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/20 flex items-center justify-center text-rose-300 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </div>
            <div>
              <p className="text-xs font-medium text-rose-200/85">Melebihi</p>
              <p className="text-2xl font-extrabold text-rose-300 tabular-nums leading-tight">
                {data.budgetSummary.overCount}
              </p>
              <p className="text-[11px] text-rose-200/65">&gt; 100% terpakai</p>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
