'use client';

import React from 'react';
import {
  ArrowLeftRight,
  Banknote,
  Briefcase,
  Car,
  Coffee,
  CreditCard,
  Landmark,
  PiggyBank,
  Shield,
  ShoppingBag,
  ShoppingCart,
  Smartphone,
  Sparkles,
  Tag,
  TrendingUp,
  Tv,
  Utensils,
  Wallet,
  Zap,
} from 'lucide-react';
import type { WalletType } from '@/types/finance';

export function WalletGlyph({
  icon,
  type,
  className = 'w-5 h-5',
}: {
  icon?: string | null;
  type?: WalletType | null;
  className?: string;
}) {
  const key = (icon ?? '').toLowerCase();
  switch (key) {
    case 'landmark':
      return <Landmark className={className} />;
    case 'piggy-bank':
      return <PiggyBank className={className} />;
    case 'smartphone':
      return <Smartphone className={className} />;
    case 'shopping-bag':
      return <ShoppingBag className={className} />;
    case 'credit-card':
      return <CreditCard className={className} />;
    case 'banknote':
      return <Banknote className={className} />;
    case 'wallet':
      return <Wallet className={className} />;
  }

  switch (type) {
    case 'bank':
      return <Landmark className={className} />;
    case 'ewallet':
      return <Smartphone className={className} />;
    case 'cash':
      return <Banknote className={className} />;
    case 'credit_card':
      return <CreditCard className={className} />;
    case 'paylater':
      return <ShoppingBag className={className} />;
    default:
      return <Wallet className={className} />;
  }
}

export function CategoryGlyph({
  icon,
  isTransfer = false,
  className = 'w-4 h-4',
}: {
  icon?: string | null;
  isTransfer?: boolean;
  className?: string;
}) {
  if (isTransfer) return <ArrowLeftRight className={className} />;
  switch ((icon ?? '').toLowerCase()) {
    case 'utensils':
      return <Utensils className={className} />;
    case 'car':
      return <Car className={className} />;
    case 'zap':
      return <Zap className={className} />;
    case 'shopping-cart':
      return <ShoppingCart className={className} />;
    case 'coffee':
      return <Coffee className={className} />;
    case 'tv':
      return <Tv className={className} />;
    case 'shopping-bag':
      return <ShoppingBag className={className} />;
    case 'shield':
      return <Shield className={className} />;
    case 'trending-up':
      return <TrendingUp className={className} />;
    case 'briefcase':
      return <Briefcase className={className} />;
    case 'sparkles':
      return <Sparkles className={className} />;
    default:
      return <Tag className={className} />;
  }
}
