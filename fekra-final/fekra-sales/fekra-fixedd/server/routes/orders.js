import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, wrap, parse } from '../utils/http.js';
import { FREE_INTEREST_LIMIT } from '../config.js';

const router = Router();
router.use(requireAuth, requireRole('entrepreneur', 'investor'));

const createSchema = z.object({
  plan_code: z.string().trim().min(1, 'Choose a plan').max(50),
  idea_id: z.string().uuid('Invalid idea id').optional(),
  payment_method: z.enum(['instapay', 'bank_transfer', 'mobile_wallet'], { message: 'Choose a payment method' }),
  payment_reference: z.string().trim().min(3, 'Enter the transfer reference or the sender name').max(100, 'Reference is too long (100 characters max)'),
});

// POST /api/orders  (the price always comes from the plan, never from the browser)
router.post('/', wrap(async (req, res) => {
  const d = parse(createSchema, req.body);
  const plan = (await query(
    'SELECT id, kind, price_egp FROM plans WHERE code = $1 AND is_active', [d.plan_code]
  )).rows[0];
  if (!plan) throw new AppError(404, 'Plan not found');

  let ideaId = null;
  if (plan.kind === 'featured_listing') {
    if (req.user.role !== 'entrepreneur') throw new AppError(403, 'Featured listings are for entrepreneurs');
    if (!d.idea_id) throw new AppError(400, 'Choose the idea to feature');
    const idea = (await query(
      `SELECT b.id FROM business_ideas b
       JOIN entrepreneur_profiles e ON e.id = b.entrepreneur_id
       WHERE b.id = $1 AND e.user_id = $2 AND b.status = 'published'`,
      [d.idea_id, req.user.id]
    )).rows[0];
    if (!idea) throw new AppError(400, 'Only your own published ideas can be featured');
    ideaId = idea.id;
  } else if (req.user.role !== 'investor') {
    throw new AppError(403, 'Premium is for investors');
  }

  const pending = (await query(
    `SELECT COUNT(*)::int AS n FROM orders WHERE user_id = $1 AND status = 'pending'`, [req.user.id]
  )).rows[0].n;
  if (pending >= 5) throw new AppError(400, 'You already have 5 orders waiting for approval. Please wait for them to be reviewed');

  const { rows } = await query(
    `INSERT INTO orders (user_id, plan_id, idea_id, amount_egp, payment_method, payment_reference)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, status`,
    [req.user.id, plan.id, ideaId, plan.price_egp, d.payment_method, d.payment_reference]
  );
  res.status(201).json({ order: rows[0] });
}));

// GET /api/orders/mine  (my orders and my plan status)
router.get('/mine', wrap(async (req, res) => {
  const orders = (await query(
    `SELECT o.id, o.status, o.amount_egp::float8 AS amount_egp, o.payment_method, o.payment_reference,
            o.admin_note, o.created_at, o.reviewed_at, p.name AS plan_name, p.kind, b.title AS idea_title
     FROM orders o
     JOIN plans p ON p.id = o.plan_id
     LEFT JOIN business_ideas b ON b.id = o.idea_id
     WHERE o.user_id = $1 ORDER BY o.created_at DESC LIMIT 100`,
    [req.user.id]
  )).rows;
  const out = { orders };

  if (req.user.role === 'investor') {
    const prem = (await query(
      'SELECT MAX(ends_at) AS premium_until FROM subscriptions WHERE user_id = $1 AND ends_at > NOW()', [req.user.id]
    )).rows[0];
    const active = (await query(
      `SELECT COUNT(*)::int AS n FROM idea_interests ii
       JOIN investor_profiles ip ON ip.id = ii.investor_id
       WHERE ip.user_id = $1 AND ii.status = 'active'`, [req.user.id]
    )).rows[0].n;
    out.status = {
      is_premium: Boolean(prem.premium_until),
      premium_until: prem.premium_until,
      active_interests: active,
      free_interest_limit: FREE_INTEREST_LIMIT,
    };
  } else {
    out.featured = (await query(
      `SELECT b.id, b.title, b.featured_until FROM business_ideas b
       JOIN entrepreneur_profiles e ON e.id = b.entrepreneur_id
       WHERE e.user_id = $1 AND b.featured_until > NOW() ORDER BY b.featured_until DESC`,
      [req.user.id]
    )).rows;
  }
  res.json(out);
}));

export default router;
