'use client';

import React from 'react';
import { useApp } from '@/context/AppContext';
import { formatIDR } from '@/lib/format';

interface MoneyTextProps {
  amount: number;
  signed?: boolean;
  className?: string;
}

export function MoneyText({ amount, signed = false, className = '' }: MoneyTextProps) {
  const { privacyHidden } = useApp();
  const formatted = formatIDR(amount, { signed });

  if (privacyHidden) {
    return (
      <span
        className={`tabular-nums inline-block ${className}`}
        aria-label="Nominal disembunyikan"
      >
        <span className="privacy-blur">{formatted}</span>
      </span>
    );
  }

  return <span className={`tabular-nums privacy-clear ${className}`}>{formatted}</span>;
}
