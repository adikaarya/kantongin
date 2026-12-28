'use client';

import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { createInitialDemoState } from '@/lib/demo-data';
import { getJakartaMonthYear } from '@/lib/format';
import type {
  BillingCycle,
  BucketType,
  DemoState,
  TransactionStatus,
  TransactionType,
  WalletType,
} from '@/types/finance';

export type AppMode = 'loading' | 'locked' | 'demo' | 'real';

const DEMO_STORAGE_KEY = 'kantongin_demo_state_v1';
const MODE_STORAGE_KEY = 'kantongin_ui_mode_v1';
const PRIVACY_STORAGE_KEY = 'kantongin_privacy_hidden_v1';

interface AppContextValue {
  mode: AppMode;
  passcodeConfigured: boolean;
  privacyHidden: boolean;
  togglePrivacy: () => void;
  demoState: DemoState;
  dataRevision: number;
  bumpRevision: () => void;
  passcodeModalOpen: boolean;
  openPasscodeModal: () => void;
  closePasscodeModal: () => void;
  enterDemoMode: () => void;
  exitDemoMode: () => void;
  resetDemoData: () => void;
  loginWithPasscode: (passcode: string) => Promise<{ ok: boolean; error?: string }>;
  logout: () => Promise<void>;
  // Demo mutations (strictly local state, never touch Supabase)
  updateDemoTransactionStatus: (id: string, status: TransactionStatus) => void;
  deleteDemoTransaction: (id: string) => void;
  addDemoTransaction: (payload: {
    title: string;
    amount: number;
    type: TransactionType;
    wallet_id: string;
    destination_wallet_id: string | null;
    category_id: string | null;
    transaction_date: string;
  }) => void;
  updateDemoWallet: (
    id: string,
    updates: {
      name?: string;
      purpose?: string | null;
      initial_balance?: number;
      credit_limit?: number | null;
      billing_date?: number | null;
    }
  ) => void;
  addDemoWallet: (payload: {
    name: string;
    type: WalletType;
    purpose: string | null;
    initial_balance: number;
    credit_limit: number | null;
    billing_date: number | null;
    icon: string | null;
  }) => void;
  deleteDemoWallet: (id: string) => void;
  addDemoSubscription: (payload: {
    name: string;
    amount: number;
    billing_cycle: BillingCycle;
    billing_day: number;
    wallet_id: string;
    category_id: string | null;
  }) => void;
  toggleDemoSubscription: (id: string, is_active: boolean) => void;
  deleteDemoSubscription: (id: string) => void;
  updateDemoBudget: (category_id: string, month_year: string, limit_amount: number) => void;
  addDemoCategory: (payload: {
    name: string;
    bucket: BucketType;
    icon: string | null;
    default_budget: number;
  }) => void;
  deleteDemoCategory: (id: string) => void;
  // Lightweight toast notification
  toast: { message: string; tone: 'emerald' | 'rose' | 'info' } | null;
  showToast: (message: string, tone?: 'emerald' | 'rose' | 'info') => void;
}

const AppContext = createContext<AppContextValue | null>(null);

function makeId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

