# GearLoop Deployment Guide (Supabase + Render + Vercel)

This guide explains how to deploy GearLoop cleanly across:
- **Supabase** — PostgreSQL database
- **Render** — Express API (`gearloop-api`) and MCP server (`gearloop-mcp`)
- **Vercel** — React + Vite frontend (`frontend/`)

No secrets are stored in this repository. Generate fresh random secrets (32+ characters each) before deploying:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run that command three times to generate distinct values for:
1. `JWT_SECRET` (Backend only)
2. `MCP_API_TOKEN` (Shared between Backend and MCP Server)
3. `MCP_CLIENT_TOKEN` (MCP Server and Claude Remote MCP connector only — must be distinct from `MCP_API_TOKEN`)

---

## Step 1 — Create & Configure Supabase PostgreSQL

1. Create a new project in [Supabase](https://supabase.com).
2. Open **Project Settings → Database → Connection String** (URI format) and gather **two** connection strings:
   - **`DATABASE_URL` (Runtime — Transaction Pooler, port `6543`)**:
     ```text
     postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&sslmode=require
     ```
     *Used by Prisma Client at runtime so short-lived queries share pooled connections efficiently.*
   - **`DIRECT_URL` (Migrations — Session Pooler or Direct, port `5432`)**:
     ```text
     postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:5432/postgres?sslmode=require
     ```
     *Used exclusively by Prisma CLI (`prisma migrate deploy`) because DDL migrations require a direct/session connection.*
3. GearLoop uses standard PostgreSQL tables only — **no extra PostgreSQL extensions (such as `pgvector`) are required**.

### Database Initialization & Migrations

- **Fresh Supabase database (recommended):**
  In [render.yaml](./render.yaml), `gearloop-api` runs `npm run db:migrate:deploy` automatically before starting the server, applying both migrations in order:
  1. `20261212000000_init_base_schema`
  2. `20261212000100_add_auth_users_and_business_profile`
  *(On paid Render plans — Starter and above — you may optionally move `npm run db:migrate:deploy` into Render's `preDeployCommand` so a failed migration aborts rollout before traffic shifts. Render's `preDeployCommand` is not supported on the Free plan.)*
  You can also run migrations locally once with `backend/.env` pointing to Supabase:
  ```bash
  npm run db:generate
  npm run db:migrate:deploy
  ```
- **Existing Supabase database previously initialized via `db:push`:**
  Follow **Case B** (post-Phase-1 `15bffbd`) or **Case C** (starter `33eb202`) in [README.md](./README.md) before running `npm run db:migrate:deploy` so no existing data is lost.
- **Production Demo Seed Safety:**
  Do **not** run `npm run db:seed` in production unless you specifically want a demo business. When `NODE_ENV=production`, `seed.ts` refuses to run unless `ALLOW_DEMO_SEED=true` and a unique strong `DEMO_OWNER_PASSWORD` (12+ chars, upper/lower/number/symbol, never `GearLoopDemo!2026`) are explicitly set. Normally, register your real business owner account via `/register` after deploying.

---

## Step 2 — Deploy Backend & MCP Server on Render

You can deploy both services together using [render.yaml](./render.yaml) (**Render Dashboard → New → Blueprint**), or create two separate Node Web Services manually from the same repository root.

### Service 1: `gearloop-api` (Backend)

| Setting | Value |
|---|---|
| Root Directory | *(repository root)* |
| Build Command | `npm ci && npm run db:generate && npm run build -w backend` |
| Start Command (Free or Paid plan) | `npm run db:migrate:deploy && npm run start -w backend` |
| Optional Pre-Deploy Command *(Paid plans only)* | `npm run db:migrate:deploy` *(then simplify Start Command to `npm run start -w backend`)* |
| Health Check Path | `/health` |

**Environment Variables (`gearloop-api`):**
- `NODE_ENV` = `production`
- `TRUST_PROXY` = `1`
- `COOKIE_SAME_SITE` = `none` *(use `lax` if frontend and API share the same root domain or proxy `/api`)*
- `COOKIE_SECURE` = `true`
- `DATABASE_URL` = *(Supabase Transaction Pooler URI with `?pgbouncer=true&connection_limit=5&sslmode=require`)*
- `DIRECT_URL` = *(Supabase Session/Direct URI with `?sslmode=require`)*
- `JWT_SECRET` = *(generated 32+ char random secret)*
- `FRONTEND_ORIGIN` = `https://<your-vercel-domain>` *(no trailing slash; comma-separated if multiple)*
- `MCP_API_TOKEN` = *(generated 32+ char random secret)*
- `MCP_BUSINESS_ID` = *(UUID of the business account that Claude/MCP should manage)*

Verify after deploy:
- `GET https://<your-api>.onrender.com/health` → `200 {"ok":true,"service":"GearLoop API"}`
- `GET https://<your-api>.onrender.com/ready` → `200 {"ok":true,"service":"GearLoop API","database":"reachable"}`

### Service 2: `gearloop-mcp` (MCP Server)

| Setting | Value |
|---|---|
| Root Directory | *(repository root)* |
| Build Command | `npm ci && npm run build -w mcp-server` |
| Start Command | `npm run start -w mcp-server` |
| Health Check Path | `/health` |

**Environment Variables (`gearloop-mcp`):**
- `NODE_ENV` = `production`
- `BACKEND_URL` = `https://<your-api>.onrender.com` *(no trailing slash)*
- `MCP_API_TOKEN` = *(exact same value as `gearloop-api`)*
- `MCP_BUSINESS_ID` = *(exact same business UUID as `gearloop-api`)*
- `MCP_CLIENT_TOKEN` = *(distinct 32+ char random secret for Claude)*
- `MCP_ALLOWED_ORIGINS` = *(leave empty for server-to-server clients like Claude)*

Verify after deploy:
- `GET https://<your-mcp>.onrender.com/health` → `200 {"ok":true,"service":"GearLoop MCP","version":"0.2.0"}`
- `GET https://<your-mcp>.onrender.com/ready` → `200 {"ok":true,"service":"GearLoop MCP","backend":"reachable"}`
- `POST https://<your-mcp>.onrender.com/mcp` without `Authorization` → `401`

---

## Step 3 — Deploy Frontend on Vercel

1. In [Vercel](https://vercel.com), import the `GearLoop` repository.
2. Set **Root Directory** to `frontend`.
3. Vercel automatically reads [frontend/vercel.json](./frontend/vercel.json) (`framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, and SPA rewrites for `/`, `/login`, `/register`).
4. Add environment variable in **Project Settings → Environment Variables**:
   - `VITE_API_URL` = `https://<your-api>.onrender.com` *(no trailing slash)*
5. Deploy, then copy your live `https://<your-app>.vercel.app` URL into `FRONTEND_ORIGIN` on Render's `gearloop-api` service and redeploy/restart `gearloop-api`.

### Important Note on Cross-Domain `HttpOnly` Cookies (Vercel + Render)

GearLoop stores browser sessions in `HttpOnly`, `Secure` cookies rather than `localStorage` to protect JWTs from XSS.
- With `COOKIE_SAME_SITE="none"` and `COOKIE_SECURE="true"`, GearLoop also enforces strict `Origin` header CSRF checks on every cookie-authenticated `POST`/`PATCH`/`PUT`/`DELETE` request.
- **Browser privacy caveat:** When the frontend (`*.vercel.app`) and API (`*.onrender.com`) live on unrelated root domains, Safari (ITP), Brave, and Firefox ETP may block third-party cookies by default.
- **Recommended production fix (without weakening auth):** Either:
  1. Attach custom subdomains under one root domain (`app.yourdomain.com` + `api.yourdomain.com`, allowing `COOKIE_SAME_SITE="lax"`), **or**
  2. Proxy `/api/:path*` through Vercel to your Render API by placing an `/api/:path*` rewrite **before** the SPA catch-all in `frontend/vercel.json`:
     ```json
     { "source": "/api/:path*", "destination": "https://<your-api>.onrender.com/api/:path*" }
     ```
     Then set `VITE_API_URL="/"` in Vercel (and `COOKIE_SAME_SITE="lax"` + `FRONTEND_ORIGIN="https://<your-app>.vercel.app"` on Render) so browser requests stay strictly first-party.
- *Note:* Cross-browser third-party cookie behavior has not been tested against live Vercel/Render domains yet; verify login and page refresh in your target browsers after deployment.

---

## Step 4 — Connect Claude to the Deployed MCP Server

1. Register your real business account through the live GearLoop web app (`/register`).
2. Open **Business Profile** in GearLoop and copy your read-only **Business ID**.
3. Set `MCP_BUSINESS_ID` to that Business ID on both `gearloop-api` and `gearloop-mcp` on Render.
4. In Claude's remote MCP connector settings:
   - **URL**: `https://<your-mcp>.onrender.com/mcp`
   - **Header**: `Authorization: Bearer <MCP_CLIENT_TOKEN>`

---

## Step 5 — Post-Deployment Verification Checklist

- [ ] `GET /health` and `GET /ready` return `200` on `gearloop-api` (confirming real Supabase connectivity).
- [ ] `GET /health` and `GET /ready` return `200` on `gearloop-mcp` (confirming MCP-to-API reachability).
- [ ] Direct browser refresh on `/login` and `/register` on Vercel loads cleanly (no `404`).
- [ ] Registering a new business owner, refreshing the page, creating equipment/customers/reservations, recording a handover & return, updating Business Profile, and logging out all persist in Supabase PostgreSQL.
- [ ] Unauthenticated `POST /mcp` returns `401`; Claude connected with `Authorization: Bearer <MCP_CLIENT_TOKEN>` can list and mutate records visible in the web app.
