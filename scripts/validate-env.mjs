import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PLACEHOLDER_MARKERS = [
  "replace-with-",
  "PROJECT_REF",
  "YOUR_PASSWORD",
  "your-app.vercel.app",
  "your-api.onrender.com",
  "<your-"
];

/**
 * Parses a standard .env file into a plain key/value object without mutating process.env.
 */
export function parseDotEnv(rawText) {
  const result = {};
  for (const rawLine of rawText.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }
    result[key] = value;
  }
  return result;
}

function hasPlaceholder(value) {
  const lower = value.toLowerCase();
  return PLACEHOLDER_MARKERS.some((marker) => lower.includes(marker.toLowerCase()));
}

function isLocalHostname(hostname) {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "0.0.0.0"
  );
}

function parseUrlSafe(raw) {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function validatePortValue(env, scope, key, issues) {
  const raw = env[key]?.trim();
  if (!raw) return;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    issues.push({
      severity: "error",
      scope,
      variable: key,
      message: `${key} is not a valid TCP port number.`,
      fix: `Set ${key} to an integer between 1 and 65535 (or omit it to use the default).`
    });
  }
}

function validatePostgresUrl(env, key, { isProduction, isDirect }, issues) {
  const raw = env[key]?.trim() || "";
  if (!raw) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} is missing.`,
      fix: isDirect
        ? `Set ${key} to your Supabase Direct or Session Pooler URI (port 5432) with ?sslmode=require.`
        : `Set ${key} to your Supabase Transaction Pooler URI (port 6543) with ?pgbouncer=true&connection_limit=5&sslmode=require.`
    });
    return;
  }

  if (hasPlaceholder(raw)) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} still contains placeholder values.`,
      fix: `Replace placeholders in ${key} with your real Supabase connection URI from Project Settings -> Database.`
    });
    return;
  }

  const parsed = parseUrlSafe(raw);
  if (!parsed || (parsed.protocol !== "postgres:" && parsed.protocol !== "postgresql:")) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} must be a valid postgres:// or postgresql:// URI.`,
      fix: `Use a standard PostgreSQL URI starting with postgresql:// for ${key}.`
    });
    return;
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      issues.push({
        severity: "error",
        scope: "backend",
        variable: key,
        message: `${key} contains an invalid port.`,
        fix: `Use port 6543 (Transaction Pooler) for DATABASE_URL or port 5432 (Direct/Session Pooler) for DIRECT_URL.`
      });
    }
  }

  if (isProduction && isLocalHostname(parsed.hostname)) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} points to a local host in production mode.`,
      fix: `Set ${key} to your hosted Supabase PostgreSQL hostname.`
    });
  }

  const sslMode = parsed.searchParams.get("sslmode");
  if (isProduction && sslMode !== "require" && sslMode !== "verify-full") {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} is missing sslmode=require for production Supabase connections.`,
      fix: `Append sslmode=require to the ${key} query string.`
    });
  }

  if (!isDirect && parsed.port === "6543" && parsed.searchParams.get("pgbouncer") !== "true") {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} uses Supabase Transaction Pooler port 6543 without pgbouncer=true.`,
      fix: `Add pgbouncer=true&connection_limit=5 to ${key} so Prisma disables prepared statements on PgBouncer.`
    });
  }

  if (isDirect && (parsed.port === "6543" || parsed.searchParams.get("pgbouncer") === "true")) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: key,
      message: `${key} appears to use Transaction Pooler (port 6543 / pgbouncer=true), which breaks Prisma migrations.`,
      fix: `Set ${key} to the Direct or Session Pooler connection string on port 5432 without pgbouncer=true.`
    });
  }
}

function validateSecret(env, scope, key, minLength, required, issues) {
  const raw = env[key]?.trim() || "";
  if (!raw) {
    if (required) {
      issues.push({
        severity: "error",
        scope,
        variable: key,
        message: `${key} is missing.`,
        fix: `Generate a random secret with: node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
      });
    }
    return null;
  }

  if (hasPlaceholder(raw)) {
    issues.push({
      severity: "error",
      scope,
      variable: key,
      message: `${key} still contains a placeholder value.`,
      fix: `Replace ${key} with a freshly generated random secret (${minLength}+ characters).`
    });
    return null;
  }

  if (raw.length < minLength) {
    issues.push({
      severity: "error",
      scope,
      variable: key,
      message: `${key} is too short (must be at least ${minLength} characters).`,
      fix: `Generate a longer random value (${minLength}+ chars) for ${key}.`
    });
    return null;
  }

  return raw;
}

