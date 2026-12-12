# GearLoop — 5-Minute Product Demonstration Guide

This guide walks through a complete, realistic **photography-equipment rental** demonstration of GearLoop — first in the **web application**, and then through **Claude via the Model Context Protocol (MCP)**.

> **Core architecture message for evaluators:** GearLoop contains **zero AI APIs, zero OpenAI/Anthropic SDKs, and zero hardcoded dashboard metrics**. Every number, inventory item, customer, reservation, handover, and return lives in PostgreSQL via the GearLoop Express API. When Claude connects over MCP, **Claude is simply a conversational interface** — GearLoop remains the single system of record that stores data, enforces availability/overlap rules, and isolates each business.

---

## Pre-Demo Setup (Local Development)

If running locally against a configured Supabase PostgreSQL database:

```bash
npm install
npm run db:generate
npm run db:migrate:deploy
npm run db:seed
npm run dev
```

- **Web App:** `http://localhost:5173`
- **Backend API:** `http://localhost:8000` (`GET /health`, `GET /ready`)
- **MCP Server:** `http://localhost:8001/mcp` (`GET /health`, `GET /ready`)
- **Local Development Seed Account:** `owner@gearloop.demo` / `GearLoopDemo!2026` *(development only — blocked automatically in production)*

The seed script populates **GearLoop Demo Rentals** with 4 photography items and 2 starter customers:

| Equipment | Category | Serial | Daily Rate | Security Deposit |
|---|---|---|---|---|
| Sony A7 IV Camera | Photography | `CAM-102` | ₹1,500 | ₹5,000 |
| Canon RF 70-200mm Lens | Photography | `LEN-204` | ₹900 | ₹3,000 |
| Godox SL60W Light | Lighting | `LGT-018` | ₹350 | ₹1,000 |
| DJI RS 4 Pro Gimbal | Stabilizers | `GMB-310` | ₹700 | ₹2,500 |

---

## Part 1 — 5-Minute Web Application Walkthrough

### Minute 0:00–0:45 — Authentication & Isolated Workspace
1. Open `/register` (or `/login` with the seeded account).
2. Show that creating a business account signs in via an `HttpOnly` cookie and lands directly in an isolated workspace for that business.
3. Refresh the browser (`F5`) to demonstrate **session restoration** via `GET /api/auth/me`.
4. Point out the **Overview** KPI cards and revenue strip — all calculated from real database records.

### Minute 0:45–1:30 — Equipment Inventory & Live Date Availability
1. Open **Equipment**.
2. Click **Add equipment** to add a new item (for example: `Rode Wireless PRO Mic`, category `Audio`, serial `AUD-044`, daily rate `450`, deposit `1500`).
3. Use the **Check rental date availability** card for a 3-day shoot (e.g., `2026-09-10` to `2026-09-12`) to query `GET /api/equipment/availability` and confirm all items are free.
4. Use the category/status filters and click **Details** on an item to inspect its condition and booking history.

### Minute 1:30–2:15 — Customer Management
1. Open **Customers**.
2. Click **Add customer** and register a new production client (e.g., `Aarav Mehta`, `aarav@mehtafilms.in`, `+91 98201 77889`).
3. Click **Details** on `Aarav Mehta` to view contact details and reservation history, then click **New reservation**.

### Minute 2:15–3:15 — Multi-Item Reservation & Overlap Protection
1. In the **Create reservation** modal, choose `Aarav Mehta` and dates `2026-09-10` to `2026-09-12` (3 inclusive days).
2. Select **multiple items**: `Sony A7 IV Camera` (₹1,500/day) + `Canon RF 70-200mm Lens` (₹900/day) + `Godox SL60W Light` (₹350/day).
3. Highlight the live pricing summary: **3 days inclusive × ₹2,750/day = ₹8,250** plus ₹9,000 security deposits.
4. Submit to create a `PENDING` reservation.
5. Click **Confirm** on the row (`PENDING → CONFIRMED`).
6. *(Optional conflict proof)* Open **New reservation** again for overlapping dates (`2026-09-11` to `2026-09-12`): the 3 booked items automatically disappear from available gear, preventing double-booking.

### Minute 3:15–4:20 — Handover, Return & Damage Maintenance
1. Open **Handovers & Returns**.
2. Under **Ready for handover**, click **Record handover** for `Aarav Mehta`, choose condition `EXCELLENT`, enter handover notes (*"Includes 2 batteries, lens hood, and carry case"*), and confirm.
   - Reservation moves to `ACTIVE`; all 3 items automatically become `RENTED`.
3. Under **Active rentals — ready for return**, click **Record return**.
4. Select return condition **`DAMAGED`** — point out the amber warning explaining that damaged gear automatically moves to **`MAINTENANCE`** so it cannot be accidentally rebooked.
5. Enter inspection notes (*"Light stand bracket cracked; inspect camera mount"*) and confirm.
   - Reservation moves to `COMPLETED`; equipment moves to `MAINTENANCE` (`DAMAGED`).

### Minute 4:20–5:00 — Live Revenue Summary, Business Profile & Logout
1. Return to **Overview** and point out:
   - **Completed rental revenue** updated to **₹8,250** (from 1 completed reservation).
   - **Under maintenance** updated to **3** items needing inspection.
