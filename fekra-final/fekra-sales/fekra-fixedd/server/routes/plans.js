import { Router } from 'express';
import { query } from '../db.js';
import { wrap } from '../utils/http.js';
import { FREE_INTEREST_LIMIT } from '../config.js';

const router = Router();

// GET /api/plans  (public: the Pricing page)
router.get('/', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT code, name, description, kind, price_egp::float8 AS price_egp, duration_days
     FROM plans WHERE is_active ORDER BY sort_order`
  );
  res.json({
    plans: rows,
    free_interest_limit: FREE_INTEREST_LIMIT,
    payment_instructions: process.env.PAYMENT_INSTRUCTIONS || 'Payment details have not been set yet. Please contact the administrator.',
  });
}));

export default router;
