import 'server-only';
import { GoogleGenAI, Type } from '@google/genai';
import type { BucketType, Category, TransactionType, Wallet } from '@/types/finance';
import { getJakartaDateString, isLiquidWalletType } from './format';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientGeminiError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'object') {
    const obj = err as Record<string, unknown>;
    if (obj.status === 503 || obj.statusCode === 503 || obj.code === 503) {
      return true;
    }
    if (typeof obj.status === 'string' && obj.status.toUpperCase() === 'UNAVAILABLE') {
      return true;
    }
    if (typeof obj.code === 'string' && obj.code.toUpperCase() === 'UNAVAILABLE') {
      return true;
    }
  }
  const msg = err instanceof Error ? err.message : String(err);
  return /\b503\b|UNAVAILABLE|high demand|overloaded/i.test(msg);
}

export type TelegramIntent =
  | 'log_transaction'
  | 'revise_pending'
  | 'update_budget'
  | 'create_category'
  | 'delete_category'
  | 'delete_transaction'
  | 'reconcile_wallet'
  | 'create_installment';

export interface RecentTransactionContext {
  id: string;
  title: string;
  amount: number;
  type: TransactionType;
  wallet_name: string;
  transaction_date: string;
  status: string;
}

export interface ActivePendingDraftContext {
  id: string;
  title: string;
  amount: number;
  type: TransactionType;
  wallet_id: string;
  wallet_name: string;
  destination_wallet_id: string | null;
  destination_wallet_name: string | null;
  category_id: string | null;
  category_name: string | null;
  transaction_date: string;
  ai_note: string | null;
  source_kind?: 'transaction' | 'resolve_ambiguity';
  pending_action_id?: string | null;
  ambiguity_question?: string | null;
  ambiguity_options?: string[] | null;
  raw_input?: string | null;
}

