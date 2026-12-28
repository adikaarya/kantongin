import 'server-only';
import { GoogleGenAI, Type } from '@google/genai';
import type { BucketType, Category, TransactionType, Wallet } from '@/types/finance';
import { getJakartaDateString } from './format';

export type TelegramIntent =
  | 'log_transaction'
  | 'update_budget'
  | 'create_category'
  | 'delete_category'
  | 'delete_transaction'
  | 'reconcile_wallet';

export interface RecentTransactionContext {
  id: string;
  title: string;
  amount: number;
  type: TransactionType;
  wallet_name: string;
  transaction_date: string;
  status: string;
}

export interface ParsedTransactionDraft {
  title: string;
  amount: number;
  type: TransactionType;
  wallet_name: string;
  destination_wallet_name: string | null;
  category_name: string | null;
  transaction_date: string;
  ai_note: string | null;
}

export interface MatchedTransactionDraft extends ParsedTransactionDraft {
  wallet_id: string;
  destination_wallet_id: string | null;
  category_id: string | null;
}

export type RoutedTelegramIntent =
  | {
      intent: 'log_transaction';
      transaction: MatchedTransactionDraft;
    }
  | {
      intent: 'update_budget';
      category_name: string;
      limit_amount: number;
    }
  | {
      intent: 'create_category';
      name: string;
      bucket: Exclude<BucketType, 'pemasukan'>;
      icon: string;
      default_budget: number;
    }
  | {
      intent: 'delete_category';
      category_name: string;
    }
  | {
      intent: 'delete_transaction';
      matched_transaction_id: string | null;
      transaction_query: string | null;
      delete_latest: boolean;
    }
  | {
      intent: 'reconcile_wallet';
      wallet_name: string;
      target_balance: number;
    };

const SUPPORTED_CATEGORY_ICONS = [
  'utensils',
  'coffee',
  'car',
  'zap',
  'home',
  'shopping-cart',
  'shopping-bag',
  'shirt',
  'sparkles',
  'tv',
  'gamepad-2',
  'music',
  'heart',
  'pill',
  'dumbbell',
  'plane',
  'book-open',
  'graduation-cap',
  'gift',
  'paw-print',
  'shield',
  'trending-up',
  'briefcase',
  'tag',
];

const WALLET_ALIASES: Array<{ keywords: string[]; targetName: string }> = [
  { keywords: ['spaylater', 'spay later', 'paylater', 'pay later', 'spl'], targetName: 'SPayLater' },
  { keywords: ['shopeepay', 'shopee pay', 'spay', 'shopee'], targetName: 'ShopeePay' },
  { keywords: ['kartu kredit', 'kredit card', 'credit card', 'kredit', 'cc'], targetName: 'Kartu Kredit' },
  { keywords: ['gopay', 'go-pay', 'gojek', 'gofood', 'goride', 'gocar'], targetName: 'GoPay' },
  { keywords: ['bca', 'mybca', 'm-bca', 'mbca', 'klikbca'], targetName: 'BCA' },
  { keywords: ['blu', 'blubca', 'blu by bca'], targetName: 'Blu' },
];

export function matchWalletByName(rawName: string | null | undefined, wallets: Wallet[]): Wallet | null {
  if (!rawName) return null;
  const normalized = rawName.trim().toLowerCase();
  if (!normalized) return null;

  // 1. Exact case-insensitive match
  const exact = wallets.find((w) => w.name.toLowerCase() === normalized);
  if (exact) return exact;

  // 2. Alias lookup (ordered so longer tokens like spaylater beat spay)
  for (const rule of WALLET_ALIASES) {
    if (rule.keywords.some((kw) => normalized.includes(kw))) {
      const target = wallets.find((w) => w.name.toLowerCase() === rule.targetName.toLowerCase());
      if (target) return target;
    }
  }

  // 3. Partial substring match
  return (
    wallets.find(
      (w) =>
        w.name.toLowerCase().includes(normalized) ||
        normalized.includes(w.name.toLowerCase())
    ) ?? null
  );
}

/**
 * Strict category matcher (NO fallback to categories[0]) for destructive or
 * budget-mutating operations such as update_budget and delete_category.
 */
