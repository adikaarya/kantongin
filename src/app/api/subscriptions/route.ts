import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { enrichSubscriptions } from '@/lib/dashboard-helpers';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { BillingCycle, Category, RecurringSubscription, Wallet } from '@/types/finance';

export const dynamic = 'force-dynamic';

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const [subsRes, walletsRes, categoriesRes] = await Promise.all([
      supabase.from('recurring_subscriptions').select('*').order('billing_day', { ascending: true }),
      supabase.from('wallets').select('*'),
      supabase.from('categories').select('*'),
    ]);

    const firstError = subsRes.error || walletsRes.error || categoriesRes.error;
    if (firstError) {
      return NextResponse.json({ error: firstError.message }, { status: 500 });
    }

    const subscriptions = enrichSubscriptions(
      (subsRes.data ?? []) as RecurringSubscription[],
      (walletsRes.data ?? []) as Wallet[],
      (categoriesRes.data ?? []) as Category[]
    );
    return NextResponse.json({ subscriptions });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat langganan.';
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
    const amount = Number(body.amount);
    const billing_cycle: BillingCycle = body.billing_cycle === 'yearly' ? 'yearly' : 'monthly';
    const billing_day = Math.round(Number(body.billing_day));
    const wallet_id = typeof body.wallet_id === 'string' ? body.wallet_id : '';
    const category_id =
      typeof body.category_id === 'string' && body.category_id.trim()
        ? body.category_id.trim()
        : null;
    const is_active = body.is_active === undefined ? true : Boolean(body.is_active);

    if (!name) {
      return NextResponse.json({ error: 'Nama langganan wajib diisi.' }, { status: 400 });
    }
    if (!Number.isFinite(amount) || amount <= 0) {
      return NextResponse.json({ error: 'Nominal langganan harus lebih dari 0.' }, { status: 400 });
    }
    if (!Number.isFinite(billing_day) || billing_day < 1 || billing_day > 31) {
      return NextResponse.json({ error: 'Tanggal tagihan harus antara 1–31.' }, { status: 400 });
    }
    if (!wallet_id) {
      return NextResponse.json({ error: 'Pilih dompet pembayaran.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('recurring_subscriptions')
      .insert({
        name,
        amount,
        billing_cycle,
        billing_day,
        wallet_id,
        category_id,
        is_active,
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ subscription: data }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menambah langganan.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
