# GearLoop

GearLoop is a multi-business equipment rental management SaaS application for managing inventory, customers, reservations, availability, handovers, and returns.

**Stack:** React + Vite + TypeScript frontend, Node.js + Express + Prisma backend, PostgreSQL (Supabase), and a separate TypeScript MCP server for Claude integration.

---

## Requirements

- Node.js 20+
- npm 10+
- A Supabase PostgreSQL project (for live database operations)

---

## 1. Environment Configuration

Copy the example environment templates (never commit real `.env` files):

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
cp mcp-server/.env.example mcp-server/.env
```

### Mandatory environment variables

**`backend/.env`:**
- `DATABASE_URL` — Supabase PostgreSQL connection string (Transaction or Session pooler).
- `DIRECT_URL` — Supabase Direct or Session pooler connection string (used by Prisma migrations).
- `JWT_SECRET` — Long random string (at least 16 characters; cannot start with `replace-with-`).
- `MCP_API_TOKEN` & `MCP_BUSINESS_ID` — Required if using the MCP server; must match `mcp-server/.env`.

**`frontend/.env`:**
- `VITE_API_URL` — Base URL of the backend API (defaults to `http://localhost:8000`).

**`mcp-server/.env`:**
- `BACKEND_URL` — Base URL of the backend API (defaults to `http://localhost:8000`).
- `MCP_API_TOKEN` — Same random token set in `backend/.env`.
- `MCP_BUSINESS_ID` — Business UUID that the MCP server is restricted to (default demo business: `00000000-0000-4000-8000-000000000001`).

---

## 2. Install & Database Migrations

From the repository root:

```bash
npm install
npm run db:generate
```

### Applying Prisma Migrations

GearLoop tracks schema changes using Prisma migrations in `backend/prisma/migrations/`:
1. `20261212000000_init_base_schema` — baseline rental tables, foreign-key/date indexes, and cascade delete rules (matches Phase 1 commit `15bffbd`).
2. `20261212000100_add_auth_users_and_business_profile` — non-destructive addition of `User` and `Business` profile columns (`email`, `phone`, `address`, `updatedAt`).

Choose the procedure that matches your database state:

#### Case A — Fresh database (recommended)

```bash
npm run db:migrate:deploy
npm run db:seed
```

#### Case B — Existing database created after Phase 1 commit `15bffbd` (`db:push`)

Your database already has the baseline tables, indexes, and cascade constraints matching `20261212000000_init_base_schema`. Mark the baseline migration as applied without touching existing data, then apply the Phase 2 migration:

```bash
npm exec -w backend -- prisma migrate resolve --applied 20261212000000_init_base_schema
npm run db:migrate:deploy
```

#### Case C — Existing database created from the original starter commit `33eb202` (`db:push`)

Databases initialized from commit `33eb202` have the 7 base tables, **but are missing the 9 indexes and the `ON DELETE CASCADE` constraints on `Handover` and `ReturnRecord`** that were added in Phase 1 (`15bffbd`) and included in `20261212000000_init_base_schema`.

Before baselining `20261212000000_init_base_schema`, align those missing indexes and cascade rules non-destructively (e.g., check out commit `15bffbd` and run `npm run db:push`, or run the `CREATE INDEX` and `Handover`/`ReturnRecord` foreign-key statements from `20261212000000_init_base_schema/migration.sql` once). Then baseline and deploy Phase 2:

```bash
npm exec -w backend -- prisma migrate resolve --applied 20261212000000_init_base_schema
npm run db:migrate:deploy
```

> **Production demo seed safety:** `npm run db:seed` is intended for local development. When `NODE_ENV=production`, `seed.ts` refuses to run unless `ALLOW_DEMO_SEED=true` is explicitly set **and** `DEMO_OWNER_PASSWORD` is provided as a unique strong password (12+ characters with uppercase, lowercase, number, and symbol; the public development password is rejected in production).

To create a new migration during future schema development:

```bash
npm run db:migrate
```

---

## 3. Running Locally

```bash
npm run dev
```

- Web app: `http://localhost:5173`
- Backend API: `http://localhost:8000` (`GET /health`)
- MCP server: `http://localhost:8001/mcp` (`GET /health`)

### Registration & Login

- **Create a new business account:** Open `http://localhost:5173/register`, enter your name, business name, email, and password (minimum 8 characters). GearLoop automatically creates an isolated business workspace and signs you in via an `HttpOnly` session cookie.
- **Seeded demo account (after running `npm run db:seed`):**
  - Email: `owner@gearloop.demo`
  - Password: `GearLoopDemo!2026` (or the value of `DEMO_OWNER_PASSWORD` when running `db:seed`)
- **Business profile:** Click **Business** in the sidebar (or your profile badge) to view and update your business profile.

---

## 4. Build, Typecheck & Automated Tests

```bash
# Type-check all workspaces
npm run typecheck

# Production build for backend, frontend, and MCP server
npm run build

# Run automated backend integration tests (uses an isolated in-memory test DB; never touches production)
npm test

# Security audit
npm audit
```

---

## 5. Authentication & Multi-Business Isolation Notes

- Browser sessions use `HttpOnly`, `SameSite=Lax` (`Secure` in production) JWT cookies sent via `credentials: "include"`. Tokens are never stored in `localStorage`.
- For cross-domain HTTPS deployments (e.g., frontend on Vercel and API on Render), set `COOKIE_SAME_SITE="none"`, `COOKIE_SECURE="true"`, `TRUST_PROXY="1"` (default in production), and configure `FRONTEND_ORIGIN` to the exact frontend URL. When `COOKIE_SAME_SITE="none"` is enabled, GearLoop validates the `Origin` header on cookie-authenticated `POST`, `PATCH`, `PUT`, and `DELETE` requests to mitigate CSRF.
- `frontend/vercel.json` rewrites SPA routes (`/`, `/login`, `/register`) to `/index.html` while leaving `/api/*` paths untouched.
- Every rental endpoint derives `businessId` exclusively from the authenticated user's database record (or the server-configured `MCP_BUSINESS_ID` for verified MCP calls) and never trusts client-supplied business IDs.
- Reservation creation runs inside a PostgreSQL `Serializable` Prisma transaction to reduce double-booking race conditions; high-contention production deployments should also add a PostgreSQL exclusion constraint (`EXCLUDE USING gist`) if stricter database-level enforcement is required.
