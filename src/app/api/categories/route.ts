import { NextResponse } from 'next/server';
import { isAuthenticated } from '@/lib/auth';
import { getSupabaseAdmin } from '@/lib/supabase-admin';
import type { BucketType } from '@/types/finance';

export const dynamic = 'force-dynamic';

const VALID_BUCKETS: BucketType[] = ['kebutuhan', 'keinginan', 'tabungan', 'pemasukan'];

export async function GET() {
  if (!(await isAuthenticated())) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('categories')
      .select('*')
      .order('name', { ascending: true });

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ categories: data ?? [] });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal memuat kategori.';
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
    const bucket = typeof body.bucket === 'string' ? (body.bucket as BucketType) : null;
    const icon =
      typeof body.icon === 'string' && body.icon.trim() ? body.icon.trim() : 'tag';
    const default_budget = Number(body.default_budget ?? 0);

    if (!name) {
      return NextResponse.json({ error: 'Nama kategori wajib diisi.' }, { status: 400 });
    }
    if (!bucket || !VALID_BUCKETS.includes(bucket)) {
      return NextResponse.json({ error: 'Bucket kategori tidak valid.' }, { status: 400 });
    }
    if (!Number.isFinite(default_budget) || default_budget < 0) {
      return NextResponse.json({ error: 'Budget default harus berupa angka >= 0.' }, { status: 400 });
    }

    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('categories')
      .insert({
        name,
        bucket,
        icon,
        default_budget: Math.round(default_budget),
      })
      .select('*')
      .single();

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({ category: data }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Gagal menambah kategori.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
