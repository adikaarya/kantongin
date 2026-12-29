'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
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
import { enrichInstallments, enrichSubscriptions } from '@/lib/dashboard-helpers';
import { computeDemoWalletBalances } from '@/lib/demo-analytics';
import {
  formatDateID,
  getCreditUsage,
  getDaysUntilNextDue,
  isLiquidWalletType,
} from '@/lib/format';
import type {
  BillingCycle,
  Category,
  EnrichedInstallment,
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
    addDemoInstallment,
    updateDemoInstallment,
    payDemoInstallmentMonth,
    deleteDemoInstallment,
    showToast,
  } = useApp();

  const [realWallets, setRealWallets] = useState<WalletBalance[]>([]);
  const [realSubs, setRealSubs] = useState<EnrichedSubscription[]>([]);
  const [realInstallments, setRealInstallments] = useState<EnrichedInstallment[]>([]);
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
    due_date: '',
    next_due_date: '',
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
    due_date: '',
    next_due_date: '',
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

  // Add installment modal state
  const [addInstOpen, setAddInstOpen] = useState(false);
  const [newInst, setNewInst] = useState({
    name: '',
    wallet_id: '',
    total_amount: '',
    monthly_amount: '',
    total_months: '6',
    paid_months: '0',
    due_day: '20',
    next_due_date: '',
    notes: '',
  });

  // Edit installment modal state
  const [editingInst, setEditingInst] = useState<EnrichedInstallment | null>(null);
  const [editInstForm, setEditInstForm] = useState({
    name: '',
    wallet_id: '',
    total_amount: '',
    monthly_amount: '',
    total_months: '6',
    paid_months: '0',
    due_day: '20',
    next_due_date: '',
    notes: '',
  });

  // Pay installment month modal state
  const [payTarget, setPayTarget] = useState<EnrichedInstallment | null>(null);
  const [logTransfer, setLogTransfer] = useState(true);
  const [paySourceWalletId, setPaySourceWalletId] = useState('');

  const [saving, setSaving] = useState(false);

  const demoWallets = useMemo(() => computeDemoWalletBalances(demoState), [demoState]);
  const demoSubs = useMemo(
    () => enrichSubscriptions(demoState.subscriptions, demoState.wallets, demoState.categories),
    [demoState]
  );
  const demoInstallments = useMemo(
    () => enrichInstallments(demoState.installments, demoState.wallets),
    [demoState]
  );

  const fetchRealWallets = useCallback(async () => {
    setLoading(true);
    try {
      const [walletsRes, instRes] = await Promise.all([
        fetch('/api/wallets', { cache: 'no-store' }),
        fetch('/api/installments', { cache: 'no-store' }),
      ]);
      const walletsJson = await walletsRes.json();
      if (!walletsRes.ok) {
        showToast(walletsJson.error ?? 'Gagal memuat dompet.', 'rose');
        return;
      }
      setRealWallets(walletsJson.wallets ?? []);
      setRealSubs(walletsJson.subscriptions ?? []);
      setRealCategories(walletsJson.categories ?? []);

      if (instRes.ok) {
        const instJson = await instRes.json();
        setRealInstallments(instJson.installments ?? []);
      }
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
  const installments = mode === 'demo' ? demoInstallments : realInstallments;
  const categories = mode === 'demo' ? demoState.categories : realCategories;

  const liquidWallets = wallets.filter((w) => isLiquidWalletType(w.type));
  const creditWallets = wallets.filter(
    (w) => w.type === 'credit_card' || w.type === 'paylater'
  );
  const activeInstallments = installments.filter((i) => i.status === 'active');
  const paidOffInstallments = installments.filter((i) => i.status === 'paid_off');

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
  const monthlyInstTotal = activeInstallments.reduce(
    (sum, i) => sum + Number(i.monthly_amount ?? 0),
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
      due_date: w.due_date !== null && w.due_date !== undefined ? String(w.due_date) : '',
      next_due_date: w.next_due_date ?? '',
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
      credit_limit: isCredit ? Number(editForm.credit_limit || 0) : 0,
      billing_date:
        isCredit && editForm.billing_date ? Number(editForm.billing_date) : null,
      due_date: isCredit && editForm.due_date ? Number(editForm.due_date) : null,
      next_due_date: isCredit && editForm.next_due_date ? editForm.next_due_date : null,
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
      credit_limit: isCredit ? Number(newWallet.credit_limit || 0) : 0,
      billing_date: isCredit && newWallet.billing_date ? Number(newWallet.billing_date) : null,
      due_date: isCredit && newWallet.due_date ? Number(newWallet.due_date) : null,
      next_due_date: isCredit && newWallet.next_due_date ? newWallet.next_due_date : null,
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
        due_date: '',
        next_due_date: '',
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
        due_date: '',
        next_due_date: '',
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

  const handleAddInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = newInst.name.trim();
    const wallet_id = newInst.wallet_id || creditWallets[0]?.id || wallets[0]?.id || '';
    const total_months = Math.round(Number(newInst.total_months));
    const paid_months = Math.round(Number(newInst.paid_months || 0));
    const due_day = Math.min(31, Math.max(1, Math.round(Number(newInst.due_day || 1))));
    let total_amount = Number(newInst.total_amount || 0);
    let monthly_amount = Number(newInst.monthly_amount || 0);

    if (!name || !wallet_id || !Number.isFinite(total_months) || total_months < 1) {
      showToast('Lengkapi nama, dompet, dan tenor cicilan.', 'rose');
      return;
    }

    if (total_amount <= 0 && monthly_amount > 0) {
      total_amount = Math.round(monthly_amount * total_months);
    } else if (monthly_amount <= 0 && total_amount > 0) {
      monthly_amount = Math.round(total_amount / total_months);
    }

    if (total_amount <= 0 || monthly_amount <= 0) {
      showToast('Isi nominal total atau cicilan per bulan (> 0).', 'rose');
      return;
    }

    const payload = {
      name,
      wallet_id,
      total_amount: Math.round(total_amount),
      monthly_amount: Math.round(monthly_amount),
      total_months,
      paid_months: Math.min(total_months, Math.max(0, paid_months)),
      due_day,
      next_due_date: newInst.next_due_date || null,
      notes: newInst.notes.trim() || null,
    };

    if (mode === 'demo') {
      addDemoInstallment(payload);
      setAddInstOpen(false);
      setNewInst({
        name: '',
        wallet_id: '',
        total_amount: '',
        monthly_amount: '',
        total_months: '6',
        paid_months: '0',
        due_day: '20',
        next_due_date: '',
        notes: '',
      });
      showToast('Cicilan ditambahkan (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch('/api/installments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal menambah cicilan.', 'rose');
        return;
      }
      setAddInstOpen(false);
      setNewInst({
        name: '',
        wallet_id: '',
        total_amount: '',
        monthly_amount: '',
        total_months: '6',
        paid_months: '0',
        due_day: '20',
        next_due_date: '',
        notes: '',
      });
      showToast('Cicilan berhasil ditambahkan.', 'emerald');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const openEditInstallment = (inst: EnrichedInstallment) => {
    setEditingInst(inst);
    setEditInstForm({
      name: inst.name,
      wallet_id: inst.wallet_id,
      total_amount: String(Math.round(Number(inst.total_amount))),
      monthly_amount: String(Math.round(Number(inst.monthly_amount))),
      total_months: String(inst.total_months),
      paid_months: String(inst.paid_months),
      due_day: String(inst.due_day),
      next_due_date: inst.next_due_date ?? '',
      notes: inst.notes ?? '',
    });
  };

  const handleSaveEditInstallment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInst) return;

    const name = editInstForm.name.trim();
    const total_months = Math.round(Number(editInstForm.total_months));
    const paid_months = Math.round(Number(editInstForm.paid_months || 0));
    const due_day = Math.min(31, Math.max(1, Math.round(Number(editInstForm.due_day || 1))));
    const total_amount = Math.round(Number(editInstForm.total_amount || 0));
    const monthly_amount = Math.round(Number(editInstForm.monthly_amount || 0));

    if (!name || !Number.isFinite(total_months) || total_months < 1 || total_amount <= 0 || monthly_amount <= 0) {
      showToast('Lengkapi data cicilan dengan nominal valid (> 0).', 'rose');
      return;
    }

    const payload = {
      name,
      wallet_id: editInstForm.wallet_id || editingInst.wallet_id,
      total_amount,
      monthly_amount,
      total_months,
      paid_months: Math.min(total_months, Math.max(0, paid_months)),
      due_day,
      next_due_date: editInstForm.next_due_date || null,
      notes: editInstForm.notes.trim() || null,
    };

    if (mode === 'demo') {
      updateDemoInstallment(editingInst.id, payload);
      setEditingInst(null);
      showToast('Cicilan diperbarui (Demo Mode).', 'emerald');
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/installments/${editingInst.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal memperbarui cicilan.', 'rose');
        return;
      }
      setEditingInst(null);
      showToast('Cicilan berhasil diperbarui.', 'emerald');
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const openPayModal = (inst: EnrichedInstallment) => {
    const defaultSource =
      liquidWallets.find((w) => w.name.toLowerCase() === 'bca')?.id ??
      liquidWallets[0]?.id ??
      '';
    setPayTarget(inst);
    setLogTransfer(true);
    setPaySourceWalletId(defaultSource);
  };

  const handleConfirmPayMonth = async () => {
    if (!payTarget) return;

    if (mode === 'demo') {
      const result = payDemoInstallmentMonth(payTarget.id, {
        logTransfer,
        sourceWalletId: paySourceWalletId || undefined,
      });
      setPayTarget(null);
      if (result.ok) {
        const msg = result.paidOff
          ? `Selamat! Cicilan "${payTarget.name}" lunas!`
          : `Cicilan "${payTarget.name}" bulan ini dicatat lunas${result.loggedTransfer ? ' + transfer tercatat' : ''}.`;
        showToast(msg, 'emerald');
      }
      return;
    }

    setSaving(true);
    try {
      const res = await fetch(`/api/installments/${payTarget.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'pay_month',
          log_transfer: logTransfer,
          source_wallet_id: paySourceWalletId || undefined,
        }),
      });
      const json = await res.json();
      if (!res.ok) {
        showToast(json.error ?? 'Gagal mencatat pembayaran cicilan.', 'rose');
        return;
      }
      const isPaidOff = json.installment?.status === 'paid_off';
      setPayTarget(null);
      showToast(
        isPaidOff
          ? `Selamat! Cicilan "${payTarget.name}" sudah lunas!`
          : `Cicilan bulan ini tercatat${json.logged_transfer ? ' + transfer dibuat' : ''}.`,
        'emerald'
      );
      void fetchRealWallets();
    } catch {
      showToast('Koneksi bermasalah.', 'rose');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteInstallment = async (inst: EnrichedInstallment) => {
    if (mode === 'demo') {
      deleteDemoInstallment(inst.id);
      showToast(`Cicilan "${inst.name}" dihapus.`, 'info');
      return;
    }
    try {
      const res = await fetch(`/api/installments/${inst.id}`, { method: 'DELETE' });
      if (!res.ok) {
        showToast('Gagal menghapus cicilan.', 'rose');
        return;
      }
      showToast(`Cicilan "${inst.name}" berhasil dihapus.`, 'info');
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
            Saldo, Tagihan &amp; Cicilan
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
            <span>Beban Langganan &amp; Cicilan</span>
          </div>
          <div className="text-xl sm:text-2xl font-bold text-violet-200 mt-1.5">
            <MoneyText amount={monthlySubTotal + monthlyInstTotal} />
          </div>
        </div>
      </section>

      {/* Bank & E-Wallet */}
      <section className="space-y-3.5">
        <h2 className="text-base sm:text-lg font-semibold text-white">Bank &amp; E-Wallet</h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {liquidWallets.map((w) => {
            const isNeg = Number(w.current_balance ?? 0) < 0;
            return (
              <div
                key={w.id}
                className={`rounded-3xl surface-card p-5 flex flex-col justify-between gap-4 transition ${
                  isNeg ? 'border-rose-500/50 bg-rose-950/15' : 'hover:border-[#323247]'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-11 h-11 rounded-2xl border flex items-center justify-center shrink-0 ${
                        isNeg
                          ? 'bg-rose-500/20 border-rose-500/35 text-rose-300'
                          : 'bg-violet-500/15 border-violet-500/25 text-violet-300'
                      }`}
                    >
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
                  <div
                    className={`text-xl font-bold mt-1 ${isNeg ? 'text-rose-300' : 'text-white'}`}
                  >
                    <MoneyText amount={Number(w.current_balance ?? 0)} />
                  </div>
                </div>
              </div>
            );
          })}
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
            const dueDaysLeft = getDaysUntilNextDue(w.next_due_date, w.due_date);
            const dueSoon =
              Number(w.current_balance ?? 0) < 0 &&
              dueDaysLeft !== null &&
              dueDaysLeft <= 3;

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
                      <div className="text-[11px] text-[#8C8CA3] flex items-center gap-1.5 flex-wrap">
                        <span>{WALLET_TYPE_LABELS[w.type]}</span>
                        {w.billing_date && (
                          <>
                            <span>•</span>
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3 h-3" />
                              Cetak tgl {w.billing_date}
                            </span>
                          </>
                        )}
                        {(w.next_due_date || w.due_date) && (
                          <>
                            <span>•</span>
                            <span
                              className={`inline-flex items-center gap-1 font-medium ${
                                dueSoon ? 'text-amber-300' : 'text-violet-300'
                              }`}
                            >
                              <CalendarClock className="w-3 h-3" />
                              {w.next_due_date
                                ? `JT ${formatDateID(w.next_due_date)}`
                                : `Jatuh tempo tgl ${w.due_date}`}
                              {dueSoon && dueDaysLeft !== null
                                ? ` (${
                                    dueDaysLeft < 0
                                      ? `Terlewat ${Math.abs(dueDaysLeft)}h`
                                      : dueDaysLeft === 0
                                        ? 'hari ini'
                                        : `H-${dueDaysLeft}`
                                  })`
                                : ''}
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

      {/* Tagihan & Cicilan Aktif */}
      <section className="rounded-3xl surface-card p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-white">
              Tagihan &amp; Cicilan Aktif
            </h2>
            <p className="text-xs text-[#8C8CA3]">
              Total cicilan aktif per bulan:{' '}
              <span className="text-violet-300 font-semibold">
                <MoneyText amount={monthlyInstTotal} />
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setNewInst((prev) => ({
                ...prev,
                wallet_id: prev.wallet_id || creditWallets[0]?.id || wallets[0]?.id || '',
              }));
              setAddInstOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-2 text-xs font-semibold text-violet-200 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Tambah Cicilan</span>
          </button>
        </div>

        {activeInstallments.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-[#242433] py-10 text-center text-sm text-[#6E6E85]">
            Tidak ada cicilan aktif saat ini.
          </div>
        ) : (
          <div className="space-y-3">
            {activeInstallments.map((inst) => {
              const daysLeft = getDaysUntilNextDue(inst.next_due_date, inst.due_day);
              const dueSoon = daysLeft !== null && daysLeft <= 3;

              return (
                <div
                  key={inst.id}
                  className="rounded-2xl bg-[#111118] border border-[#242433] p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-semibold text-white">{inst.name}</span>
                        <span className="rounded-full bg-[#1D1D29] border border-[#2B2B3D] px-2 py-0.5 text-[10px] font-medium text-violet-200">
                          {inst.wallet_name}
                        </span>
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                            dueSoon
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                              : 'bg-[#1D1D29] border-[#2B2B3D] text-[#A1A1B5]'
                          }`}
                        >
                          {inst.next_due_date
                            ? `JT ${formatDateID(inst.next_due_date)}`
                            : `JT tgl ${inst.due_day}`}
                          {dueSoon && daysLeft !== null
                            ? ` (${
                                daysLeft < 0
                                  ? `Terlewat ${Math.abs(daysLeft)}h`
                                  : daysLeft === 0
                                    ? 'hari ini'
                                    : `H-${daysLeft}`
                              })`
                            : ''}
                        </span>
                      </div>
                      <p className="text-xs text-[#8C8CA3]">
                        <span className="text-white font-semibold">
                          <MoneyText amount={inst.monthly_amount} />
                        </span>
                        /bln • Sisa{' '}
                        <span className="text-rose-300 font-semibold">
                          <MoneyText amount={inst.remaining_amount} />
                        </span>{' '}
                        ({inst.remaining_months}x lagi)
                      </p>
                      {inst.notes && (
                        <p className="text-[11px] text-[#6E6E85]">{inst.notes}</p>
                      )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openPayModal(inst)}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3 py-2 text-xs font-semibold text-white transition cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>Bayar Bulan Ini</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditInstallment(inst)}
                        aria-label={`Edit cicilan ${inst.name}`}
                        title="Edit cicilan"
                        className="rounded-xl border border-[#242433] bg-[#15151E] hover:bg-violet-500/15 hover:border-violet-500/35 p-2 text-[#8C8CA3] hover:text-violet-300 transition cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteInstallment(inst)}
                        aria-label={`Hapus cicilan ${inst.name}`}
                        className="rounded-xl border border-[#242433] bg-[#15151E] hover:bg-rose-500/15 hover:border-rose-500/35 p-2 text-[#6E6E85] hover:text-rose-300 transition cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#A1A1B5] font-medium">
                        Cicilan {inst.paid_months}/{inst.total_months}
                      </span>
                      <span className="text-[#8C8CA3] tabular-nums">
                        {inst.progress_pct.toFixed(0)}% • Total <MoneyText amount={inst.total_amount} />
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-[#242433] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-violet-400 transition-all duration-500"
                        style={{ width: `${inst.progress_pct}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {paidOffInstallments.length > 0 && (
          <div className="pt-2 border-t border-[#242433]/60 space-y-2">
            <p className="text-xs font-medium text-emerald-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Sudah Lunas ({paidOffInstallments.length})</span>
            </p>
            <div className="flex flex-wrap gap-2">
              {paidOffInstallments.map((inst) => (
                <div
                  key={inst.id}
                  className="inline-flex items-center gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200"
                >
                  <span className="font-medium">{inst.name}</span>
                  <span className="text-emerald-300/75">
                    {inst.total_months}/{inst.total_months}
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleDeleteInstallment(inst)}
                    aria-label={`Hapus ${inst.name}`}
                    className="text-emerald-300/60 hover:text-rose-300 transition cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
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
        subtitle="Perbarui saldo awal, limit kredit, tanggal cetak, atau jatuh tempo."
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
            <>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                    Tgl Cetak Tagihan (1–31)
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
                <div>
                  <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                    Tgl Jatuh Tempo (1–31)
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={editForm.due_date}
                    onChange={(e) => setEditForm((f) => ({ ...f, due_date: e.target.value }))}
                    placeholder="Misal: 15"
                    className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Jatuh Tempo Berikutnya (next_due_date)
                </label>
                <input
                  type="date"
                  value={editForm.next_due_date}
                  onChange={(e) => setEditForm((f) => ({ ...f, next_due_date: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
                />
                <p className="text-[11px] text-[#6E6E85] mt-1">
                  Dipakai untuk pengingat H-3 / H-1 / H-0 di Telegram.
                </p>
              </div>
            </>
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
            <>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tgl Cetak Tagihan</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={newWallet.billing_date}
                    onChange={(e) => setNewWallet((f) => ({ ...f, billing_date: e.target.value }))}
                    className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tgl Jatuh Tempo</label>
                  <input
                    type="number"
                    min={1}
                    max={31}
                    value={newWallet.due_date}
                    onChange={(e) => setNewWallet((f) => ({ ...f, due_date: e.target.value }))}
                    placeholder="Misal: 15"
                    className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Jatuh Tempo Berikutnya (opsional)
                </label>
                <input
                  type="date"
                  value={newWallet.next_due_date}
                  onChange={(e) => setNewWallet((f) => ({ ...f, next_due_date: e.target.value }))}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
                />
              </div>
            </>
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

      {/* Add Installment Modal */}
      <Modal
        open={addInstOpen}
        onClose={() => setAddInstOpen(false)}
        title="Tambah Cicilan Baru"
        subtitle="Pantau progres tenor, sisa nominal, dan tanggal jatuh tempo cicilan."
      >
        <form onSubmit={handleAddInstallment} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nama Cicilan</label>
            <input
              type="text"
              required
              placeholder="Misal: iPhone 16 Pro"
              value={newInst.name}
              onChange={(e) => setNewInst((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Dompet / Kartu</label>
              <select
                value={newInst.wallet_id}
                onChange={(e) => setNewInst((f) => ({ ...f, wallet_id: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Jatuh Tempo (1–31)</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={newInst.due_day}
                onChange={(e) => setNewInst((f) => ({ ...f, due_day: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Total Cicilan (Rp)</label>
              <input
                type="number"
                min={0}
                placeholder="6000000"
                value={newInst.total_amount}
                onChange={(e) => setNewInst((f) => ({ ...f, total_amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Per Bulan (opsional)</label>
              <input
                type="number"
                min={0}
                placeholder="Otomatis dihitung"
                value={newInst.monthly_amount}
                onChange={(e) => setNewInst((f) => ({ ...f, monthly_amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tenor (bulan)</label>
              <input
                type="number"
                min={1}
                required
                value={newInst.total_months}
                onChange={(e) => setNewInst((f) => ({ ...f, total_months: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Sudah Dibayar (x)</label>
              <input
                type="number"
                min={0}
                value={newInst.paid_months}
                onChange={(e) => setNewInst((f) => ({ ...f, paid_months: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
              Jatuh Tempo Berikutnya (opsional)
            </label>
            <input
              type="date"
              value={newInst.next_due_date}
              onChange={(e) => setNewInst((f) => ({ ...f, next_due_date: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Catatan (opsional)</label>
            <input
              type="text"
              placeholder="Misal: Cicilan 0%"
              value={newInst.notes}
              onChange={(e) => setNewInst((f) => ({ ...f, notes: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
          >
            {saving ? 'Menyimpan...' : 'Simpan Cicilan'}
          </button>
        </form>
      </Modal>

      {/* Edit Installment Modal */}
      <Modal
        open={Boolean(editingInst)}
        onClose={() => setEditingInst(null)}
        title={`Edit Cicilan — ${editingInst?.name ?? ''}`}
        subtitle="Perbarui nominal, tenor, progres bayar, atau tanggal jatuh tempo berikutnya."
      >
        <form onSubmit={handleSaveEditInstallment} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Nama Cicilan</label>
            <input
              type="text"
              required
              value={editInstForm.name}
              onChange={(e) => setEditInstForm((f) => ({ ...f, name: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Dompet / Kartu</label>
              <select
                value={editInstForm.wallet_id}
                onChange={(e) => setEditInstForm((f) => ({ ...f, wallet_id: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
              >
                {wallets.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Jatuh Tempo (1–31)</label>
              <input
                type="number"
                min={1}
                max={31}
                required
                value={editInstForm.due_day}
                onChange={(e) => setEditInstForm((f) => ({ ...f, due_day: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
              Jatuh Tempo Berikutnya (next_due_date)
            </label>
            <input
              type="date"
              value={editInstForm.next_due_date}
              onChange={(e) => setEditInstForm((f) => ({ ...f, next_due_date: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Total Cicilan (Rp)</label>
              <input
                type="number"
                min={1}
                required
                value={editInstForm.total_amount}
                onChange={(e) => setEditInstForm((f) => ({ ...f, total_amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Per Bulan (Rp)</label>
              <input
                type="number"
                min={1}
                required
                value={editInstForm.monthly_amount}
                onChange={(e) => setEditInstForm((f) => ({ ...f, monthly_amount: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Tenor (bulan)</label>
              <input
                type="number"
                min={1}
                required
                value={editInstForm.total_months}
                onChange={(e) => setEditInstForm((f) => ({ ...f, total_months: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Sudah Dibayar (x)</label>
              <input
                type="number"
                min={0}
                value={editInstForm.paid_months}
                onChange={(e) => setEditInstForm((f) => ({ ...f, paid_months: e.target.value }))}
                className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white tabular-nums focus:outline-none focus:border-[#7C3AED]"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">Catatan (opsional)</label>
            <input
              type="text"
              value={editInstForm.notes}
              onChange={(e) => setEditInstForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3.5 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="w-full rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 py-3 text-sm font-semibold text-white transition cursor-pointer"
          >
            {saving ? 'Menyimpan...' : 'Simpan Perubahan Cicilan'}
          </button>
        </form>
      </Modal>

      {/* Pay Installment Month Modal */}
      <Modal
        open={Boolean(payTarget)}
        onClose={() => {
          if (!saving) setPayTarget(null);
        }}
        title="Bayar Cicilan Bulan Ini"
        subtitle="Tambahkan progres pembayaran cicilan dan opsional catat transfer pelunasan."
      >
        {payTarget && (
          <div className="space-y-4">
            <div className="rounded-2xl border border-[#242433] bg-[#111118] p-4 space-y-1">
              <div className="text-sm font-semibold text-white">{payTarget.name}</div>
              <p className="text-xs text-[#A1A1B5]">
                Cicilan ke-{payTarget.paid_months + 1} dari {payTarget.total_months} → {payTarget.wallet_name}
              </p>
              <div className="text-lg font-bold text-emerald-300 pt-1">
                <MoneyText amount={payTarget.monthly_amount} />
              </div>
              {payTarget.paid_months + 1 < payTarget.total_months && (
                <p className="text-[11px] text-violet-300/85 pt-1">
                  Pengingat jatuh tempo berikutnya akan otomatis digeser +1 bulan.
                </p>
              )}
            </div>

            <label className="flex items-start gap-2.5 text-xs text-[#D4D4E5] cursor-pointer">
              <input
                type="checkbox"
                checked={logTransfer}
                onChange={(e) => setLogTransfer(e.target.checked)}
                className="mt-0.5 rounded border-[#242433] accent-[#7C3AED]"
              />
              <span>
                Catat juga sebagai transaksi <b>transfer</b> pembayaran tagihan ke {payTarget.wallet_name}
              </span>
            </label>

            {logTransfer && (
              <div>
                <label className="block text-xs font-medium text-[#A1A1B5] mb-1.5">
                  Sumber Dana Transfer
                </label>
                <select
                  value={paySourceWalletId}
                  onChange={(e) => setPaySourceWalletId(e.target.value)}
                  className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] px-3 py-2.5 text-sm text-white focus:outline-none focus:border-[#7C3AED]"
                >
                  {liquidWallets.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={saving}
                onClick={() => setPayTarget(null)}
                className="flex-1 rounded-xl border border-[#242433] bg-[#1D1D29] hover:bg-[#262637] py-2.5 text-sm font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleConfirmPayMonth()}
                className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 py-2.5 text-sm font-semibold text-white transition cursor-pointer"
              >
                {saving ? 'Memproses...' : '✅ Konfirmasi Bayar'}
              </button>
            </div>
          </div>
        )}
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
