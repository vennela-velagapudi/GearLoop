import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  parseDotEnv,
  validateBackendEnv,
  validateFrontendEnv,
  validateMcpEnv,
  validateWorkspaceEnvs
} from "./validate-env.mjs";

const VALIDATOR_SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "validate-env.mjs"
);

const VALID_PROD_BACKEND = {
  NODE_ENV: "production",
  DATABASE_URL:
    "postgresql://postgres.abc123:super-secret-db-pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&sslmode=require",
  DIRECT_URL:
    "postgresql://postgres.abc123:super-secret-db-pass@aws-0-ap-south-1.pooler.supabase.com:5432/postgres?sslmode=require",
  JWT_SECRET: "a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8",
  FRONTEND_ORIGIN: "https://gearloop.vercel.app",
  COOKIE_SAME_SITE: "none",
  COOKIE_SECURE: "true",
  TRUST_PROXY: "1",
  PORT: "8000",
  MCP_API_TOKEN: "b1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8",
  MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000001"
};

const VALID_PROD_MCP = {
  NODE_ENV: "production",
  PORT: "8001",
  BACKEND_URL: "https://gearloop-api.onrender.com",
  MCP_API_TOKEN: "b1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8",
  MCP_CLIENT_TOKEN: "c1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8",
  MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000001",
  MCP_ALLOWED_ORIGINS: ""
};

const VALID_PROD_FRONTEND = {
  VITE_API_URL: "https://gearloop-api.onrender.com"
};

