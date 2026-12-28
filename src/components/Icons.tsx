'use client';

import React from 'react';
import {
  ArrowLeftRight,
  Banknote,
  BookOpen,
  Briefcase,
  Car,
  Coffee,
  CreditCard,
  Dumbbell,
  Gamepad2,
  Gift,
  GraduationCap,
  Heart,
  Home,
  Landmark,
  Music,
  PawPrint,
  PiggyBank,
  Pill,
  Plane,
  Shield,
  Shirt,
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

export const CATEGORY_ICON_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'utensils', label: 'Makan' },
  { value: 'coffee', label: 'Kopi' },
  { value: 'car', label: 'Transport' },
  { value: 'zap', label: 'Utilitas' },
  { value: 'home', label: 'Rumah' },
  { value: 'shopping-cart', label: 'Belanja' },
  { value: 'shopping-bag', label: 'Lifestyle' },
  { value: 'shirt', label: 'Fashion' },
  { value: 'sparkles', label: 'Skincare' },
  { value: 'tv', label: 'Hiburan' },
  { value: 'gamepad-2', label: 'Game' },
  { value: 'music', label: 'Musik' },
  { value: 'heart', label: 'Kesehatan' },
  { value: 'pill', label: 'Obat' },
  { value: 'dumbbell', label: 'Olahraga' },
  { value: 'plane', label: 'Travel' },
  { value: 'book-open', label: 'Buku' },
  { value: 'graduation-cap', label: 'Edukasi' },
  { value: 'gift', label: 'Hadiah' },
  { value: 'paw-print', label: 'Peliharaan' },
  { value: 'shield', label: 'Darurat' },
  { value: 'trending-up', label: 'Investasi' },
  { value: 'briefcase', label: 'Kerja' },
  { value: 'tag', label: 'Lainnya' },
];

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

  const raw = (icon ?? '').trim();
  // Render emoji or non-ASCII glyphs directly
  if (raw && /[^\x00-\x7F]/.test(raw)) {
    return <span className="leading-none text-base">{raw}</span>;
  }

  switch (raw.toLowerCase()) {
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
    case 'heart':
      return <Heart className={className} />;
    case 'home':
      return <Home className={className} />;
    case 'gift':
      return <Gift className={className} />;
    case 'gamepad-2':
      return <Gamepad2 className={className} />;
    case 'book-open':
      return <BookOpen className={className} />;
    case 'dumbbell':
      return <Dumbbell className={className} />;
    case 'plane':
      return <Plane className={className} />;
    case 'pill':
      return <Pill className={className} />;
    case 'music':
      return <Music className={className} />;
    case 'shirt':
      return <Shirt className={className} />;
    case 'graduation-cap':
      return <GraduationCap className={className} />;
    case 'paw-print':
      return <PawPrint className={className} />;
    default:
      return <Tag className={className} />;
  }
}
