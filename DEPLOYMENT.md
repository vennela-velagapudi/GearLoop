# GearLoop Deployment Guide & Live Launch Runbook (Supabase + Render / Vercel)

This guide covers everything needed to take GearLoop from local development to a live public deployment across:
- **Supabase** — PostgreSQL database
- **Render** — Express API (`gearloop-api`), MCP server (`gearloop-mcp`), and Static Site frontend (`gearloop-frontend`, included in [render.yaml](./render.yaml))
- **Vercel** *(optional alternative)* — React + Vite frontend (`frontend/`)
- **Claude** — Remote MCP connector

No credentials or real `.env` files are stored in this repository. **No live cloud service has been provisioned or connected yet** — follow the checklist below (or the step-by-step execution playbook in [FIRST_DEPLOYMENT.md](./FIRST_DEPLOYMENT.md)) once you have your Supabase, Render, and Vercel accounts ready.

---

## 1. Deployment Readiness Checklist (Local vs. Manual Account Actions)

### Already Verified Locally (No Cloud Accounts Required)
- [x] Prisma schema validation (`prisma validate`) & Prisma Client v6.12.0 generation (`npm run db:generate`)
- [x] Non-destructive SQL migrations (`20261212000000_init_base_schema`, `20261212000100_add_auth_users_and_business_profile`)
- [x] Production builds (`npm run build`) and TypeScript checks (`npm run typecheck`) for `backend`, `frontend`, and `mcp-server`
- [x] Automated offline test suites (`npm test`) and dependency security audit (`npm audit` — 0 vulnerabilities)
- [x] Render Blueprint ([render.yaml](./render.yaml)), Vercel SPA config ([frontend/vercel.json](./frontend/vercel.json)), and offline env validator (`npm run env:check:prod`)

### Manual Account Sequence (Requires Your Credentials)
Complete these 8 steps in order:

1. **Create Supabase Project** *(Manual — Supabase Dashboard)*: Create a PostgreSQL project and note your database password.
2. **Gather Connection Strings & Generate Secrets** *(Manual + Local Offline Check)*:
   - Copy Supabase `DATABASE_URL` (Transaction Pooler, port `6543`) and `DIRECT_URL` (Direct/Session Pooler, port `5432`).
   - Generate 3 distinct 32+ character random secrets (`JWT_SECRET`, `MCP_API_TOKEN`, `MCP_CLIENT_TOKEN`).
   - *(Optional)* Validate your local `.env` files offline without leaking secrets: `npm run env:check:prod`.
3. **Apply Initial Database Migrations** *(Manual — Fresh Supabase DB)*: Run `npm run db:migrate:deploy` and verify with `prisma migrate status` (never use `migrate reset`).
4. **Deploy Render Backend (`gearloop-api`)** *(Manual — Render Dashboard)*: Deploy via [render.yaml](./render.yaml) or manual Web Service, add secrets, and confirm `/health` and `/ready` return `200`.
5. **Deploy Render MCP Server (`gearloop-mcp`)** *(Manual — Render Dashboard)*: Configure `BACKEND_URL` pointing to `gearloop-api`, set `MCP_API_TOKEN`, `MCP_CLIENT_TOKEN`, and `MCP_BUSINESS_ID`, and confirm `/health` and `/ready` return `200`.
6. **Deploy Vercel Frontend (`frontend/`)** *(Manual — Vercel Dashboard)*: Import repo with Root Directory `frontend`, set `VITE_API_URL`, and deploy.
7. **Connect Frontend ↔ Backend** *(Manual — Render + Browser Check)*: Set `FRONTEND_ORIGIN` on `gearloop-api` to your exact Vercel HTTPS URL (or configure the Vercel `/api/:path*` same-origin proxy), then register your first business account and verify login + browser refresh.
8. **Connect Claude Remote MCP** *(Manual — GearLoop + Render + Claude)*: Copy your real **Business ID** from **Business Profile**, set `MCP_BUSINESS_ID` on both Render services, and add `https://<your-mcp>.onrender.com/mcp` with `Authorization: Bearer <MCP_CLIENT_TOKEN>` in Claude.

