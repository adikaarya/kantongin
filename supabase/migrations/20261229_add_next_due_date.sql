-- Kantongin migration: add next_due_date to wallets & installments and expose it in wallet_balances
-- Apply in Supabase SQL Editor (or via Supabase MCP). Safe/idempotent to re-run.

-- 1. Add next_due_date column to wallets and installments
ALTER TABLE public.wallets
  ADD COLUMN IF NOT EXISTS next_due_date DATE;

ALTER TABLE public.installments
  ADD COLUMN IF NOT EXISTS next_due_date DATE;

-- 2. Seed initial next_due_date values and fix spaylater rutin monthly_amount
UPDATE public.wallets
SET next_due_date = '2027-02-01'
WHERE LOWER(name) = 'spaylater';

UPDATE public.wallets
SET next_due_date = '2027-01-04'
WHERE LOWER(name) = 'kartu kredit';

UPDATE public.installments
SET next_due_date = '2027-02-01'
WHERE status = 'active'
  AND wallet_id IN (
    SELECT id FROM public.wallets WHERE LOWER(name) = 'spaylater'
  );

UPDATE public.installments
SET monthly_amount = 163105
WHERE LOWER(name) LIKE '%spaylater rutin%'
  AND monthly_amount > 1000000;

-- 3. Drop and recreate wallet_balances view exposing w.next_due_date
DROP VIEW IF EXISTS public.wallet_balances;

CREATE VIEW public.wallet_balances AS
SELECT
  w.id,
  w.name,
  w.type,
  w.purpose,
  w.initial_balance,
  w.credit_limit,
  w.billing_date,
  w.due_date,
  w.next_due_date,
  w.icon,
  COALESCE(tx.total_income, 0) AS total_income,
  COALESCE(tx.total_expense, 0) AS total_expense,
  w.initial_balance + COALESCE(tx.total_income, 0) - COALESCE(tx.total_expense, 0) AS current_balance,
  CASE
    WHEN w.type IN ('credit_card', 'paylater') THEN
      GREATEST(
        0,
        COALESCE(w.credit_limit, 0) + (w.initial_balance + COALESCE(tx.total_income, 0) - COALESCE(tx.total_expense, 0))
      )
    ELSE NULL
  END AS remaining_limit
FROM public.wallets w
LEFT JOIN (
  SELECT
    wallet_id,
    SUM(CASE WHEN flow = 'in' THEN amount ELSE 0 END) AS total_income,
    SUM(CASE WHEN flow = 'out' THEN amount ELSE 0 END) AS total_expense
  FROM (
    SELECT wallet_id, amount, 'in' AS flow
    FROM public.transactions
    WHERE status = 'approved' AND type = 'income'
    UNION ALL
    SELECT wallet_id, amount, 'out' AS flow
    FROM public.transactions
    WHERE status = 'approved' AND type = 'expense'
    UNION ALL
    SELECT wallet_id, amount, 'out' AS flow
    FROM public.transactions
    WHERE status = 'approved' AND type = 'transfer'
    UNION ALL
    SELECT destination_wallet_id AS wallet_id, amount, 'in' AS flow
    FROM public.transactions
    WHERE status = 'approved' AND type = 'transfer' AND destination_wallet_id IS NOT NULL
  ) ledger
  GROUP BY wallet_id
) tx ON tx.wallet_id = w.id;

GRANT SELECT ON TABLE public.wallet_balances TO service_role;
