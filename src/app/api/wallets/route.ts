import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { enrichSubscriptions } from '@/lib/dashboard-helpers';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type {
  Category,
  RecurringSubscription,
  WalletBalance,
  WalletType,
} from '@/types/finance';

export const dynamic = 'force-dynamic';

const VALID_WALLET_TYPES: WalletType[] = ['bank', 'ewallet', 'cash', 'credit_card', 'paylater'];

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const [walletsRes, subsRes, categoriesRes] = await Promise.all([
      supabase.from('wallet_balances').select('*').order('name', { ascending: true }),
      supabase.from('recurring_subscriptions').select('*').order('billing_day', { ascending: true }),
      supabase.from('categories').select('*').order('name', { ascending: true }),
    ]);

    const firstError = walletsRes.error || subsRes.error || categoriesRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const wallets = (walletsRes.data ?? []) as WalletBalance[];
    const categories = (categoriesRes.data ?? []) as Category[];
    const subscriptions = enrichSubscriptions(
      (subsRes.data ?? []) as RecurringSubscription[],
      wallets,
      categories
    );

    return NextResponse.json({ wallets, subscriptions, categories });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat dompet.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const body = (await request.json()) as Record<string, unknown>;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const type = typeof body.type === 'string' ? (body.type as WalletType) : null;

    if (!name) {
      return NextResponse.json({ error: 'Nama dompet wajib diisi.' }, { status: 400 });
    }
    if (!type || !VALID_WALLET_TYPES.includes(type)) {
      return NextResponse.json({ error: 'Tipe dompet tidak valid.' }, { status: 400 });
    }

    const isCredit = type === 'credit_card' || type === 'paylater';
    const initial_balance = Number(body.initial_balance ?? 0);
    const rawLimit = isCredit ? Number(body.credit_limit ?? 0) : 0;
    const credit_limit = Number.isFinite(rawLimit) && rawLimit >= 0 ? rawLimit : 0;
    const rawBilling = body.billing_date !== null && body.billing_date !== undefined && body.billing_date !== ''
      ? Number(body.billing_date)
      : null;
    const billing_date =
      isCredit && rawBilling !== null && Number.isFinite(rawBilling)
        ? Math.min(31, Math.max(1, Math.round(rawBilling)))
        : null;
    const rawDue =
      body.due_date !== null && body.due_date !== undefined && body.due_date !== ''
        ? Number(body.due_date)
        : null;
    const due_date =
      isCredit && rawDue !== null && Number.isFinite(rawDue)
        ? Math.min(31, Math.max(1, Math.round(rawDue)))
        : null;

    const rawNextDue =
      typeof body.next_due_date === 'string' && body.next_due_date.trim()
        ? body.next_due_date.trim()
        : null;
    if (isCredit && rawNextDue && !/^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(rawNextDue)) {
      return NextResponse.json(
        { error: 'next_due_date harus berformat YYYY-MM-DD.' },
        { status: 400 }
      );
    }

    if (!Number.isFinite(initial_balance)) {
      return NextResponse.json({ error: 'Saldo awal harus berupa angka.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const insertPayload: Record<string, unknown> = {
      name,
      type,
      purpose: typeof body.purpose === 'string' && body.purpose.trim() ? body.purpose.trim() : null,
      initial_balance,
      credit_limit,
      billing_date,
      due_date,
      icon: typeof body.icon === 'string' && body.icon.trim() ? body.icon.trim() : null,
    };
    if (isCredit && rawNextDue) {
      insertPayload.next_due_date = rawNextDue;
    }

    const { data, error } = await supabase
      .from('wallets')
      .insert(insertPayload)
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ wallet: data }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menambah dompet.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
