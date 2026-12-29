'use client';

import React from 'react';
import { Bot, Check, Pencil, Trash2 } from 'lucide-react';
import type { EnrichedTransaction } from '@/types/finance';
import { CategoryGlyph } from './Icons';
import { MoneyText } from './MoneyText';

interface TransactionRowProps {
  tx: EnrichedTransaction;
  showDate?: boolean;
  onApprove?: (id: string) => void;
  onDiscard?: (id: string) => void;
  onEdit?: (tx: EnrichedTransaction) => void;
  onDelete?: (id: string) => void;
}

export function TransactionRow({
  tx,
  showDate = false,
  onApprove,
  onDiscard,
  onEdit,
  onDelete,
}: TransactionRowProps) {
  const isIncome = tx.type === 'income';
  const isTransfer = tx.type === 'transfer';
  const isPending = tx.status === 'pending';

  const iconTone = isTransfer
    ? 'bg-sky-500/15 text-sky-300 border-sky-500/20'
    : isIncome
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/20'
      : 'bg-rose-500/15 text-rose-300 border-rose-500/20';

  const amountTone = isTransfer
    ? 'text-sky-300'
    : isIncome
      ? 'text-emerald-400'
      : 'text-rose-400';

  const walletText =
    isTransfer && tx.destination_wallet_name
      ? `${tx.wallet_name} → ${tx.destination_wallet_name}`
      : tx.wallet_name;

  return (
    <div
      className={`group flex items-start sm:items-center justify-between gap-3 rounded-2xl px-3.5 py-3 transition ${
        isPending
          ? 'bg-amber-500/5 border border-amber-500/25'
          : 'hover:bg-[#1B1B27] border border-transparent'
      }`}
    >
      <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
        <div
          className={`w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ${iconTone}`}
        >
          <CategoryGlyph icon={tx.category_icon} isTransfer={isTransfer} className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-medium text-white truncate">{tx.title}</span>
            {tx.source === 'telegram' && (
              <span className="inline-flex items-center gap-1 rounded-full bg-violet-500/15 border border-violet-500/25 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                <Bot className="w-2.5 h-2.5" />
                Telegram AI
              </span>
            )}
            {isPending && (
              <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                Menunggu Review
              </span>
            )}
          </div>

          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8C8CA3]">
            <span>{walletText}</span>
            {tx.category_name && (
              <>
                <span className="text-[#45455E]">•</span>
                <span>{tx.category_name}</span>
              </>
            )}
            {showDate && (
              <>
                <span className="text-[#45455E]">•</span>
                <span>{tx.transaction_date}</span>
              </>
            )}
          </div>

          {tx.ai_note && (
            <p className="mt-1 text-[11px] text-violet-300/80 line-clamp-1">{tx.ai_note}</p>
          )}
        </div>
      </div>

      <div className="flex flex-col sm:flex-row items-end sm:items-center gap-2 shrink-0">
        <span className={`text-sm font-semibold whitespace-nowrap ${amountTone}`}>
          <MoneyText amount={isIncome ? tx.amount : isTransfer ? tx.amount : -tx.amount} signed={isIncome} />
        </span>

        {isPending && (onApprove || onDiscard) && (
          <div className="flex items-center gap-1.5">
            {onApprove && (
              <button
                type="button"
                onClick={() => onApprove(tx.id)}
                title="Setujui transaksi"
                className="inline-flex items-center gap-1 rounded-lg bg-emerald-500/20 border border-emerald-500/35 hover:bg-emerald-500/30 px-2 py-1 text-[11px] font-semibold text-emerald-300 transition cursor-pointer"
              >
                <Check className="w-3 h-3" />
                <span>Setujui</span>
              </button>
            )}
            {onDiscard && (
              <button
                type="button"
                onClick={() => onDiscard(tx.id)}
                title="Buang transaksi"
                className="inline-flex items-center gap-1 rounded-lg bg-rose-500/15 border border-rose-500/30 hover:bg-rose-500/25 px-2 py-1 text-[11px] font-semibold text-rose-300 transition cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Buang</span>
              </button>
            )}
          </div>
        )}

        {!isPending && (onEdit || onDelete) && (
          <div className="flex items-center gap-0.5">
            {onEdit && (
              <button
                type="button"
                onClick={() => onEdit(tx)}
                aria-label="Edit transaksi"
                title="Edit transaksi"
                className="opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 rounded-lg p-1.5 text-[#8C8CA3] hover:bg-violet-500/15 hover:text-violet-300 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(tx.id)}
                aria-label="Hapus transaksi"
                title="Hapus transaksi"
                className="opacity-80 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 rounded-lg p-1.5 text-[#6E6E85] hover:bg-rose-500/15 hover:text-rose-300 transition cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}
        {isPending && onEdit && (
          <button
            type="button"
            onClick={() => onEdit(tx)}
            aria-label="Edit transaksi"
            title="Edit transaksi"
            className="rounded-lg p-1.5 text-[#8C8CA3] hover:bg-violet-500/15 hover:text-violet-300 transition cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}