export function AppProvider({ children }: { children: React.ReactNode }) {
  const [mode, setMode] = useState<AppMode>('loading');
  const [passcodeConfigured, setPasscodeConfigured] = useState(true);
  const [privacyHidden, setPrivacyHidden] = useState(false);
  const [demoState, setDemoState] = useState<DemoState>(() => createInitialDemoState());
  const [dataRevision, setDataRevision] = useState(0);
  const [passcodeModalOpen, setPasscodeModalOpen] = useState(false);
  const [toast, setToast] = useState<AppContextValue['toast']>(null);

  const showToast = useCallback(
    (message: string, tone: 'emerald' | 'rose' | 'info' = 'info') => {
      setToast({ message, tone });
    },
    []
  );

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3200);
    return () => clearTimeout(t);
  }, [toast]);

  // Hydrate demo state & privacy preference safely on mount
  useEffect(() => {
    try {
      const savedPrivacy = localStorage.getItem(PRIVACY_STORAGE_KEY);
      if (savedPrivacy === '1') setPrivacyHidden(true);

      const savedDemo = localStorage.getItem(DEMO_STORAGE_KEY);
      if (savedDemo) {
        const parsed = JSON.parse(savedDemo) as DemoState;
        if (parsed && Array.isArray(parsed.wallets) && Array.isArray(parsed.transactions)) {
          setDemoState(parsed);
        }
      }
    } catch {
      // Ignore storage parsing issues
    }

    let cancelled = false;
    (async () => {
      let preferredDemo = false;
      try {
        preferredDemo = localStorage.getItem(MODE_STORAGE_KEY) === 'demo';
      } catch {
        preferredDemo = false;
      }

      try {
        const res = await fetch('/api/auth/session', { cache: 'no-store' });
        const data = (await res.json()) as { authenticated: boolean; configured: boolean };
        if (cancelled) return;
        setPasscodeConfigured(Boolean(data.configured));

        if (preferredDemo) {
          setMode('demo');
        } else if (data.authenticated) {
          setMode('real');
        } else {
          setMode('locked');
        }
      } catch {
        if (cancelled) return;
        setMode(preferredDemo ? 'demo' : 'locked');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const persistDemo = useCallback((next: DemoState) => {
    setDemoState(next);
    try {
      localStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  }, []);

  const togglePrivacy = useCallback(() => {
    setPrivacyHidden((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(PRIVACY_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const bumpRevision = useCallback(() => {
    setDataRevision((r) => r + 1);
  }, []);

  const enterDemoMode = useCallback(() => {
    try {
      localStorage.setItem(MODE_STORAGE_KEY, 'demo');
    } catch {
      // ignore
    }
    setPasscodeModalOpen(false);
    setMode('demo');
    showToast('Demo Mode aktif — menggunakan data simulasi lokal.', 'info');
  }, [showToast]);

  const exitDemoMode = useCallback(async () => {
    try {
      localStorage.removeItem(MODE_STORAGE_KEY);
    } catch {
      // ignore
    }
    try {
      const res = await fetch('/api/auth/session', { cache: 'no-store' });
      const data = (await res.json()) as { authenticated: boolean; configured: boolean };
      setPasscodeConfigured(Boolean(data.configured));
      if (data.authenticated) {
        setMode('real');
        bumpRevision();
        showToast('Beralih ke Mode Asli (Supabase).', 'emerald');
      } else {
        setPasscodeModalOpen(true);
      }
    } catch {
      setPasscodeModalOpen(true);
    }
  }, [bumpRevision, showToast]);

  const resetDemoData = useCallback(() => {
    const fresh = createInitialDemoState();
    persistDemo(fresh);
    showToast('Data simulasi demo telah direset.', 'info');
  }, [persistDemo, showToast]);

  const loginWithPasscode = useCallback(
    async (passcode: string): Promise<{ ok: boolean; error?: string }> => {
      try {
        const res = await fetch('/api/auth/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = (await res.json()) as { authenticated?: boolean; error?: string };
        if (!res.ok) {
          return { ok: false, error: data.error ?? 'Gagal memverifikasi passcode.' };
        }
        try {
          localStorage.removeItem(MODE_STORAGE_KEY);
        } catch {
          // ignore
        }
        setPasscodeModalOpen(false);
        setMode('real');
        bumpRevision();
        showToast('Berhasil masuk ke Kantongin.', 'emerald');
        return { ok: true };
      } catch {
        return { ok: false, error: 'Koneksi server bermasalah.' };
      }
    },
    [bumpRevision, showToast]
  );

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    try {
      localStorage.removeItem(MODE_STORAGE_KEY);
    } catch {
      // ignore
    }
    setMode('locked');
    showToast('Sesi dikunci.', 'info');
  }, [showToast]);

  const updateDemoTransactionStatus = useCallback(
    (id: string, status: TransactionStatus) => {
      const next: DemoState = {
        ...demoState,
        transactions: demoState.transactions.map((tx) =>
          tx.id === id ? { ...tx, status } : tx
        ),
      };
      persistDemo(next);
    },
    [demoState, persistDemo]
  );

  const deleteDemoTransaction = useCallback(
    (id: string) => {
      persistDemo({
        ...demoState,
        transactions: demoState.transactions.filter((tx) => tx.id !== id),
      });
    },
    [demoState, persistDemo]
  );

  const addDemoTransaction = useCallback(
    (payload: {
      title: string;
      amount: number;
      type: TransactionType;
      wallet_id: string;
      destination_wallet_id: string | null;
      category_id: string | null;
      transaction_date: string;
    }) => {
      const newTx = {
        id: makeId('tx-demo'),
        ...payload,
        amount: Math.round(payload.amount),
        status: 'approved' as const,
        source: 'web' as const,
        raw_input: null,
        ai_note: null,
      };
      const transactions = [newTx, ...demoState.transactions].sort((a, b) => {
        if (a.transaction_date !== b.transaction_date) {
          return b.transaction_date.localeCompare(a.transaction_date);
        }
        return b.id.localeCompare(a.id);
      });
      persistDemo({ ...demoState, transactions });
    },
    [demoState, persistDemo]
  );

  const updateDemoWallet = useCallback(
    (
      id: string,
      updates: {
        name?: string;
        purpose?: string | null;
        initial_balance?: number;
        credit_limit?: number | null;
        billing_date?: number | null;
      }
    ) => {
      persistDemo({
        ...demoState,
        wallets: demoState.wallets.map((w) => (w.id === id ? { ...w, ...updates } : w)),
      });
    },
    [demoState, persistDemo]
  );

  const addDemoWallet = useCallback(
    (payload: {
      name: string;
      type: WalletType;
      purpose: string | null;
      initial_balance: number;
      credit_limit: number | null;
      billing_date: number | null;
      icon: string | null;
    }) => {
      persistDemo({
        ...demoState,
        wallets: [
          ...demoState.wallets,
          { id: makeId('w-demo'), ...payload },
        ],
      });
    },
    [demoState, persistDemo]
  );

  const deleteDemoWallet = useCallback(
    (id: string) => {
      persistDemo({
        ...demoState,
        wallets: demoState.wallets.filter((w) => w.id !== id),
      });
    },
    [demoState, persistDemo]
  );

  const addDemoSubscription = useCallback(
    (payload: {
      name: string;
      amount: number;
      billing_cycle: BillingCycle;
      billing_day: number;
      wallet_id: string;
      category_id: string | null;
    }) => {
      persistDemo({
        ...demoState,
        subscriptions: [
          ...demoState.subscriptions,
          { id: makeId('sub-demo'), ...payload, is_active: true },
        ].sort((a, b) => a.billing_day - b.billing_day),
      });
    },
    [demoState, persistDemo]
  );

  const toggleDemoSubscription = useCallback(
    (id: string, is_active: boolean) => {
      persistDemo({
        ...demoState,
        subscriptions: demoState.subscriptions.map((s) =>
          s.id === id ? { ...s, is_active } : s
        ),
      });
    },
    [demoState, persistDemo]
  );

  const deleteDemoSubscription = useCallback(
    (id: string) => {
      persistDemo({
        ...demoState,
        subscriptions: demoState.subscriptions.filter((s) => s.id !== id),
      });
    },
    [demoState, persistDemo]
  );

  const updateDemoBudget = useCallback(
    (category_id: string, month_year: string, limit_amount: number) => {
      const exists = demoState.monthlyBudgets.some(
        (mb) => mb.category_id === category_id && mb.month_year === month_year
      );
      const monthlyBudgets = exists
        ? demoState.monthlyBudgets.map((mb) =>
            mb.category_id === category_id && mb.month_year === month_year
              ? { ...mb, limit_amount: Math.round(limit_amount) }
              : mb
          )
        : [
            ...demoState.monthlyBudgets,
            {
              id: makeId('mb-demo'),
              category_id,
              month_year,
              limit_amount: Math.round(limit_amount),
            },
          ];
      persistDemo({ ...demoState, monthlyBudgets });
    },
    [demoState, persistDemo]
  );

  const addDemoCategory = useCallback(
    (payload: {
      name: string;
      bucket: BucketType;
      icon: string | null;
      default_budget: number;
    }) => {
      const id = makeId('c-demo');
      const defaultBudget = Math.max(0, Math.round(payload.default_budget));
      const newCategory = {
        id,
        name: payload.name.trim(),
        bucket: payload.bucket,
        icon: payload.icon?.trim() || 'tag',
        default_budget: defaultBudget,
      };
      const monthYear = getJakartaMonthYear();
      const monthlyBudgets =
        payload.bucket === 'pemasukan'
          ? demoState.monthlyBudgets
          : [
              ...demoState.monthlyBudgets,
              {
                id: makeId('mb-demo'),
                category_id: id,
                month_year: monthYear,
                limit_amount: defaultBudget,
              },
            ];
      persistDemo({
        ...demoState,
        categories: [...demoState.categories, newCategory],
        monthlyBudgets,
      });
    },
    [demoState, persistDemo]
  );

  const deleteDemoCategory = useCallback(
    (id: string) => {
      persistDemo({
        ...demoState,
        categories: demoState.categories.filter((c) => c.id !== id),
        monthlyBudgets: demoState.monthlyBudgets.filter((mb) => mb.category_id !== id),
        transactions: demoState.transactions.map((tx) =>
          tx.category_id === id ? { ...tx, category_id: null } : tx
        ),
        subscriptions: demoState.subscriptions.map((sub) =>
          sub.category_id === id ? { ...sub, category_id: null } : sub
        ),
      });
    },
    [demoState, persistDemo]
  );

  return (
    <AppContext.Provider
      value={{
        mode,
        passcodeConfigured,
        privacyHidden,
        togglePrivacy,
        demoState,
        dataRevision,
        bumpRevision,
        passcodeModalOpen,
        openPasscodeModal: () => setPasscodeModalOpen(true),
        closePasscodeModal: () => setPasscodeModalOpen(false),
        enterDemoMode,
        exitDemoMode,
        resetDemoData,
        loginWithPasscode,
        logout,
        updateDemoTransactionStatus,
        deleteDemoTransaction,
        addDemoTransaction,
        updateDemoWallet,
        addDemoWallet,
        deleteDemoWallet,
        addDemoSubscription,
        toggleDemoSubscription,
        deleteDemoSubscription,
        updateDemoBudget,
        addDemoCategory,
        deleteDemoCategory,
        toast,
        showToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useApp harus dipanggil di dalam <AppProvider>.');
  }
  return ctx;
}
