'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Pencil, RefreshCw, X } from 'lucide-react';
import { CategoryGlyph } from '@/components/Icons';
import { MoneyText } from '@/components/MoneyText';
import { useApp } from '@/context/AppContext';
import { computeDemoMonthlyBudgetProgress } from '@/lib/demo-analytics';
import {
  formatMonthYearID,
  getBudgetStatus,
  getJakartaMonthYear,
} from '@/lib/format';
import type { BucketType, MonthlyBudgetProgress } from '@/types/finance';

const BUCKET_ORDER: Array<{ key: Exclude<BucketType, 'pemasukan'>; title: string; desc: string }> = [
  { key: 'kebutuhan', title: 'Kebutuhan', desc: 'Makan, transportasi, tagihan & belanja wajib' },
  { key: 'keinginan', title: 'Keinginan', desc: 'Kopi, hiburan, langganan & gaya hidup' },
  { key: 'tabungan', title: 'Tabungan', desc: 'Dana darurat & target investasi bulanan' },
];

export default function BudgetPage() {
  const { mode, demoState, dataRevision, updateDemoBudget, showToast } = useApp();

  const [realItems, setRealItems] = useState<MonthlyBudgetProgress[]>([]);
  const [realMonthYear, setRealMonthYear] = useState<string>(getJakartaMonthYear());
  const [loading, setLoading] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftAmount, setDraftAmount] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const currentMonthYear = getJakartaMonthYear();
  const demoItems = useMemo(
    () => computeDemoMonthlyBudgetProgress(demoState, currentMonthYear),
    [demoState, currentMonthYear]
  );

  const fetchRealBudget = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/budget', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal memuat budget.', 'rose');
        return;
      }
      setRealItems(json.items ?? []);
      setRealMonthYear(json.monthYear ?? currentMonthYear);
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setLoading(false);
    }
  }, [currentMonthYear, showToast]);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealBudget();
    }
  }, [mode, dataRevision, fetchRealBudget]);

  const items = mode === 'demo' ? demoItems : realItems;
  const monthYear = mode === 'demo' ? currentMonthYear : realMonthYear;

  const totalBudget = items.reduce((sum, i) => sum + Number(i.budget_limit || 0), 0);
  const totalSpent = items.reduce((sum, i) => sum + Number(i.spent_amount || 0), 0);

  const startEdit = (item: MonthlyBudgetProgress) => {
    setEditingId(item.category_id);
    setDraftAmount(String(Math.round(item.budget_limit)));
  };

  const cancelEdit = () => {
    setEditingId(null);
    setDraftAmount('');
  };

  const saveEdit = async (categoryId: string) => {
    const amount = Number(draftAmount);
    if (!Number.isFinite(amount) || amount < 0) {
      showToast('Nominal budget harus >= 0.', 'rose');
      return;
    }

    if (mode === 'demo') {
      updateDemoBudget(categoryId, monthYear, amount);
      setEditingId(null);
      showToast('Batas budget diperbarui (Demo Mode).', 'emerald');
      return;
    }

    setSavingId(categoryId);
    try {
      const res = await fetch('/api/budget', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          category_id: categoryId,
          month_year: monthYear,
          limit_amount: amount,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menyimpan budget.', 'rose');
        return;
      }
      setEditingId(null);
      showToast('Batas budget berhasil disimpan.', 'emerald');
      void fetchRealBudget();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            Alokasi {formatMonthYearID(monthYear)}
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Budget Bulanan
          </h1>
        </div>
        {mode === 'real' && (
          <button
            type="button"
            onClick={() => void fetchRealBudget()}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] px-3 py-2 text-xs font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Muat Ulang</span>
          </button>
        )}
      </div>

      {/* Overview */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-3xl surface-card p-5">
          <p className="text-xs text-[#A1A1B5]">Total Alokasi Budget</p>
          <div className="text-xl sm:text-2xl font-bold text-white mt-1">
            <MoneyText amount={totalBudget} />
          </div>
        </div>
        <div className="rounded-3xl surface-card p-5">
          <p className="text-xs text-[#A1A1B5]">Total Realisasi</p>
          <div className="text-xl sm:text-2xl font-bold text-rose-300 mt-1">
            <MoneyText amount={totalSpent} />
          </div>
        </div>
        <div className="rounded-3xl surface-card p-5">
          <p className="text-xs text-[#A1A1B5]">Sisa Keseluruhan</p>
          <div
            className={`text-xl sm:text-2xl font-bold mt-1 ${
              totalBudget - totalSpent >= 0 ? 'text-emerald-300' : 'text-rose-400'
            }`}
          >
            <MoneyText amount={totalBudget - totalSpent} />
          </div>
        </div>
      </section>

      {/* Grouped Categories */}
      <div className="space-y-6">
        {BUCKET_ORDER.map((group) => {
          const groupItems = items.filter((i) => i.bucket === group.key);
          const groupLimit = groupItems.reduce((sum, i) => sum + Number(i.budget_limit || 0), 0);
          const groupSpent = groupItems.reduce((sum, i) => sum + Number(i.spent_amount || 0), 0);

          return (
            <section key={group.key} className="rounded-3xl surface-card p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-2 border-b border-[#242433] pb-3.5">
                <div>
                  <h2 className="text-base sm:text-lg font-semibold text-white">{group.title}</h2>
                  <p className="text-xs text-[#6E6E85]">{group.desc}</p>
                </div>
                <div className="text-right text-xs">
                  <span className="font-semibold text-white">
                    <MoneyText amount={groupSpent} />
                  </span>{' '}
                  <span className="text-[#6E6E85]">
                    / <MoneyText amount={groupLimit} />
                  </span>
                </div>
              </div>

              {groupItems.length === 0 ? (
                <p className="text-xs text-[#6E6E85] py-4">Belum ada kategori di grup ini.</p>
              ) : (
                <div className="space-y-4">
                  {groupItems.map((item) => {
                    const pct = Number(item.usage_pct ?? 0);
                    const status = getBudgetStatus(pct);
                    const widthPct = Math.min(100, Math.max(0, pct));
                    const isEditing = editingId === item.category_id;

                    const barClass =
                      status.tone === 'rose'
                        ? 'bg-rose-500'
                        : status.tone === 'amber'
                          ? 'bg-amber-400'
                          : group.key === 'tabungan'
                            ? 'bg-emerald-400'
                            : 'bg-violet-400';

                    const badgeClass =
                      status.tone === 'rose'
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        : status.tone === 'amber'
                          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';

                    return (
                      <div
                        key={item.category_id}
                        className="rounded-2xl bg-[#111118] border border-[#242433] p-4 space-y-3"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-violet-500/15 border border-violet-500/20 flex items-center justify-center text-violet-300 shrink-0">
                              <CategoryGlyph icon={item.icon} className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="text-sm font-semibold text-white truncate">
                                  {item.category_name}
                                </span>
                                <span
                                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${badgeClass}`}
                                >
                                  {status.label}
                                </span>
                              </div>
                              <p className="text-xs text-[#8C8CA3] mt-0.5">
                                {item.remaining_amount >= 0 ? 'Sisa ' : 'Overbudget '}
                                <span
                                  className={`font-semibold ${
                                    item.remaining_amount >= 0
                                      ? 'text-emerald-300'
                                      : 'text-rose-300'
                                  }`}
                                >
                                  <MoneyText amount={Math.abs(item.remaining_amount)} />
                                </span>
                              </p>
                            </div>
                          </div>

                          {isEditing ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="number"
                                min={0}
                                autoFocus
                                value={draftAmount}
                                onChange={(e) => setDraftAmount(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void saveEdit(item.category_id);
                                  if (e.key === 'Escape') cancelEdit();
                                }}
                                className="w-32 rounded-lg bg-[#0B0B10] border border-[#7C3AED] px-2.5 py-1.5 text-xs text-white tabular-nums focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={savingId === item.category_id}
                                onClick={() => void saveEdit(item.category_id)}
                                aria-label="Simpan budget"
                                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 p-1.5 text-white transition cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={cancelEdit}
                                aria-label="Batal"
                                className="rounded-lg bg-[#1D1D29] hover:bg-[#2A2A3B] p-1.5 text-[#A1A1B5] transition cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-2.5">
                              <div className="text-right">
                                <div className="text-sm font-bold text-white">
                                  <MoneyText amount={item.spent_amount} />
                                </div>
                                <div className="text-[11px] text-[#6E6E85]">
                                  dari <MoneyText amount={item.budget_limit} />
                                </div>
                              </div>
                              <button
                                type="button"
                                onClick={() => startEdit(item)}
                                title="Ubah batas budget"
                                aria-label={`Ubah budget ${item.category_name}`}
                                className="rounded-lg border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] p-1.5 text-[#A1A1B5] hover:text-white transition cursor-pointer"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center gap-3">
                          <div className="flex-1 h-2 rounded-full bg-[#242433] overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-500 ${barClass}`}
                              style={{ width: `${widthPct}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-semibold tabular-nums text-[#A1A1B5] w-10 text-right">
                            {pct.toFixed(0)}%
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
