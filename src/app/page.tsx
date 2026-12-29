'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  RefreshCw,
} from 'lucide-react';
import { CycleSwitcher } from '@/components/CycleSwitcher';
import { MoneyText } from '@/components/MoneyText';
import { MonthlyActivityCalendar } from '@/components/MonthlyActivityCalendar';
import { PendingBanner } from '@/components/PendingBanner';
import { TransactionRow } from '@/components/TransactionRow';
import { useApp } from '@/context/AppContext';
import { computeDemoDashboardData } from '@/lib/demo-analytics';
import { formatDateID } from '@/lib/format';
import type { BudgetCycleStartDay, DashboardData } from '@/types/finance';

function statusBadgeClass(tone: 'emerald' | 'amber' | 'rose'): string {
  if (tone === 'rose') {
    return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
  }
  if (tone === 'amber') {
    return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
  }
  return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
}

function progressBarColor(tone: 'emerald' | 'amber' | 'rose', bucket: string): string {
  if (tone === 'rose') return 'bg-rose-500';
  if (tone === 'amber') return 'bg-amber-400';
  if (bucket === 'tabungan') return 'bg-emerald-400';
  if (bucket === 'keinginan') return 'bg-violet-400';
  return 'bg-emerald-400';
}

export default function DashboardPage() {
  const {
    mode,
    demoState,
    dataRevision,
    setDemoBudgetCycleStartDay,
    updateDemoTransactionStatus,
    bumpRevision,
    showToast,
  } = useApp();

  const [realData, setRealData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(false);
  const [switchingCycle, setSwitchingCycle] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const demoData = useMemo(() => computeDemoDashboardData(demoState), [demoState]);

  const fetchRealDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch('/api/dashboard', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error ?? 'Gagal memuat data dashboard.');
        return;
      }
      setRealData(json as DashboardData);
    } catch {
      setError('Gagal terhubung ke server.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealDashboard();
    }
  }, [mode, dataRevision, fetchRealDashboard]);

  const data = mode === 'demo' ? demoData : realData;

  const handleCycleChange = async (nextStartDay: BudgetCycleStartDay) => {
    if (mode === 'demo') {
      setDemoBudgetCycleStartDay(nextStartDay);
      showToast(`Siklus budget diubah ke tanggal ${nextStartDay} (Demo Mode).`, 'info');
      return;
    }

    setSwitchingCycle(true);
    try {
      const res = await fetch('/api/settings', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ budget_cycle_start_day: nextStartDay }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(json.error ?? 'Gagal mengubah siklus budget.', 'rose');
        return;
      }
      showToast(`Siklus budget diubah ke tanggal ${nextStartDay}.`, 'emerald');
      bumpRevision();
    } catch {
      showToast('Koneksi bermasalah saat mengubah siklus.', 'rose');
    } finally {
      setSwitchingCycle(false);
    }
  };

  const handleReview = async (id: string, status: 'approved' | 'discarded') => {
    if (mode === 'demo') {
      updateDemoTransactionStatus(id, status);
      showToast(
        status === 'approved'
          ? 'Transaksi disetujui & masuk ke ringkasan.'
          : 'Transaksi dibuang.',
        status === 'approved' ? 'emerald' : 'info'
      );
      return;
    }

    try {
      const res = await fetch(`/api/transactions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        showToast(err.error ?? 'Gagal memperbarui status transaksi.', 'rose');
        return;
      }
      showToast(
        status === 'approved' ? 'Transaksi disetujui.' : 'Transaksi dibuang.',
        status === 'approved' ? 'emerald' : 'info'
      );
      bumpRevision();
    } catch {
      showToast('Koneksi bermasalah saat memperbarui transaksi.', 'rose');
    }
  };

  if (mode === 'real' && loading && !data) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="h-44 rounded-3xl bg-[#15151E] border border-[#242433]" />
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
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
        <h1 className="text-lg font-semibold text-white">Gagal Memuat Ringkasan</h1>
        <p className="text-sm text-[#A1A1B5]">{error}</p>
        <button
          type="button"
          onClick={() => void fetchRealDashboard()}
          className="inline-flex items-center gap-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-4 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>Coba Lagi</span>
        </button>
      </div>
    );
  }

  if (!data) return null;

  return (
    <div className="space-y-6">
      {/* Page Intro + Cycle Switcher */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            {formatDateID(data.todayDate)}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Sekilas Hari Ini
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CycleSwitcher
            value={data.budgetCycleStartDay}
            onChange={(next) => void handleCycleChange(next)}
            disabled={switchingCycle || loading}
          />
          {mode === 'real' && (
            <button
              type="button"
              onClick={() => void fetchRealDashboard()}
              disabled={loading}
              aria-label="Muat ulang"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] px-3 py-2 text-xs font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>
          )}
        </div>
      </div>

      {/* High-Priority Negative Balance Alert Banner (bank/ewallet/cash ONLY) */}
      {data.negativeLiquidWallets && data.negativeLiquidWallets.length > 0 && (
        <section
          role="alert"
          className="rounded-3xl border border-rose-500/50 bg-rose-500/15 p-5 shadow-lg shadow-rose-950/30 space-y-3"
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-rose-500/25 border border-rose-500/40 flex items-center justify-center text-rose-200 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-bold text-rose-100">
                  [PRIORITAS 1] Saldo Dompet Kas Negatif
                </p>
                <p className="text-xs text-rose-200/85">
                  Periksa apakah ada top-up/transfer yang lupa dicatat atau perlu rekonsiliasi saldo:
                </p>
                <ul className="flex flex-wrap gap-2 pt-1">
                  {data.negativeLiquidWallets.map((w) => (
                    <li
                      key={w.id}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-rose-950/70 border border-rose-500/35 px-2.5 py-1 text-xs font-semibold text-rose-100"
                    >
                      <span>{w.name}</span>
                      <span className="text-rose-300">
                        <MoneyText amount={Number(w.current_balance)} />
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
            <Link
              href="/wallets"
              className="shrink-0 inline-flex items-center justify-center gap-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 px-4 py-2.5 text-xs font-semibold text-white transition"
            >
              <span>Kelola Dompet</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </div>
        </section>
      )}

      {/* Pending Review Banner */}
      <PendingBanner
        items={data.pendingTransactions}
        onApprove={(id) => void handleReview(id, 'approved')}
        onDiscard={(id) => void handleReview(id, 'discarded')}
      />

      {/* Hero Card: Remaining Daily Budget + Today's Cashflow */}
      <section className="relative overflow-hidden rounded-3xl hero-gradient p-6 sm:p-8 shadow-2xl shadow-violet-950/50">
        <div className="pointer-events-none absolute -top-20 -right-16 w-64 h-64 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 -left-10 w-56 h-56 rounded-full bg-indigo-950/50 blur-3xl" />

        <div className="relative z-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur px-3 py-1 text-xs font-medium text-violet-100 mb-3">
              <CalendarClock className="w-3.5 h-3.5" />
              <span>
                {data.remainingDays} hari tersisa • {data.cycle.cycleLabel}
              </span>
            </div>
            <p className="text-sm font-medium text-violet-100/85">Sisa Budget Harian</p>
            <div className="text-3xl sm:text-5xl font-extrabold tracking-tight text-white mt-1">
              <MoneyText amount={data.remainingDailyBudget} />
            </div>
            <p className="text-xs text-violet-100/75 mt-2">
              Terpakai <MoneyText amount={data.monthlyExpenseSpent} className="font-semibold text-white" /> dari budget Kebutuhan &amp; Keinginan{' '}
              <MoneyText amount={data.monthlyExpenseBudget} className="font-semibold text-white" />
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 w-full md:w-auto md:min-w-[300px]">
            <div className="rounded-2xl bg-black/20 backdrop-blur border border-white/15 p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-emerald-200">
                <ArrowDownLeft className="w-3.5 h-3.5" />
                <span>Masuk Hari Ini</span>
              </div>
              <div className="text-base sm:text-lg font-bold text-white mt-1">
                <MoneyText amount={data.todayIncome} />
              </div>
            </div>
            <div className="rounded-2xl bg-black/20 backdrop-blur border border-white/15 p-3.5">
              <div className="flex items-center gap-1.5 text-xs text-rose-200">
                <ArrowUpRight className="w-3.5 h-3.5" />
                <span>Keluar Hari Ini</span>
              </div>
              <div className="text-base sm:text-lg font-bold text-white mt-1">
                <MoneyText amount={data.todayExpense} />
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Progress Pengeluaran Siklus Aktif (3 Buckets) */}
      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-white">
              Progress Pengeluaran Siklus Ini
            </h2>
            <p className="text-xs text-[#6E6E85]">
              Periode {data.cycle.cycleLabel} (mulai tgl {data.budgetCycleStartDay})
            </p>
          </div>
          <Link
            href="/budget"
            className="inline-flex items-center gap-1 text-xs font-medium text-violet-300 hover:text-violet-200 transition"
          >
            <span>Atur Budget</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {data.buckets.map((bucket) => {
            const widthPct = Math.min(100, Math.max(0, bucket.usage_pct));
            return (
              <div key={bucket.bucket} className="rounded-3xl surface-card p-5 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{bucket.label}</span>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${statusBadgeClass(
                      bucket.tone
                    )}`}
                  >
                    {bucket.status_label}
                  </span>
                </div>

                <div>
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-lg font-bold text-white">
                      <MoneyText amount={bucket.spent_amount} />
                    </span>
                    <span className="text-xs font-semibold tabular-nums text-[#A1A1B5]">
                      {bucket.usage_pct.toFixed(0)}%
                    </span>
                  </div>
                  <p className="text-xs text-[#6E6E85] mt-0.5">
                    dari <MoneyText amount={bucket.budget_limit} />
                  </p>
                </div>

                <div className="h-2 rounded-full bg-[#242433] overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-500 ${progressBarColor(
                      bucket.tone,
                      bucket.bucket
                    )}`}
                    style={{ width: `${widthPct}%` }}
                  />
                </div>

                <div className="text-xs text-[#A1A1B5] flex items-center justify-between">
                  <span>{bucket.remaining_amount >= 0 ? 'Sisa' : 'Lewat batas'}</span>
                  <span
                    className={`font-semibold ${
                      bucket.remaining_amount >= 0 ? 'text-emerald-300' : 'text-rose-300'
                    }`}
                  >
                    <MoneyText amount={Math.abs(bucket.remaining_amount)} />
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Monthly Activity Calendar */}
      <MonthlyActivityCalendar todayDate={data.todayDate} />

      {/* 5 Recent Approved Transactions */}
      <section className="rounded-3xl surface-card p-5 sm:p-6">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-white">Transaksi Terbaru</h2>
            <p className="text-xs text-[#6E6E85]">5 transaksi terakhir yang sudah disetujui</p>
          </div>
          <Link
            href="/transactions"
            className="inline-flex items-center gap-1 rounded-xl border border-[#242433] bg-[#1D1D29] hover:bg-[#262637] px-3 py-1.5 text-xs font-medium text-violet-200 transition"
          >
            <span>Lihat Semua</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {data.recentTransactions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-sm text-[#6E6E85]">
            Belum ada transaksi yang disetujui bulan ini.
          </div>
        ) : (
          <div className="divide-y divide-[#242433]/60">
            {data.recentTransactions.map((tx) => (
              <TransactionRow key={tx.id} tx={tx} showDate />
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
