# GearLoop — First Live Deployment Execution Guide

Use this guide when you are ready to perform GearLoop's **first real cloud deployment** across **Supabase**, **Render**, **Vercel**, and **Claude Remote MCP**.

> **Status:** No live Supabase database, Render service, Vercel app, or Claude Remote MCP connection has been created yet. Every live verification item below starts unchecked (`[ ]`) until you run it yourself.

---

## 1. Beginner-Friendly Supabase Setup Guide

### Step A — Create Your Supabase Project
1. Sign in to [Supabase](https://supabase.com) and click **New project**.
2. Choose an organization and give the project a clear name (for example, `gearloop-prod`).
3. Set a strong **Database Password** and store it in a password manager.
   - *Tip:* Avoid characters like `@`, `:`, `/`, `?`, `#`, or `%` in the database password, or URL-encode them when placing the password in a PostgreSQL URI.
4. **Choose a Region:** Pick the region closest to your users **and matching your Render service region** (for example, Singapore / Frankfurt / US East / Oregon on both Supabase and Render) so API queries stay fast.
5. Click **Create new project** and wait ~2 minutes for provisioning to finish.

### Step B — Find Your Two Connection Strings
In Supabase, click **Connect** (top bar) or go to **Project Settings → Database → Connection String (URI format)**. You need **two different URIs**:

1. **`DATABASE_URL` — Runtime Connection (Transaction Pooler, port `6543`)**
   - Select **Transaction pooler** (mode: `Transaction`, port `6543`).
   - Append `?pgbouncer=true&connection_limit=5&sslmode=require`:
     ```text
     postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&sslmode=require
     ```
   - **Why:** Prisma Client uses this at runtime for short-lived API queries without running out of PostgreSQL connections.

2. **`DIRECT_URL` — Migration Connection (Session Pooler, port `5432`)**
   - Select **Session pooler** (mode: `Session`, port `5432`) — recommended for Render and any IPv4-only network because Supabase's `db.<PROJECT_REF>.supabase.co` direct host is **IPv6-only** unless you purchase the IPv4 add-on.
   - Append `?sslmode=require` (do **not** add `pgbouncer=true`):
     ```text
     postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:5432/postgres?sslmode=require
     ```
   - **Why:** Prisma CLI (`prisma migrate deploy`, `prisma migrate status`) uses this to apply schema migrations safely.

### Step C — Secrets vs. Non-Secrets (Security Rule)

| Value | Secret? | Where It Goes | Safe to Commit or Paste in Chat? |
|---|---|---|---|
| `DATABASE_URL` *(contains DB password)* | **YES — SECRET** | Local `backend/.env`, Render `gearloop-api` | **NEVER** |
| `DIRECT_URL` *(contains DB password)* | **YES — SECRET** | Local `backend/.env`, Render `gearloop-api` | **NEVER** |
| `JWT_SECRET` *(32+ random chars)* | **YES — SECRET** | Local `backend/.env`, Render `gearloop-api` | **NEVER** |
| `MCP_API_TOKEN` *(32+ random chars)* | **YES — SECRET** | Render `gearloop-api` + Render `gearloop-mcp` | **NEVER** |
| `MCP_CLIENT_TOKEN` *(32+ random chars)* | **YES — SECRET** | Render `gearloop-mcp` + Claude Connector | **NEVER** |
| `DEMO_OWNER_PASSWORD` *(optional)* | **YES — SECRET** | Only if intentionally running `db:seed` | **NEVER** |
| `MCP_BUSINESS_ID` *(UUID)* | Identifier (not a password) | Render `gearloop-api` + Render `gearloop-mcp` | Keep private to your workspace |
| `FRONTEND_ORIGIN`, `BACKEND_URL`, `VITE_API_URL` | Public HTTPS URLs | Render / Vercel settings | Safe to share |

Generate three **distinct** 32+ character secrets locally:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Run that command **three times** (once each for `JWT_SECRET`, `MCP_API_TOKEN`, and `MCP_CLIENT_TOKEN`).

---

## 2. Offline Pre-Deployment Verification Checklist

Before deploying, copy the three `.env.example` templates locally (they are gitignored and will never be committed), enter your planned values, and run the **offline, secret-safe** validator:

```bash
npm run env:check:prod
```

Verify every item passes with **0 errors**:
- [ ] All required environment variables are present across `backend`, `mcp-server`, and `frontend`.
- [ ] `DATABASE_URL` uses port `6543` with `pgbouncer=true` & `sslmode=require`, and `DIRECT_URL` uses port `5432` with `sslmode=require` (no `pgbouncer=true`).
- [ ] `JWT_SECRET`, `MCP_API_TOKEN`, and `MCP_CLIENT_TOKEN` are all 32+ characters, non-placeholder, and **three distinct values**.
- [ ] `backend` and `mcp-server` have the exact same `MCP_API_TOKEN` and `MCP_BUSINESS_ID`.
- [ ] `VITE_API_URL` matches your chosen Vercel deployment approach (`https://<your-api>.onrender.com` for direct cross-origin, or `"/"` if using the Vercel `/api/:path*` proxy in `frontend/vercel.json`).

---

## 3. Exact 7-Stage Deployment Sequence

Follow these 7 stages in order. Do not skip a stage's health/readiness check before moving on.

### Stage 1 — Supabase Project Ready
- Supabase project status is **Active** and both `DATABASE_URL` (port `6543`) and `DIRECT_URL` (port `5432`) are saved safely.

### Stage 2 — Initial Database Migration (Fresh Database)
Run once from your machine against the new Supabase database (or let Render's `gearloop-api` start command run it automatically on first boot):

```bash
npm run db:generate
npm run db:migrate:deploy
npm exec -w backend -- prisma migrate status
```

- **Expected check:** `20261212000000_init_base_schema` and `20261212000100_add_auth_users_and_business_profile` both show as applied, followed by `Database schema is up to date!`.

### Stage 3 — Deploy Render Backend (`gearloop-api`)
- Deploy from GitHub using [render.yaml](./render.yaml) (or create a Web Service from the repository root).
- Enter `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `MCP_API_TOKEN`, a temporary or real `MCP_BUSINESS_ID` UUID, and `FRONTEND_ORIGIN` (update `FRONTEND_ORIGIN` right after Stage 5 if you do not have your Vercel URL yet).
- **Expected checks:**
  - `GET https://<your-api>.onrender.com/health` → `HTTP 200` `{"ok":true,"service":"GearLoop API"}`
  - `GET https://<your-api>.onrender.com/ready` → `HTTP 200` `{"ok":true,"service":"GearLoop API","database":"reachable"}`

### Stage 4 — Deploy Render MCP Server (`gearloop-mcp`)
- Configure `BACKEND_URL=https://<your-api>.onrender.com`, `MCP_API_TOKEN` (same as Stage 3), `MCP_BUSINESS_ID` (same as Stage 3), `MCP_CLIENT_TOKEN` (distinct 32+ char secret), and `MCP_ALLOWED_ORIGINS=""`.
- **Expected checks:**
  - `GET https://<your-mcp>.onrender.com/health` → `HTTP 200` `{"ok":true,"service":"GearLoop MCP","version":"0.2.0"}`
  - `GET https://<your-mcp>.onrender.com/ready` → `HTTP 200` `{"ok":true,"service":"GearLoop MCP","backend":"reachable"}`

### Stage 5 — Deploy Vercel Frontend (`frontend/`)
- Import the repository in Vercel with **Root Directory** = `frontend`.
- Set `VITE_API_URL` to `https://<your-api>.onrender.com` *(or `"/"` if you added the `/api/:path*` proxy rewrite in `frontend/vercel.json`)*.
- Deploy, then copy your live `https://<your-app>.vercel.app` URL into `FRONTEND_ORIGIN` on Render's `gearloop-api` and redeploy/restart `gearloop-api`.
- **Automated public health check (read-only GET, zero secrets):**
  ```bash
  npm run deploy:check -- \
    --api https://<your-api>.onrender.com \
    --mcp https://<your-mcp>.onrender.com \
    --frontend https://<your-app>.vercel.app
  ```
- **Expected check:** All 7 public GET checks pass (`gearloop-api` `/health` & `/ready`, `gearloop-mcp` `/health` & `/ready`, and `gearloop-frontend` `/`, `/login`, `/register`).

### Stage 6 — Real Browser Authentication & Rental Workflow Tests
- Open `https://<your-app>.vercel.app/register` in your browser and run through the Live Verification Checklist in Section 4 below.
- Copy your real **Business ID** from **Business Profile → Copy ID** and set it as `MCP_BUSINESS_ID` on **both** `gearloop-api` and `gearloop-mcp` on Render.

### Stage 7 — Connect Claude Remote MCP
- In Claude's remote MCP / custom connector settings, add:
  - **URL:** `https://<your-mcp>.onrender.com/mcp`
  - **Header:** `Authorization: Bearer <MCP_CLIENT_TOKEN>`
- Run the 7-step Claude prompt sequence from [DEMO.md](./DEMO.md) and refresh the GearLoop web app to verify both interfaces share the exact same live PostgreSQL records.

---

## 4. Live Verification Checklist (Complete Only After Real Testing)

Do not check these off until each step is verified against your live deployed app and database:

- [ ] **Public health checks pass:** `npm run deploy:check -- --api ... --mcp ... --frontend ...` reports `7/7 check(s) passed`.
- [ ] **Register a real business:** Visit `/register`, create a real business owner account, and confirm landing on the Overview dashboard.
- [ ] **Log in and restore the session:** Refresh the browser (`F5`) to confirm session restoration (`GET /api/auth/me`), log out, log back in via `/login`, and refresh again.
- [ ] **Create equipment:** Add at least 2 photography rental items in **Equipment** (e.g., Camera + Lens) and confirm they persist after page refresh.
- [ ] **Create a customer:** Add a customer in **Customers** and open **Details**.
- [ ] **Create a multi-item reservation:** Book 2+ items for a multi-day date range in **Reservations**, confirm inclusive-day pricing, and verify overlapping dates no longer show those items as available.
- [ ] **Confirm, hand over, and return equipment:** Confirm the booking (`PENDING → CONFIRMED`), record handover in **Handovers & Returns** (`ACTIVE`, items → `RENTED`), and record a return (`COMPLETED`).
- [ ] **Verify damaged equipment moves to `MAINTENANCE`:** Record a return with condition `DAMAGED` and confirm the equipment status updates to `MAINTENANCE` and cannot be rebooked until set back to `AVAILABLE`.
- [ ] **Verify dashboard figures:** Return to **Overview** and confirm equipment status counts, completed rental count, and completed revenue match the actual reservations you created.
- [ ] **Connect Claude and test the MCP workflow:** Execute the 7-step Claude MCP workflow in [DEMO.md](./DEMO.md) (check availability → create customer → multi-item reservation → retrieve reservation → handover → damaged return → updated rental summary) and verify the new records appear live in the GearLoop web app.

For troubleshooting any error during deployment, see Section 7 of [DEPLOYMENT.md](./DEPLOYMENT.md).