export function validateBackendEnv(env, { production = false } = {}) {
  const issues = [];
  const isProduction = production || env.NODE_ENV === "production";
  const minSecretLength = isProduction ? 32 : 16;

  validatePostgresUrl(env, "DATABASE_URL", { isProduction, isDirect: false }, issues);
  validatePostgresUrl(env, "DIRECT_URL", { isProduction, isDirect: true }, issues);

  const jwtSecret = validateSecret(env, "backend", "JWT_SECRET", minSecretLength, true, issues);
  validatePortValue(env, "backend", "PORT", issues);

  // TRUST_PROXY
  const rawTrustProxy = env.TRUST_PROXY?.trim();
  if (rawTrustProxy !== undefined && rawTrustProxy !== "") {
    const lower = rawTrustProxy.toLowerCase();
    const valid =
      lower === "false" ||
      lower === "0" ||
      (/^\d+$/.test(lower) && Number(lower) >= 1 && Number(lower) <= 5);
    if (!valid) {
      issues.push({
        severity: "error",
        scope: "backend",
        variable: "TRUST_PROXY",
        message: "TRUST_PROXY has an invalid value.",
        fix: "Set TRUST_PROXY to 'false', '0', or an integer hop count from 1 to 5 (use '1' on Render)."
      });
    } else if (isProduction && (lower === "false" || lower === "0")) {
      issues.push({
        severity: "warning",
        scope: "backend",
        variable: "TRUST_PROXY",
        message: "TRUST_PROXY is disabled in production mode.",
        fix: "Set TRUST_PROXY=1 on Render so auth rate limiting uses real client IPs."
      });
    }
  }

  // FRONTEND_ORIGIN
  const rawOrigins = env.FRONTEND_ORIGIN?.trim() || "";
  if (isProduction && !rawOrigins) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: "FRONTEND_ORIGIN",
      message: "FRONTEND_ORIGIN is required in production.",
      fix: "Set FRONTEND_ORIGIN to your deployed HTTPS frontend URL (for example https://gearloop.vercel.app) with no trailing slash."
    });
  } else if (rawOrigins) {
    const origins = rawOrigins
      .split(",")
      .map((o) => o.trim())
      .filter(Boolean);
    for (const origin of origins) {
      if (origin === "*" || hasPlaceholder(origin)) {
        issues.push({
          severity: "error",
          scope: "backend",
          variable: "FRONTEND_ORIGIN",
          message: "FRONTEND_ORIGIN cannot use '*' wildcards or placeholder domains.",
          fix: "Set FRONTEND_ORIGIN to your exact frontend origin URL (e.g. https://gearloop.vercel.app)."
        });
        continue;
      }
      const parsed = parseUrlSafe(origin);
      if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
        issues.push({
          severity: "error",
          scope: "backend",
          variable: "FRONTEND_ORIGIN",
          message: "FRONTEND_ORIGIN must contain valid http:// or https:// URLs.",
          fix: "Use full origin URLs such as http://localhost:5173 (local) or https://your-domain.vercel.app (production)."
        });
        continue;
      }
      if (isProduction && (parsed.protocol !== "https:" || isLocalHostname(parsed.hostname))) {
        issues.push({
          severity: "error",
          scope: "backend",
          variable: "FRONTEND_ORIGIN",
          message: "FRONTEND_ORIGIN must be a non-localhost https:// URL in production.",
          fix: "Set FRONTEND_ORIGIN to your live Vercel or custom HTTPS domain."
        });
      }
    }
  }

  // Cookies
  const sameSite = (env.COOKIE_SAME_SITE || "lax").trim().toLowerCase();
  if (!["lax", "strict", "none"].includes(sameSite)) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: "COOKIE_SAME_SITE",
      message: "COOKIE_SAME_SITE must be 'lax', 'strict', or 'none'.",
      fix: "Use 'lax' for local dev or same-origin proxy deployments, or 'none' for cross-domain HTTPS."
    });
  }

  const cookieSecureRaw = env.COOKIE_SECURE?.trim().toLowerCase();
  if (cookieSecureRaw && cookieSecureRaw !== "true" && cookieSecureRaw !== "false") {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: "COOKIE_SECURE",
      message: "COOKIE_SECURE must be 'true' or 'false'.",
      fix: "Set COOKIE_SECURE=true in production and COOKIE_SECURE=false for local HTTP development."
    });
  } else if (isProduction && cookieSecureRaw === "false") {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: "COOKIE_SECURE",
      message: "COOKIE_SECURE=false is unsafe in production.",
      fix: "Set COOKIE_SECURE=true for HTTPS production deployments."
    });
  } else if (sameSite === "none" && cookieSecureRaw === "false") {
    issues.push({
      severity: "warning",
      scope: "backend",
      variable: "COOKIE_SECURE",
      message: "Browsers require Secure cookies when COOKIE_SAME_SITE=none.",
      fix: "Set COOKIE_SECURE=true whenever COOKIE_SAME_SITE=none."
    });
  }

  // MCP credentials on backend
  const hasMcpToken = Boolean(env.MCP_API_TOKEN?.trim());
  const hasMcpBusiness = Boolean(env.MCP_BUSINESS_ID?.trim());
  const mcpApiToken = validateSecret(
    env,
    "backend",
    "MCP_API_TOKEN",
    minSecretLength,
    hasMcpBusiness,
    issues
  );

  if (hasMcpToken || hasMcpBusiness) {
    const rawBizId = env.MCP_BUSINESS_ID?.trim() || "";
    if (!UUID_REGEX.test(rawBizId)) {
      issues.push({
        severity: "error",
        scope: "backend",
        variable: "MCP_BUSINESS_ID",
        message: "MCP_BUSINESS_ID must be a valid UUID.",
        fix: "Copy your Business ID UUID from GearLoop -> Business Profile into MCP_BUSINESS_ID."
      });
    }
  }

  if (jwtSecret && mcpApiToken && jwtSecret === mcpApiToken) {
    issues.push({
      severity: "error",
      scope: "backend",
      variable: "MCP_API_TOKEN",
      message: "MCP_API_TOKEN must be distinct from JWT_SECRET.",
      fix: "Generate a separate random secret for MCP_API_TOKEN."
    });
  }

  return issues;
}

