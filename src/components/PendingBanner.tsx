'use client';

import React, { useState } from 'react';
import { Bot, Check, ChevronDown, ChevronUp, Sparkles, Trash2 } from 'lucide-react';
import type { EnrichedTransaction } from '@/types/finance';
import { MoneyText } from './MoneyText';

interface PendingBannerProps {
  items: EnrichedTransaction[];
  onApprove: (id: string) => void;
  onDiscard: (id: string) => void;
}

export function PendingBanner({ items, onApprove, onDiscard }: PendingBannerProps) {
  const [expanded, setExpanded] = useState(true);

  if (items.length === 0) return null;

  return (
    <section className="rounded-3xl border border-amber-500/30 bg-amber-500/10 overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className="w-full flex items-center justify-between gap-3 px-5 py-3.5 text-left hover:bg-amber-500/5 transition cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-amber-500/20 border border-amber-500/30 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-amber-300" />
          </div>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-amber-200">
              {items.length} Transaksi Telegram Menunggu Konfirmasi
            </div>
            <p className="text-xs text-amber-200/70 truncate">
              Hasil ekstraksi AI dari @UncGoberBot — cek lalu setujui atau buang.
            </p>
          </div>
        </div>
        {expanded ? (
          <ChevronUp className="w-4 h-4 text-amber-300 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-amber-300 shrink-0" />
        )}
      </button>

      {expanded && (
        <div className="border-t border-amber-500/20 divide-y divide-amber-500/15 bg-[#15151E]/60">
          {items.map((tx) => (
            <div
              key={tx.id}
              className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 px-5 py-4"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-semibold text-white">{tx.title}</span>
                  <span className="text-sm font-bold text-rose-300">
                    <MoneyText
                      amount={tx.type === 'income' ? tx.amount : -tx.amount}
                      signed={tx.type === 'income'}
                    />
                  </span>
                </div>
                <div className="text-xs text-[#A1A1B5]">
                  {tx.type === 'transfer' && tx.destination_wallet_name
                    ? `${tx.wallet_name} → ${tx.destination_wallet_name}`
                    : `${tx.wallet_name}${tx.category_name ? ` • ${tx.category_name}` : ''}`}{' '}
                  • {tx.transaction_date}
                </div>
                {tx.raw_input && (
                  <p className="text-[11px] font-mono text-[#8C8CA3]">
                    Pesan asli: &ldquo;{tx.raw_input}&rdquo;
                  </p>
                )}
                {tx.ai_note && (
                  <p className="text-[11px] text-violet-300 flex items-center gap-1">
                    <Sparkles className="w-3 h-3 shrink-0" />
                    <span>{tx.ai_note}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => onApprove(tx.id)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-white transition cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Setujui</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDiscard(tx.id)}
                  className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/15 hover:bg-rose-500/25 px-3.5 py-2 text-xs font-semibold text-rose-300 transition cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Buang</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
