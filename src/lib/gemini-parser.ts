import 'server-only';
import { GoogleGenAI, Type } from '@google/genai';
import type { Category, TransactionType, Wallet } from '@/types/finance';
import { getJakartaDateString } from './format';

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

export function matchCategoryByName(
  rawName: string | null | undefined,
  type: TransactionType,
  categories: Category[]
): Category | null {
  if (type === 'transfer' || !rawName) return null;
  const normalized = rawName.trim().toLowerCase();

  const exact = categories.find((c) => c.name.toLowerCase() === normalized);
  if (exact) return exact;

  const partial = categories.find(
    (c) =>
      c.name.toLowerCase().includes(normalized) ||
      normalized.includes(c.name.toLowerCase())
  );
  if (partial) return partial;

  if (type === 'income') {
    return categories.find((c) => c.bucket === 'pemasukan') ?? null;
  }

  return categories.find((c) => c.bucket !== 'pemasukan') ?? null;
}

export async function parseTransactionWithGemini(
  text: string,
  wallets: Wallet[],
  categories: Category[]
): Promise<MatchedTransactionDraft> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY belum dikonfigurasi.');
  }

  const today = getJakartaDateString();
  const walletNames = wallets.map((w) => `${w.name} (${w.type})`).join(', ');
  const categoryNames = categories.map((c) => `${c.name} [${c.bucket}]`).join(', ');

  const ai = new GoogleGenAI({ apiKey });

  const prompt = `Kamu adalah asisten pencatat keuangan pribadi berbahasa Indonesia untuk aplikasi "Kantongin".
Tanggal hari ini (Asia/Jakarta): ${today}

Ekstrak informasi transaksi dari pesan Telegram berikut ke format JSON sesuai skema.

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

Aturan ekstraksi:
1. Konversi singkatan nominal Indonesia ke angka Rupiah utuh:
   - "25k" / "25rb" / "25ribu" -> 25000
   - "1,5jt" / "1.5jt" / "1,5juta" -> 1500000
   - "500" (jika jelas rupiah ratusan ribu dalam konteks) tetap gunakan konteks masuk akal.
2. Tipe transaksi ("expense" | "income" | "transfer"):
   - Gunakan "transfer" untuk pindah dana antar dompet atau bayar tagihan kartu kredit/paylater.
   - Contoh: "transfer 1jt bca ke blu" -> type: "transfer", wallet_name: "BCA", destination_wallet_name: "Blu", category_name: null.
   - Contoh: "bayar cc 500k dari bca" -> type: "transfer", wallet_name: "BCA", destination_wallet_name: "Kartu Kredit", category_name: null.
   - Gunakan "income" untuk gaji, bonus, terima transfer, fee, cashback, dsb.
   - Selain itu gunakan "expense".
3. Jika pengguna tidak menyebut dompet secara eksplisit, tebak dompet paling masuk akal dari daftar (mis. Gojek -> GoPay, langganan Netflix/Spotify -> Kartu Kredit, lainnya default BCA atau ShopeePay).
4. Untuk "transaction_date", gunakan format YYYY-MM-DD (default "${today}"; jika ada kata "kemarin" kurangi 1 hari).
5. Tulis "ai_note" singkat dalam Bahasa Indonesia hanya jika dompet atau kategori ditebak/dicocokkan dari alias. Jika semuanya sangat eksplisit, boleh null.

Pesan pengguna:
"${text}"`;

  const response = await ai.models.generateContent({
    model: 'gemini-2.5-flash',
    contents: prompt,
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          amount: { type: Type.NUMBER },
          type: {
            type: Type.STRING,
            enum: ['expense', 'income', 'transfer'],
          },
          wallet_name: { type: Type.STRING },
          destination_wallet_name: {
            type: Type.STRING,
            nullable: true,
          },
          category_name: {
            type: Type.STRING,
            nullable: true,
          },
          transaction_date: { type: Type.STRING },
          ai_note: {
            type: Type.STRING,
            nullable: true,
          },
        },
        required: ['title', 'amount', 'type', 'wallet_name', 'transaction_date'],
      },
    },
  });

  const rawText = response.text?.trim();
  if (!rawText) {
    throw new Error('Respons AI kosong saat memproses transaksi.');
  }

  const parsed = JSON.parse(rawText) as Partial<ParsedTransactionDraft>;

  const txType: TransactionType =
    parsed.type === 'income' || parsed.type === 'transfer' ? parsed.type : 'expense';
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
}
