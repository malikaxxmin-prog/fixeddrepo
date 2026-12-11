import { Router } from 'express';
import { z } from 'zod';
import { query, tx } from '../db.js';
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

// ---------- Orders and sales ----------

// GET /api/admin/orders  (pending first)
router.get('/orders', wrap(async (req, res) => {
  const { status } = parse(z.object({ status: z.enum(['pending', 'approved', 'rejected']).optional() }), req.query);
  const { rows } = await query(
    `SELECT o.id, o.status, o.amount_egp::float8 AS amount_egp, o.payment_method, o.payment_reference,
            o.admin_note, o.created_at, o.reviewed_at, p.name AS plan_name, p.kind,
            b.title AS idea_title, u.email AS user_email, pr.full_name AS user_name
     FROM orders o
     JOIN plans p ON p.id = o.plan_id
     LEFT JOIN business_ideas b ON b.id = o.idea_id
     LEFT JOIN users u ON u.id = o.user_id
     LEFT JOIN user_profiles pr ON pr.id = o.user_id
     WHERE ($1::order_status IS NULL OR o.status = $1::order_status)
     ORDER BY (o.status = 'pending') DESC, o.created_at DESC
     LIMIT 200`,
    [status || null]
  );
  res.json({ orders: rows });
}));

// POST /api/admin/orders/:id/approve  (switches the purchased benefit on, once)
router.post('/orders/:id/approve', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await tx(async (c) => {
    const o = (await c.query(
      `SELECT o.id, o.status, o.user_id, o.plan_id, o.idea_id, p.kind, p.duration_days
       FROM orders o JOIN plans p ON p.id = o.plan_id
       WHERE o.id = $1 FOR UPDATE OF o`,
      [id]
    )).rows[0];
    if (!o) throw new AppError(404, 'Order not found');
    if (o.status !== 'pending') throw new AppError(400, 'This order was already reviewed');
    if (!o.user_id) throw new AppError(400, 'The buyer account no longer exists');

    if (o.kind === 'featured_listing') {
      if (!o.idea_id) throw new AppError(400, 'The idea for this order no longer exists');
      const r = await c.query(
        `UPDATE business_ideas
         SET featured_until = GREATEST(COALESCE(featured_until, NOW()), NOW()) + ($2::text || ' days')::interval
         WHERE id = $1 AND status = 'published' RETURNING id`,
        [o.idea_id, String(o.duration_days)]
      );
      if (!r.rows[0]) throw new AppError(400, 'The idea is not published any more, so it cannot be featured');
    } else {
      // A new Premium period starts when the current one ends, so renewing never wastes days
      await c.query(
        `INSERT INTO subscriptions (user_id, plan_id, order_id, starts_at, ends_at)
         SELECT $1::uuid, $2::uuid, $3::uuid, s.start, s.start + ($4::text || ' days')::interval
         FROM (SELECT COALESCE((SELECT MAX(ends_at) FROM subscriptions WHERE user_id = $1::uuid AND ends_at > NOW()), NOW()) AS start) s`,
        [o.user_id, o.plan_id, o.id, String(o.duration_days)]
      );
    }
    await c.query(
      `UPDATE orders SET status = 'approved', reviewed_by = $2, reviewed_at = NOW() WHERE id = $1`,
      [id, req.user.id]
    );
  });
  res.json({ order: { id, status: 'approved' } });
}));

// POST /api/admin/orders/:id/reject
router.post('/orders/:id/reject', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { note } = parse(z.object({ note: z.string().trim().max(300, 'Note is too long (300 characters max)').optional() }), req.body || {});
  const r = await query(
    `UPDATE orders SET status = 'rejected', admin_note = $2, reviewed_by = $3, reviewed_at = NOW()
     WHERE id = $1 AND status = 'pending' RETURNING id`,
    [id, note || null, req.user.id]
  );
  if (!r.rows[0]) throw new AppError(400, 'Order not found or already reviewed');
  res.json({ order: { id, status: 'rejected' } });
}));

// GET /api/admin/sales  (the sales dashboard)
router.get('/sales', wrap(async (req, res) => {
  const totals = (await query(
    `SELECT COALESCE(SUM(amount_egp) FILTER (WHERE status = 'approved'), 0)::float8 AS revenue,
            (COUNT(*) FILTER (WHERE status = 'approved'))::int AS approved,
            (COUNT(*) FILTER (WHERE status = 'pending'))::int AS pending,
            (COUNT(*) FILTER (WHERE status = 'rejected'))::int AS rejected
     FROM orders`
  )).rows[0];
  const byPlan = (await query(
    `SELECT p.name, COUNT(*)::int AS orders, COALESCE(SUM(o.amount_egp), 0)::float8 AS revenue
     FROM orders o JOIN plans p ON p.id = o.plan_id
     WHERE o.status = 'approved'
     GROUP BY p.name, p.sort_order ORDER BY p.sort_order`
  )).rows;
  const byMonth = (await query(
    `SELECT to_char(date_trunc('month', o.reviewed_at), 'YYYY-MM') AS month,
            COUNT(*)::int AS orders, SUM(o.amount_egp)::float8 AS revenue
     FROM orders o
     WHERE o.status = 'approved' AND o.reviewed_at >= date_trunc('month', NOW()) - interval '11 months'
     GROUP BY 1 ORDER BY 1`
  )).rows;
  const active = (await query(
    `SELECT (SELECT COUNT(DISTINCT user_id) FROM subscriptions WHERE ends_at > NOW())::int AS premium_investors,
            (SELECT COUNT(*) FROM business_ideas WHERE featured_until > NOW())::int AS featured_ideas,
            (SELECT COUNT(*) FROM users WHERE role <> 'admin')::int AS users`
  )).rows[0];
  res.json({ totals, by_plan: byPlan, by_month: byMonth, active });
}));

export default router;
