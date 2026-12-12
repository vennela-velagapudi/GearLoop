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
- `MCP_API_TOKEN` — Same random secret (16+ characters) set in `backend/.env` for MCP-to-backend authentication.
- `MCP_BUSINESS_ID` — Business UUID that this MCP server is strictly restricted to (default demo business: `00000000-0000-4000-8000-000000000001`).
- `MCP_CLIENT_TOKEN` — Separate random Bearer secret (16+ characters) required in the `Authorization: Bearer <token>` header from MCP clients such as Claude.
- `MCP_ALLOWED_ORIGINS` *(optional)* — Comma-separated browser origins allowed by CORS (leave empty for server-to-server MCP clients).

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
- **Business profile:** Click **Business Profile** in the sidebar (or your profile badge) to view and update your business profile.

---

## 4. Build, Typecheck & Automated Tests

```bash
# Type-check all workspaces
npm run typecheck

# Production build for backend, frontend, and MCP server
npm run build

# Run all automated tests (backend + MCP server + frontend + env validator + deployment checker; uses isolated offline test setups, never touches production)
npm test

# Validate local or production environment files offline (never prints secrets or makes network calls)
npm run env:check
npm run env:check:prod

# Check public HTTPS /health, /ready, and SPA routes after live deployment (read-only GET, no tokens)
npm run deploy:check -- --api https://<your-api>.onrender.com --mcp https://<your-mcp>.onrender.com --frontend https://<your-app>.vercel.app

# Run individual workspace test suites
npm run test -w backend
npm run test -w mcp-server
npm run test -w frontend

# Security audit
npm audit
```

---

## 5. Claude MCP Integration (`mcp-server`)

GearLoop includes a dedicated TypeScript Model Context Protocol (MCP) server (`mcp-server/`) that lets Claude read and manage real rental records stored in the same PostgreSQL database as the web application.

### How It Works

- Uses `@modelcontextprotocol/sdk` with **stateless Streamable HTTP** (`POST /mcp`).
- Creates a **fresh `McpServer` and `StreamableHTTPServerTransport` per request**, then closes both cleanly when the response ends (preventing cross-request state leaks).
- Delegates all business logic, availability checks, reservation conflict detection, and handover/return state transitions to the GearLoop backend API — business rules are never duplicated in the MCP server.
- Exposes liveness (`GET /health`) and backend readiness (`GET /ready`) endpoints.

### Authentication & Tenant Security

GearLoop separates inbound MCP client auth from MCP-to-backend auth:
1. **Inbound client auth**: Every request to `POST /mcp` must include `Authorization: Bearer <MCP_CLIENT_TOKEN>`, verified with constant-time SHA-256 comparison.
2. **Outbound backend auth**: The MCP server authenticates to the backend using `x-mcp-token: <MCP_API_TOKEN>` and `x-mcp-business-id: <MCP_BUSINESS_ID>`.
3. **Strict business scoping**: Tool callers cannot pass a `businessId` to access another tenant's data, and user-only routes (`/api/auth/*`, `/api/business`) are not exposed through MCP.

### Running & Testing Locally

Start all services with `npm run dev` (or run `npm run dev -w mcp-server` alongside the backend):
- MCP endpoint (local development): `http://localhost:8001/mcp`
- Liveness check: `GET http://localhost:8001/health`
- Readiness check: `GET http://localhost:8001/ready`

Run automated MCP protocol and tool tests locally:
```bash
npm run test -w mcp-server
```

### Connecting Claude (Future Remote Deployment)

Local `http://localhost:8001/mcp` is for local development and testing. To connect Claude (such as Claude.ai remote MCP / custom connectors) after deploying GearLoop:
1. Deploy `backend` and `mcp-server` behind **HTTPS** (do not expose plain HTTP in production).
2. Set strong, distinct values for `MCP_API_TOKEN` (shared between `backend` and `mcp-server`), `MCP_CLIENT_TOKEN` (in `mcp-server`), and `MCP_BUSINESS_ID` (matching your target business UUID).
3. In Claude's remote MCP connector settings, enter your deployed HTTPS MCP URL (`https://<your-deployed-mcp-host>/mcp`) and configure the `Authorization: Bearer <MCP_CLIENT_TOKEN>` header.

### Available MCP Tools (16)

