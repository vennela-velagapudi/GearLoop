import { describe, it } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { loadConfig } from "../src/config";
import { createApp } from "../src/app";
import { createIsolatedTestDb } from "./testDb";

const STRONG_SECRET = "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8";
const PROD_DB_URL =
  "postgresql://postgres.abc123:supersecret@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require";

describe("GearLoop Phase 5 — Production Configuration & Readiness", () => {
  it("enforces strict production config validation (JWT secret, DB URL, HTTPS FRONTEND_ORIGIN, trustProxy, cookieSecure)", () => {
    // Rejects short JWT_SECRET in production (<32 chars)
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: PROD_DB_URL,
          JWT_SECRET: "too-short-for-prod-1234",
          FRONTEND_ORIGIN: "https://gearloop.vercel.app"
        }),
      /32 characters/
    );

    // Rejects placeholder or non-PostgreSQL DATABASE_URL in production
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL:
            "postgresql://postgres.PROJECT_REF:YOUR_PASSWORD@aws-0-REGION.pooler.supabase.com:6543/postgres",
          JWT_SECRET: STRONG_SECRET,
          FRONTEND_ORIGIN: "https://gearloop.vercel.app"
        }),
      /DATABASE_URL/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: "mysql://user:pass@host:3306/db",
          JWT_SECRET: STRONG_SECRET,
          FRONTEND_ORIGIN: "https://gearloop.vercel.app"
        }),
      /DATABASE_URL/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "development",
          JWT_SECRET: STRONG_SECRET,
          PORT: "99999"
        }),
      /PORT/
    );

    // Rejects missing, http://, or wildcard FRONTEND_ORIGIN in production
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: PROD_DB_URL,
          JWT_SECRET: STRONG_SECRET
        }),
      /FRONTEND_ORIGIN/
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: PROD_DB_URL,
          JWT_SECRET: STRONG_SECRET,
          FRONTEND_ORIGIN: "*"
        }),
      /https:\/\//
    );
    assert.throws(
      () =>
        loadConfig({
          NODE_ENV: "production",
          DATABASE_URL: PROD_DB_URL,
          JWT_SECRET: STRONG_SECRET,
          FRONTEND_ORIGIN: "http://gearloop.vercel.app"
        }),
      /https:\/\//
    );

    // Valid production config sets trustProxy=1 and cookieSecure=true by default
    const prodConfig = loadConfig({
      NODE_ENV: "production",
      DATABASE_URL: PROD_DB_URL,
      JWT_SECRET: STRONG_SECRET,
      FRONTEND_ORIGIN: "https://gearloop.vercel.app/",
      COOKIE_SAME_SITE: "none"
    });
    assert.equal(prodConfig.trustProxy, 1);
    assert.equal(prodConfig.cookieSecure, true);
    assert.equal(prodConfig.cookieSameSite, "none");
    assert.deepEqual(prodConfig.frontendOrigins, ["https://gearloop.vercel.app"]);
  });

  it("reports real database reachability on GET /ready (200 when reachable, 503 when unreachable)", async () => {
    const db = createIsolatedTestDb();
    const config = loadConfig({
      NODE_ENV: "test",
      JWT_SECRET: STRONG_SECRET,
      FRONTEND_ORIGIN: "http://localhost:5173"
    });

    const healthyApp = createApp({
      db,
      config,
      enableRateLimit: false,
      checkDbReady: async () => true
    });
    const okRes = await request(healthyApp).get("/ready");
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.ok, true);
    assert.equal(okRes.body.database, "reachable");

    const unhealthyApp = createApp({
      db,
      config,
      enableRateLimit: false,
      checkDbReady: async () => false
    });
    const failRes = await request(unhealthyApp).get("/ready");
    assert.equal(failRes.status, 503);
    assert.equal(failRes.body.ok, false);
    assert.equal(failRes.body.database, "unreachable");
  });
});