export interface AmbiguityPrompt {
  is_ambiguous: boolean;
  field: 'wallet' | 'destination_wallet';
  question: string;
  options: string[];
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

export interface InstallmentDraft {
  name: string;
  wallet_id: string;
  wallet_name: string;
  total_amount: number;
  monthly_amount: number;
  total_months: number;
  paid_months: number;
  due_day: number;
  notes: string | null;
}

export type RoutedTelegramIntent =
  | {
      intent: 'log_transaction';
      transaction: MatchedTransactionDraft;
      ambiguity: AmbiguityPrompt | null;
    }
  | {
      intent: 'revise_pending';
      transaction_id: string;
      transaction: MatchedTransactionDraft;
      ambiguity: AmbiguityPrompt | null;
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
    }
  | {
      intent: 'create_installment';
      installment: InstallmentDraft;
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

// Intentionally exclude bare "spay" and "shopee" from ShopeePay aliases so they trigger ambiguity confirmation
const WALLET_ALIASES: Array<{ keywords: string[]; targetName: string }> = [
  { keywords: ['spaylater', 'spay later', 'paylater', 'pay later', 'spl'], targetName: 'SPayLater' },
  { keywords: ['shopeepay', 'shopee pay'], targetName: 'ShopeePay' },
  { keywords: ['kartu kredit', 'kredit card', 'credit card', 'kredit', 'cc'], targetName: 'Kartu Kredit' },
  { keywords: ['gopay', 'go-pay', 'gojek', 'gofood', 'goride', 'gocar'], targetName: 'GoPay' },
  { keywords: ['bca', 'mybca', 'm-bca', 'mbca', 'klikbca'], targetName: 'BCA' },
  { keywords: ['blu', 'blubca', 'blu by bca'], targetName: 'Blu' },
];

const LIQUID_WALLET_KEYWORDS = [
  'bca',
  'mybca',
  'm-bca',
  'mbca',
  'klikbca',
  'blu',
  'blubca',
  'gopay',
  'go-pay',
  'shopeepay',
  'shopee pay',
  'ovo',
  'dana',
  'linkaja',
  'mandiri',
  'bni',
  'bri',
  'cimb',
  'jago',
  'seabank',
  'tunai',
  'cash',
  'dompet',
];

/**
 * Detect ambiguous bare "spay" or "shopee" without clarifying ShopeePay vs SPayLater.
 */
export function isAmbiguousShopeeText(input: string | null | undefined): boolean {
  if (!input) return false;
  const lower = input.toLowerCase();
  const hasExplicitLater = /\b(spaylater|spay\s+later|paylater|pay\s+later|spl)\b/.test(lower);
  const hasExplicitPay = /\b(shopeepay|shopee\s+pay)\b/.test(lower);
  if (hasExplicitLater || hasExplicitPay) return false;
  return /\b(spay|shopee)\b/.test(lower);
}

const CREDIT_WALLET_PATTERN =
  '(?:spaylater|spay\\s+later|paylater|pay\\s+later|spl|kartu\\s+kredit|credit\\s+card|cc|kredit)';

function mentionsCreditWallet(text: string): boolean {
  return new RegExp(`\\b${CREDIT_WALLET_PATTERN}\\b`, 'i').test(text);
}

function matchCreditWalletFromText(text: string, wallets: Wallet[]): Wallet | null {
  const lower = text.toLowerCase();
  if (/\b(spaylater|spay\s+later|paylater|pay\s+later|spl)\b/.test(lower)) {
    const paylater = wallets.find(
      (w) => w.type === 'paylater' || w.name.toLowerCase().includes('spaylater')
    );
    if (paylater) return paylater;
  }
  if (/\b(kartu\s+kredit|credit\s+card|cc|kredit)\b/.test(lower)) {
    const cc = wallets.find(
      (w) => w.type === 'credit_card' || w.name.toLowerCase().includes('kartu kredit')
    );
    if (cc) return cc;
  }
  return (
    wallets.find(
      (w) =>
        (w.type === 'credit_card' || w.type === 'paylater') &&
        lower.includes(w.name.toLowerCase())
    ) ?? null
  );
}

function isPayingWithCreditCard(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  if (
    /\b(bukan|tidak|tdk|gak|ga|nggak|engga|enggak)\s+(?:bayar\s+|pembayaran\s+)?(tagihan|bill|hutang|utang|pelunasan|cicilan)\b/i.test(
      trimmed
    )
  ) {
    return true;
  }

  const instrumentPattern = new RegExp(
    `\\b(dengan|dgn|dg|pakai|pake|pakek|pke|pk|menggunakan|via|lewat|gesek|swipe)\\s+${CREDIT_WALLET_PATTERN}\\b`,
    'i'
  );
  if (instrumentPattern.test(trimmed)) {
    return true;
  }

  const hasExplicitBillWord = /\b(tagihan|bill|hutang|utang|lunasi|lunasin|pelunasan|billing|statement)\b/i.test(
    trimmed
  );
  const hasPurchaseVerb = /\b(beli|pembelian|belanja|jajan|makan|ngopi|kopi|pesan|order|checkout|langganan|tiket|hotel|bensin|parkir)\b/i.test(
    trimmed
  );
  if (!hasExplicitBillWord && hasPurchaseVerb && mentionsCreditWallet(trimmed)) {
    return true;
  }

  return false;
}

function isExplicitCreditBillRepayment(
  text: string,
  options: { isReceipt?: boolean; wallets: Wallet[] }
): boolean {
  const trimmed = text.trim();
  if (!trimmed || !mentionsCreditWallet(trimmed) || isPayingWithCreditCard(trimmed)) {
    return false;
  }

  const explicitBillPatterns = [
    new RegExp(
      `\\b(tagihan|bill|hutang|utang|billing|statement)\\s+(?:dari\\s+|untuk\\s+)?${CREDIT_WALLET_PATTERN}\\b`,
      'i'
    ),
    new RegExp(`\\b${CREDIT_WALLET_PATTERN}\\s+(?:tagihan|bill|hutang|utang)\\b`, 'i'),
    new RegExp(
      `\\b(lunasi|lunasin|pelunasan|setor)\\s+(?:tagihan\\s+|hutang\\s+|utang\\s+|bill\\s+)?${CREDIT_WALLET_PATTERN}\\b`,
      'i'
    ),
    new RegExp(
      `\\b(bayar|pembayaran|cicil)\\s+(?:tagihan|bill|hutang|utang)\\s+(?:dari\\s+|untuk\\s+)?${CREDIT_WALLET_PATTERN}\\b`,
      'i'
    ),
  ];

  if (explicitBillPatterns.some((re) => re.test(trimmed))) {
    return true;
  }

  // Do not force merchant receipts with loose captions like "bayar cc" into bill-repayment transfers
  if (options.isReceipt) {
    return false;
  }

  const standalonePayPattern = new RegExp(
    `\\b(bayar|pembayaran)\\s+(?:ke\\s+|untuk\\s+)?${CREDIT_WALLET_PATTERN}\\b`,
    'i'
  );
  if (!standalonePayPattern.test(trimmed)) {
    return false;
  }

  let remainder = trimmed.toLowerCase();
  remainder = remainder.replace(new RegExp(`\\b${CREDIT_WALLET_PATTERN}\\b`, 'gi'), ' ');

  const walletTerms = [
    ...options.wallets.map((w) => w.name.toLowerCase()),
    ...LIQUID_WALLET_KEYWORDS,
  ].sort((a, b) => b.length - a.length);
  for (const term of walletTerms) {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    remainder = remainder.replace(new RegExp(`\\b${escaped}\\b`, 'gi'), ' ');
  }

  remainder = remainder.replace(
    /\b(?:rp\.?\s*)?\d+(?:[.,]\d+)*(?:\s*(?:k|rb|ribu|jt|juta))?\b/gi,
    ' '
  );
  remainder = remainder.replace(
    /\b(bayar|pembayaran|ke|untuk|dari|pakai|pake|pakek|pke|pk|dengan|dgn|dg|menggunakan|via|lewat|hari|ini|kemarin|lusa|bulan|tgl|tanggal|sebesar|senilai|total|nya|dong|ya|aja|dulu|full|minimum|min|sebagian|januari|februari|maret|april|mei|juni|juli|agustus|september|oktober|november|desember|jan|feb|mar|apr|jun|jul|agu|agt|sep|okt|nov|des)\b/gi,
    ' '
  );
  remainder = remainder.replace(/[^a-z0-9]+/gi, '').trim();

  return remainder.length === 0;
}

function mentionsAnyLiquidWallet(text: string, wallets: Wallet[]): boolean {
  const lower = text.toLowerCase();
  for (const w of wallets) {
    if (!isLiquidWalletType(w.type)) continue;
    const nameLower = w.name.toLowerCase();
    // Skip checking bare "shopeepay" via substring if text only says ambiguous "spay"/"shopee"
    if (nameLower === 'shopeepay' && isAmbiguousShopeeText(lower)) continue;
    if (lower.includes(nameLower)) return true;
  }
  return LIQUID_WALLET_KEYWORDS.some((kw) => {
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'i').test(lower);
  });
}

function findShopeeAmbiguityOptions(wallets: Wallet[]): string[] | null {
  const shopeePay = wallets.find((w) => w.name.toLowerCase().includes('shopeepay'));
  const spayLater = wallets.find(
    (w) => w.name.toLowerCase().includes('spaylater') || w.type === 'paylater'
  );
  if (shopeePay && spayLater) {
    return [shopeePay.name, spayLater.name];
  }
  return null;
}

export function matchWalletByName(
  rawName: string | null | undefined,
  wallets: Wallet[]
): Wallet | null {
  if (!rawName) return null;
  const normalized = rawName.trim().toLowerCase();
  if (!normalized) return null;

  // Never silently guess bare "spay" or "shopee"
  if (isAmbiguousShopeeText(normalized)) {
    return null;
  }

  // 1. Exact case-insensitive match
  const exact = wallets.find((w) => w.name.toLowerCase() === normalized);
  if (exact) return exact;

  // 2. Alias lookup (ordered so longer tokens like spaylater beat shopeepay)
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
 * Strict category matcher (NO fallback to categories[0]) for destructive,
 * budget-mutating, or deterministic /manual operations.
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

interface RawAmbiguity {
  is_ambiguous?: boolean | null;
  field?: string | null;
  question?: string | null;
  options?: string[] | null;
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
  ambiguity?: RawAmbiguity | null;
  total_amount?: number | null;
  monthly_amount?: number | null;
  total_months?: number | null;
  paid_months?: number | null;
  due_day?: number | null;
  notes?: string | null;
}

function normalizeAmbiguity(
  raw: RawAmbiguity | null | undefined,
  wallets: Wallet[]
): AmbiguityPrompt | null {
  if (!raw || !raw.is_ambiguous) return null;
  const field: 'wallet' | 'destination_wallet' =
    raw.field === 'destination_wallet' ? 'destination_wallet' : 'wallet';

  const rawOptions = Array.isArray(raw.options)
    ? raw.options.map((o) => String(o).trim()).filter(Boolean)
    : [];

  // Map option strings to actual wallet names when possible
  const mapped: string[] = [];
  for (const opt of rawOptions) {
    const matched = wallets.find((w) => w.name.toLowerCase() === opt.toLowerCase());
    const label = matched ? matched.name : opt;
    if (!mapped.includes(label)) mapped.push(label);
  }

  const options =
    mapped.length >= 2
      ? mapped.slice(0, 6)
      : wallets.map((w) => w.name).slice(0, 6);

  if (options.length < 2) return null;

  const question =
    raw.question && raw.question.trim()
      ? raw.question.trim()
      : field === 'destination_wallet'
        ? 'Dompet tujuan yang mana yang kamu maksud?'
        : 'Dompet sumber yang mana yang kamu maksud?';

  return {
    is_ambiguous: true,
    field,
    question,
    options,
  };
}

function applyDebtRepaymentAndAmbiguityGuards(params: {
  text: string;
  draft: MatchedTransactionDraft;
  wallets: Wallet[];
  categories: Category[];
  rawAmbiguity: RawAmbiguity | null | undefined;
  isRevision: boolean;
  isReceipt?: boolean;
  rawWalletName?: string | null;
  rawDestWalletName?: string | null;
}): { draft: MatchedTransactionDraft; ambiguity: AmbiguityPrompt | null } {
  const {
    text,
    draft,
    wallets,
    categories,
    rawAmbiguity,
    isRevision,
    isReceipt = false,
    rawWalletName,
    rawDestWalletName,
  } = params;

  const next = { ...draft };
  let notes: string[] = next.ai_note ? [next.ai_note] : [];
  const payingWithCredit = isPayingWithCreditCard(text);

  const creditWalletFromDest = next.destination_wallet_id
    ? wallets.find((w) => w.id === next.destination_wallet_id)
    : null;
  const creditWalletFromSource = wallets.find((w) => w.id === next.wallet_id);

  // 1A. Spending WITH CC/PayLater protection: never treat as bill-repayment transfer
  if (payingWithCredit && next.type === 'transfer') {
    const creditWallet =
      (creditWalletFromDest &&
      (creditWalletFromDest.type === 'credit_card' || creditWalletFromDest.type === 'paylater')
        ? creditWalletFromDest
        : null) ??
      matchCreditWalletFromText(text, wallets) ??
      (creditWalletFromSource &&
      (creditWalletFromSource.type === 'credit_card' || creditWalletFromSource.type === 'paylater')
        ? creditWalletFromSource
        : null);

    if (creditWallet) {
      next.type = 'expense';
      next.wallet_id = creditWallet.id;
      next.wallet_name = creditWallet.name;
      next.destination_wallet_id = null;
      next.destination_wallet_name = null;

      if (!next.category_id) {
        const matchedCat = matchCategoryByName(next.category_name || next.title, 'expense', categories);
        next.category_id = matchedCat?.id ?? null;
        next.category_name = matchedCat?.name ?? null;
      }

      notes = notes.filter((n) => !n.toLowerCase().includes('pembayaran tagihan'));
    }
  }

  // 1B. Explicit Debt / Bill Repayment rule: always transfer from bank/liquid -> CC/PayLater
  if (!payingWithCredit && isExplicitCreditBillRepayment(text, { isReceipt, wallets })) {
    const targetCredit =
      creditWalletFromDest &&
      (creditWalletFromDest.type === 'credit_card' || creditWalletFromDest.type === 'paylater')
        ? creditWalletFromDest
        : creditWalletFromSource &&
            (creditWalletFromSource.type === 'credit_card' ||
              creditWalletFromSource.type === 'paylater')
          ? creditWalletFromSource
          : matchCreditWalletFromText(text, wallets);

    if (targetCredit) {
      next.type = 'transfer';
      next.destination_wallet_id = targetCredit.id;
      next.destination_wallet_name = targetCredit.name;
      next.category_id = null;
      next.category_name = null;

      if (next.wallet_id === targetCredit.id) {
        const defaultBank =
          wallets.find((w) => w.name.toLowerCase() === 'bca') ??
          wallets.find((w) => isLiquidWalletType(w.type));
        if (defaultBank) {
          next.wallet_id = defaultBank.id;
          next.wallet_name = defaultBank.name;
        }
      }

      if (!notes.some((n) => n.toLowerCase().includes('pembayaran tagihan'))) {
        notes.push(`Transfer pembayaran tagihan → ${targetCredit.name}`);
      }
    }
  }

  next.ai_note = notes.length > 0 ? notes.join(' • ') : null;

  // 2. Start from Gemini's explicit ambiguity prompt (if any)
  let ambiguity = normalizeAmbiguity(rawAmbiguity, wallets);
  const sourceIsCredit = wallets.some(
    (w) => w.id === next.wallet_id && (w.type === 'credit_card' || w.type === 'paylater')
  );
  if (ambiguity && !isAmbiguousShopeeText(text) && !isAmbiguousShopeeText(rawWalletName)) {
    if (payingWithCredit && next.type === 'expense' && sourceIsCredit) {
      ambiguity = null;
    } else if (
      isReceipt &&
      next.type === 'expense' &&
      sourceIsCredit &&
      /tagihan|dibayar dari dompet mana/i.test(ambiguity.question)
    ) {
      ambiguity = null;
    }
  }

  // 3. Deterministic safeguard: bare "spay" or "shopee" MUST ask ShopeePay vs SPayLater
  const shopeeOptions = findShopeeAmbiguityOptions(wallets);
  if (
    shopeeOptions &&
    (isAmbiguousShopeeText(text) ||
      isAmbiguousShopeeText(rawWalletName) ||
      isAmbiguousShopeeText(rawDestWalletName))
  ) {
    const field: 'wallet' | 'destination_wallet' =
      next.type === 'transfer' &&
      (isAmbiguousShopeeText(rawDestWalletName) ||
        /\b(ke|tagihan|bayar|lunasi)\s+(spay|shopee)\b/i.test(text))
        ? 'destination_wallet'
        : 'wallet';

    ambiguity = {
      is_ambiguous: true,
      field,
      question: `Kamu maksud ${shopeeOptions.join(' atau ')}?`,
      options: shopeeOptions,
    };
  }

  // 4. Deterministic safeguard: debt repayment to CC/PayLater without specifying source bank/wallet
  const isCreditTransfer =
    next.type === 'transfer' &&
    Boolean(
      next.destination_wallet_id &&
        wallets.some(
          (w) =>
            w.id === next.destination_wallet_id &&
            (w.type === 'credit_card' || w.type === 'paylater')
        )
    );

  if (
    !ambiguity &&
    !isRevision &&
    !payingWithCredit &&
    isCreditTransfer &&
    !mentionsAnyLiquidWallet(text, wallets)
  ) {
    const liquidOptions = wallets
      .filter((w) => isLiquidWalletType(w.type))
      .map((w) => w.name)
      .slice(0, 6);

    if (liquidOptions.length >= 2) {
      ambiguity = {
        is_ambiguous: true,
        field: 'wallet',
        question: `Pembayaran tagihan ${next.destination_wallet_name ?? ''} dibayar dari dompet mana?`,
        options: liquidOptions,
      };
    }
  }

  return { draft: next, ambiguity };
}

async function generateGeminiJsonWithRetry(
  ai: GoogleGenAI,
  params: Omit<Parameters<typeof ai.models.generateContent>[0], 'model'>
) {
  const MAX_RETRIES = 2;
  const RETRY_DELAY_MS = 1000;

  let response: Awaited<ReturnType<typeof ai.models.generateContent>> | null = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      response = await ai.models.generateContent({
        model: process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite',
        ...params,
      });
      break;
    } catch (err) {
      const canRetry = attempt < MAX_RETRIES && isTransientGeminiError(err);
      if (!canRetry) {
        throw err;
      }
      console.warn(
        `Gemini API transient error (attempt ${attempt + 1}/${MAX_RETRIES + 1}), retrying in ${RETRY_DELAY_MS}ms:`,
        err instanceof Error ? err.message : String(err)
      );
      await sleep(RETRY_DELAY_MS);
    }
  }

