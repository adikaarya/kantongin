'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CreditCard,
  Pencil,
  Plus,
  RefreshCw,
  Repeat,
  Trash2,
  Wallet as WalletIcon,
} from 'lucide-react';
import { WalletGlyph } from '@/components/Icons';
import { Modal } from '@/components/Modal';
import { MoneyText } from '@/components/MoneyText';
import { useApp } from '@/context/AppContext';
import { enrichSubscriptions } from '@/lib/dashboard-helpers';
import { computeDemoWalletBalances } from '@/lib/demo-analytics';
import { getCreditUsage } from '@/lib/format';
import type {
  BillingCycle,
  Category,
  EnrichedSubscription,
  WalletBalance,
  WalletType,
} from '@/types/finance';

const WALLET_TYPE_LABELS: Record<WalletType, string> = {
  bank: 'Bank',
  ewallet: 'E-Wallet',
  cash: 'Tunai',
  credit_card: 'Kartu Kredit',
  paylater: 'PayLater',
};

export default function WalletsPage() {
  const {
    mode,
    demoState,
    dataRevision,
    updateDemoWallet,
    addDemoWallet,
    addDemoSubscription,
    toggleDemoSubscription,
    deleteDemoSubscription,
    showToast,
  } = useApp();

  const [realWallets, setRealWallets] = useState<WalletBalance[]>([]);
  const [realSubs, setRealSubs] = useState<EnrichedSubscription[]>([]);
  const [realCategories, setRealCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);

  // Edit wallet modal state
  const [editingWallet, setEditingWallet] = useState<WalletBalance | null>(null);
  const [editForm, setEditForm] = useState({
    name: '',
    purpose: '',
    initial_balance: '0',
    credit_limit: '',
    billing_date: '',
  });

  // Add wallet modal state
  const [addWalletOpen, setAddWalletOpen] = useState(false);
  const [newWallet, setNewWallet] = useState({
    name: '',
    type: 'bank' as WalletType,
    purpose: '',
    initial_balance: '0',
    credit_limit: '',
    billing_date: '',
  });

  // Add subscription modal state
  const [addSubOpen, setAddSubOpen] = useState(false);
  const [newSub, setNewSub] = useState({
    name: '',
    amount: '',
    billing_cycle: 'monthly' as BillingCycle,
    billing_day: '1',
    wallet_id: '',
    category_id: '',
  });

  const [saving, setSaving] = useState(false);

  const demoWallets = useMemo(() => computeDemoWalletBalances(demoState), [demoState]);
  const demoSubs = useMemo(
    () => enrichSubscriptions(demoState.subscriptions, demoState.wallets, demoState.categories),
    [demoState]
  );

  const fetchRealWallets = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/wallets', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal memuat dompet.', 'rose');
        return;
      }
      setRealWallets(json.wallets ?? []);
      setRealSubs(json.subscriptions ?? []);
      setRealCategories(json.categories ?? []);
    } catch {
      showToast('Gagal terhubung ke server.', 'rose');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealWallets();
    }
  }, [mode, dataRevision, fetchRealWallets]);

  const wallets = mode === 'demo' ? demoWallets : realWallets;
  const subscriptions = mode === 'demo' ? demoSubs : realSubs;
  const categories = mode === 'demo' ? demoState.categories : realCategories;

  const liquidWallets = wallets.filter(
    (w) => w.type === 'bank' || w.type === 'ewallet' || w.type === 'cash'
  );
  const creditWallets = wallets.filter(
    (w) => w.type === 'credit_card' || w.type === 'paylater'
  );

  const totalLiquidBalance = liquidWallets.reduce(
    (sum, w) => sum + Number(w.current_balance ?? 0),
    0
  );
  const totalCreditUsed = creditWallets.reduce((sum, w) => sum + getCreditUsage(w).used, 0);
  const monthlySubTotal = subscriptions
    .filter((s) => s.is_active)
    .reduce(
      (sum, s) => sum + (s.billing_cycle === 'yearly' ? s.amount / 12 : s.amount),
      0
    );

  const openEditWallet = (w: WalletBalance) => {
    setEditingWallet(w);
    setEditForm({
      name: w.name,
      purpose: w.purpose ?? '',
      initial_balance: String(w.initial_balance ?? 0),
      credit_limit: w.credit_limit !== null ? String(w.credit_limit) : '',
      billing_date: w.billing_date !== null ? String(w.billing_date) : '',
    });
  };

  const handleSaveEditWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingWallet) return;
    const isCredit = editingWallet.type === 'credit_card' || editingWallet.type === 'paylater';
    const payload = {
      name: editForm.name.trim() || editingWallet.name,
      purpose: editForm.purpose.trim() || null,
      initial_balance: Number(editForm.initial_balance || 0),
      credit_limit: isCredit ? Number(editForm.credit_limit || 0) : null,
      billing_date:
        isCredit && editForm.billing_date ? Number(editForm.billing_date) : null,
    };

    if (mode === 'demo') {
      updateDemoWallet(editingWallet.id, payload);
      setEditingWallet(null);
      showToast('Dompet diperbarui (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/wallets/${editingWallet.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menyimpan dompet.', 'rose');
        return;
      }
      setEditingWallet(null);
      showToast('Dompet berhasil diperbarui.', 'emerald');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const handleAddWallet = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWallet.name.trim()) {
      showToast('Nama dompet wajib diisi.', 'rose');
      return;
    }
    const isCredit = newWallet.type === 'credit_card' || newWallet.type === 'paylater';
    const payload = {
      name: newWallet.name.trim(),
      type: newWallet.type,
      purpose: newWallet.purpose.trim() || null,
      initial_balance: Number(newWallet.initial_balance || 0),
      credit_limit: isCredit ? Number(newWallet.credit_limit || 0) : null,
      billing_date: isCredit && newWallet.billing_date ? Number(newWallet.billing_date) : null,
      icon: null,
    };

    if (mode === 'demo') {
      addDemoWallet(payload);
      setAddWalletOpen(false);
      setNewWallet({
        name: '',
        type: 'bank',
        purpose: '',
        initial_balance: '0',
        credit_limit: '',
        billing_date: '',
      });
      showToast('Dompet baru ditambahkan (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/wallets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menambah dompet.', 'rose');
        return;
      }
      setAddWalletOpen(false);
      setNewWallet({
        name: '',
        type: 'bank',
        purpose: '',
        initial_balance: '0',
        credit_limit: '',
        billing_date: '',
      });
      showToast('Dompet baru berhasil ditambahkan.', 'emerald');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const handleAddSub = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(newSub.amount);
    const billing_day = Math.min(31, Math.max(1, Math.round(Number(newSub.billing_day || 1))));
    const wallet_id = newSub.wallet_id || wallets[0]?.id || '';

    if (!newSub.name.trim() || !Number.isFinite(amount) || amount <= 0 || !wallet_id) {
      showToast('Lengkapi nama, nominal, dan dompet pembayaran.', 'rose');
      return;
    }

    const payload = {
      name: newSub.name.trim(),
      amount,
      billing_cycle: newSub.billing_cycle,
      billing_day,
      wallet_id,
      category_id: newSub.category_id || null,
    };

    if (mode === 'demo') {
      addDemoSubscription(payload);
      setAddSubOpen(false);
      setNewSub({ name: '', amount: '', billing_cycle: 'monthly', billing_day: '1', wallet_id: '', category_id: '' });
      showToast('Langganan ditambahkan (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/subscriptions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menambah langganan.', 'rose');
        return;
      }
      setAddSubOpen(false);
      setNewSub({ name: '', amount: '', billing_cycle: 'monthly', billing_day: '1', wallet_id: '', category_id: '' });
      showToast('Langganan berhasil ditambahkan.', 'emerald');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSub = async (id: string, nextActive: boolean) => {
    if (mode === 'demo') {
      toggleDemoSubscription(id, nextActive);
      return;
    }
    try {
      const res = await fetch(`/api/subscriptions/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: nextActive }),
      });
      if (!res.ok) {
        showToast('Gagal mengubah status langganan.', 'rose');
        return;
      }
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    }
  };

  const handleDeleteSub = async (id: string) => {
    if (mode === 'demo') {
      deleteDemoSubscription(id);
      showToast('Langganan dihapus.', 'info');
      return;
    }
    try {
      const res = await fetch(`/api/subscriptions/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        showToast('Gagal menghapus langganan.', 'rose');
        return;
      }
      showToast('Langganan berhasil dihapus.', 'info');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    }
  };

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            Saldo &amp; Tagihan
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Dompet &amp; Langganan
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'real' && (
            <button
              type="button"
              onClick={() => void fetchRealWallets()}
              className="rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] p-2.5 text-[#A1A1B5] hover:text-white transition cursor-pointer"
              aria-label="Muat ulang"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={() => setAddWalletOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white transition shadow-lg shadow-violet-950/50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Tambah Dompet</span>
          </button>
        </div>
      </div>

      {/* Summary Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-3xl surface-card p-5">
          <div className="flex items-center gap-2 text-xs text-[#A1A1B5]">
            <WalletIcon className="w-4 h-4 text-emerald-400" />
            <span>Total Dana Cair</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-white mt-1.5">
            <MoneyText amount={totalLiquidBalance} />
          </div>
        </div>
        <div className="rounded-3xl surface-card p-5">
          <div className="flex items-center gap-2 text-xs text-[#A1A1B5]">
            <CreditCard className="w-4 h-4 text-rose-400" />
            <span>Total Pemakaian Kredit</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-rose-300 mt-1.5">
            <MoneyText amount={totalCreditUsed} />
          </div>
        </div>
        <div className="rounded-3xl surface-card p-5">
          <div className="flex items-center gap-2 text-xs text-[#A1A1B5]">
            <Repeat className="w-4 h-4 text-violet-400" />
            <span>Beban Langganan / Bulan</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-violet-200 mt-1.5">
            <MoneyText amount={monthlySubTotal} />
          </div>
        </div>
      </section>

      {/* Bank & E-Wallet */}
      <section className="space-y-3.5">
        <h2 className="text-base sm:text-lg font-semibold text-white">Bank &amp; E-Wallet</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {liquidWallets.map((w) => (
            <div
              key={w.id}
              className="rounded-3xl surface-card p-5 flex flex-col justify-between gap-4 hover:border-[#323247] transition"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-2xl bg-violet-500/15 border border-violet-500/25 flex items-center justify-center text-violet-300 shrink-0">
                    <WalletGlyph icon={w.icon} type={w.type} className="w-5 h-5" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-white truncate">{w.name}</div>
                    <div className="text-[11px] text-[#8C8CA3]">{WALLET_TYPE_LABELS[w.type]}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => openEditWallet(w)}
                  aria-label={`Edit ${w.name}`}
                  className="rounded-lg p-1.5 text-[#8C8CA3] hover:bg-[#1D1D29] hover:text-white transition cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                </button>
              </div>

              <div>
                <p className="text-xs text-[#6E6E85] truncate">{w.purpose ?? 'Operasional harian'}</p>
                <div className="text-xl font-bold text-white mt-1">
                  <MoneyText amount={Number(w.current_balance ?? 0)} />
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Kartu Kredit & PayLater */}
      <section className="space-y-3.5">
        <h2 className="text-base sm:text-lg font-semibold text-white">Kartu Kredit &amp; PayLater</h2>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {creditWallets.map((w) => {
            const { limit, remaining, used, usagePct } = getCreditUsage(w);
            const barTone =
              usagePct >= 80 ? 'bg-rose-500' : usagePct >= 50 ? 'bg-amber-400' : 'bg-violet-400';

            return (
              <div
                key={w.id}
                className="rounded-3xl surface-card p-5 space-y-4 hover:border-[#323247] transition"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-rose-500/15 border border-rose-500/25 flex items-center justify-center text-rose-300 shrink-0">
                      <WalletGlyph icon={w.icon} type={w.type} className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-white truncate">{w.name}</div>
                      <div className="text-[11px] text-[#8C8CA3] flex items-center gap-1.5">
                        <span>{WALLET_TYPE_LABELS[w.type]}</span>
                        {w.billing_date && (
                          <>
                            <span>•</span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              Tagihan tgl {w.billing_date}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditWallet(w)}
                    aria-label={`Edit ${w.name}`}
                    className="rounded-lg p-1.5 text-[#8C8CA3] hover:bg-[#1D1D29] hover:text-white transition cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-3 text-xs">
                  <div>
                    <p className="text-[#6E6E85]">Terpakai</p>
                    <p className="text-base font-bold text-rose-300 mt-0.5">
                      <MoneyText amount={used} />
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-[#6E6E85]">Sisa Limit</p>
                    <p className="text-base font-bold text-emerald-300 mt-0.5">
                      <MoneyText amount={remaining} />
                    </p>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="h-2 rounded-full bg-[#242433] overflow-hidden">
                    <div
                      className={`h-full rounded-full transition-all duration-500 ${barTone}`}
                      style={{ width: `${usagePct}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[11px] text-[#6E6E85]">
                    <span>Pemakaian {usagePct.toFixed(0)}%</span>
                    <span>
                      Limit <MoneyText amount={limit} />
                    </span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Langganan Aktif */}
      <section className="rounded-3xl surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-white">Langganan Aktif</h2>
            <p className="text-xs text-[#8C8CA3]">
              Estimasi total bulanan:{' '}
              <span className="text-violet-300 font-semibold">
                <MoneyText amount={monthlySubTotal} />
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewSub((prev) => ({
                ...prev,
                wallet_id: prev.wallet_id || wallets[0]?.id || '',
              }));
              setAddSubOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-2 text-xs font-semibold text-violet-200 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Langganan</span>
          </button>
        </div>

        {subscriptions.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-sm text-[#6E6E85]">
            Belum ada langganan rutin tercatat.
          </div>
        ) : (
          <div className="divide-y divide-[#242433]/60">
            {subscriptions.map((sub) => (
              <div
                key={sub.id}
                className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 py-3.5 ${
                  sub.is_active ? '' : 'opacity-55'
                }`}
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-white">{sub.name}</span>
                    <span className="rounded-full bg-[#1D1D29] border border-[#2B2B3D] px-2 py-0.5 text-[10px] font-medium text-[#A1A1B5]">
                      {sub.billing_cycle === 'yearly' ? 'Tahunan' : 'Bulanan'} • tgl {sub.billing_day}
                    </span>
                  </div>
                  <p className="text-xs text-[#8C8CA3] mt-0.5">
                    Dibayar via {sub.wallet_name}
                    {sub.category_name ? ` • ${sub.category_name}` : ''}
                  </p>
                </div>

                <div className="flex items-center justify-between sm:justify-end gap-3 shrink-0">
                  <span className="text-sm font-bold text-white">
                    <MoneyText amount={sub.amount} />
                    <span className="text-[11px] font-normal text-[#6E6E85]">
                      {sub.billing_cycle === 'yearly' ? '/thn' : '/bln'}
                    </span>
                  </span>

                  <button
                    type="button"
                    onClick={() => void handleToggleSub(sub.id, !sub.is_active)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition cursor-pointer ${
                      sub.is_active
                        ? 'bg-emerald-500/15 border border-emerald-500/30 text-emerald-300'
                        : 'bg-[#1D1D29] border border-[#2B2B3D] text-[#8C8CA3]'
                    }`}
                  >
                    {sub.is_active ? 'Aktif' : 'Nonaktif'}
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteSub(sub.id)}
                    aria-label={`Hapus ${sub.name}`}
                    className="rounded-lg p-1.5 text-[#6E6E85] hover:bg-rose-500/15 hover:text-rose-300 transition cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Edit Wallet Modal */}
      <Modal
        open={Boolean(editingWallet)}
        onClose={() => setEditingWallet(null)}
        title={`Edit Dompet — ${editingWallet?.name ?? ''}`}
        subtitle="Perbarui saldo awal, limit kredit, atau tanggal tagihan."
      >
        <form onSubmit={handleSaveEditWallet} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nama Dompet</label>
            <input
              type="text"
              required
              value={editForm.name}
              onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tujuan / Catatan</label>
            <input
              type="text"
              value={editForm.purpose}
              onChange={(e) => setEditForm((f) => ({ ...f, purpose: e.target.value }))}
              placeholder="Misal: Tabungan darurat"
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
              Saldo Awal (Rp)
            </label>
            <input
              type="number"
              value={editForm.initial_balance}
              onChange={(e) => setEditForm((f) => ({ ...f, initial_balance: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
            />
          </div>
          {(editingWallet?.type === 'credit_card' || editingWallet?.type === 'paylater') && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Limit Kredit (Rp)
                </label>
                <input
                  type="number"
                  min={0}
                  value={editForm.credit_limit}
                  onChange={(e) => setEditForm((f) => ({ ...f, credit_limit: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Tanggal Tagihan (1–31)
                </label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={editForm.billing_date}
                  onChange={(e) => setEditForm((f) => ({ ...f, billing_date: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
            </div>
          )}
          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
          >
            {saving ? 'Menyimpan...' : 'Simpan Perubahan'}
          </button>
        </form>
      </Modal>

      {/* Add Wallet Modal */}
      <Modal
        open={addWalletOpen}
        onClose={() => setAddWalletOpen(false)}
        title="Tambah Dompet Baru"
        subtitle="Tambahkan rekening bank, e-wallet, uang tunai, kartu kredit, atau paylater."
      >
        <form onSubmit={handleAddWallet} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nama</label>
              <input
                type="text"
                required
                placeholder="Misal: Mandiri"
                value={newWallet.name}
                onChange={(e) => setNewWallet((f) => ({ ...f, name: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tipe</label>
              <select
                value={newWallet.type}
                onChange={(e) => setNewWallet((f) => ({ ...f, type: e.target.value as WalletType }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                <option value="bank">Bank</option>
                <option value="ewallet">E-Wallet</option>
                <option value="cash">Tunai</option>
                <option value="credit_card">Kartu Kredit</option>
                <option value="paylater">PayLater</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tujuan</label>
            <input
              type="text"
              placeholder="Misal: Operasional bulanan"
              value={newWallet.purpose}
              onChange={(e) => setNewWallet((f) => ({ ...f, purpose: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Saldo Awal (Rp)</label>
            <input
              type="number"
              value={newWallet.initial_balance}
              onChange={(e) => setNewWallet((f) => ({ ...f, initial_balance: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          {(newWallet.type === 'credit_card' || newWallet.type === 'paylater') && (
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Limit Kredit</label>
                <input
                  type="number"
                  min={0}
                  value={newWallet.credit_limit}
                  onChange={(e) => setNewWallet((f) => ({ ...f, credit_limit: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tgl Tagihan</label>
                <input
                  type="number"
                  min={1}
                  max={31}
                  value={newWallet.billing_date}
                  onChange={(e) => setNewWallet((f) => ({ ...f, billing_date: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
          >
            {saving ? 'Menambahkan...' : 'Tambahkan Dompet'}
          </button>
        </form>
      </Modal>

      {/* Add Subscription Modal */}
      <Modal
        open={addSubOpen}
        onClose={() => setAddSubOpen(false)}
        title="Tambah Langganan Rutin"
        subtitle="Pantau biaya Netflix, Spotify, internet, atau cloud bulanan/tahunan."
      >
        <form onSubmit={handleAddSub} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nama Layanan</label>
            <input
              type="text"
              required
              placeholder="Misal: YouTube Premium"
              value={newSub.name}
              onChange={(e) => setNewSub((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nominal (Rp)</label>
              <input
                type="number"
                required
                min={1}
                placeholder="59000"
                value={newSub.amount}
                onChange={(e) => setNewSub((f) => ({ ...f, amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Siklus</label>
              <select
                value={newSub.billing_cycle}
                onChange={(e) =>
                  setNewSub((f) => ({ ...f, billing_cycle: e.target.value as BillingCycle }))
                }
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                <option value="monthly">Bulanan</option>
                <option value="yearly">Tahunan</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tanggal Tagih (1–31)</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={newSub.billing_day}
                onChange={(e) => setNewSub((f) => ({ ...f, billing_day: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Dompet Pembayaran</label>
              <select
                value={newSub.wallet_id}
                onChange={(e) => setNewSub((f) => ({ ...f, wallet_id: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Kategori (Opsional)</label>
            <select
              value={newSub.category_id}
              onChange={(e) => setNewSub((f) => ({ ...f, category_id: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            >
              <option value="">Tanpa kategori</option>
              {categories
                .filter((c) => c.bucket !== 'pemasukan')
                .map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
          >
            {saving ? 'Menyimpan...' : 'Simpan Langganan'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
