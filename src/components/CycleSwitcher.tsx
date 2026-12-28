'use client';

import React from 'react';
import { CalendarRange } from 'lucide-react';
import type { BudgetCycleStartDay } from '@/types/finance';

interface CycleSwitcherProps {
  value: BudgetCycleStartDay;
  onChange: (next: BudgetCycleStartDay) => void;
  disabled?: boolean;
}

export function CycleSwitcher({ value, onChange, disabled = false }: CycleSwitcherProps) {
  return (
    <div
      role="group"
      aria-label="Pilih siklus budget"
      className="inline-flex items-center gap-1 rounded-xl border border-[#242433] bg-[#15151E] p-1"
    >
      <span className="hidden sm:inline-flex items-center pl-2 pr-1 text-[#6E6E85]">
        <CalendarRange className="w-3.5 h-3.5" />
      </span>
      {([1, 25] as const).map((day) => {
        const active = value === day;
        return (
          <button
            key={day}
            type="button"
            disabled={disabled || active}
            onClick={() => onChange(day)}
            className={`rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-semibold transition cursor-pointer disabled:cursor-default ${
              active
                ? 'bg-[#7C3AED] text-white shadow-sm shadow-violet-950/60'
                : 'text-[#A1A1B5] hover:text-white hover:bg-[#1D1D29]'
            }`}
          >
            Siklus tgl {day}
          </button>
        );
      })}
    </div>
  );
}