| Category | Tool Name | Purpose |
|---|---|---|
| Equipment | `list_equipment` | List equipment with optional `status`, `category`, and `search` filters |
| Equipment | `get_equipment` | Get one equipment record by UUID |
| Equipment | `create_equipment` | Add new equipment to inventory |
| Equipment | `update_equipment` | Update equipment details, status, or condition |
| Equipment | `check_equipment_availability` | Check available equipment for `startDate`..`endDate` (optionally for a specific `equipmentId` or `category`) |
| Customers | `list_customers` | List customers, optionally filtering by `search` or `withActiveReservationsOnly` |
| Customers | `get_customer` | Get one customer record by UUID |
| Customers | `create_customer` | Create a new customer |
| Customers | `update_customer` | Update a customer's name, email, or phone |
| Reservations | `list_reservations` | List reservations with optional `status`, `customerId`, and `equipmentId` filters |
| Reservations | `get_reservation` | Get one reservation with customer, equipment, handover, and return details |
| Reservations | `create_reservation` | Create a single-item (`equipmentId`) or multi-item (`equipmentIds`) reservation (enforces availability and non-overlapping dates) |
| Reservations | `update_reservation_status` | Confirm (`CONFIRMED`) or cancel (`CANCELLED`) a reservation |
| Lifecycle | `record_handover` | Record handover (`PENDING`/`CONFIRMED` → `ACTIVE`, equipment → `RENTED`) |
| Lifecycle | `record_return` | Record return (`ACTIVE` → `COMPLETED`, equipment → `AVAILABLE` or `MAINTENANCE` if `DAMAGED`) |
| Reporting | `get_rental_summary` | Return live counts for equipment statuses, customers, reservations by status, completed revenue, and active/confirmed pipeline revenue |

### Example Prompts for Claude

- *"Show me all equipment currently available."*
- *"Add a new Sony FX3 camera with a daily rental price of 800."*
- *"Find customers who have active reservations."*
- *"Check whether this camera is available from 2026-08-10 to 2026-08-12."*
- *"Create a reservation for this customer and camera for 2026-08-10 to 2026-08-12, then confirm it."*
- *"Record the equipment handover in EXCELLENT condition."*
- *"Record the return and mark the equipment as DAMAGED with a note about the scratched lens."*
- *"Show our current rental summary."*

---

## 6. Authentication & Multi-Business Isolation Notes

- Browser sessions use `HttpOnly`, `SameSite=Lax` (`Secure` in production) JWT cookies sent via `credentials: "include"`. Tokens are never stored in `localStorage`.
- For cross-domain HTTPS deployments (e.g., frontend on Vercel and API on Render), set `COOKIE_SAME_SITE="none"`, `COOKIE_SECURE="true"`, `TRUST_PROXY="1"` (default in production), and configure `FRONTEND_ORIGIN` to the exact frontend URL. When `COOKIE_SAME_SITE="none"` is enabled, GearLoop validates the `Origin` header on cookie-authenticated `POST`, `PATCH`, `PUT`, and `DELETE` requests to mitigate CSRF.
- `frontend/vercel.json` rewrites SPA routes (`/`, `/login`, `/register`) to `/index.html` while leaving `/api/*` paths untouched.
- Every rental endpoint derives `businessId` exclusively from the authenticated user's database record (or the server-configured `MCP_BUSINESS_ID` for verified MCP calls) and never trusts client-supplied business IDs.
- Reservation creation runs inside a PostgreSQL `Serializable` Prisma transaction to reduce double-booking race conditions; high-contention production deployments should also add a PostgreSQL exclusion constraint (`EXCLUDE USING gist`) if stricter database-level enforcement is required.

---

## 7. Production Deployment & Product Demo

- **First Deployment Playbook:** See [FIRST_DEPLOYMENT.md](./FIRST_DEPLOYMENT.md) for the beginner-friendly Supabase setup guide, secrets table, 7-stage launch sequence, `npm run deploy:check` usage, and live verification checklist.
- **Deployment Reference & Troubleshooting:** See [DEPLOYMENT.md](./DEPLOYMENT.md) for complete Render (`render.yaml`), Vercel (`frontend/vercel.json`), cross-origin cookie/proxy options, and deployment troubleshooting.
- **5-Minute Product Demo:** See [DEMO.md](./DEMO.md) for the complete photography-equipment rental walkthrough (web application + matching 7-step Claude MCP sequence, remaining external setup, and known limitations).