---

## 2. Generate Fresh Secrets & Validate Environment Offline

Run this command **three separate times** so all three secrets are unique (32+ characters each):

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

1. `JWT_SECRET` — Backend only (`gearloop-api`)
2. `MCP_API_TOKEN` — Shared between `gearloop-api` and `gearloop-mcp`
3. `MCP_CLIENT_TOKEN` — `gearloop-mcp` and Claude Remote MCP connector only (**must be distinct from `MCP_API_TOKEN` and `JWT_SECRET`**)

### Offline Environment Validator

Before starting locally or pasting values into Render/Vercel, run GearLoop's built-in offline validator. It checks required keys, PostgreSQL URI parameters (`pgbouncer=true`, `sslmode=require`, port `6543` vs. `5432`), port ranges, secret strength, distinct MCP tokens, and cross-service consistency — **without making any network calls or printing secret values**:

```bash
# Validate local development .env files
npm run env:check

# Validate production readiness (strict HTTPS, 32+ char secrets, sslmode=require, distinct tokens)
npm run env:check:prod
```

---

## 3. First-Deployment Database Procedure (Fresh Supabase DB)

> **Safety rule:** Never run `prisma migrate reset`, drop tables, or run destructive SQL against an existing database.

### Step 3.1 — Get Both Supabase Connection Strings
In **Supabase Dashboard → Project Settings → Database → Connection String (URI)**:

1. **`DATABASE_URL` — Runtime Pooled Connection (Transaction Pooler, port `6543`):**
   ```text
   postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&sslmode=require
   ```
   *Used by Prisma Client in the Express backend at runtime so concurrent HTTP requests share pooled connections without exhausting PostgreSQL limits. `pgbouncer=true` disables prepared statements that are incompatible with transaction pooling.*

2. **`DIRECT_URL` — Migration Connection (Session Pooler recommended for IPv4, or Direct, port `5432`):**
   ```text
   postgresql://postgres.<PROJECT_REF>:<PASSWORD>@aws-0-<REGION>.pooler.supabase.com:5432/postgres?sslmode=require
   ```
   *Used exclusively by Prisma CLI (`prisma migrate deploy`, `prisma migrate status`) because schema DDL operations require a session/direct connection rather than transaction pooling.*
   - **Important IPv4 vs. IPv6 note:** Supabase's direct database host (`db.<PROJECT_REF>.supabase.co:5432`) resolves over **IPv6 only** unless you enable Supabase's paid IPv4 add-on. Render services and many local/corporate networks are **IPv4-only**, so use the **Session Pooler** URI (`aws-0-<REGION>.pooler.supabase.com:5432`) as `DIRECT_URL` whenever IPv6 is unavailable. It supports IPv4 out of the box and works reliably with Prisma migrations.

GearLoop uses standard PostgreSQL tables only — **no extra PostgreSQL extensions (such as `pgvector`) are required**.