export function validateMcpEnv(env, { production = false } = {}) {
  const issues = [];
  const isProduction = production || env.NODE_ENV === "production";
  const minSecretLength = isProduction ? 32 : 16;

  validatePortValue(env, "mcp-server", "PORT", issues);

  const rawBackendUrl = env.BACKEND_URL?.trim() || "";
  if (!rawBackendUrl) {
    issues.push({
      severity: "error",
      scope: "mcp-server",
      variable: "BACKEND_URL",
      message: "BACKEND_URL is missing.",
      fix: isProduction
        ? "Set BACKEND_URL to your deployed HTTPS GearLoop API URL (e.g. https://gearloop-api.onrender.com)."
        : "Set BACKEND_URL=http://localhost:8000 for local development."
    });
  } else if (hasPlaceholder(rawBackendUrl)) {
    issues.push({
      severity: "error",
      scope: "mcp-server",
      variable: "BACKEND_URL",
      message: "BACKEND_URL still contains a placeholder URL.",
      fix: "Set BACKEND_URL to your real GearLoop API base URL without a trailing slash."
    });
  } else {
    const parsed = parseUrlSafe(rawBackendUrl);
    if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
      issues.push({
        severity: "error",
        scope: "mcp-server",
        variable: "BACKEND_URL",
        message: "BACKEND_URL must be a valid http:// or https:// URL.",
        fix: "Set BACKEND_URL to a valid URL such as https://gearloop-api.onrender.com."
      });
    } else if (isProduction && (parsed.protocol !== "https:" || isLocalHostname(parsed.hostname))) {
      issues.push({
        severity: "error",
        scope: "mcp-server",
        variable: "BACKEND_URL",
        message: "BACKEND_URL must be a non-localhost https:// URL in production.",
        fix: "Set BACKEND_URL to your live Render API URL over HTTPS."
      });
    }
  }

  const mcpApiToken = validateSecret(
    env,
    "mcp-server",
    "MCP_API_TOKEN",
    minSecretLength,
    true,
    issues
  );
  const mcpClientToken = validateSecret(
    env,
    "mcp-server",
    "MCP_CLIENT_TOKEN",
    minSecretLength,
    true,
    issues
  );

  if (mcpApiToken && mcpClientToken && mcpApiToken === mcpClientToken) {
    issues.push({
      severity: "error",
      scope: "mcp-server",
      variable: "MCP_CLIENT_TOKEN",
      message: "MCP_CLIENT_TOKEN must be distinct from MCP_API_TOKEN.",
      fix: "Generate a separate random Bearer token for MCP_CLIENT_TOKEN so inbound client auth and backend API auth remain isolated."
    });
  }

  const rawBizId = env.MCP_BUSINESS_ID?.trim() || "";
  if (!UUID_REGEX.test(rawBizId)) {
    issues.push({
      severity: "error",
      scope: "mcp-server",
      variable: "MCP_BUSINESS_ID",
      message: "MCP_BUSINESS_ID must be a valid UUID.",
      fix: "Set MCP_BUSINESS_ID to the exact Business ID UUID configured in backend."
    });
  }

  const rawTimeout = env.BACKEND_TIMEOUT_MS?.trim();
  if (rawTimeout) {
    const ms = Number(rawTimeout);
    if (!Number.isFinite(ms) || ms < 1000) {
      issues.push({
        severity: "error",
        scope: "mcp-server",
        variable: "BACKEND_TIMEOUT_MS",
        message: "BACKEND_TIMEOUT_MS must be a number of at least 1000 ms.",
        fix: "Set BACKEND_TIMEOUT_MS=15000 (or omit it to use the 15000 ms default)."
      });
    }
  }

  const rawAllowedOrigins = env.MCP_ALLOWED_ORIGINS?.trim() || "";
  if (rawAllowedOrigins) {
    for (const origin of rawAllowedOrigins.split(",").map((o) => o.trim()).filter(Boolean)) {
      if (origin === "*" || !parseUrlSafe(origin)) {
        issues.push({
          severity: "error",
          scope: "mcp-server",
          variable: "MCP_ALLOWED_ORIGINS",
          message: "MCP_ALLOWED_ORIGINS contains an invalid origin or wildcard.",
          fix: "Leave MCP_ALLOWED_ORIGINS empty for server-to-server MCP clients like Claude, or list explicit https:// origins."
        });
      }
    }
  }

  return issues;
}

