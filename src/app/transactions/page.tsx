'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Filter, Plus, RefreshCw, Search } from 'lucide-react';
import { Modal } from '@/components/Modal';
import { MoneyText } from '@/components/MoneyText';
import { PendingBanner } from '@/components/PendingBanner';
import { TransactionRow } from '@/components/TransactionRow';
import { useApp } from '@/context/AppContext';
import { enrichTransactions } from '@/lib/dashboard-helpers';
import { formatRelativeDateHeader, getJakartaDateString } from '@/lib/format';
import type {
  Category,
  EnrichedTransaction,
  TransactionType,
  Wallet,
} from '@/types/finance';

export default function TransactionsPage() {
  const {
    mode,
    demoState,
    dataRevision,
    bumpRevision,
    addDemoTransaction,
    updateDemoTransaction,
    updateDemoTransactionStatus,
    deleteDemoTransaction,
    showToast,
  } = useApp();

  const [realTx, setRealTx] = useState<EnrichedTransaction[]>([]);
  const [realWallets, setRealWallets] = useState<Wallet[]>([]);
  const [realCategories, setRealCategories] = useState<Category[]>([]);
  const [loading, setLoading] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [walletFilter, setWalletFilter] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [bucketFilter, setBucketFilter] = useState('');

  // Add / Edit Transaction Modal
  const [addOpen, setAddOpen] = useState(false);
  const [editingTx, setEditingTx] = useState<EnrichedTransaction | null>(null);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    title: '',
    amount: '',
    type: 'expense' as TransactionType,
    wallet_id: '',
    destination_wallet_id: '',
    category_id: '',
    transaction_date: getJakartaDateString(),
  });

  const fetchRealTransactions = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/transactions', { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal memuat transaksi.', 'rose');
        return;
      }
      setRealTx(json.transactions ?? []);
      setRealWallets(json.wallets ?? []);
      setRealCategories(json.categories ?? []);
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    if (mode === 'real') {
      void fetchRealTransactions();
    }
  }, [mode, dataRevision, fetchRealTransactions]);

  const allTransactions = useMemo(() => {
    if (mode === 'demo') {
      return enrichTransactions(
        demoState.transactions.filter((t) => t.status !== 'discarded'),
        demoState.wallets,
        demoState.categories
      );
    }
    return realTx;
  }, [mode, demoState, realTx]);

  const wallets = mode === 'demo' ? demoState.wallets : realWallets;
  const categories = mode === 'demo' ? demoState.categories : realCategories;

  const pendingItems = useMemo(
    () => allTransactions.filter((t) => t.status === 'pending'),
    [allTransactions]
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTransactions.filter((tx) => {
      if (tx.status === 'discarded') return false;
      if (walletFilter && tx.wallet_id !== walletFilter && tx.destination_wallet_id !== walletFilter) {
        return false;
      }
      if (typeFilter && tx.type !== typeFilter) return false;
      if (bucketFilter && tx.category_bucket !== bucketFilter) return false;
      if (q) {
        const hay = `${tx.title} ${tx.wallet_name} ${tx.destination_wallet_name ?? ''} ${tx.category_name ?? ''} ${tx.raw_input ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allTransactions, search, walletFilter, typeFilter, bucketFilter]);

  const groupedByDate = useMemo(() => {
    const map = new Map<string, { items: EnrichedTransaction[]; net: number; expense: number; income: number }>();
    for (const tx of filtered) {
      const bucket = map.get(tx.transaction_date) ?? {
        items: [],
        net: 0,
        expense: 0,
        income: 0,
      };
      bucket.items.push(tx);
      if (tx.status === 'approved') {
        if (tx.type === 'income') {
          bucket.income += tx.amount;
          bucket.net += tx.amount;
        } else if (tx.type === 'expense') {
          bucket.expense += tx.amount;
          bucket.net -= tx.amount;
        }
      }
      map.set(tx.transaction_date, bucket);
    }
    return Array.from(map.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }, [filtered]);

  const handleReview = async (id: string, status: 'approved' | 'discarded') => {
    if (mode === 'demo') {
      updateDemoTransactionStatus(id, status);
      showToast(
        status === 'approved' ? 'Transaksi disetujui.' : 'Transaksi dibuang.',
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
        showToast('Gagal memperbarui transaksi.', 'rose');
        return;
      }
      showToast(
        status === 'approved' ? 'Transaksi disetujui.' : 'Transaksi dibuang.',
        status === 'approved' ? 'emerald' : 'info'
      );
      bumpRevision();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    }
  };

  const handleDelete = async (id: string) => {
    if (mode === 'demo') {
      deleteDemoTransaction(id);
      showToast('Transaksi dihapus.', 'info');
      return;
    }
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: 'DELETE' });
      if (!res.ok) {
        showToast('Gagal menghapus transaksi.', 'rose');
        return;
      }
      showToast('Transaksi berhasil dihapus.', 'info');
      bumpRevision();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    }
  };

  const handleOpenAdd = () => {
    setEditingTx(null);
    setForm({
      title: '',
      amount: '',
      type: 'expense',
      wallet_id: wallets[0]?.id ?? '',
      destination_wallet_id: wallets[1]?.id ?? '',
      category_id: '',
      transaction_date: getJakartaDateString(),
    });
    setAddOpen(true);
  };

  const handleOpenEdit = (tx: EnrichedTransaction) => {
    setEditingTx(tx);
    const otherWalletId =
      wallets.find((w) => w.id !== tx.wallet_id)?.id ?? '';
    setForm({
      title: tx.title,
      amount: String(Math.round(Number(tx.amount))),
      type: tx.type,
      wallet_id: tx.wallet_id,
      destination_wallet_id: tx.destination_wallet_id ?? otherWalletId,
      category_id: tx.category_id ?? '',
      transaction_date: tx.transaction_date,
    });
    setAddOpen(true);
  };

  const handleCloseModal = () => {
    setAddOpen(false);
    setEditingTx(null);
  };

  const handleTypeChange = (nextType: TransactionType) => {
    setForm((f) => {
      const validCats =
        nextType === 'income'
          ? categories.filter((c) => c.bucket === 'pemasukan')
          : nextType === 'transfer'
            ? categories.filter((c) => c.bucket === 'tabungan')
            : categories.filter((c) => c.bucket !== 'pemasukan');
      const keepCategory = validCats.some((c) => c.id === f.category_id);
      let nextDest = f.destination_wallet_id;
      if (nextType === 'transfer' && (!nextDest || nextDest === f.wallet_id)) {
        nextDest = wallets.find((w) => w.id !== f.wallet_id)?.id ?? '';
      }
      return {
        ...f,
        type: nextType,
        category_id: keepCategory ? f.category_id : '',
        destination_wallet_id: nextDest,
      };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const amount = Number(form.amount);
    if (!form.title.trim() || !Number.isFinite(amount) || amount <= 0 || !form.wallet_id) {
      showToast('Lengkapi judul, nominal, dan dompet sumber.', 'rose');
      return;
    }
    if (form.type === 'transfer') {
      if (!form.destination_wallet_id) {
        showToast('Pilih dompet tujuan untuk transfer.', 'rose');
        return;
      }
      if (form.destination_wallet_id === form.wallet_id) {
        showToast('Dompet sumber dan tujuan tidak boleh sama.', 'rose');
        return;
      }
    }

    const payload = {
      title: form.title.trim(),
      amount,
      type: form.type,
      wallet_id: form.wallet_id,
      destination_wallet_id: form.type === 'transfer' ? form.destination_wallet_id : null,
      category_id: form.category_id || null,
      transaction_date: form.transaction_date,
    };

    if (editingTx) {
      if (mode === 'demo') {
        updateDemoTransaction(editingTx.id, payload);
        handleCloseModal();
        showToast('Transaksi diperbarui (Demo Mode).', 'emerald');
        return;
      }

      setSaving(true);
      try {
        const res = await fetch(`/api/transactions/${editingTx.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const json = await res.json();
        if (!res.ok) {
          showToast(json.error ?? 'Gagal memperbarui transaksi.', 'rose');
          return;
        }
        handleCloseModal();
        showToast('Transaksi berhasil diperbarui.', 'emerald');
        bumpRevision();
      } catch {
        showToast('Koneksi bermasalah.', 'rose');
      } finally {
        setSaving(false);
      }
      return;
    }

    if (mode === 'demo') {
      addDemoTransaction(payload);
      handleCloseModal();
      showToast('Transaksi ditambahkan (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/transactions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menyimpan transaksi.', 'rose');
        return;
      }
      handleCloseModal();
      showToast('Transaksi berhasil ditambahkan.', 'emerald');
      bumpRevision();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const availableCategories = useMemo(() => {
    if (form.type === 'income') return categories.filter((c) => c.bucket === 'pemasukan');
    if (form.type === 'transfer') return categories.filter((c) => c.bucket === 'tabungan');
    return categories.filter((c) => c.bucket !== 'pemasukan');
  }, [categories, form.type]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-violet-300">
            Riwayat Keuangan
          </p>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-white mt-0.5">
            Transaksi
          </h1>
        </div>
        <div className="flex items-center gap-2">
          {mode === 'real' && (
            <button
              type="button"
              onClick={() => void fetchRealTransactions()}
              aria-label="Muat ulang"
              className="rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] p-2.5 text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenAdd}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] px-3.5 py-2.5 text-xs sm:text-sm font-semibold text-white transition shadow-lg shadow-violet-950/50 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Catat Transaksi</span>
          </button>
        </div>
      </div>

      {/* Pending banner */}
      <PendingBanner
        items={pendingItems}
        onApprove={(id) => void handleReview(id, 'approved')}
        onDiscard={(id) => void handleReview(id, 'discarded')}
      />

      {/* Search & Filters */}
      <section className="rounded-3xl surface-card p-4 space-y-3">
        <div className="relative">
          <Search className="w-4 h-4 text-[#6E6E85] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari judul, dompet, kategori, atau pesan Telegram..."
            className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] pl-10 pr-4 py-2.5 text-sm text-white placeholder-[#6E6E85] focus:outline-none focus:border-[#7C3AED] transition"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
          <div className="relative">
            <Filter className="w-3.5 h-3.5 text-[#6E6E85] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <select
              value={walletFilter}
              onChange={(e) => setWalletFilter(e.target.value)}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] pl-8 pr-3 py-2 text-xs text-[#E2E2F0] focus:outline-none focus:border-[#7C3AED]"
            >
              <option value="">Semua Dompet</option>
              {wallets.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2 text-xs text-[#E2E2F0] focus:outline-none focus:border-[#7C3AED]"
          >
            <option value="">Semua Tipe</option>
            <option value="expense">Pengeluaran</option>
            <option value="income">Pemasukan</option>
            <option value="transfer">Transfer</option>
          </select>

          <select
            value={bucketFilter}
            onChange={(e) => setBucketFilter(e.target.value)}
            className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2 text-xs text-[#E2E2F0] focus:outline-none focus:border-[#7C3AED]"
          >
            <option value="">Semua Bucket</option>
            <option value="kebutuhan">Kebutuhan</option>
            <option value="keinginan">Keinginan</option>
            <option value="tabungan">Tabungan</option>
            <option value="pemasukan">Pemasukan</option>
          </select>
        </div>
      </section>

      {/* Grouped Transactions */}
      {groupedByDate.length === 0 ? (
        <div className="rounded-3xl surface-card py-14 px-6 text-center text-sm text-[#6E6E85]">
          Tidak ada transaksi yang cocok dengan filter saat ini.
        </div>
      ) : (
        <div className="space-y-4">
          {groupedByDate.map(([dateStr, group]) => (
            <section key={dateStr} className="rounded-3xl surface-card overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-[#242433] bg-[#191924]">
                <h2 className="text-xs sm:text-sm font-semibold text-white">
                  {formatRelativeDateHeader(dateStr)}
                </h2>
                <div className="flex items-center gap-3 text-xs">
                  {group.income > 0 && (
                    <span className="text-emerald-400 font-medium">
                      <MoneyText amount={group.income} signed />
                    </span>
                  )}
                  {group.expense > 0 && (
                    <span className="text-rose-400 font-medium">
                      <MoneyText amount={-group.expense} />
                    </span>
                  )}
                </div>
              </div>
              <div className="p-2 divide-y divide-[#242433]/50">
                {group.items.map((tx) => (
                  <TransactionRow
                    key={tx.id}
                    tx={tx}
                    onApprove={(id) => void handleReview(id, 'approved')}
                    onDiscard={(id) => void handleReview(id, 'discarded')}
                    onEdit={handleOpenEdit}
                    onDelete={(id) => void handleDelete(id)}
                  />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Add / Edit Transaction Modal */}
      <Modal
        open={addOpen}
        onClose={handleCloseModal}
        title={editingTx ? 'Edit Transaksi' : 'Catat Transaksi Manual'}
        subtitle={
          editingTx
            ? 'Perbarui detail transaksi. Saldo dompet & laporan akan langsung disesuaikan.'
            : 'Pilih pengeluaran, pemasukan, atau transfer antar dompet.'
        }
      >
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Type Switcher */}
          <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-[#0B0B10] border border-[#242433] p-1">
            {(
              [
                { value: 'expense', label: 'Pengeluaran' },
                { value: 'income', label: 'Pemasukan' },
                { value: 'transfer', label: 'Transfer' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => handleTypeChange(opt.value)}
                className={`rounded-lg py-2 text-xs font-semibold transition cursor-pointer ${
                  form.type === opt.value
                    ? opt.value === 'income'
                      ? 'bg-emerald-600 text-white'
                      : opt.value === 'transfer'
                        ? 'bg-sky-600 text-white'
                        : 'bg-rose-600 text-white'
                    : 'text-[#8C8CA3] hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Judul</label>
            <input
              type="text"
              required
              placeholder={
                form.type === 'transfer'
                  ? 'Misal: Bayar Tagihan CC'
                  : form.type === 'income'
                    ? 'Misal: Bonus Proyek'
                    : 'Misal: Makan Siang'
              }
              value={form.title}
              onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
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
                placeholder="50000"
                value={form.amount}
                onChange={(e) => setForm((f) => ({ ...f, amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tanggal</label>
              <input
                type="date"
                required
                value={form.transaction_date}
                onChange={(e) => setForm((f) => ({ ...f, transaction_date: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div className={`grid gap-3 ${form.type === 'transfer' ? 'grid-cols-2' : 'grid-cols-1'}`}>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                {form.type === 'transfer' ? 'Dompet Sumber' : 'Dompet'}
              </label>
              <select
                required
                value={form.wallet_id}
                onChange={(e) => setForm((f) => ({ ...f, wallet_id: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            {form.type === 'transfer' && (
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Dompet Tujuan
                </label>
                <select
                  required
                  value={form.destination_wallet_id}
                  onChange={(e) =>
                    setForm((f) => ({ ...f, destination_wallet_id: e.target.value }))
                  }
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
                >
                  <option value="">Pilih tujuan...</option>
                  {wallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
              Kategori {form.type === 'transfer' ? '(Opsional — mis. Dana Darurat)' : ''}
            </label>
            <select
              value={form.category_id}
              onChange={(e) => setForm((f) => ({ ...f, category_id: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            >
              <option value="">Tanpa kategori</option>
              {availableCategories.map((c) => (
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
            {saving
              ? 'Menyimpan...'
              : editingTx
                ? 'Simpan Perubahan'
                : 'Simpan Transaksi'}
          </button>
        </form>
      </Modal>
    </div>
  );
}
