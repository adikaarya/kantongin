'use client';

import React from 'react';
import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  ArrowLeftRight,
  BarChart3,
  Bot,
  Eye,
  EyeOff,
  LayoutDashboard,
  Lock,
  PieChart,
  RotateCcw,
  Sparkles,
  Wallet,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';
import { LockScreen } from './LockScreen';

const NAV_ITEMS = [
  { href: '/', label: 'Ringkasan', icon: LayoutDashboard },
  { href: '/wallets', label: 'Dompet', icon: Wallet },
  { href: '/transactions', label: 'Transaksi', icon: ArrowLeftRight },
  { href: '/budget', label: 'Budget', icon: PieChart },
  { href: '/reports', label: 'Laporan', icon: BarChart3 },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const {
    mode,
    privacyHidden,
    togglePrivacy,
    enterDemoMode,
    exitDemoMode,
    resetDemoData,
    logout,
    passcodeModalOpen,
    toast,
  } = useApp();
  const pathname = usePathname();

  if (mode === 'loading') {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center gap-4 bg-[#0B0B10]">
        <Image
          src="/logo.png"
          alt="Kantongin"
          width={48}
          height={48}
          priority
          className="w-12 h-12 rounded-lg object-cover border border-violet-500/30 shadow-lg shadow-violet-950/60 animate-pulse"
        />
        <p className="text-sm text-[#A1A1B5]">Memuat Kantongin...</p>
      </div>
    );
  }

  if (mode === 'locked') {
    return <LockScreen />;
  }

  const isDemo = mode === 'demo';

  return (
    <div className="min-h-screen flex flex-col lg:flex-row bg-[#0B0B10]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col lg:w-64 lg:fixed lg:inset-y-0 lg:left-0 border-r border-[#242433] bg-[#0E0E15]/95 backdrop-blur px-4 py-6 z-30">
        <div className="flex items-center gap-3 px-2 mb-8">
          <Image
            src="/logo.png"
            alt="Kantongin"
            width={40}
            height={40}
            priority
            className="w-10 h-10 rounded-lg object-cover border border-violet-500/30 shadow-lg shadow-violet-950/60 shrink-0"
          />
          <div className="min-w-0">
            <div className="text-base font-bold text-white tracking-tight">Kantongin</div>
            <div className="text-[11px] text-[#6E6E85] flex items-center gap-1">
              <Bot className="w-3 h-3 text-violet-400" />
              <span className="truncate">@UncGoberBot</span>
            </div>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5" aria-label="Navigasi utama">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center gap-3 rounded-xl px-3.5 py-2.5 text-sm font-medium transition ${
                  active
                    ? 'bg-violet-600/20 text-violet-200 border border-violet-500/30'
                    : 'text-[#A1A1B5] hover:bg-[#15151E] hover:text-white border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 ${active ? 'text-violet-300' : 'text-[#6E6E85]'}`} />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>

        <div className="mt-6 space-y-2.5 border-t border-[#242433] pt-4">
          {isDemo ? (
            <div className="rounded-2xl border border-amber-500/25 bg-amber-500/10 p-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-amber-300">
                <Sparkles className="w-3.5 h-3.5" />
                <span>Demo Mode Aktif</span>
              </div>
              <p className="text-[11px] text-amber-200/75 mt-1 leading-relaxed">
                Menggunakan data contoh lokal. Perubahan tidak memengaruhi Supabase.
              </p>
              <div className="flex items-center gap-2 mt-2.5">
                <button
                  type="button"
                  onClick={resetDemoData}
                  className="flex-1 flex items-center justify-center gap-1 rounded-lg bg-[#15151E] border border-[#242433] py-1.5 text-[11px] font-medium text-[#F5F5FA] hover:bg-[#1D1D29] transition cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
                <button
                  type="button"
                  onClick={exitDemoMode}
                  className="flex-1 flex items-center justify-center gap-1 rounded-lg bg-[#7C3AED] hover:bg-[#6D28D9] py-1.5 text-[11px] font-medium text-white transition cursor-pointer"
                >
                  <Lock className="w-3 h-3" />
                  <span>Mode Asli</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={logout}
              className="w-full flex items-center justify-center gap-2 rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] py-2 text-xs font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" />
              <span>Kunci Aplikasi</span>
            </button>
          )}
        </div>
      </aside>

      {/* Main content area */}
      <div className="flex-1 flex flex-col lg:pl-64 min-h-screen">
        {/* Top Header */}
        <header className="sticky top-0 z-20 border-b border-[#242433]/80 bg-[#0B0B10]/85 backdrop-blur-md">
          <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <Image
                src="/logo.png"
                alt="Kantongin"
                width={32}
                height={32}
                priority
                className="w-8 h-8 rounded-lg object-cover border border-violet-500/30 shrink-0"
              />
              <div className="min-w-0">
                <span className="text-base sm:text-lg font-bold tracking-tight text-white">
                  Kantongin
                </span>
                {isDemo && (
                  <span className="ml-2 inline-flex items-center gap-1 rounded-full bg-amber-500/15 border border-amber-500/30 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-300 align-middle">
                    <Sparkles className="w-2.5 h-2.5" />
                    Demo
                  </span>
                )}
              </div>
            </div>

            <div className="flex items-center gap-2">
              {isDemo ? (
                <>
                  <button
                    type="button"
                    onClick={resetDemoData}
                    title="Reset data demo"
                    className="lg:hidden flex items-center gap-1 rounded-xl border border-[#242433] bg-[#15151E] px-2.5 py-2 text-xs font-medium text-[#A1A1B5] hover:text-white transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={exitDemoMode}
                    className="flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-2 text-xs font-semibold text-violet-200 transition cursor-pointer"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Mode Asli</span>
                  </button>
                </>
              ) : (
                <button
                  id="header-demo-toggle"
                  type="button"
                  onClick={enterDemoMode}
                  className="flex items-center gap-1.5 rounded-xl border border-violet-500/35 bg-violet-500/10 hover:bg-violet-500/20 px-3 py-2 text-xs font-semibold text-violet-200 transition cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span>Coba Demo Mode</span>
                </button>
              )}

              <button
                id="privacy-eye-toggle"
                type="button"
                onClick={togglePrivacy}
                aria-label={privacyHidden ? 'Tampilkan nominal' : 'Sembunyikan nominal'}
                title={privacyHidden ? 'Tampilkan nominal Rupiah' : 'Sembunyikan nominal Rupiah'}
                className="flex items-center justify-center w-9 h-9 rounded-xl border border-[#242433] bg-[#15151E] hover:bg-[#1D1D29] text-[#A1A1B5] hover:text-white transition cursor-pointer"
              >
                {privacyHidden ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>
        </header>

        {/* Page body */}
        <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 pt-5 pb-28 lg:pb-12">
          {children}
        </main>
      </div>

      {/* Mobile Floating Bottom Navigation */}
      <nav
        aria-label="Navigasi bawah"
        className="lg:hidden fixed bottom-4 inset-x-4 z-30 max-w-md mx-auto"
      >
        <div className="grid grid-cols-5 gap-1 rounded-2xl border border-[#2B2B3D] bg-[#15151E]/90 backdrop-blur-xl p-1.5 shadow-2xl shadow-black/70">
          {NAV_ITEMS.map((item) => {
            const active =
              item.href === '/' ? pathname === '/' : pathname.startsWith(item.href);
            const Icon = item.icon;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-w-0 flex flex-col items-center justify-center gap-1 rounded-xl py-2 px-1 text-[10px] sm:text-[11px] font-medium transition ${
                  active
                    ? 'bg-violet-600/25 text-violet-200'
                    : 'text-[#8C8CA3] hover:text-white'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-violet-300' : ''}`} />
                <span className="truncate max-w-full">{item.label}</span>
              </Link>
            );
          })}
        </div>
      </nav>

      {/* Passcode modal when switching from Demo Mode to Real Mode */}
      {passcodeModalOpen && <LockScreen asModal />}

      {/* Toast notification */}
      {toast && (
        <div className="fixed top-20 right-4 z-50 max-w-sm">
          <div
            className={`rounded-2xl border px-4 py-3 text-xs font-medium shadow-2xl backdrop-blur-md ${
              toast.tone === 'emerald'
                ? 'border-emerald-500/40 bg-emerald-950/90 text-emerald-200'
                : toast.tone === 'rose'
                  ? 'border-rose-500/40 bg-rose-950/90 text-rose-200'
                  : 'border-[#323247] bg-[#1D1D29]/95 text-[#F5F5FA]'
            }`}
          >
            {toast.message}
          </div>
        </div>
      )}
    </div>
  );
}