export function validateFrontendEnv(env, { production = false } = {}) {
  const issues = [];
  const rawApiUrl = env.VITE_API_URL;

  if (rawApiUrl === undefined) {
    if (production) {
      issues.push({
        severity: "error",
        scope: "frontend",
        variable: "VITE_API_URL",
        message: "VITE_API_URL is missing for production.",
        fix: "Set VITE_API_URL to your deployed Render API URL (https://<your-api>.onrender.com), or '/' if using the Vercel /api/:path* proxy."
      });
    }
    return issues;
  }

  const trimmed = rawApiUrl.trim();
  if (trimmed === "" || trimmed === "/") {
    return issues;
  }

  if (hasPlaceholder(trimmed)) {
    issues.push({
      severity: "error",
      scope: "frontend",
      variable: "VITE_API_URL",
      message: "VITE_API_URL still contains a placeholder URL.",
      fix: "Set VITE_API_URL to your real Render API HTTPS URL or '/' when proxying /api/:path* through Vercel."
    });
    return issues;
  }

  const parsed = parseUrlSafe(trimmed);
  if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
    issues.push({
      severity: "error",
      scope: "frontend",
      variable: "VITE_API_URL",
      message: "VITE_API_URL must be '/', an empty string, or a valid http:// or https:// URL.",
      fix: "Set VITE_API_URL to http://localhost:8000 locally, or https://<your-api>.onrender.com (or '/') in production."
    });
    return issues;
  }

  if (production && (parsed.protocol !== "https:" || isLocalHostname(parsed.hostname))) {
    issues.push({
      severity: "error",
      scope: "frontend",
      variable: "VITE_API_URL",
      message: "VITE_API_URL must use a non-localhost https:// URL (or '/') in production.",
      fix: "Update VITE_API_URL to your live Render HTTPS API URL or '/' for the Vercel proxy."
    });
  }

  return issues;
}

