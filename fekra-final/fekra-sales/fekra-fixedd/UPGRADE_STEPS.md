# Upgrade steps: adding the sales features (follow this order)

1. BACK UP FIRST
   - GitHub: open the repo, click Code, then Download ZIP.
   - Supabase: Table Editor, export `users` and `business_ideas` as CSV.
2. RUN THE NEW SQL FIRST (once)
   - Supabase > SQL Editor > New query > paste `database/04_sales.sql` > Run.
   - You should see "Success. No rows returned". If asked, choose "Run and enable RLS".
   - Check it: run `SELECT code, price_egp FROM plans ORDER BY sort_order;` (4 rows).
3. SET THE PAYMENT TEXT
   - Vercel > your project > Settings > Environment Variables > add `PAYMENT_INSTRUCTIONS`
     (for example: "Send the amount by InstaPay to name@instapay, then enter the reference in the form.").
4. UPLOAD THE NEW FILES
   - Upload into the same folder as before (`fekra-final/fekra-fixedd`) and commit.
   - Do this AFTER step 2, or the new code will ask for a column that does not exist yet.
5. WAIT FOR VERCEL to show Ready, then test:
   - `/api/plans` shows 4 plans
   - Log in as entrepreneur: publish an idea, open Pricing, choose Featured, send an order
   - Log in as admin: Orders > Approve payment > Sales shows the revenue
   - Log in as investor: the dashboard shows the Free plan; after 5 active interests the 6th is refused
6. IF SOMETHING BREAKS: Vercel > Deployments > open the last good deployment > ... > Instant Rollback.
   Your data is not touched by a rollback.

## If you ALREADY ran the first version of 04_sales.sql

Run this once in the SQL Editor to switch to the 200 EGP monthly subscription (it changes only the plan rows):

    UPDATE plans SET name = 'Investor subscription – monthly', price_egp = 200,
      description = 'Unlimited interests and a Premium badge that founders see. Pay each month to keep it active.'
      WHERE code = 'premium_month';
    UPDATE plans SET is_active = false WHERE code = 'premium_year';
