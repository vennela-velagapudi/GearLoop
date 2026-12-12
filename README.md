# GearLoop — starter project

GearLoop is a rental-operations app starter: inventory, customers, reservations, handovers and returns.
Stack: React + Vite + TypeScript, Express + Prisma, PostgreSQL (Supabase), and a separate MCP server.

## Requirements
- Node.js 20+
- npm
- A Supabase PostgreSQL project

## 1. Configure environment
Copy `backend/.env.example` to `backend/.env` and `mcp-server/.env.example` to `mcp-server/.env`.
Set `DATABASE_URL` to your Supabase **Session pooler** connection string. Use the same
`MCP_API_TOKEN` in both files. For local development, the frontend runs at port 5173.

## 2. Install
From this folder:
```bash
npm install
npm run db:generate
npm run db:push
npm run db:seed
```

## 3. Run
```bash
npm run dev
```
- Web app: http://localhost:5173
- API: http://localhost:8000
- MCP: http://localhost:8001/mcp

Demo login: `owner@gearloop.demo` / `GearLoopDemo!2026`

## Notes
This is a development starter, not a production-ready service. Before public deployment:
replace demo credentials and secrets, add robust tenant-scoped authorization, configure
HTTPS/CORS, rate limits, backups, logging, and production migrations. Do not commit `.env`.

The MCP endpoint is a local development endpoint. A public Claude connection requires
deploying it behind HTTPS and implementing per-user/per-business authentication.
