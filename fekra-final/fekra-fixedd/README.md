# Fekra

A website that connects entrepreneurs in Egypt with investors. Entrepreneurs submit ideas; investors browse, show interest and connect; both can chat once a connection is accepted. An admin moderates ideas and users.

## Features

- Own login: bcrypt password hashes, JWT in an httpOnly cookie, role checks on the server (entrepreneur, investor, admin)
- Entrepreneurs: submit / edit / publish ideas, see interested investors, open connections, chat
- Investors: preferences, explore with filters, show or withdraw interest, report ideas, accept connections, chat
- Admin: reported ideas (approve / close / remove), suspend or reinstate users

## Folders

| Path | What it is |
|---|---|
| `public/index.html` | The website (plain HTML + JavaScript, calls the API) |
| `api/index.js` | Vercel entry point for the Express API |
| `server/` | Express back end: routes, middleware, validation |
| `database/` | `01_schema.sql`, `02_update.sql`, `03_seed_and_admin.sql` |

## Set up (once)

1. **Database (Supabase SQL Editor):** run `01_schema.sql`, then `02_update.sql`. Then edit the email and password in `03_seed_and_admin.sql` and run it. Run each script only once. Choose **Run and enable RLS** if asked.
2. **Environment variables (Vercel, Settings > Environment Variables):**
   - `DATABASE_URL`: Supabase **Transaction pooler** string (port 6543) with your real password
   - `JWT_SECRET`: a long random string (60+ characters)
3. **Vercel project:** import the repo; **Root Directory** = the folder that contains `package.json`; Framework Preset = **Other**. Redeploy after changing variables.

## Run locally

```bash
npm install
cp .env.example .env     # then fill in the two values
npm start                # site + API on http://localhost:3001
```

## API overview

| Area | Routes |
|---|---|
| Auth | `POST /api/auth/register`, `login`, `logout`; `GET /api/auth/me` |
| Lookups | `GET /api/lookups/industries`, `/idea-types` |
| Profiles | `GET/PUT /api/entrepreneurs/me`, `/api/investors/me` |
| Ideas | `GET /api/ideas` (investors), `/mine`, `POST /`, `GET/PUT /:id`, `PATCH /:id/status`, `POST /:id/report` |
| Interests | `POST /api/interests`, `/withdraw`; `GET /mine`, `/received` |
| Connections | `GET/POST /api/connections`, `PATCH /:id`, `GET/POST /:id/messages` |
| Admin | `GET /api/admin/ideas`, `/users`; `POST /ideas/:id/approve`, `/close`; `DELETE /ideas/:id`; `POST /users/:id/suspension` |

## Production checklist

- [ ] Both environment variables set in Vercel (Production)
- [ ] All three SQL scripts run; admin email and password changed from the placeholders
- [ ] `/api/health` returns `{"ok":true}`; `/api/lookups/industries` lists industries
- [ ] Register an entrepreneur and an investor; run the full flow once
- [ ] Never commit `.env`; if a secret is ever pushed, change it
- [ ] Supabase free projects pause after about a week of inactivity; upgrade before a real launch

## Security notes

- Passwords are stored only as bcrypt hashes and never returned by any route.
- All input is validated with zod; all SQL uses parameters.
- Login and registration are rate limited; all API calls have a general limit.
- Security headers (CSP, HSTS, no framing) are set in `vercel.json`.
- Row Level Security is on for all tables; the API connects with the database password, not the public key.
