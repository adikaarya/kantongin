import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { enrichTransactions } from '@/lib/dashboard-helpers';
import { getJakartaDateString } from '@/lib/format';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { Category, Transaction, TransactionType, Wallet } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const { searchParams } = new URL(request.url);
    const search = (searchParams.get('search') ?? '').trim().toLowerCase();
    const walletId = searchParams.get('wallet_id') ?? '';
    const typeFilter = searchParams.get('type') ?? '';
    const bucketFilter = searchParams.get('bucket') ?? '';
    const statusFilter = searchParams.get('status') ?? '';

    const supabase = getSupabaseAdmin();
    let txQuery = supabase
      .from('transactions')
      .select('*')
      .order('transaction_date', { ascending: false })
      .order('id', { ascending: false })
      .limit(300);

    if (statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'discarded') {
      txQuery = txQuery.eq('status', statusFilter);
    } else {
      txQuery = txQuery.neq('status', 'discarded');
    }

    if (typeFilter === 'expense' || typeFilter === 'income' || typeFilter === 'transfer') {
      txQuery = txQuery.eq('type', typeFilter);
    }

    const [txRes, walletsRes, categoriesRes] = await Promise.all([
      txQuery,
      supabase.from('wallets').select('*').order('name', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    const firstError = txRes.error || walletsRes.error || categoriesRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const wallets = (walletsRes.data ?? []) as Wallet[];
    const categories = (categoriesRes.data ?? []) as Category[];

    let transactions = enrichTransactions(
      (txRes.data ?? []) as Transaction[],
      wallets,
      categories
    );

    if (walletId) {
      transactions = transactions.filter(
        (tx) => tx.wallet_id === walletId || tx.destination_wallet_id === walletId
      );
    }
    if (bucketFilter) {
      transactions = transactions.filter((tx) => tx.category_bucket === bucketFilter);
    }
    if (search) {
      transactions = transactions.filter(
        (tx) =>
          tx.title.toLowerCase().includes(search) ||
          tx.wallet_name.toLowerCase().includes(search) ||
          (tx.destination_wallet_name?.toLowerCase().includes(search) ?? false) ||
          (tx.category_name?.toLowerCase().includes(search) ?? false) ||
          (tx.raw_input?.toLowerCase().includes(search) ?? false)
      );
    }

    return NextResponse.json({ transactions, wallets, categories });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat transaksi.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const title = typeof body.title === 'string' ? body.title.trim() : '';
    const amount = Number(body.amount);
    const type: TransactionType =
      body.type === 'income' || body.type === 'transfer' ? body.type : 'expense';
    const wallet_id = typeof body.wallet_id === 'string' ? body.wallet_id : '';
    const destination_wallet_id =
      type === 'transfer' && typeof body.destination_wallet_id === 'string' && body.destination_wallet_id
        ? body.destination_wallet_id
        : null;
    const category_id =
      typeof body.category_id === 'string' && body.category_id.trim()
        ? body.category_id.trim()
        : null;
    const transaction_date =
      typeof body.transaction_date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.transaction_date)
        ? body.transaction_date
        : getJakartaDateString();

    if (!title) {
      return NextResponse.json({ error: 'Judul transaksi wajib diisi.' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Nominal harus lebih dari 0.' }, { status: 400 });
    }
    if (!wallet_id) {
      return NextResponse.json({ error: 'Pilih dompet sumber.' }, { status: 400 });
    }
    if (type === 'transfer') {
      if (!destination_wallet_id) {
        return NextResponse.json(
          { error: 'Dompet tujuan wajib dipilih untuk transaksi transfer.' },
          { status: 400 }
        );
      }
      if (destination_wallet_id === wallet_id) {
        return NextResponse.json(
          { error: 'Dompet sumber dan tujuan tidak boleh sama.' },
          { status: 400 }
        );
      }
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('transactions')
      .insert({
        title,
        amount: Math.round(amount),
        type,
        wallet_id,
        destination_wallet_id,
        category_id,
        transaction_date,
        status: 'approved',
        source: 'web',
        raw_input: null,
        ai_note: null,
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ transaction: data }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menambah transaksi.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