export function matchCategoryExactOrPartial(
  rawName: string | null | undefined,
  categories: Category[]
): Category | null {
  if (!rawName) return null;
  const normalized = rawName.trim().toLowerCase();
  if (!normalized) return null;

  const exact = categories.find((c) => c.name.toLowerCase() === normalized);
  if (exact) return exact;

  const partial = categories.find(
    (c) =>
      c.name.toLowerCase().includes(normalized) ||
      normalized.includes(c.name.toLowerCase())
  );
  if (partial) return partial;

  // Word-token overlap fallback (e.g. "makan" -> "Makan & Minum")
  const tokens = normalized.split(/\s+/).filter((t) => t.length >= 3);
  if (tokens.length > 0) {
    const tokenMatch = categories.find((c) => {
      const catLower = c.name.toLowerCase();
      return tokens.some((tok) => catLower.includes(tok));
    });
    if (tokenMatch) return tokenMatch;
  }

  return null;
}

export function matchCategoryByName(
  rawName: string | null | undefined,
  type: TransactionType,
  categories: Category[]
): Category | null {
  if (type === 'transfer' || !rawName) return null;

  const strict = matchCategoryExactOrPartial(rawName, categories);
  if (strict) return strict;

  if (type === 'income') {
    return categories.find((c) => c.bucket === 'pemasukan') ?? null;
  }

  return categories.find((c) => c.bucket !== 'pemasukan') ?? null;
}

interface RawRouterResponse {
  intent?: string | null;
  title?: string | null;
  amount?: number | null;
  transaction_type?: string | null;
  wallet_name?: string | null;
  destination_wallet_name?: string | null;
  category_name?: string | null;
  transaction_date?: string | null;
  ai_note?: string | null;
  budget_limit?: number | null;
  bucket?: string | null;
  icon?: string | null;
  target_balance?: number | null;
  matched_transaction_id?: string | null;
  transaction_query?: string | null;
  delete_latest?: boolean | null;
}