export function validateWorkspaceEnvs({ backend, mcp, frontend }, { production = false } = {}) {
  const issues = [
    ...validateBackendEnv(backend || {}, { production }),
    ...validateMcpEnv(mcp || {}, { production }),
    ...validateFrontendEnv(frontend || {}, { production })
  ];

  const bApiToken = backend?.MCP_API_TOKEN?.trim() || "";
  const mApiToken = mcp?.MCP_API_TOKEN?.trim() || "";
  const mClientToken = mcp?.MCP_CLIENT_TOKEN?.trim() || "";
  const bJwtSecret = backend?.JWT_SECRET?.trim() || "";

  if (mApiToken && !bApiToken) {
    issues.push({
      severity: "error",
      scope: "cross-service",
      variable: "MCP_API_TOKEN",
      message: "mcp-server configures MCP_API_TOKEN, but backend is missing MCP_API_TOKEN.",
      fix: "Copy the same MCP_API_TOKEN secret into backend/.env (or Render gearloop-api) so MCP requests are accepted."
    });
  } else if (bApiToken && mApiToken && bApiToken !== mApiToken) {
    issues.push({
      severity: "error",
      scope: "cross-service",
      variable: "MCP_API_TOKEN",
      message: "backend and mcp-server have different MCP_API_TOKEN values.",
      fix: "Copy the exact same MCP_API_TOKEN secret into both backend and mcp-server."
    });
  }

  if (bJwtSecret && mClientToken && bJwtSecret === mClientToken) {
    issues.push({
      severity: "error",
      scope: "cross-service",
      variable: "MCP_CLIENT_TOKEN",
      message: "MCP_CLIENT_TOKEN must be distinct from backend JWT_SECRET.",
      fix: "Generate a separate random secret for MCP_CLIENT_TOKEN."
    });
  }

  const bBizId = backend?.MCP_BUSINESS_ID?.trim() || "";
  const mBizId = mcp?.MCP_BUSINESS_ID?.trim() || "";
  if (mBizId && !bBizId) {
    issues.push({
      severity: "error",
      scope: "cross-service",
      variable: "MCP_BUSINESS_ID",
      message: "mcp-server configures MCP_BUSINESS_ID, but backend is missing MCP_BUSINESS_ID.",
      fix: "Set the exact same MCP_BUSINESS_ID UUID in backend/.env (or Render gearloop-api)."
    });
  } else if (bBizId && mBizId && bBizId !== mBizId) {
    issues.push({
      severity: "error",
      scope: "cross-service",
      variable: "MCP_BUSINESS_ID",
      message: "backend and mcp-server have different MCP_BUSINESS_ID values.",
      fix: "Set the exact same Business ID UUID in both backend and mcp-server."
    });
  }

  return issues;
}

function readEnvFile(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false, values: {} };
  }
  const raw = fs.readFileSync(filePath, "utf8");
  return { exists: true, values: parseDotEnv(raw) };
}

function runCli() {
  const argv = process.argv.slice(2);
  const production = argv.includes("--production") || argv.includes("--prod");
  const dirFlagIndex = argv.indexOf("--dir");
  const rootDir =
    dirFlagIndex !== -1 && argv[dirFlagIndex + 1]
      ? path.resolve(argv[dirFlagIndex + 1])
      : path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

  const files = {
    backend: path.join(rootDir, "backend", ".env"),
    mcp: path.join(rootDir, "mcp-server", ".env"),
    frontend: path.join(rootDir, "frontend", ".env")
  };

  const loaded = {
    backend: readEnvFile(files.backend),
    mcp: readEnvFile(files.mcp),
    frontend: readEnvFile(files.frontend)
  };

  const issues = [];
  for (const [name, info] of Object.entries(loaded)) {
    // frontend/.env is optional in local development (frontend defaults to http://localhost:8000).
    if (!info.exists && (name !== "frontend" || production)) {
      const folder = name === "mcp" ? "mcp-server" : name;
      issues.push({
        severity: "error",
        scope: folder,
        variable: `${folder}/.env`,
        message: `File ${folder}/.env does not exist.`,
        fix: `Copy ${folder}/.env.example to ${folder}/.env and fill in real values (never commit .env files).`
      });
    }
  }

  if (loaded.backend.exists && loaded.mcp.exists && (loaded.frontend.exists || !production)) {
    issues.push(
      ...validateWorkspaceEnvs(
        {
          backend: loaded.backend.values,
          mcp: loaded.mcp.values,
          frontend: loaded.frontend.values
        },
        { production }
      )
    );
  } else {
    if (loaded.backend.exists) {
      issues.push(...validateBackendEnv(loaded.backend.values, { production }));
    }
    if (loaded.mcp.exists) {
      issues.push(...validateMcpEnv(loaded.mcp.values, { production }));
    }
    if (loaded.frontend.exists) {
      issues.push(...validateFrontendEnv(loaded.frontend.values, { production }));
    }
  }

  const errors = issues.filter((i) => i.severity === "error");
  const warnings = issues.filter((i) => i.severity === "warning");

  console.log(
    `GearLoop Offline Environment Check (${production ? "production" : "development"} mode)`
  );
  console.log("Note: Secret values are never printed and no network calls are made.\n");

  if (errors.length === 0 && warnings.length === 0) {
    console.log("PASS: All required environment variables are present and valid.");
    return;
  }

  for (const issue of issues) {
    const tag = issue.severity === "error" ? "FAIL" : "WARN";
    console.log(`[${tag}] (${issue.scope}) ${issue.variable}: ${issue.message}`);
    console.log(`       Fix: ${issue.fix}`);
  }

  console.log(`\nSummary: ${errors.length} error(s), ${warnings.length} warning(s).`);
  if (errors.length > 0) {
    process.exitCode = 1;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  runCli();
}