describe("GearLoop Phase 7 — Offline Environment Validator", () => {
  it("parses .env content accurately including quoted values and comments", () => {
    const parsed = parseDotEnv(`
      # comment
      PORT=8000
      FRONTEND_ORIGIN="https://gearloop.vercel.app"
      SINGLE='value=with=equals'
    `);
    assert.deepEqual(parsed, {
      PORT: "8000",
      FRONTEND_ORIGIN: "https://gearloop.vercel.app",
      SINGLE: "value=with=equals"
    });
  });

  it("passes cleanly for valid production workspace environments (direct API and Vercel '/' proxy)", () => {
    const directIssues = validateWorkspaceEnvs(
      {
        backend: VALID_PROD_BACKEND,
        mcp: VALID_PROD_MCP,
        frontend: VALID_PROD_FRONTEND
      },
      { production: true }
    );
    assert.deepEqual(directIssues, []);

    const proxyIssues = validateWorkspaceEnvs(
      {
        backend: { ...VALID_PROD_BACKEND, COOKIE_SAME_SITE: "lax" },
        mcp: VALID_PROD_MCP,
        frontend: { VITE_API_URL: "/" }
      },
      { production: true }
    );
    assert.deepEqual(proxyIssues, []);
  });

  it("rejects missing vars, placeholder secrets, bad URLs/ports, swapped pooler URLs, and weak secrets without leaking values", () => {
    const leakedSecret = "SUPER_SECRET_NEVER_PRINT_ME_99999";
    const issues = validateBackendEnv(
      {
        NODE_ENV: "production",
        DATABASE_URL:
          "postgresql://postgres.abc123:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres",
        DIRECT_URL:
          "postgresql://postgres.abc123:pass@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&sslmode=require",
        JWT_SECRET: "short",
        PORT: "70000",
        FRONTEND_ORIGIN: "*",
        COOKIE_SECURE: "false",
        MCP_API_TOKEN: leakedSecret,
        MCP_BUSINESS_ID: "not-a-uuid"
      },
      { production: true }
    );

    const vars = new Set(issues.map((i) => i.variable));
    assert.ok(vars.has("DATABASE_URL"));
    assert.ok(vars.has("DIRECT_URL"));
    assert.ok(vars.has("JWT_SECRET"));
    assert.ok(vars.has("PORT"));
    assert.ok(vars.has("FRONTEND_ORIGIN"));
    assert.ok(vars.has("COOKIE_SECURE"));
    assert.ok(vars.has("MCP_BUSINESS_ID"));

    // Every issue must include actionable fix guidance and never leak secret values
    for (const issue of issues) {
      assert.ok(issue.fix && issue.fix.length > 10);
      assert.equal(issue.message.includes(leakedSecret), false);
      assert.equal(issue.fix.includes(leakedSecret), false);
    }
  });

  it("enforces distinct MCP tokens, HTTPS backend URL in production, and cross-service consistency", () => {
    const sharedSecret = "d1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8";
    const mcpIssues = validateMcpEnv(
      {
        BACKEND_URL: "http://localhost:8000",
        MCP_API_TOKEN: sharedSecret,
        MCP_CLIENT_TOKEN: sharedSecret,
        MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000001"
      },
      { production: true }
    );
    assert.ok(mcpIssues.some((i) => i.variable === "BACKEND_URL"));
    assert.ok(
      mcpIssues.some(
        (i) => i.variable === "MCP_CLIENT_TOKEN" && i.message.includes("distinct")
      )
    );

    // Cross-service mismatch detection without exposing secret contents
    const crossIssues = validateWorkspaceEnvs(
      {
        backend: VALID_PROD_BACKEND,
        mcp: {
          ...VALID_PROD_MCP,
          MCP_API_TOKEN: "e1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6q7r8",
          MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000099"
        },
        frontend: { VITE_API_URL: "http://localhost:8000" }
      },
      { production: true }
    );
    assert.ok(
      crossIssues.some(
        (i) => i.scope === "cross-service" && i.variable === "MCP_API_TOKEN"
      )
    );
    assert.ok(
      crossIssues.some(
        (i) => i.scope === "cross-service" && i.variable === "MCP_BUSINESS_ID"
      )
    );
    assert.ok(
      crossIssues.some((i) => i.scope === "frontend" && i.variable === "VITE_API_URL")
    );
  });

  it("validates frontend VITE_API_URL across local dev and production modes", () => {
    assert.deepEqual(validateFrontendEnv({}, { production: false }), []);
    assert.deepEqual(
      validateFrontendEnv({ VITE_API_URL: "http://localhost:8000" }, { production: false }),
      []
    );
    assert.ok(
      validateFrontendEnv({}, { production: true }).some(
        (i) => i.variable === "VITE_API_URL"
      )
    );
    assert.ok(
      validateFrontendEnv({ VITE_API_URL: "not-a-url" }, { production: false }).some(
        (i) => i.variable === "VITE_API_URL"
      )
    );
  });

  it("allows optional variables in development mode while distinguishing dev vs. production requirements", () => {
    const minimalDevBackend = {
      DATABASE_URL: "postgresql://postgres:localpass@localhost:5432/gearloop",
      DIRECT_URL: "postgresql://postgres:localpass@localhost:5432/gearloop",
      JWT_SECRET: "local-dev-secret-16",
      MCP_API_TOKEN: "local-mcp-api-token1",
      MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000001"
    };
    const minimalDevMcp = {
      BACKEND_URL: "http://localhost:8000",
      MCP_API_TOKEN: "local-mcp-api-token1",
      MCP_CLIENT_TOKEN: "local-mcp-client-tok",
      MCP_BUSINESS_ID: "00000000-0000-4000-8000-000000000001"
    };

    // Valid in development without optional PORT, TRUST_PROXY, FRONTEND_ORIGIN, COOKIE_*, or frontend/.env
    assert.deepEqual(
      validateWorkspaceEnvs(
        { backend: minimalDevBackend, mcp: minimalDevMcp, frontend: {} },
        { production: false }
      ),
      []
    );

    // Same minimal dev config fails strict production checks (localhost URLs, <32-char secrets, missing FRONTEND_ORIGIN/VITE_API_URL)
    const prodIssues = validateWorkspaceEnvs(
      { backend: minimalDevBackend, mcp: minimalDevMcp, frontend: {} },
      { production: true }
    );
    const prodVars = new Set(prodIssues.map((i) => i.variable));
    assert.ok(prodVars.has("DATABASE_URL"));
    assert.ok(prodVars.has("JWT_SECRET"));
    assert.ok(prodVars.has("FRONTEND_ORIGIN"));
    assert.ok(prodVars.has("BACKEND_URL"));
    assert.ok(prodVars.has("VITE_API_URL"));
  });

  it("CLI exits 0 on valid env files and 1 on invalid files without modifying files or printing secrets", () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gearloop-env-test-"));
    try {
      fs.mkdirSync(path.join(tmpDir, "backend"));
      fs.mkdirSync(path.join(tmpDir, "mcp-server"));
      fs.mkdirSync(path.join(tmpDir, "frontend"));

      const toEnvText = (obj) =>
        Object.entries(obj)
          .map(([k, v]) => `${k}="${v}"`)
          .join("\n") + "\n";

      const backendEnvPath = path.join(tmpDir, "backend", ".env");
      const originalBackendText = toEnvText(VALID_PROD_BACKEND);
      fs.writeFileSync(backendEnvPath, originalBackendText, "utf8");
      fs.writeFileSync(
        path.join(tmpDir, "mcp-server", ".env"),
        toEnvText(VALID_PROD_MCP),
        "utf8"
      );
      fs.writeFileSync(
        path.join(tmpDir, "frontend", ".env"),
        toEnvText(VALID_PROD_FRONTEND),
        "utf8"
      );

      // Valid production env -> exit 0 and never prints any secret value
      const okOutput = execFileSync(
        process.execPath,
        [VALIDATOR_SCRIPT, "--production", "--dir", tmpDir],
        { encoding: "utf8" }
      );
      assert.match(okOutput, /PASS:/);
      assert.equal(okOutput.includes(VALID_PROD_BACKEND.JWT_SECRET), false);
      assert.equal(okOutput.includes(VALID_PROD_MCP.MCP_CLIENT_TOKEN), false);
      assert.equal(fs.readFileSync(backendEnvPath, "utf8"), originalBackendText);

      // Invalid production env (reused MCP token) -> exits non-zero and never leaks token
      fs.writeFileSync(
        path.join(tmpDir, "mcp-server", ".env"),
        toEnvText({
          ...VALID_PROD_MCP,
          MCP_CLIENT_TOKEN: VALID_PROD_MCP.MCP_API_TOKEN
        }),
        "utf8"
      );
      let failedExitCode = 0;
      let failOutput = "";
      try {
        execFileSync(
          process.execPath,
          [VALIDATOR_SCRIPT, "--production", "--dir", tmpDir],
          { encoding: "utf8" }
        );
      } catch (err) {
        failedExitCode = err.status;
        failOutput = `${err.stdout || ""}${err.stderr || ""}`;
      }
      assert.equal(failedExitCode, 1);
      assert.match(failOutput, /MCP_CLIENT_TOKEN/);
      assert.equal(failOutput.includes(VALID_PROD_MCP.MCP_API_TOKEN), false);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