export async function routeTelegramMessageWithGemini(
  text: string,
  wallets: Wallet[],
  categories: Category[],
  recentTransactions: RecentTransactionContext[]
): Promise<RoutedTelegramIntent> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
  }

  const today = getJakartaDateString();
  const walletNames = wallets.map((w) => `${w.name} (${w.type})`).join(', ');
  const categoryNames = categories.map((c) => `${c.name} [${c.bucket}]`).join(', ');
  const recentListText =
    recentTransactions.length > 0
      ? recentTransactions
          .map(
            (tx, i) =>
              `${i + 1}. id="${tx.id}" | "${tx.title}" | Rp${Math.round(tx.amount)} | ${tx.type} | ${tx.wallet_name} | ${tx.transaction_date} | ${tx.status}`
          )
          .join('\n')
      : '(belum ada transaksi)';

  const ai = new GoogleGenAI({ apiKey });

  const prompt = `Kamu adalah router AI cerdas berbahasa Indonesia untuk aplikasi keuangan pribadi "Kantongin".
Tanggal hari ini (Asia/Jakarta): ${today}

Tugasmu: Klasifikasikan pesan Telegram pengguna ke tepat SATU intent dan ekstrak field JSON sesuai skema.

Daftar Intent:
1. "log_transaction": mencatat transaksi baru (pengeluaran, pemasukan, atau transfer antar dompet / bayar CC).
   Contoh: "mie ayam 25k spay", "gojek kantor 18rb", "netflix 186rb cc", "gaji 10jt bca", "transfer 1jt bca ke blu", "bayar cc 500k dari bca".
2. "update_budget": mengubah batas budget bulanan kategori yang sudah ada.
   Contoh: "ubah budget makan jadi 2jt", "set budget kopi 300k", "ganti limit hiburan ke 500rb".
   Isi: category_name, budget_limit.
3. "create_category": membuat kategori baru.
   Contoh: "tambah kategori skincare 300k keinginan", "buat kategori olahraga 250rb kebutuhan", "bikin kategori liburan 1jt tabungan".
   Isi: category_name (nama kategori baru), bucket ("kebutuhan" | "keinginan" | "tabungan", default "keinginan" jika tidak disebut), budget_limit (default 0 jika tidak disebut), icon (pilih satu dari: ${SUPPORTED_CATEGORY_ICONS.join(', ')}).
4. "delete_category": menghapus kategori yang sudah ada.
   Contoh: "hapus kategori hiburan", "delete kategori skincare".
   Isi: category_name.
5. "delete_transaction": menghapus transaksi yang sudah tercatat.
   Contoh: "hapus transaksi terakhir", "hapus yang barusan", "hapus transaksi mie ayam", "cancel kopi susu".
   Isi: delete_latest (true jika merujuk transaksi terakhir/barusan), matched_transaction_id (ID persis dari daftar transaksi terbaru jika cocok), transaction_query (kata kunci judul transaksi jika ada).
6. "reconcile_wallet": menyesuaikan/koreksi saldo dompet ke angka target tertentu.
   Contoh: "update saldo bca jadi 5,2jt", "koreksi saldo gopay 150rb", "saldo shopeepay sekarang 320k".
   Isi: wallet_name, target_balance.

Daftar Dompet yang tersedia:
${walletNames}

Aturan pemetaan alias dompet:
- "spay" / "shopee" / "shopeepay" -> "ShopeePay"
- "spaylater" / "paylater" / "spl" -> "SPayLater"
- "cc" / "kartu kredit" / "kredit" -> "Kartu Kredit"
- "gojek" / "gofood" / "goride" / "gocar" / "gopay" -> "GoPay"
- "bca" -> "BCA"
- "blu" -> "Blu"

Daftar Kategori yang tersedia:
${categoryNames}

Daftar 15 Transaksi Terbaru (untuk intent delete_transaction):
${recentListText}

Aturan konversi angka Indonesia:
- "25k" / "25rb" / "25ribu" -> 25000
- "300k" -> 300000
- "1,5jt" / "1.5jt" / "5,2jt" / "2jt" -> 1500000 / 1500000 / 5200000 / 2000000
- Untuk "log_transaction": isi title, amount, transaction_type ("expense"|"income"|"transfer"), wallet_name, destination_wallet_name (hanya untuk transfer), category_name (null untuk transfer), transaction_date (YYYY-MM-DD, default "${today}"; jika "kemarin" kurangi 1 hari), ai_note (catatan singkat Bahasa Indonesia jika dompet/kategori ditebak).

Pesan pengguna:
"${text}"`;

  const response = await ai.models.generateContent({
    model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          intent: {
            type: Type.STRING,
            enum: [
              'log_transaction',
              'update_budget',
              'create_category',
              'delete_category',
              'delete_transaction',
              'reconcile_wallet',
            ],
          },
          title: { type: Type.STRING, nullable: true },
          amount: { type: Type.NUMBER, nullable: true },
          transaction_type: {
            type: Type.STRING,
            enum: ['expense', 'income', 'transfer'],
            nullable: true,
          },
          wallet_name: { type: Type.STRING, nullable: true },
          destination_wallet_name: { type: Type.STRING, nullable: true },
          category_name: { type: Type.STRING, nullable: true },
          transaction_date: { type: Type.STRING, nullable: true },
          ai_note: { type: Type.STRING, nullable: true },
          budget_limit: { type: Type.NUMBER, nullable: true },
          bucket: {
            type: Type.STRING,
            enum: ['kebutuhan', 'keinginan', 'tabungan'],
            nullable: true,
          },
          icon: { type: Type.STRING, nullable: true },
          target_balance: { type: Type.NUMBER, nullable: true },
          matched_transaction_id: { type: Type.STRING, nullable: true },
          transaction_query: { type: Type.STRING, nullable: true },
          delete_latest: { type: Type.BOOLEAN, nullable: true },
        },
        required: ['intent'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('Respons AI kosong saat memproses pesan.');
  }

  const parsed = JSON.parse(rawText) as RawRouterResponse;
  const intent = parsed.intent as TelegramIntent | undefined;

  if (intent === 'update_budget') {
    const categoryName = (parsed.category_name ?? '').trim();
    const limitAmount = Math.round(Number(parsed.budget_limit ?? parsed.amount ?? NaN));
    if (!categoryName) {
      throw new Error('Nama kategori untuk update budget belum terbaca.');
    }
    if (!Number.isFinite(limitAmount) || limitAmount < 0) {
      throw new Error('Nominal budget baru tidak valid.');
    }
    return {
      intent: 'update_budget',
      category_name: categoryName,
      limit_amount: limitAmount,
    };
  }

  if (intent === 'create_category') {
    const name = (parsed.category_name ?? parsed.title ?? '').trim().slice(0, 60);
    if (!name) {
      throw new Error('Nama kategori baru belum terbaca.');
    }
    const bucket: Exclude<BucketType, 'pemasukan'> =
      parsed.bucket === 'kebutuhan' || parsed.bucket === 'tabungan'
        ? parsed.bucket
        : 'keinginan';
    const rawIcon = (parsed.icon ?? '').trim().toLowerCase();
    const icon = SUPPORTED_CATEGORY_ICONS.includes(rawIcon) ? rawIcon : 'tag';
    const rawBudget = Number(parsed.budget_limit ?? parsed.amount ?? 0);
    const defaultBudget = Number.isFinite(rawBudget) && rawBudget >= 0 ? Math.round(rawBudget) : 0;

    return {
      intent: 'create_category',
      name,
      bucket,
      icon,
      default_budget: defaultBudget,
    };
  }

  if (intent === 'delete_category') {
    const categoryName = (parsed.category_name ?? parsed.title ?? '').trim();
    if (!categoryName) {
      throw new Error('Nama kategori yang ingin dihapus belum terbaca.');
    }
    return {
      intent: 'delete_category',
      category_name: categoryName,
    };
  }

  if (intent === 'delete_transaction') {
    const matchedId =
      typeof parsed.matched_transaction_id === 'string' && parsed.matched_transaction_id.trim()
        ? parsed.matched_transaction_id.trim()
        : null;
    const query =
      typeof parsed.transaction_query === 'string' && parsed.transaction_query.trim()
        ? parsed.transaction_query.trim()
        : null;
    const deleteLatest = Boolean(parsed.delete_latest);

    return {
      intent: 'delete_transaction',
      matched_transaction_id: matchedId,
      transaction_query: query,
      delete_latest: deleteLatest,
    };
  }

  if (intent === 'reconcile_wallet') {
    const walletName = (parsed.wallet_name ?? '').trim();
    const targetBalance = Math.round(Number(parsed.target_balance ?? parsed.amount ?? NaN));
    if (!walletName) {
      throw new Error('Nama dompet untuk koreksi saldo belum terbaca.');
    }
    if (!Number.isFinite(targetBalance)) {
      throw new Error('Saldo target belum terbaca atau tidak valid.');
    }
    return {
      intent: 'reconcile_wallet',
      wallet_name: walletName,
      target_balance: targetBalance,
    };
  }

  // Default: log_transaction
  const txType: TransactionType =
    parsed.transaction_type === 'income' || parsed.transaction_type === 'transfer'
      ? parsed.transaction_type
      : 'expense';
  const amount = Math.max(0, Math.round(Number(parsed.amount ?? 0)));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Nominal transaksi tidak ditemukan atau bernilai 0.');
  }

  const validDate =
    typeof parsed.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.transaction_date)
      ? parsed.transaction_date
      : today;

  const fallbackWallet = wallets[0];
  if (!fallbackWallet) {
    throw new Error('Belum ada dompet di database Supabase.');
  }

  const matchedWallet = matchWalletByName(parsed.wallet_name, wallets) ?? fallbackWallet;
  const matchedDest =
    txType === 'transfer'
      ? matchWalletByName(parsed.destination_wallet_name, wallets)
      : null;
  const matchedCategory =
    txType === 'transfer' ? null : matchCategoryByName(parsed.category_name, txType, categories);

  const notes: string[] = [];
  if (parsed.ai_note && parsed.ai_note.trim()) {
    notes.push(parsed.ai_note.trim());
  }
  if (!matchWalletByName(parsed.wallet_name, wallets)) {
    notes.push(`Dompet default: ${matchedWallet.name}`);
  }
  if (txType === 'transfer' && !matchedDest) {
    notes.push('Dompet tujuan belum dikenali otomatis, silakan cek sebelum menyetujui.');
  }

  return {
    intent: 'log_transaction',
    transaction: {
      title: (parsed.title ?? text).trim().slice(0, 120) || 'Transaksi Telegram',
      amount,
      type: txType,
      wallet_name: matchedWallet.name,
      wallet_id: matchedWallet.id,
      destination_wallet_name: matchedDest?.name ?? null,
      destination_wallet_id: matchedDest?.id ?? null,
      category_name: matchedCategory?.name ?? null,
      category_id: matchedCategory?.id ?? null,
      transaction_date: validDate,
      ai_note: notes.length > 0 ? notes.join(' • ') : null,
    },
  };
}
