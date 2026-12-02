import { Router } from 'express';
import { z } from 'zod';
import { query } from '../db.js';
import { requireAuth, requireRole } from '../middleware/auth.js';
import { AppError, wrap, parse } from '../utils/http.js';

const router = Router();
router.use(requireAuth, requireRole('entrepreneur', 'investor'));

const idParam = z.object({ id: z.string().uuid('Invalid id') });

const PART = `FROM connections c
  JOIN idea_interests i ON i.id = c.interest_id
  JOIN business_ideas b ON b.id = i.idea_id
  JOIN entrepreneur_profiles ep ON ep.id = b.entrepreneur_id
  JOIN investor_profiles ip ON ip.id = i.investor_id
  JOIN user_profiles pe ON pe.id = ep.user_id
  JOIN user_profiles pi ON pi.id = ip.user_id`;

// Loads a connection only if the logged-in user is one of its two people
async function getConn(id, userId) {
  const { rows } = await query(
    `SELECT c.id, c.status, c.initiated_by ${PART}
     WHERE c.id = $1 AND (ep.user_id = $2 OR ip.user_id = $2)`,
    [id, userId]
  );
  if (!rows[0]) throw new AppError(404, 'Connection not found');
  return rows[0];
}

// GET /api/connections
router.get('/', wrap(async (req, res) => {
  const { rows } = await query(
    `SELECT c.id, c.status, c.initiated_by, c.created_at, c.updated_at, b.title AS idea_title,
            CASE WHEN ep.user_id = $1 THEN pi.full_name ELSE pe.full_name END AS other_name
     ${PART}
     WHERE ep.user_id = $1 OR ip.user_id = $1
     ORDER BY c.updated_at DESC`,
    [req.user.id]
  );
  res.json({
    connections: rows.map(({ initiated_by, ...c }) => ({ ...c, initiated_by_me: initiated_by === req.user.id })),
  });
}));

// POST /api/connections  (entrepreneur opens a connection with an interested investor)
router.post('/', requireRole('entrepreneur'), wrap(async (req, res) => {
  const { interest_id } = parse(z.object({ interest_id: z.string().uuid('Invalid interest id') }), req.body);
  const own = (await query(
    `SELECT i.id, i.status FROM idea_interests i
     JOIN business_ideas b ON b.id = i.idea_id
     JOIN entrepreneur_profiles ep ON ep.id = b.entrepreneur_id
     WHERE i.id = $1 AND ep.user_id = $2`,
    [interest_id, req.user.id]
  )).rows[0];
  if (!own) throw new AppError(404, 'Interest not found');
  if (own.status !== 'active') throw new AppError(400, 'This investor has withdrawn their interest');
  try {
    const { rows } = await query(
      'INSERT INTO connections (interest_id, initiated_by) VALUES ($1, $2) RETURNING id, status',
      [interest_id, req.user.id]
    );
    res.status(201).json({ connection: rows[0] });
  } catch (err) {
    if (err.code === '23505') throw new AppError(409, 'A connection with this investor already exists');
    throw err;
  }
}));

// PATCH /api/connections/:id  (accept / reject / close)
router.patch('/:id', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { status } = parse(
    z.object({ status: z.enum(['accepted', 'rejected', 'closed'], { message: 'Status must be accepted, rejected or closed' }) }),
    req.body
  );
  const c = await getConn(id, req.user.id);
  const mine = c.initiated_by === req.user.id;

  if (status === 'closed') {
    if (!['pending', 'accepted'].includes(c.status)) throw new AppError(400, 'Only open connections can be closed');
    if (c.status === 'pending' && !mine) throw new AppError(403, 'Accept or reject this request instead');
  } else {
    if (c.status !== 'pending') throw new AppError(400, 'This request was already answered');
    if (mine) throw new AppError(403, 'Only the other person can accept or reject your request');
  }
  await query('UPDATE connections SET status = $2 WHERE id = $1', [id, status]);
  res.json({ connection: { id, status } });
}));

// GET /api/connections/:id/messages
router.get('/:id/messages', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  await getConn(id, req.user.id);
  const { rows } = await query(
    `SELECT m.id, m.message_body, m.sent_at, (m.sender_id = $2) AS mine
     FROM connection_messages m WHERE m.connection_id = $1
     ORDER BY m.sent_at ASC LIMIT 500`,
    [id, req.user.id]
  );
  await query(
    'UPDATE connection_messages SET read_at = NOW() WHERE connection_id = $1 AND sender_id <> $2 AND read_at IS NULL',
    [id, req.user.id]
  );
  res.json({ messages: rows });
}));

// POST /api/connections/:id/messages
router.post('/:id/messages', wrap(async (req, res) => {
  const { id } = parse(idParam, req.params);
  const { message_body } = parse(
    z.object({ message_body: z.string().trim().min(1, 'Write a message first').max(2000, 'Message is too long (2000 characters max)') }),
    req.body
  );
  const c = await getConn(id, req.user.id);
  if (c.status !== 'accepted') throw new AppError(403, 'Messages are only allowed in accepted connections');
  const { rows } = await query(
    'INSERT INTO connection_messages (connection_id, sender_id, message_body) VALUES ($1, $2, $3) RETURNING id, message_body, sent_at',
    [id, req.user.id, message_body]
  );
  res.status(201).json({ message: { ...rows[0], mine: true } });
}));

export default router;