2. Open **Business Profile** to show read-only **Owner role** and **Business ID** (with one-click **Copy ID** for MCP setup), edit the business phone/address, and save.
3. Click **Log out** in the sidebar and confirm the user is returned to `/login` and protected views are no longer accessible.

---

## Part 2 — Matching 7-Step Claude MCP Demonstration

Once the GearLoop API and MCP server are deployed over HTTPS (or connected via a remote MCP tunnel) and configured in Claude with `Authorization: Bearer <MCP_CLIENT_TOKEN>`, run this 7-step conversational sequence in Claude while keeping the GearLoop web app open beside it:

| Step | Prompt to Give Claude | MCP Tool Called | What Happens in GearLoop |
|---|---|---|---|
| **1. Check availability** | *"Which photography items are available from 2026-10-05 to 2026-10-07?"* | `check_equipment_availability` | Queries `GET /api/equipment/availability` for the configured business only. |
| **2. Create a customer** | *"Create a new customer named Priya Menon with email priya@menonphoto.in and phone +91 98450 22334."* | `create_customer` | Calls `POST /api/customers` and stores the record in PostgreSQL. |
| **3. Create a multi-item reservation** | *"Book both the Sony A7 IV Camera and the Canon RF 70-200mm Lens for Priya Menon from 2026-10-05 to 2026-10-07."* | `create_reservation` (`equipmentIds`) | Calls `POST /api/reservations` with both UUIDs; calculates 3 days × ₹2,400 = ₹7,200 inside a `Serializable` transaction. |
| **4. Retrieve the reservation** | *"Show me the full details of Priya's new reservation."* | `get_reservation` | Calls `GET /api/reservations/:id` and returns customer, items, dates, total, and status. |
| **5. Confirm & record handover** | *"Confirm Priya's reservation and record the equipment handover in EXCELLENT condition with a note that two batteries and lens caps were included."* | `update_reservation_status`, `record_handover` | Moves reservation `PENDING → CONFIRMED → ACTIVE` and sets both items to `RENTED`. |
| **6. Record a damaged return** | *"Record the return for Priya's reservation as DAMAGED — note that the lens filter ring is dented."* | `record_return` | Marks reservation `COMPLETED` and automatically moves the returned kit to `MAINTENANCE` (`DAMAGED`). |
| **7. Retrieve updated rental summary** | *"Give me the updated GearLoop rental and revenue summary."* | `get_rental_summary` | Queries `GET /api/summary` and reports live inventory statuses, completed rentals, and revenue totals. |

**Cross-channel proof:** Refresh the GearLoop web app after Step 3, Step 5, and Step 6 — every change Claude makes through MCP appears immediately in the web UI, and any change made in the web UI is immediately visible to Claude.

---

## Remaining External Setup Before Going Live

GearLoop's code, migrations, tests, and deployment configs (`render.yaml`, `frontend/vercel.json`, `DEPLOYMENT.md`) are ready, but live hosting still requires your external accounts and secrets:

1. **Supabase PostgreSQL:** Create a project and copy both `DATABASE_URL` (Transaction Pooler, port `6543`, `?pgbouncer=true&connection_limit=5&sslmode=require`) and `DIRECT_URL` (Session/Direct, port `5432`, `?sslmode=require`).
2. **Generate 3 distinct 32+ character secrets:** `JWT_SECRET`, `MCP_API_TOKEN`, and `MCP_CLIENT_TOKEN`.
3. **Render (`gearloop-api` and `gearloop-mcp`):** Deploy from GitHub using `render.yaml`, enter the environment variables, and verify `/health` and `/ready` return HTTP `200`.
4. **Vercel (`frontend/`):** Import the repository with root directory `frontend`, set `VITE_API_URL` (or configure the same-origin `/api/:path*` proxy with `VITE_API_URL="/"`), deploy, and copy the resulting HTTPS URL into Render's `FRONTEND_ORIGIN`.
5. **Claude Remote MCP Connector:** Register your business in the live web app, copy the **Business ID** from **Business Profile**, set `MCP_BUSINESS_ID` on both Render services, and add `https://<your-mcp-host>.onrender.com/mcp` with `Authorization: Bearer <MCP_CLIENT_TOKEN>` in Claude.

---

## Known Limitations

- **Live cloud services not yet provisioned:** Real Supabase PostgreSQL connectivity, Prisma migrations on live Supabase, Render/Vercel deployments, and live Claude remote MCP execution have not been executed yet because external credentials have not been supplied.
- **Offline automated test harness:** Backend automated tests use an isolated in-memory Prisma-compatible mock store (`backend/tests/testDb.ts`), and MCP tests use an in-process mock GearLoop HTTP backend (`mcp-server/tests/mcp.test.ts`). Real PostgreSQL `Serializable` concurrency behavior under load still needs verification against a live database.
- **Cross-domain cookie privacy rules:** Hosting the frontend on `*.vercel.app` and the API on `*.onrender.com` uses third-party cookies (`SameSite=None; Secure`), which Safari/Brave/Firefox privacy settings may block. Use a shared custom root domain or the Vercel `/api/:path*` rewrite documented in [DEPLOYMENT.md](./DEPLOYMENT.md) for strict first-party cookies.
- **Single-role accounts & operational scope:** Each business currently has owner accounts (no staff/admin RBAC or team invitation flow yet), and GearLoop focuses strictly on rental inventory, customers, bookings, handovers, returns, and summary reporting (no online payment gateway, automated email notifications, or PDF invoice generation).
