import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, wrap, parse } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireRole('admin'));

const idParam = z.object({ id: z.string().uuid('Invalid id') });

// GET /api/admin/ideas  (most reported first)
router.get('/ideas', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT b.id, b.title, b.status, b.funding_needed::float8 AS funding_needed, b.currency,
            p.full_name AS founder_name,
            (SELECT COUNT(*)::int FROM idea_reports r WHERE r.idea_id = b.id AND r.status = 'open') AS open_reports,
            (SELECT string_agg(r.reason, ' | ') FROM idea_reports r WHERE r.idea_id = b.id AND r.status = 'open') AS report_reasons
     FROM business_ideas b
     JOIN entrepreneur_profiles e ON e.id = b.entrepreneur_id
     JOIN user_profiles p ON p.id = e.user_id
     ORDER BY open_reports DESC, b.created_at DESC
     LIMIT 200`
  );
  res.json({ ideas: rows });
}));

async function resolveReports(ideaId, adminId, status) {
  await query(
    `UPDATE idea_reports SET status = $2, resolved_by = $3, resolved_at = NOW()
     WHERE idea_id = $1 AND status = 'open'`,
    [ideaId, status, adminId]
  );
}

// POST /api/admin/ideas/:id/approve  (publish and dismiss open reports)
router.post('/ideas/:id/approve', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await query(`UPDATE business_ideas SET status = 'published' WHERE id = $1 RETURNING id`, [id]);
  if (!r.rows[0]) throw new AppError(404, 'Idea not found');
  await resolveReports(id, req.user.id, 'dismissed');
  res.json({ idea: { id, status: 'published' } });
}));

// POST /api/admin/ideas/:id/close
router.post('/ideas/:id/close', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await query(`UPDATE business_ideas SET status = 'closed' WHERE id = $1 RETURNING id`, [id]);
  if (!r.rows[0]) throw new AppError(404, 'Idea not found');
  await resolveReports(id, req.user.id, 'actioned');
  res.json({ idea: { id, status: 'closed' } });
}));

// DELETE /api/admin/ideas/:id
router.delete('/ideas/:id', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const r = await query('DELETE FROM business_ideas WHERE id = $1 RETURNING id', [id]);
  if (!r.rows[0]) throw new AppError(404, 'Idea not found');
  res.json({ ok: true });
}));

// GET /api/admin/users
router.get('/users', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT u.id, u.email, u.role, u.is_suspended, u.created_at, u.last_login_at, p.full_name
     FROM users u LEFT JOIN user_profiles p ON p.id = u.id
     WHERE u.role <> 'admin'
     ORDER BY u.created_at DESC LIMIT 200`
  );
  res.json({ users: rows });
}));

// POST /api/admin/users/:id/suspension
router.post('/users/:id/suspension', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { suspended } = parse(z.object({ suspended: z.boolean({ message: 'suspended must be true or false' }) }), req.body);
  const r = await query(
    `UPDATE users SET is_suspended = $2 WHERE id = $1 AND role <> 'admin' RETURNING id`,
    [id, suspended]
  );
  if (!r.rows[0]) throw new AppError(404, 'User not found');
  res.json({ user: { id, is_suspended: suspended } });
}));

export default router;
