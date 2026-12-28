'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, Pencil, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { CycleSwitcher } from '@/components/CycleSwitcher';
import { CATEGORY_ICON_OPTIONS, CategoryGlyph } from '@/components/Icons';
import { Modal } from '@/components/Modal';
import { MoneyText } from '@/components/MoneyText';
import { useApp } from '@/context/AppContext';
import { computeDemoMonthlyBudgetProgress } from '@/lib/demo-analytics';
import {
  getActiveBudgetCycle,
  getBucketLabel,
  getBudgetStatus,
  getJakartaMonthYear,
} from '@/lib/format';
import type {
  BudgetCycleInfo,
  BudgetCycleStartDay,
  BucketType,
  MonthlyBudgetProgress,
} from '@/types/finance';

const BUCKET_ORDER: Array<{ key: Exclude<BucketType, 'pemasukan'>; title: string; desc: string }> = [
  { key: 'kebutuhan', title: 'Kebutuhan', desc: 'Makan, transportasi, tagihan & belanja wajib' },
  { key: 'keinginan', title: 'Keinginan', desc: 'Kopi, hiburan, langganan & gaya hidup' },
  { key: 'tabungan', title: 'Tabungan', desc: 'Dana darurat & target investasi bulanan' },
];

export default function BudgetPage() {
  const {
    mode,
    demoState,
    dataRevision,
    setDemoBudgetCycleStartDay,
    updateDemoBudget,
    addDemoCategory,
    deleteDemoCategory,
    bumpRevision,
    showToast,
  } = useApp();

  const [realItems, setRealItems] = useState<MonthlyBudgetProgress[]>([]);
  const [realMonthYear, setRealMonthYear] = useState<string>(getJakartaMonthYear());
  const [realCycle, setRealCycle] = useState<BudgetCycleInfo>(() => getActiveBudgetCycle(25));
  const [loading, setLoading] = useState(false);
  const [switchingCycle, setSwitchingCycle] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftAmount, setDraftAmount] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  // Add category modal state
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newCategory, setNewCategory] = useState<{
    name: string;
    bucket: Exclude<BucketType, 'pemasukan'>;
    icon: string;
    default_budget: string;
  }>({
    name: '',
    bucket: 'keinginan',
    icon: 'sparkles',
    default_budget: '',
  });

  // Delete category confirmation modal state
  const [deleteTarget, setDeleteTarget] = useState<MonthlyBudgetProgress | null>(null);
  const [deleting, setDeleting] = useState(false);

  const demoCycle = useMemo(
    () => getActiveBudgetCycle(demoState.budgetCycleStartDay ?? 25),
    [demoState.budgetCycleStartDay]
  );
  const demoItems = useMemo(
    () => computeDemoMonthlyBudgetProgress(demoState, demoCycle),
    [demoState, demoCycle]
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
      if (json.cycle) {
        setRealCycle(json.cycle as BudgetCycleInfo);
        setRealMonthYear((json.cycle as BudgetCycleInfo).monthYearKey);
      } else if (json.monthYear) {
        setRealMonthYear(json.monthYear);
      }
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealBudget();
    }
  }, [mode, dataRevision, fetchRealBudget]);

  const items = mode === 'demo' ? demoItems : realItems;
  const activeCycle = mode === 'demo' ? demoCycle : realCycle;
  const monthYear = mode === 'demo' ? demoCycle.monthYearKey : realMonthYear;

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

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newCategory.name.trim();
    const defaultBudget = Number(newCategory.default_budget || 0);

    if (!name) {
      showToast('Nama kategori wajib diisi.', 'rose');
      return;
    }
    if (!Number.isFinite(defaultBudget) || defaultBudget < 0) {
      showToast('Budget default harus >= 0.', 'rose');
      return;
    }

    if (mode === 'demo') {
      addDemoCategory({
        name,
        bucket: newCategory.bucket,
        icon: newCategory.icon,
        default_budget: defaultBudget,
      });
      setAddModalOpen(false);
      setNewCategory({ name: '', bucket: 'keinginan', icon: 'sparkles', default_budget: '' });
      showToast(`Kategori "${name}" ditambahkan (Demo Mode).`, 'emerald');
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          bucket: newCategory.bucket,
          icon: newCategory.icon,
          default_budget: defaultBudget,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menambah kategori.', 'rose');
        return;
      }
      setAddModalOpen(false);
      setNewCategory({ name: '', bucket: 'keinginan', icon: 'sparkles', default_budget: '' });
      showToast(`Kategori "${name}" berhasil ditambahkan.`, 'emerald');
      void fetchRealBudget();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;

    if (mode === 'demo') {
      deleteDemoCategory(deleteTarget.category_id);
      if (editingId === deleteTarget.category_id) cancelEdit();
      showToast(`Kategori "${deleteTarget.category_name}" dihapus (Demo Mode).`, 'info');
      setDeleteTarget(null);
      return;
    }

    setDeleting(true);
    try {
      const res = await fetch(`/api/categories/${deleteTarget.category_id}`, {
        method: 'DELETE',
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menghapus kategori.', 'rose');
        return;
      }
      if (editingId === deleteTarget.category_id) cancelEdit();
      showToast(`Kategori "${deleteTarget.category_name}" berhasil dihapus.`, 'info');
      setDeleteTarget(null);
      void fetchRealBudget();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            Siklus {activeCycle.cycleLabel} • {activeCycle.remainingDays} hari tersisa
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Budget Bulanan
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <CycleSwitcher
            value={activeCycle.startDay}
            onChange={(next) => void handleCycleChange(next)}
            disabled={switchingCycle || loading}
          />
          {mode === 'real' && (
            <button
              type="button"
              onClick={() => void fetchRealBudget()}
              aria-label="Muat ulang"
              className="inline-flex items-center gap-1.5 rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] px-3 py-2 text-xs font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Muat Ulang</span>
            </button>
          )}
          <button
            id="add-category-btn"
            type="button"
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white transition shadow-lg shadow-violet-950/50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Kategori</span>
          </button>
        </div>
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
                            <div className="flex items-center gap-2">
                              <div className="text-right mr-0.5">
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
                              <button
                                type="button"
                                onClick={() => setDeleteTarget(item)}
                                title="Hapus kategori"
                                aria-label={`Hapus kategori ${item.category_name}`}
                                className="rounded-lg border border-[#242433] bg-[#15151E] hover:bg-rose-500/15 hover:border-rose-500/35 p-1.5 text-[#8C8CA3] hover:text-rose-300 transition cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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

      {/* Add Category Modal */}
      <Modal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        title="Tambah Kategori Baru"
        subtitle="Tambahkan kategori baru untuk mengatur alokasi budget bulanan."
      >
        <form onSubmit={handleCreateCategory} className="space-y-4">
          <div>
            <label
              htmlFor="new-category-name"
              className="block text-xs font-medium text-[#A1A1B5] mb-1.5"
            >
              Nama Kategori
            </label>
            <input
              id="new-category-name"
              type="text"
              required
              placeholder="Misal: Skincare"
              value={newCategory.name}
              onChange={(e) => setNewCategory((c) => ({ ...c, name: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white placeholder-[#6E6E85] focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="new-category-bucket"
                className="block text-xs font-medium text-[#A1A1B5] mb-1.5"
              >
                Bucket
              </label>
              <select
                id="new-category-bucket"
                value={newCategory.bucket}
                onChange={(e) =>
                  setNewCategory((c) => ({
                    ...c,
                    bucket: e.target.value as Exclude<BucketType, 'pemasukan'>,
                  }))
                }
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                <option value="kebutuhan">Kebutuhan</option>
                <option value="keinginan">Keinginan</option>
                <option value="tabungan">Tabungan</option>
              </select>
            </div>
            <div>
              <label
                htmlFor="new-category-budget"
                className="block text-xs font-medium text-[#A1A1B5] mb-1.5"
              >
                Budget Default Bulanan (Rp)
              </label>
              <input
                id="new-category-budget"
                type="number"
                min={0}
                placeholder="300000"
                value={newCategory.default_budget}
                onChange={(e) =>
                  setNewCategory((c) => ({ ...c, default_budget: e.target.value }))
                }
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums placeholder-[#6E6E85] focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div>
            <span className="block text-xs font-medium text-[#A1A1B5] mb-2">Pilih Ikon</span>
            <div className="grid grid-cols-6 gap-2 max-h-48 overflow-y-auto pr-1">
              {CATEGORY_ICON_OPTIONS.map((opt) => {
                const selected = newCategory.icon === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => setNewCategory((c) => ({ ...c, icon: opt.value }))}
                    title={opt.label}
                    aria-label={`Pilih ikon ${opt.label}`}
                    className={`flex flex-col items-center justify-center gap-1 rounded-xl border p-2 transition cursor-pointer ${
                      selected
                        ? 'border-[#7C3AED] bg-violet-500/20 text-violet-200'
                        : 'border-[#242433] bg-[#0B0B10] text-[#8C8CA3] hover:border-[#323247] hover:text-white'
                    }`}
                  >
                    <CategoryGlyph icon={opt.value} className="w-4 h-4" />
                    <span className="text-[9px] truncate max-w-full">{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => setAddModalOpen(false)}
              className="flex-1 rounded-xl border border-[#242433] bg-[#1D1D29] hover:bg-[#262637] py-2.5 text-sm font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={creating}
              className="flex-1 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
            >
              {creating ? 'Menyimpan...' : 'Simpan Kategori'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Delete Category Confirmation Modal */}
      <Modal
        open={Boolean(deleteTarget)}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        title="Hapus Kategori?"
        subtitle="Tindakan ini akan menghapus kategori dari daftar budget Anda."
      >
        {deleteTarget && (
          <div className="space-y-5">
            <div className="rounded-2xl border border-rose-500/25 bg-rose-500/10 p-4 flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-rose-500/20 border border-rose-500/30 flex items-center justify-center text-rose-300 shrink-0">
                <CategoryGlyph icon={deleteTarget.icon} className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white truncate">
                  {deleteTarget.category_name}
                </p>
                <p className="text-xs text-rose-200/80">
                  Bucket: {getBucketLabel(deleteTarget.bucket)} • Budget:{' '}
                  <MoneyText amount={deleteTarget.budget_limit} />
                </p>
              </div>
            </div>

            <p className="text-xs text-[#A1A1B5] leading-relaxed">
              Apakah Anda yakin ingin menghapus kategori{' '}
              <span className="font-semibold text-white">{deleteTarget.category_name}</span>?
              Jika kategori ini masih dipakai oleh transaksi atau budget lain di Supabase, penghapusan akan dibatalkan otomatis demi keamanan data.
            </p>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="flex-1 rounded-xl border border-[#242433] bg-[#1D1D29] hover:bg-[#262637] disabled:opacity-50 py-2.5 text-sm font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="flex-1 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-50 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
              >
                {deleting ? 'Menghapus...' : 'Ya, Hapus'}
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
