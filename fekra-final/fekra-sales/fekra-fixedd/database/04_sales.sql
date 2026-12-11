-- 04_sales.sql  -  adds the sales features (plans, orders, subscriptions, featured ideas).
-- Run ONCE in the Supabase SQL Editor, BEFORE you upload the new website files.
-- It only ADDS things. Nothing is dropped, deleted or changed in your existing data.

BEGIN;

-- 1. New types.
DO $$ BEGIN CREATE TYPE order_status AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN CREATE TYPE plan_kind AS ENUM ('featured_listing', 'investor_premium');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN CREATE TYPE payment_method AS ENUM ('instapay', 'bank_transfer', 'mobile_wallet');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 2. plans: what you sell, with its price and how long it lasts.
CREATE TABLE IF NOT EXISTS public.plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code VARCHAR(50) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    kind plan_kind NOT NULL,
    price_egp NUMERIC(10, 2) NOT NULL CHECK (price_egp >= 0),
    duration_days INT NOT NULL CHECK (duration_days > 0),
    sort_order INT NOT NULL DEFAULT 0,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. orders: every purchase request. The sales record is kept even if the buyer's account is deleted.
CREATE TABLE IF NOT EXISTS public.orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID REFERENCES public.users(id) ON DELETE SET NULL,
    plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
    idea_id UUID REFERENCES public.business_ideas(id) ON DELETE SET NULL,
    amount_egp NUMERIC(10, 2) NOT NULL CHECK (amount_egp >= 0),
    payment_method payment_method NOT NULL,
    payment_reference VARCHAR(100) NOT NULL CHECK (LENGTH(TRIM(payment_reference)) > 0),
    status order_status NOT NULL DEFAULT 'pending',
    admin_note VARCHAR(300),
    reviewed_by UUID REFERENCES public.users(id) ON DELETE SET NULL,
    reviewed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT orders_review_consistent
        CHECK (
            (status = 'pending' AND reviewed_at IS NULL)
            OR (status <> 'pending' AND reviewed_at IS NOT NULL)
        )
);

-- 4. subscriptions: the Premium periods that were paid for and approved (one per order).
CREATE TABLE IF NOT EXISTS public.subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL REFERENCES public.plans(id) ON DELETE RESTRICT,
    order_id UUID NOT NULL UNIQUE REFERENCES public.orders(id) ON DELETE CASCADE,
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),

    CONSTRAINT subscriptions_dates_valid CHECK (ends_at > starts_at)
);

-- 5. A featured idea is simply an idea with a "featured until" date. Existing ideas stay not featured.
ALTER TABLE public.business_ideas ADD COLUMN IF NOT EXISTS featured_until TIMESTAMPTZ;

-- 6. Keep orders.updated_at current (the function already exists from 02_update.sql).
CREATE OR REPLACE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON public.orders
    FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- 7. Indexes.
CREATE INDEX IF NOT EXISTS idx_orders_user ON public.orders (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_status ON public.orders (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_subscriptions_user ON public.subscriptions (user_id, ends_at DESC);
CREATE INDEX IF NOT EXISTS idx_business_ideas_featured ON public.business_ideas (featured_until)
    WHERE featured_until IS NOT NULL;

-- 8. Row-level security: the public Supabase key cannot read or change these tables.
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscriptions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.plans FROM anon, authenticated;
REVOKE ALL ON public.orders FROM anon, authenticated;
REVOKE ALL ON public.subscriptions FROM anon, authenticated;

-- 9. The starting prices (Egyptian pounds). You can change them any time with an UPDATE, for example:
--    UPDATE plans SET price_egp = 200 WHERE code = 'featured_7';
INSERT INTO public.plans (code, name, description, kind, price_egp, duration_days, sort_order) VALUES
  ('featured_7',    'Featured idea – 7 days',      'Your idea appears first in Explore with a Featured badge for 7 days.', 'featured_listing', 150, 7, 1),
  ('featured_30',   'Featured idea – 30 days',     'The same, for 30 days. Best value for founders.',                      'featured_listing', 400, 30, 2),
  ('premium_month', 'Investor subscription – monthly', 'Unlimited interests and a Premium badge that founders see. Pay each month to keep it active.', 'investor_premium', 200, 30, 3)
ON CONFLICT (code) DO NOTHING;

COMMIT;

-- Check afterwards (optional): this should list 4 plans.
--   SELECT code, price_egp, duration_days FROM plans ORDER BY sort_order;
