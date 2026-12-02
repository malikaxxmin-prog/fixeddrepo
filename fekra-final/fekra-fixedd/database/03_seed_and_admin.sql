-- Run ONCE in the Supabase SQL Editor, after 01_schema.sql and 02_update.sql.

-- 1. Dropdown lists used by the forms (edit the names if you like).
INSERT INTO industries (name) VALUES
  ('Agritech'), ('Fintech'), ('E-commerce'), ('Healthcare'),
  ('Education'), ('Food & Beverage'), ('Clean Energy'), ('Logistics')
ON CONFLICT (name) DO NOTHING;

INSERT INTO idea_types (name) VALUES
  ('Product'), ('Service'), ('Marketplace'), ('Subscription / SaaS')
ON CONFLICT (name) DO NOTHING;

-- 2. The first admin account (for the Moderation page).
--    CHANGE the email and the password BEFORE you run this, and use a strong password.
--    The password is stored only as a bcrypt hash.
WITH new_admin AS (
  INSERT INTO users (email, password_hash, role)
  VALUES ('admin@example.com',
          extensions.crypt('CHANGE-THIS-PASSWORD', extensions.gen_salt('bf', 12)),
          'admin')
  RETURNING id, role
)
INSERT INTO user_profiles (id, full_name, city, role)
SELECT id, 'Fekra Admin', 'Cairo', role FROM new_admin;
