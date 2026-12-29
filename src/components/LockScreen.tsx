'use client';

import React, { useState } from 'react';
import Image from 'next/image';
import {
  ArrowRight,
  Lock,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { useApp } from '@/context/AppContext';

export function LockScreen({ asModal = false }: { asModal?: boolean }) {
  const {
    loginWithPasscode,
    enterDemoMode,
    passcodeConfigured,
    closePasscodeModal,
  } = useApp();
  const [passcode, setPasscode] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setError('Masukkan passcode terlebih dahulu.');
      return;
    }
    setSubmitting(true);
    setError(null);
    const result = await loginWithPasscode(passcode);
    setSubmitting(false);
    if (!result.ok) {
      setError(result.error ?? 'Passcode salah.');
    }
  };

  const card = (
    <div className="relative w-full max-w-md rounded-3xl surface-card p-7 sm:p-8 shadow-2xl shadow-black/60">
      {asModal && (
        <button
          type="button"
          onClick={closePasscodeModal}
          aria-label="Tutup"
          className="absolute right-4 top-4 rounded-xl p-2 text-[#A1A1B5] hover:bg-[#1D1D29] hover:text-white transition"
        >
          <X className="w-4 h-4" />
        </button>
      )}

      <div className="flex flex-col items-center text-center mb-7">
        <div className="flex items-center justify-center gap-3 mb-2">
          <Image
            src="/logo.png"
            alt="Kantongin"
            width={44}
            height={44}
            priority
            className="w-11 h-11 rounded-lg object-cover border border-violet-500/30 shadow-lg shadow-violet-900/40 shrink-0"
          />
          <h1 className="text-2xl font-bold tracking-tight text-white">Kantongin</h1>
        </div>
        <p className="text-sm text-[#A1A1B5] mt-1.5 max-w-xs leading-relaxed">
          {asModal
            ? 'Masukkan passcode untuk mengakses data asli di Supabase.'
            : 'Personal Finance & Budgeting PWA dengan Telegram AI Logger (@UncGoberBot)'}
        </p>
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label
            htmlFor="kantongin-passcode-input"
            className="block text-xs font-medium text-[#A1A1B5] mb-2"
          >
            Passcode / PIN Mode Asli
          </label>
          <div className="relative">
            <Lock className="w-4 h-4 text-[#6E6E85] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="kantongin-passcode-input"
              type="password"
              inputMode="text"
              autoComplete="current-password"
              placeholder="Masukkan passcode..."
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              className="w-full rounded-xl bg-[#0B0B10] border border-[#242433] pl-10 pr-4 py-3 text-sm text-white placeholder-[#6E6E85] focus:outline-none focus:border-[#7C3AED] focus:ring-1 focus:ring-[#7C3AED] transition"
            />
          </div>
          {!passcodeConfigured && (
            <p className="mt-2 text-xs text-amber-400">
              Server belum mengatur <code className="font-mono">APP_PASSCODE</code>. Anda tetap bisa menjelajah via Demo Mode.
            </p>
          )}
          {error && <p className="mt-2 text-xs text-rose-400">{error}</p>}
        </div>

        <button
          id="kantongin-unlock-btn"
          type="submit"
          disabled={submitting || !passcodeConfigured}
          className="w-full flex items-center justify-center gap-2 rounded-xl bg-[#7C3AED] hover:bg-[#6D28D9] disabled:opacity-50 disabled:cursor-not-allowed py-3 text-sm font-semibold text-white transition shadow-lg shadow-violet-950/50 cursor-pointer"
        >
          <span>{submitting ? 'Memverifikasi...' : 'Buka Mode Asli'}</span>
          {!submitting && <ArrowRight className="w-4 h-4" />}
        </button>
      </form>

      {!asModal && (
        <>
          <div className="relative my-6">
            <div className="absolute inset-0 flex items-center">
              <div className="w-full border-t border-[#242433]" />
            </div>
            <div className="relative flex justify-center">
              <span className="bg-[#15151E] px-3 text-[11px] uppercase tracking-wider text-[#6E6E85]">
                Atau jelajahi portofolio
              </span>
            </div>
          </div>

          <button
            id="kantongin-demo-btn"
            type="button"
            onClick={enterDemoMode}
            className="w-full flex items-center justify-center gap-2 rounded-xl border border-violet-500/40 bg-violet-500/10 hover:bg-violet-500/20 py-3.5 text-sm font-semibold text-violet-200 transition cursor-pointer"
          >
            <Sparkles className="w-4 h-4 text-violet-300" />
            <span>Coba Demo Mode</span>
          </button>

          <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-[#6E6E85]">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400/80" />
            <span>Demo Mode berjalan 100% lokal tanpa menyentuh Supabase</span>
          </div>
        </>
      )}
    </div>
  );

  if (asModal) {
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
        {card}
      </div>
    );
  }

  return (
    <div className="min-h-screen w-full flex flex-col items-center justify-center p-4 sm:p-6">
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[520px] h-[520px] rounded-full bg-violet-700/15 blur-[120px]" />
        <div className="absolute bottom-0 right-10 w-[320px] h-[320px] rounded-full bg-indigo-900/20 blur-[100px]" />
      </div>
      <div className="relative z-10 w-full flex justify-center">{card}</div>
    </div>
  );
}
