import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, wrap, parse } from '../utils/http.js';
import { FREE_INTEREST_LIMIT } from '../config.js';

const router = Router();
router.use(requireAuth);

const createSchema = z.object({
  idea_id: z.string().uuid('Invalid idea id'),
  message: z.string().trim().max(1000, 'Message must be 1000 characters or fewer').optional(),
});
const withdrawSchema = z.object({ idea_id: z.string().uuid('Invalid idea id') });

// POST /api/interests  (investor shows interest; re-activates a withdrawn one)
router.post('/', requireRole('investor'), wrap(async (req, res) => {
  const d = parse(createSchema, req.body);
  const idea = (await query(`SELECT id FROM business_ideas WHERE id = $1 AND status = 'published'`, [d.idea_id])).rows[0];
  if (!idea) throw new AppError(404, 'Idea not found or not published');

  // Free accounts have a limit on active interests; Premium has none
  const lim = (await query(
    `SELECT (SELECT COUNT(*) FROM idea_interests ii2
             JOIN investor_profiles ip2 ON ip2.id = ii2.investor_id
             WHERE ip2.user_id = $1 AND ii2.status = 'active' AND ii2.idea_id <> $2)::int AS active,
            EXISTS (SELECT 1 FROM subscriptions s WHERE s.user_id = $1 AND s.ends_at > NOW()) AS premium`,
    [req.user.id, d.idea_id]
  )).rows[0];
  if (!lim.premium && lim.active >= FREE_INTEREST_LIMIT) {
    throw new AppError(403, `Free accounts can have ${FREE_INTEREST_LIMIT} active interests at a time. Withdraw one, or get Premium on the Pricing page.`);
  }
  const { rows } = await query(
    `INSERT INTO idea_interests (idea_id, investor_id, message, status)
     VALUES ($1, (SELECT id FROM investor_profiles WHERE user_id = $2), $3, 'active')
     ON CONFLICT (idea_id, investor_id)
     DO UPDATE SET status = 'active', message = COALESCE(EXCLUDED.message, idea_interests.message)
     RETURNING id, status`,
    [d.idea_id, req.user.id, d.message || null]
  );
  res.status(201).json({ interest: rows[0] });
}));

// POST /api/interests/withdraw
router.post('/withdraw', requireRole('investor'), wrap(async (req, res) => {
  const d = parse(withdrawSchema, req.body);
  const r = await query(
    `UPDATE idea_interests SET status = 'withdrawn'
     WHERE idea_id = $1 AND investor_id = (SELECT id FROM investor_profiles WHERE user_id = $2)
     RETURNING id`,
    [d.idea_id, req.user.id]
  );
  if (!r.rows[0]) throw new AppError(404, 'You have not shown interest in this idea');
  res.json({ ok: true });
}));

// GET /api/interests/mine  (investor)
router.get('/mine', requireRole('investor'), wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT ii.id, ii.idea_id, ii.status, ii.message, b.title,
            c.id AS connection_id, c.status AS connection_status
     FROM idea_interests ii
     JOIN investor_profiles ip ON ip.id = ii.investor_id
     JOIN business_ideas b ON b.id = ii.idea_id
     LEFT JOIN connections c ON c.interest_id = ii.id
     WHERE ip.user_id = $1
     ORDER BY ii.created_at DESC`,
    [req.user.id]
  );
  res.json({ interests: rows });
}));

// GET /api/interests/received  (entrepreneur: who is interested in my ideas; no phone numbers)
router.get('/received', requireRole('entrepreneur'), wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT ii.id, ii.idea_id, b.title AS idea_title, ii.status, ii.message, ii.created_at,
            p.full_name AS investor_name, ip.investor_bio,
            ip.min_funding::float8 AS min_funding, ip.max_funding::float8 AS max_funding,
            ip.preferred_idea_stage,
            EXISTS (SELECT 1 FROM subscriptions sb WHERE sb.user_id = ip.user_id AND sb.ends_at > NOW()) AS is_premium,
            c.id AS connection_id, c.status AS connection_status
     FROM idea_interests ii
     JOIN business_ideas b ON b.id = ii.idea_id
     JOIN entrepreneur_profiles ep ON ep.id = b.entrepreneur_id
     JOIN investor_profiles ip ON ip.id = ii.investor_id
     JOIN user_profiles p ON p.id = ip.user_id
     LEFT JOIN connections c ON c.interest_id = ii.id
     WHERE ep.user_id = $1
     ORDER BY ii.created_at DESC`,
    [req.user.id]
  );
  res.json({ interests: rows });
}));

export default router;