  if (!response) {
    throw new Error('Respons AI kosong saat memproses permintaan.');
  }

  return response;
}

export async function routeTelegramMessageWithGemini(
  text: string,
  wallets: Wallet[],
  categories: Category[],
  recentTransactions: RecentTransactionContext[],
  activePendingDraft?: ActivePendingDraftContext | null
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

  const ambiguityMetaText =
    activePendingDraft?.source_kind === 'resolve_ambiguity'
      ? `\n- sumber: klarifikasi ambiguitas bot sebelumnya${
          activePendingDraft.ambiguity_question
            ? `\n- pertanyaan_bot: "${activePendingDraft.ambiguity_question}"`
            : ''
        }${
          activePendingDraft.ambiguity_options?.length
            ? `\n- opsi_bot: ${activePendingDraft.ambiguity_options.map((o) => `"${o}"`).join(', ')}`
            : ''
        }${activePendingDraft.raw_input ? `\n- input_awal: "${activePendingDraft.raw_input}"` : ''}`
      : '';

  const pendingDraftText = activePendingDraft
    ? `ADA DRAF PENDING AKTIF (< 15 menit terakhir):
- id: "${activePendingDraft.id}"
- judul: "${activePendingDraft.title}"
- nominal: ${Math.round(activePendingDraft.amount)}
- tipe: ${activePendingDraft.type}
- dompet_sumber: "${activePendingDraft.wallet_name}"
- dompet_tujuan: ${activePendingDraft.destination_wallet_name ? `"${activePendingDraft.destination_wallet_name}"` : 'null'}
- kategori: ${activePendingDraft.category_name ? `"${activePendingDraft.category_name}"` : 'null'}
- tanggal: ${activePendingDraft.transaction_date}${ambiguityMetaText}

Jika pesan pengguna terlihat seperti KOREKSI/REVISI/KLARIFIKASI atas draf pending di atas (misalnya: "ambil dari bca", "bukan, itu ke spaylater", "ganti nominal 30rb", "ubah kategori ke makan", "pakai gopay aja", "tanggalnya kemarin", "judulnya kopi susu", "ini bukan tagihan kartu kredit tapi pembelian pake kartu kredit", "bukan transfer, itu belanja pake cc"), WAJIB klasifikasikan sebagai intent = "revise_pending" dan isi HANYA field yang diubah (boleh null untuk field yang tidak diubah). Jangan meminta ulang nominal jika user hanya merevisi dompet/kategori/judul/tipe.
Jika kamu mengubah tipe draf dari "transfer" menjadi "expense" atau "income", WAJIB juga pilih "category_name" yang paling cocok berdasarkan judul dari daftar kategori yang tersedia, dan set ambiguity.is_ambiguous = false bila dompet sudah jelas.`
    : '(Tidak ada draf pending aktif saat ini)';

  const ai = new GoogleGenAI({ apiKey });

  const prompt = `Kamu adalah router AI cerdas berbahasa Indonesia untuk aplikasi keuangan pribadi "Kantongin".
Tanggal hari ini (Asia/Jakarta): ${today}

Tugasmu: Klasifikasikan pesan Telegram pengguna ke tepat SATU intent dan ekstrak field JSON sesuai skema.

${pendingDraftText}

Daftar Intent:
1. "log_transaction": mencatat transaksi baru (pengeluaran, pemasukan, transfer antar dompet, atau bayar tagihan CC/PayLater).
   Contoh: "mie ayam 25k shopeepay", "gojek kantor 18rb", "netflix 186rb cc", "bayar makan pakai cc 150rb", "gesek cc 500rb beli sepatu", "gaji 10jt bca", "transfer 1jt bca ke blu", "bayar tagihan spaylater 1,2jt pakai bca".
2. "revise_pending": merevisi atau mengklarifikasi draf transaksi pending aktif (termasuk draf klarifikasi ambiguitas) yang dibuat < 15 menit lalu.
   Contoh: "ambil dari bca", "bukan, itu ke spaylater", "ganti nominal 30rb", "ubah kategori ke makan", "ini bukan tagihan kartu kredit tapi pembelian pake kartu kredit".
3. "update_budget": mengubah batas budget bulanan kategori yang sudah ada.
   Contoh: "ubah budget makan jadi 2jt", "set budget kopi 300k".
   Isi: category_name, budget_limit.
4. "create_category": membuat kategori baru.
   Contoh: "tambah kategori skincare 300k keinginan", "buat kategori olahraga 250rb kebutuhan".
   Isi: category_name, bucket ("kebutuhan" | "keinginan" | "tabungan"), budget_limit, icon (pilih satu dari: ${SUPPORTED_CATEGORY_ICONS.join(', ')}).
5. "delete_category": menghapus kategori yang sudah ada.
   Isi: category_name.
6. "delete_transaction": menghapus transaksi yang sudah tercatat.
   Isi: delete_latest, matched_transaction_id, transaction_query.
7. "reconcile_wallet": menyesuaikan/koreksi saldo dompet ke angka target tertentu.
   Isi: wallet_name, target_balance.
8. "create_installment": mencatat cicilan baru (bukan transaksi harian biasa).
   Contoh: "cicilan hp 6jt cc 6x jatuh tempo tgl 20", "cicil laptop 12jt bca 12 bulan jt tgl 15", "cicilan motor 500rb/bln 10x spaylater tgl 5", "spaylater rutin 1467933 9x".
   Isi: title (nama barang/cicilan), wallet_name, total_amount (jika disebut total tanpa "/bln" / "per bulan"), monthly_amount (jika disebut "/bln" / "per bulan"; jika yang disebut hanya total, isi null atau total_amount / total_months — JANGAN menyalin total_amount ke monthly_amount!), total_months (tenor jumlah bulan), paid_months (default 0 jika tidak disebut), due_day (tanggal jatuh tempo 1-31, default 1 jika tidak disebut), notes (opsional).

ATURAN KETAT "transfer" VS "expense" (WAJIB):
- Set transaction_type = "transfer" HANYA jika dompet tujuan adalah salah satu dompet MILIK PENGGUNA SENDIRI di daftar dompet (${wallets.map((w) => w.name).join(', ')}), termasuk pembayaran tagihan Kartu Kredit / SPayLater.
- Jika pengguna mengirim uang ke ORANG LAIN, merchant, keluarga, pemilik kos, atau bank eksternal yang TIDAK ADA di daftar dompet (mis. "tf ke mama 500k", "transfer bayar kos 1,5jt bca", "tf seabank/mandiri/bri"):
  WAJIB set transaction_type = "expense", wallet_name = bank/dompet sumber (contoh "BCA"), destination_wallet_name = null, dan pilih category_name yang paling cocok (contoh "Keluarga & Orang Tua" jika tersedia).
- Jika pesan menyebut biaya admin / BI-FAST (mis. "tf mama 300k admin 2500"), set amount = 300000 + 2500 = 302500 dan sebutkan biaya admin di ai_note.

ATURAN BELANJA PAKAI CC / PAYLATER VS BAYAR TAGIHAN CC / PAYLATER (SANGAT PENTING):
- BELANJA / PEMBAYARAN PAKAI Kartu Kredit atau SPayLater (transaction_type = "expense"):
  Frasa seperti "bayar dengan cc", "bayar pakai cc", "bayar pake cc", "pake kartu kredit", "gesek cc", "beli ... cc", "makan ... cc", "bayar tagihan listrik pakai cc":
  WAJIB set transaction_type = "expense", wallet_name = "Kartu Kredit" (atau "SPayLater"), destination_wallet_name = null, pilih category_name yang cocok, dan set ambiguity.is_ambiguous = false.
  JANGAN PERNAH diklasifikasikan sebagai "transfer" dan JANGAN PERNAH bertanya "dibayar dari dompet mana?".
- BAYAR TAGIHAN / MELUNASI UTANG Kartu Kredit atau SPayLater (transaction_type = "transfer"):
  HANYA jika pengguna secara eksplisit melunasi utang/tagihan kartu (mis. "bayar tagihan cc", "bayar hutang cc", "lunasin kartu kredit", "bayar bill spaylater", atau pesan berdiri sendiri seperti "bayar kartu kredit 500rb" / "bayar cc 500k dari bca" TANPA merchant/barang yang dibeli dan TANPA kata "dengan"/"pakai"/"pake" sebelum nama kartu):
  WAJIB set transaction_type = "transfer", wallet_name = bank/dompet sumber (contoh "BCA"), destination_wallet_name = "SPayLater" atau "Kartu Kredit", category_name = null.
  JANGAN dicatat sebagai "expense" agar tidak double-counting.

ATURAN AMBIGUITAS (SANGAT PENTING — JANGAN MENEBAK):
- Jika pengguna hanya menyebut "spay" atau "shopee" TANPA jelas menyebut "ShopeePay" atau "SPayLater", JANGAN menebak!
  Set ambiguity = { is_ambiguous: true, field: "wallet" (atau "destination_wallet" jika transfer ke sana), question: "Kamu maksud ShopeePay atau SPayLater?", options: ["ShopeePay", "SPayLater"] }.
- HANYA untuk kasus BAYAR TAGIHAN / PELUNASAN UTANG CC/PayLater (bukan pembelian pakai CC/PayLater!) yang TIDAK menyebut bank/dompet pembayar (mis. "bayar tagihan spaylater 1,2jt" atau "bayar kartu kredit 500rb"):
  Set ambiguity = { is_ambiguous: true, field: "wallet", question: "Pembayaran tagihan ini diambil dari dompet mana?", options: [<daftar dompet bank/ewallet yang tersedia>] }.
- Jika tidak ambigu (termasuk semua pembelian yang memakai CC/SPayLater), set ambiguity = { is_ambiguous: false, field: "wallet", question: "", options: [] }.

Daftar Dompet yang tersedia:
${walletNames}

Aturan pemetaan alias dompet yang JELAS:
- "shopeepay" / "shopee pay" -> "ShopeePay"
- "spaylater" / "spay later" / "paylater" / "pay later" / "spl" -> "SPayLater"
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

Pesan pengguna:
"${text}"`;

  const response = await generateGeminiJsonWithRetry(ai, {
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
              'revise_pending',
              'update_budget',
              'create_category',
              'delete_category',
              'delete_transaction',
              'reconcile_wallet',
              'create_installment',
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
          total_amount: { type: Type.NUMBER, nullable: true },
          monthly_amount: { type: Type.NUMBER, nullable: true },
          total_months: { type: Type.NUMBER, nullable: true },
          paid_months: { type: Type.NUMBER, nullable: true },
          due_day: { type: Type.NUMBER, nullable: true },
          notes: { type: Type.STRING, nullable: true },
          ambiguity: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              is_ambiguous: { type: Type.BOOLEAN },
              field: { type: Type.STRING, enum: ['wallet', 'destination_wallet'] },
              question: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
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

  if (intent === 'revise_pending' && activePendingDraft) {
    const nextType: TransactionType =
      parsed.transaction_type === 'income' ||
      parsed.transaction_type === 'transfer' ||
      parsed.transaction_type === 'expense'
        ? parsed.transaction_type
        : activePendingDraft.type;

    const rawAmt = Number(parsed.amount);
    const nextAmount =
      parsed.amount !== null &&
      parsed.amount !== undefined &&
      Number.isFinite(rawAmt) &&
      rawAmt > 0
        ? Math.round(rawAmt)
        : Math.round(activePendingDraft.amount);

    const nextDate =
      typeof parsed.transaction_date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.transaction_date)
        ? parsed.transaction_date
        : activePendingDraft.transaction_date;

    const nextTitle =
      parsed.title && parsed.title.trim()
        ? parsed.title.trim().slice(0, 120)
        : activePendingDraft.title;

    const matchedWallet = parsed.wallet_name
      ? matchWalletByName(parsed.wallet_name, wallets)
      : null;
    let nextWalletId = matchedWallet?.id ?? activePendingDraft.wallet_id;
    let nextWalletName = matchedWallet?.name ?? activePendingDraft.wallet_name;

    if (
      nextType === 'expense' &&
      activePendingDraft.type === 'transfer' &&
      !matchedWallet &&
      isPayingWithCreditCard(text)
    ) {
      const creditWallet =
        matchCreditWalletFromText(text, wallets) ??
        wallets.find(
          (w) =>
            w.id === activePendingDraft.destination_wallet_id &&
            (w.type === 'credit_card' || w.type === 'paylater')
        ) ??
        null;
      if (creditWallet) {
        nextWalletId = creditWallet.id;
        nextWalletName = creditWallet.name;
      }
    }

    const matchedDest = parsed.destination_wallet_name
      ? matchWalletByName(parsed.destination_wallet_name, wallets)
      : null;
    const nextDestId =
      nextType === 'transfer'
        ? (matchedDest?.id ?? activePendingDraft.destination_wallet_id)
        : null;
    const nextDestName =
      nextType === 'transfer'
        ? (matchedDest?.name ?? activePendingDraft.destination_wallet_name)
        : null;

    let nextCatId = nextType === 'transfer' ? null : activePendingDraft.category_id;
    let nextCatName = nextType === 'transfer' ? null : activePendingDraft.category_name;
    if (nextType !== 'transfer' && parsed.category_name) {
      const cat = matchCategoryExactOrPartial(parsed.category_name, categories);
      if (cat) {
        nextCatId = cat.id;
        nextCatName = cat.name;
      }
    }
    if (nextType !== 'transfer' && !nextCatId) {
      const fallbackCat = matchCategoryByName(parsed.category_name || nextTitle, nextType, categories);
      nextCatId = fallbackCat?.id ?? null;
      nextCatName = fallbackCat?.name ?? null;
    }

    const revisionNote = parsed.ai_note?.trim()
      ? parsed.ai_note.trim()
      : `Direvisi dari pesan: "${text.slice(0, 60)}"`;

    const mergedDraft: MatchedTransactionDraft = {
      title: nextTitle,
      amount: nextAmount,
      type: nextType,
      wallet_id: nextWalletId,
      wallet_name: nextWalletName,
      destination_wallet_id: nextDestId,
      destination_wallet_name: nextDestName,
      category_id: nextCatId,
      category_name: nextCatName,
      transaction_date: nextDate,
      ai_note: revisionNote,
    };

    const guarded = applyDebtRepaymentAndAmbiguityGuards({
      text,
      draft: mergedDraft,
      wallets,
      categories,
      rawAmbiguity: parsed.ambiguity,
      isRevision: true,
      isReceipt: false,
      rawWalletName: parsed.wallet_name,
      rawDestWalletName: parsed.destination_wallet_name,
    });

    return {
      intent: 'revise_pending',
      transaction_id: activePendingDraft.id,
      transaction: guarded.draft,
      ambiguity: guarded.ambiguity,
    };
  }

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

  if (intent === 'create_installment') {
    const fallbackWallet =
      wallets.find((w) => w.type === 'credit_card' || w.type === 'paylater') ?? wallets[0];
    if (!fallbackWallet) {
      throw new Error('Belum ada dompet di database Supabase.');
    }

    const name = (parsed.title ?? parsed.notes ?? '').trim().slice(0, 100);
    if (!name) {
      throw new Error('Nama cicilan belum terbaca.');
    }

    const totalMonths = Math.round(Number(parsed.total_months ?? 0));
    if (!Number.isFinite(totalMonths) || totalMonths < 1) {
      throw new Error('Tenor cicilan (jumlah bulan) belum terbaca.');
    }

    const rawTotal = Number(parsed.total_amount ?? parsed.amount ?? 0);
    const rawMonthly = Number(parsed.monthly_amount ?? 0);
    let totalAmount = Number.isFinite(rawTotal) && rawTotal > 0 ? Math.round(rawTotal) : 0;
    let monthlyAmount = Number.isFinite(rawMonthly) && rawMonthly > 0 ? Math.round(rawMonthly) : 0;

    const mentionsPerMonth =
      /(\/\s*(bln|bulan)|per\s*bulan|tiap\s*bulan|setiap\s*bulan|sebulan|bulanan)/i.test(text);

    if (totalMonths > 1) {
      if (totalAmount > 0 && monthlyAmount > 0) {
        if (
          monthlyAmount === totalAmount ||
          Math.abs(monthlyAmount * totalMonths - totalAmount) >
            Math.max(totalAmount * 0.15, totalMonths * 1000)
        ) {
          if (mentionsPerMonth) {
            totalAmount = Math.round(monthlyAmount * totalMonths);
          } else {
            monthlyAmount = Math.round(totalAmount / totalMonths);
          }
        }
      } else if (totalAmount <= 0 && monthlyAmount > 0) {
        if (mentionsPerMonth) {
          totalAmount = Math.round(monthlyAmount * totalMonths);
        } else {
          totalAmount = monthlyAmount;
          monthlyAmount = Math.round(totalAmount / totalMonths);
        }
      } else if (monthlyAmount <= 0 && totalAmount > 0) {
        monthlyAmount = Math.round(totalAmount / totalMonths);
      }
    } else {
      if (totalAmount <= 0 && monthlyAmount > 0) {
        totalAmount = monthlyAmount;
      } else if (monthlyAmount <= 0 && totalAmount > 0) {
        monthlyAmount = totalAmount;
      }
    }

    if (totalAmount <= 0 || monthlyAmount <= 0) {
      throw new Error('Nominal cicilan tidak ditemukan atau bernilai 0.');
    }

    const matchedWallet = matchWalletByName(parsed.wallet_name, wallets) ?? fallbackWallet;
    const rawDueDay = Math.round(Number(parsed.due_day ?? matchedWallet.due_date ?? 1));
    const dueDay = Number.isFinite(rawDueDay) ? Math.min(31, Math.max(1, rawDueDay)) : 1;
    const rawPaid = Math.round(Number(parsed.paid_months ?? 0));
    const paidMonths = Number.isFinite(rawPaid)
      ? Math.min(totalMonths, Math.max(0, rawPaid))
      : 0;

    return {
      intent: 'create_installment',
      installment: {
        name,
        wallet_id: matchedWallet.id,
        wallet_name: matchedWallet.name,
        total_amount: totalAmount,
        monthly_amount: monthlyAmount,
        total_months: totalMonths,
        paid_months: paidMonths,
        due_day: dueDay,
        notes: parsed.notes?.trim() || null,
      },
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
  if (!matchWalletByName(parsed.wallet_name, wallets) && !isAmbiguousShopeeText(parsed.wallet_name)) {
    notes.push(`Dompet default: ${matchedWallet.name}`);
  }

  const initialDraft: MatchedTransactionDraft = {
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
  };

  const guarded = applyDebtRepaymentAndAmbiguityGuards({
    text,
    draft: initialDraft,
    wallets,
    categories,
    rawAmbiguity: parsed.ambiguity,
    isRevision: false,
    isReceipt: false,
    rawWalletName: parsed.wallet_name,
    rawDestWalletName: parsed.destination_wallet_name,
  });

  const finalDraft =
    !guarded.ambiguity &&
    guarded.draft.type === 'transfer' &&
    (!guarded.draft.destination_wallet_id ||
      guarded.draft.destination_wallet_id === guarded.draft.wallet_id)
      ? downgradeInvalidTransferToExpense(guarded.draft, categories)
      : guarded.draft;

  return {
    intent: 'log_transaction',
    transaction: finalDraft,
    ambiguity: guarded.ambiguity,
  };
}

/**
 * Safely downgrades a transfer draft whose destination does not match any owned wallet
 * (or matches the source wallet) into an expense draft with an explanatory ai_note.
 */
export function downgradeInvalidTransferToExpense(
  draft: MatchedTransactionDraft,
  categories: Category[]
): MatchedTransactionDraft {
  const matchedCat = matchCategoryByName(draft.category_name || draft.title, 'expense', categories);
  const noteText = 'Dicatat sebagai pengeluaran karena tujuan di luar dompet milikmu';
  const existingNote = draft.ai_note?.trim() ?? '';
  const aiNote = existingNote.includes(noteText)
    ? existingNote
    : existingNote
      ? `${existingNote} • ${noteText}`
      : noteText;

  return {
    ...draft,
    type: 'expense',
    destination_wallet_id: null,
    destination_wallet_name: null,
    category_id: matchedCat?.id ?? null,
    category_name: matchedCat?.name ?? null,
    ai_note: aiNote,
  };
}

interface RawReceiptResponse {
  title?: string | null;
  amount?: number | null;
  transaction_type?: string | null;
  wallet_name?: string | null;
  destination_wallet_name?: string | null;
  category_name?: string | null;
  transaction_date?: string | null;
  ai_note?: string | null;
  ambiguity?: RawAmbiguity | null;
}

export async function parseReceiptImageWithGemini(params: {
  base64: string;
  mimeType: string;
  caption?: string | null;
  wallets: Wallet[];
  categories: Category[];
}): Promise<{ transaction: MatchedTransactionDraft; ambiguity: AmbiguityPrompt | null }> {
  const { base64, mimeType, caption, wallets, categories } = params;
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
  }

  const fallbackWallet = wallets[0];
  if (!fallbackWallet) {
    throw new Error('Belum ada dompet di database Supabase.');
  }

  const today = getJakartaDateString();
  const walletNames = wallets.map((w) => `${w.name} (${w.type})`).join(', ');
  const categoryNames = categories.map((c) => `${c.name} [${c.bucket}]`).join(', ');
  const cleanCaption = (caption ?? '').trim();

  const prompt = `Kamu adalah asisten OCR keuangan pribadi berbahasa Indonesia untuk aplikasi "Kantongin".
Tanggal hari ini (Asia/Jakarta): ${today}

Tugasmu: Baca foto struk belanja, nota, bukti transfer, atau screenshot pembayaran (QRIS/e-wallet/mobile banking) yang dilampirkan, lalu ekstrak data transaksi dalam format JSON sesuai skema.

${cleanCaption ? `Caption tambahan dari pengguna:\n"${cleanCaption}"` : '(Tidak ada caption tambahan dari pengguna.)'}

ATURAN EKSTRAKSI (WAJIB):
1. "title": Nama merchant/toko + ringkasan singkat (contoh: "Indomaret - Snack & Minuman", "Kopi Tuku", "Transfer ke Mama"). Maksimal 80 karakter.
2. "amount": Total akhir yang benar-benar dibayar dalam Rupiah (bilangan bulat, tanpa titik/koma).
   - Cari: Grand Total, Total Bayar, Total Pembayaran, Total Belanja, Total Tagihan, atau Total Transfer.
   - BIAYA ADMIN TRANSFER / BI-FAST: Jika screenshot bukti transfer bank menampilkan "Amount" / "Nominal" DAN "Fee" / "Biaya Admin" / "Biaya BI-FAST" secara terpisah (contoh: Amount 300.000 + Fee 2.500), WAJIB jumlahkan menjadi 302500! (Jangan menjumlahkan dua kali jika baris "Total" sudah mencakup biaya admin.)
   - ABAIKAN: subtotal sebelum diskon/pajak, nominal diskon saja, uang Tunai/Cash yang diserahkan, dan Kembalian/Change.
   - Jika tidak terbaca sama sekali, isi 0.
3. "transaction_type":
   - "expense" untuk SEMUA foto struk belanja merchant (restoran, kafe, mall, supermarket, toko ritel, makanan, QRIS merchant, langganan), TERMASUK jika struk atau caption menyebut dibayar memakai Kartu Kredit / SPayLater (contoh: "bayar dengan cc", "bayar pakai cc", "bayar pake cc", "pake kartu kredit", "gesek cc", "cc", "spaylater", Visa/Mastercard)! Untuk kasus ini, WAJIB set wallet_name = "Kartu Kredit" (atau "SPayLater"), destination_wallet_name = null, pilih category_name yang cocok, dan set ambiguity.is_ambiguous = false.
   - "expense" juga untuk bukti transfer bank ("Transfer Successful", BI-FAST, Virtual Account) ke ORANG LAIN, merchant, keluarga, pemilik kos, atau bank eksternal yang TIDAK ADA di daftar dompet (contoh caption "kasih mama", "bayar kos", atau bank luar seperti SeaBank/Mandiri/BRI).
   - "transfer" HANYA jika gambar benar-benar bukti transfer ke salah satu dompet MILIK PENGGUNA SENDIRI di daftar dompet (${wallets.map((w) => w.name).join(', ')}), ATAU bukti transfer pembayaran tagihan/pelunasan utang Kartu Kredit / SPayLater (BUKAN struk merchant) / caption eksplisit seperti "bayar tagihan cc", "lunasin kartu kredit", "bayar bill spaylater".
   - "income" untuk bukti uang masuk / transfer diterima / gaji masuk.
4. "wallet_name":
   - Deteksi dari branding screenshot / metode pembayaran pada struk (m-BCA / myBCA -> "BCA", Blu -> "Blu", GoPay -> "GoPay", ShopeePay -> "ShopeePay", SPayLater -> "SPayLater", Kartu Kredit / Visa / Mastercard -> "Kartu Kredit") atau dari caption.
   - Jika metode bayar di struk hanya tertulis umum (misal tunai tanpa info dompet, atau logo tidak jelas) dan TIDAK disebut di caption, biarkan null.
   - Jika caption atau struk hanya menulis ambigu "spay" / "shopee" tanpa jelas ShopeePay atau SPayLater, JANGAN menebak! Set ambiguity.
5. "destination_wallet_name": Isi hanya jika "transaction_type" = "transfer" dan tujuan benar-benar ada di daftar dompet milik pengguna (contoh: SPayLater, Kartu Kredit, Blu, GoPay, BCA). Selain itu WAJIB null.
6. "category_name": Pilih kategori paling cocok dari daftar kategori di bawah (contoh: untuk transfer ke orang tua/keluarga pilih kategori keluarga seperti "Keluarga & Orang Tua" jika ada). Untuk "transfer" antar dompet sendiri, isi null.
7. "transaction_date": Format YYYY-MM-DD jika tanggal terlihat jelas pada struk/screenshot. Jika tidak jelas atau tidak ada, gunakan "${today}".
8. "ai_note": Ringkasan singkat berbahasa Indonesia tentang apa yang terbaca dari struk/screenshot (daftar item utama, merchant, metode bayar, dan WAJIB sebutkan rincian biaya admin / BI-FAST bila ada, contoh: "Nominal Rp300.000 + biaya BI-FAST Rp2.500").

ATURAN AMBIGUITAS:
- Jika pengguna atau struk hanya menyebut "spay" atau "shopee" tanpa jelas ShopeePay atau SPayLater:
  Set ambiguity = { is_ambiguous: true, field: "wallet" (atau "destination_wallet"), question: "Kamu maksud ShopeePay atau SPayLater?", options: ["ShopeePay", "SPayLater"] }.
- Jika dompet sumber pembayaran tidak terlihat di struk dan tidak disebutkan di caption:
  Set ambiguity = { is_ambiguous: true, field: "wallet", question: "Dompet pembayaran tidak terlihat jelas di struk. Dibayar pakai dompet mana?", options: [<daftar nama dompet>] }.
- Jika caption atau struk sudah jelas menyebut CC/Kartu Kredit/SPayLater untuk pembelian merchant, JANGAN bertanya "Pembayaran tagihan dibayar dari dompet mana?" — set ambiguity = { is_ambiguous: false, field: "wallet", question: "", options: [] }.
- Jika sudah jelas, set ambiguity = { is_ambiguous: false, field: "wallet", question: "", options: [] }.

Daftar Dompet yang tersedia:
${walletNames}

Daftar Kategori yang tersedia:
${categoryNames}`;

  const ai = new GoogleGenAI({ apiKey });
  const response = await generateGeminiJsonWithRetry(ai, {
    contents: [
      {
        role: 'user',
        parts: [
          {
            inlineData: {
              mimeType,
              data: base64,
            },
          },
          { text: prompt },
        ],
      },
    ],
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          amount: { type: Type.NUMBER },
          transaction_type: {
            type: Type.STRING,
            enum: ['expense', 'income', 'transfer'],
          },
          wallet_name: { type: Type.STRING, nullable: true },
          destination_wallet_name: { type: Type.STRING, nullable: true },
          category_name: { type: Type.STRING, nullable: true },
          transaction_date: { type: Type.STRING, nullable: true },
          ai_note: { type: Type.STRING, nullable: true },
          ambiguity: {
            type: Type.OBJECT,
            nullable: true,
            properties: {
              is_ambiguous: { type: Type.BOOLEAN },
              field: { type: Type.STRING, enum: ['wallet', 'destination_wallet'] },
              question: { type: Type.STRING },
              options: {
                type: Type.ARRAY,
                items: { type: Type.STRING },
              },
            },
          },
        },
        required: ['title', 'amount', 'transaction_type'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('Respons AI kosong saat membaca foto struk.');
  }

  const parsed = JSON.parse(rawText) as RawReceiptResponse;
  const amount = Math.max(0, Math.round(Number(parsed.amount ?? 0)));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error(
      'Total pembayaran tidak terbaca jelas dari gambar. Pastikan angka total terlihat atau tulis nominalnya di caption.'
    );
  }

  const txType: TransactionType =
    parsed.transaction_type === 'income' || parsed.transaction_type === 'transfer'
      ? parsed.transaction_type
      : 'expense';

  const validDate =
    typeof parsed.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(parsed.transaction_date)
      ? parsed.transaction_date
      : today;

  const exactWalletMatch = matchWalletByName(parsed.wallet_name, wallets);
  const captionCreditMatch = isPayingWithCreditCard(cleanCaption)
    ? matchCreditWalletFromText(cleanCaption, wallets)
    : null;
  const matchedWallet = exactWalletMatch ?? captionCreditMatch ?? fallbackWallet;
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

  const initialDraft: MatchedTransactionDraft = {
    title: (parsed.title ?? '').trim().slice(0, 120) || 'Transaksi Foto Struk',
    amount,
    type: txType,
    wallet_id: matchedWallet.id,
    wallet_name: matchedWallet.name,
    destination_wallet_id: matchedDest?.id ?? null,
    destination_wallet_name: matchedDest?.name ?? null,
    category_id: matchedCategory?.id ?? null,
    category_name: matchedCategory?.name ?? null,
    transaction_date: validDate,
    ai_note: notes.length > 0 ? notes.join(' • ') : 'Dibaca dari foto struk/bukti pembayaran',
  };

  const guarded = applyDebtRepaymentAndAmbiguityGuards({
    text: cleanCaption,
    draft: initialDraft,
    wallets,
    categories,
    rawAmbiguity: parsed.ambiguity,
    isRevision: false,
    isReceipt: true,
    rawWalletName: parsed.wallet_name,
    rawDestWalletName: parsed.destination_wallet_name,
  });

  const hasResolvedWallet = Boolean(
    exactWalletMatch || captionCreditMatch || guarded.draft.wallet_id !== initialDraft.wallet_id
  );
  let finalAmbiguity = guarded.ambiguity;
  if (!finalAmbiguity && !hasResolvedWallet && wallets.length >= 2) {
    finalAmbiguity = {
      is_ambiguous: true,
      field: 'wallet',
      question: 'Dompet pembayaran tidak terlihat jelas di struk. Dibayar pakai dompet mana?',
      options: wallets.map((w) => w.name).slice(0, 6),
    };
  }

  const finalDraft =
    !finalAmbiguity &&
    guarded.draft.type === 'transfer' &&
    (!guarded.draft.destination_wallet_id ||
      guarded.draft.destination_wallet_id === guarded.draft.wallet_id)
      ? downgradeInvalidTransferToExpense(guarded.draft, categories)
      : guarded.draft;

  return {
    transaction: finalDraft,
    ambiguity: finalAmbiguity,
  };
}