### Step 3.2 — Apply & Verify Migrations on a Fresh Database
With `DATABASE_URL` and `DIRECT_URL` set in your local `backend/.env` (or automatically via Render's `gearloop-api` startup command):

```bash
npm run db:generate
npm run db:migrate:deploy
```

Verify that both migrations applied cleanly and zero drift exists:

```bash
npm exec -w backend -- prisma migrate status
```

Expected output confirms both migrations are applied in order:
1. `20261212000000_init_base_schema`
2. `20261212000100_add_auth_users_and_business_profile`
Followed by: `Database schema is up to date!`

*(If you are upgrading an existing Supabase database previously initialized with `db:push`, follow **Case B** or **Case C** in [README.md](./README.md) before running `db:migrate:deploy`.)*

### Step 3.3 — Create Your First Business Account (Recommended)
1. Once `gearloop-api` and Vercel are deployed, open `https://<your-app>.vercel.app/register`.
2. Register your real business owner account (name, business name, email, strong password).
3. GearLoop creates an isolated `Business` and `OWNER` `User` in Supabase PostgreSQL and signs you in via an `HttpOnly` session cookie.
4. Open **Business Profile** and click **Copy ID** to get your real `MCP_BUSINESS_ID`.

### Step 3.4 — Populating Demo Data Safely (Optional)
- **Local development:** Run `npm run db:seed` to create `GearLoop Demo Rentals` (`owner@gearloop.demo` / `GearLoopDemo!2026`), 4 photography equipment items, and 2 starter customers. Repeated runs never create duplicates or overwrite existing edits.
- **Production:** Do **not** run `npm run db:seed` in production unless you intentionally want demo inventory. When `NODE_ENV=production`, `backend/prisma/seed.ts` refuses to run unless **both** `ALLOW_DEMO_SEED=true` and a unique, strong `DEMO_OWNER_PASSWORD` (12+ chars with uppercase, lowercase, number, and symbol; never `GearLoopDemo!2026`) are explicitly set.

---

## 4. Deploy Backend & MCP Server on Render

Deploy both services from the repository root via **Render Dashboard → New → Blueprint** using [render.yaml](./render.yaml), or create them manually:

### Service 1: `gearloop-api` (Backend)

| Setting | Value |
|---|---|
| Root Directory | *(repository root)* |
| Build Command | `npm ci --include=dev && npm run db:generate && npm run build -w backend` |
| Start Command *(Free or Paid plan)* | `npm run db:migrate:deploy && npm run start -w backend` |
| Optional Pre-Deploy Command *(Paid plans only)* | `npm run db:migrate:deploy` *(then simplify Start Command to `npm run start -w backend`)* |
| Health Check Path | `/health` |

**Environment Variables (`gearloop-api`):**
- `NODE_ENV` = `production`
- `TRUST_PROXY` = `1`
- `COOKIE_SAME_SITE` = `none` *(or `lax` if using same root domain / Vercel `/api` proxy)*
- `COOKIE_SECURE` = `true`
- `DATABASE_URL` = *(Supabase Transaction Pooler URI, port `6543`, `?pgbouncer=true&connection_limit=5&sslmode=require`)*
- `DIRECT_URL` = *(Supabase Session/Direct URI, port `5432`, `?sslmode=require`)*
- `JWT_SECRET` = *(generated 32+ char secret #1)*
- `FRONTEND_ORIGIN` = `https://<your-app>.vercel.app` *(no trailing slash; comma-separated if multiple)*
- `MCP_API_TOKEN` = *(generated 32+ char secret #2)*
- `MCP_BUSINESS_ID` = *(UUID of the business account Claude will manage)*

Verify after deploy:
- `GET https://<your-api>.onrender.com/health` → `200 {"ok":true,"service":"GearLoop API"}`
- `GET https://<your-api>.onrender.com/ready` → `200 {"ok":true,"service":"GearLoop API","database":"reachable"}`

### Service 2: `gearloop-mcp` (MCP Server)

| Setting | Value |
|---|---|
| Root Directory | *(repository root)* |
| Build Command | `npm ci --include=dev && npm run build -w mcp-server` |
| Start Command | `npm run start -w mcp-server` |
| Health Check Path | `/health` |

**Environment Variables (`gearloop-mcp`):**
- `NODE_ENV` = `production`
- `BACKEND_URL` = `https://<your-api>.onrender.com` *(no trailing slash)*
- `MCP_API_TOKEN` = *(exact same value as `gearloop-api` — secret #2)*
- `MCP_BUSINESS_ID` = *(exact same business UUID as `gearloop-api`)*
- `MCP_CLIENT_TOKEN` = *(distinct generated 32+ char secret #3 for Claude)*
- `MCP_ALLOWED_ORIGINS` = *(leave empty for server-to-server clients like Claude)*

Verify after deploy:
- `GET https://<your-mcp>.onrender.com/health` → `200 {"ok":true,"service":"GearLoop MCP","version":"0.2.0"}`
- `GET https://<your-mcp>.onrender.com/ready` → `200 {"ok":true,"service":"GearLoop MCP","backend":"reachable"}`
- `POST https://<your-mcp>.onrender.com/mcp` without `Authorization` → `401`

---

## 5. Deploy Frontend — Option A: Render Static Site (Included in `render.yaml`)

`gearloop-frontend` is configured directly in [render.yaml](./render.yaml) as a Render Static Site so all three GearLoop services can be managed from one Render Blueprint:

| Setting | Value |
|---|---|
| Service Type / Runtime | `type: web`, `runtime: static` |
| Root Directory | *(repository root)* |
| Build Command | `npm ci --include=dev && npm run build -w frontend` |
| Publish Directory (`staticPublishPath`) | `frontend/dist` |
| SPA Rewrite Route | `/*` → `/index.html` (`type: rewrite`) |
| Environment Variable | `VITE_API_URL` = `https://gearloop-api-f4i5.onrender.com` *(your deployed `gearloop-api` HTTPS URL, no trailing slash)* |

### Deployment Steps (Render Static Site)
1. In **Render Dashboard → Blueprints**, sync the `main` branch so Render creates and builds `gearloop-frontend` automatically from [render.yaml](./render.yaml).
2. Wait for the static build to finish and copy the live HTTPS URL Render assigns to `gearloop-frontend` (for example, `https://gearloop-frontend-xxxx.onrender.com`).
3. **Update `FRONTEND_ORIGIN` on `gearloop-api`:**
   - Open **Render Dashboard → `gearloop-api` → Environment**.
   - Set `FRONTEND_ORIGIN` to the exact `https://<your-gearloop-frontend>.onrender.com` URL (**no trailing slash**).
   - Confirm `COOKIE_SAME_SITE=none`, `COOKIE_SECURE=true`, and `TRUST_PROXY=1` remain set on `gearloop-api`.
   - Save changes so `gearloop-api` restarts with the new allowed origin.
4. **Verify after deploy:**
   - Run the read-only public health check locally:
     ```bash
     npm run deploy:check -- \
       --api https://gearloop-api-f4i5.onrender.com \
       --mcp https://<your-mcp>.onrender.com \
       --frontend https://<your-gearloop-frontend>.onrender.com
     ```
   - Confirm `/`, `/login`, and `/register` return `200` HTML (proving the `/*` → `/index.html` SPA rewrite works on direct navigation and refresh).
   - Sign in on `/login`, refresh the page (`F5`) to confirm session restoration (`GET /api/auth/me`), and verify mutations (`POST`/`PATCH`) succeed with CORS and CSRF `Origin` protection active.

### Cross-Domain `HttpOnly` Cookies Across Separate Render Domains
Because `onrender.com` is on the browser Public Suffix List, `gearloop-frontend-*.onrender.com` and `gearloop-api-*.onrender.com` are treated as **cross-site**:
- GearLoop sends `credentials: "include"` on all API calls, sets `HttpOnly`, `Secure`, `SameSite=None` session cookies, allows only the exact `FRONTEND_ORIGIN` in CORS, and enforces strict `Origin` header CSRF checks on cookie-authenticated `POST`/`PATCH`/`PUT`/`DELETE` requests.
- **Browser privacy caveat:** Safari (ITP), Brave, and Firefox strict privacy modes may block cross-site cookies between two separate `*.onrender.com` subdomains.
- **Recommended first-party fallback (without weakening auth):** Either attach custom subdomains under one root domain (`app.yourdomain.com` + `api.yourdomain.com`, with `COOKIE_SAME_SITE="lax"`), **or** add a Render Static Site proxy rewrite in [render.yaml](./render.yaml) **before** the `/*` catch-all:
  ```yaml
  routes:
    - type: rewrite
      source: /api/*
      destination: https://gearloop-api-f4i5.onrender.com/api/*
    - type: rewrite
      source: /*
      destination: /index.html
  ```
  Then set `VITE_API_URL="/"` on `gearloop-frontend` and `COOKIE_SAME_SITE="lax"` on `gearloop-api` so session cookies stay strictly first-party.

---

## 5B. Deploy Frontend — Option B: Vercel (Optional Alternative)

1. In [Vercel](https://vercel.com), import the `GearLoop` GitHub repository.
2. Set **Root Directory** to `frontend`.
3. Vercel automatically uses [frontend/vercel.json](./frontend/vercel.json) (`framework: vite`, `buildCommand: npm run build`, `outputDirectory: dist`, SPA rewrites for `/`, `/login`, `/register`).
4. Add environment variable in **Project Settings → Environment Variables**:
   - `VITE_API_URL` = `https://gearloop-api-f4i5.onrender.com` *(no trailing slash)* — **or** `/` if using a Vercel `/api/:path*` proxy rewrite placed before the SPA catch-all in [frontend/vercel.json](./frontend/vercel.json).
5. Deploy, then copy your live `https://<your-app>.vercel.app` URL into `FRONTEND_ORIGIN` on Render's `gearloop-api` and redeploy/restart `gearloop-api`.

---

## 6. Connect Claude Remote MCP

1. Open your deployed GearLoop web app, log in, go to **Business Profile**, and click **Copy ID**.
2. Set `MCP_BUSINESS_ID` to that UUID on **both** `gearloop-api` and `gearloop-mcp` on Render and wait for restart.
3. In Claude's remote MCP / custom connector settings:
   - **Endpoint URL:** `https://<your-mcp>.onrender.com/mcp`
   - **Header:** `Authorization: Bearer <MCP_CLIENT_TOKEN>`
4. Follow the 7-step prompt sequence in [DEMO.md](./DEMO.md) and confirm records appear live in the web app.

---

## 7. Deployment Troubleshooting Guide

### 1. Render Startup Failures
- **Symptom:** Deploy fails immediately with `Error: JWT_SECRET must be set...`, `DATABASE_URL must be configured...`, `FRONTEND_ORIGIN must be explicitly set...`, or `BACKEND_URL must be set...`.
  - **Cause:** Strict production config validation in `backend/src/config.ts` or `mcp-server/src/config.ts` caught missing, short (<32 chars), HTTP, localhost, wildcard (`*`), or placeholder values.
  - **Fix:** Run `npm run env:check:prod` against your planned values, replace placeholders with 32+ char random secrets and `https://` URLs, and redeploy.
- **Symptom:** Blueprint sync complains about `preDeployCommand` on the Free plan.
  - **Cause:** Render restricts `preDeployCommand` to Starter+ paid plans.
  - **Fix:** Keep `startCommand: npm run db:migrate:deploy && npm run start -w backend` (already configured in `render.yaml`).

### 2. Supabase Connection Errors
- **Symptom:** `GET /ready` returns `503 {"database":"unreachable"}` or logs show `P1001: Can't reach database server`, `ENETUNREACH`, or `prepared statement "s0" already exists`.
  - **Cause:** Using Supabase's IPv6-only direct host (`db.<PROJECT_REF>.supabase.co`) from an IPv4-only host like Render, missing `?pgbouncer=true` on port `6543`, missing `sslmode=require`, special characters in the password not URL-encoded, or Supabase project paused on the Free tier.
  - **Fix:** Confirm the Supabase project is active, URL-encode special characters in the password (e.g., `@` → `%40`), use the **IPv4-compatible pooler host** (`aws-0-<REGION>.pooler.supabase.com`) for both `DATABASE_URL` (port `6543`, `?pgbouncer=true&connection_limit=5&sslmode=require`) and `DIRECT_URL` (Session Pooler, port `5432`, `?sslmode=require`).

### 3. Prisma Migration Failures
- **Symptom:** `prisma migrate deploy` hangs, fails with `P1012` (`Environment variable not found: DIRECT_URL`), or fails with `P3005` (`The database schema is not empty`).
  - **Cause:** `DIRECT_URL` is missing or accidentally set to port `6543` (`pgbouncer=true`), or you pointed migrations at an older database initialized with `db:push`.
  - **Fix:** Set `DIRECT_URL` to Supabase's **port `5432`** Direct/Session Pooler URI with `?sslmode=require` (no `pgbouncer=true`). For `P3005` on an existing non-empty database, follow **Case B** or **Case C** in [README.md](./README.md) (`prisma migrate resolve --applied ...`) — **never** run `prisma migrate reset`.

### 4. Vercel API Proxy Problems
- **Symptom:** Frontend requests hit `http://localhost:8000` in production, or `/api/*` returns `index.html` HTML instead of JSON.
  - **Cause:** `VITE_API_URL` was not set in Vercel (or changed without triggering a fresh Vercel build, since Vite bakes `VITE_*` vars at build time), or the `/api/:path*` proxy rewrite was placed *after* the SPA catch-all rewrite in `frontend/vercel.json`.
  - **Fix:** Place `{ "source": "/api/:path*", "destination": "https://<your-api>.onrender.com/api/:path*" }` **first** in `frontend/vercel.json`, set `VITE_API_URL="/"` in Vercel Project Settings, and trigger a clean redeploy without build cache.

### 5. Cookie & Session Problems
- **Symptom:** Login succeeds (`200`), then refreshing the page redirects back to `/login`, or mutations return `403 Origin header is required` / `403 Origin is not allowed`.
  - **Cause:** Third-party cookie blocking (Safari/Brave/Firefox) across `*.vercel.app` and `*.onrender.com`, a trailing slash or mismatch in `FRONTEND_ORIGIN`, or `COOKIE_SAME_SITE=lax` used across different root domains.
  - **Fix:** Verify `FRONTEND_ORIGIN` matches the browser's exact origin (`https://your-app.vercel.app`, no trailing slash). If third-party cookies are blocked in your browser, switch to the Vercel `/api/:path*` proxy with `VITE_API_URL="/"` and `COOKIE_SAME_SITE="lax"`, or use custom subdomains under one root domain.

### 6. MCP Authentication Failures
- **Symptom:** `POST /mcp` returns `401` (`Missing or invalid Bearer token`), or tool calls return `GearLoop API error (401/403)`.
  - **Cause:** Missing `Authorization: Bearer <MCP_CLIENT_TOKEN>` header, or `MCP_API_TOKEN` / `MCP_BUSINESS_ID` do not match identically between `gearloop-mcp` and `gearloop-api`.
  - **Fix:** Confirm `MCP_CLIENT_TOKEN` matches Claude's Bearer header, `MCP_API_TOKEN` matches identically on both Render services (and differs from `MCP_CLIENT_TOKEN`), and `MCP_BUSINESS_ID` is the exact Business UUID from **Business Profile** on both services.

### 7. Claude Connection Errors
- **Symptom:** Claude cannot discover tools, gets `404` / `405`, or times out on the first request.
  - **Cause:** Connector URL omitted `/mcp` at the end, used `http://` instead of `https://`, or Render's Free-tier web services spun down after 15 minutes of inactivity (cold start takes ~30–50 seconds).
  - **Fix:** Verify the connector URL ends with `/mcp` (`https://<your-mcp>.onrender.com/mcp`), wake both services by visiting `/health` and `/ready` before starting a live demo, and confirm `GET https://<your-mcp>.onrender.com/ready` returns `200 {"backend":"reachable"}`.
