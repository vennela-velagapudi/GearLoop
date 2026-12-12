import path from "node:path";
import { fileURLToPath } from "node:url";

const FORBIDDEN_FLAGS = new Set([
  "--token",
  "--secret",
  "--auth",
  "--authorization",
  "--header",
  "--bearer",
  "--password",
  "--key"
]);

function isPrivateOrLocalHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    !host ||
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".internal") ||
    host.endsWith(".lan") ||
    host.endsWith(".home.arpa")
  ) {
    return true;
  }

  // IPv6 loopback, unspecified, link-local, unique-local, and IPv4-mapped ranges
  if (host.includes(":")) {
    if (
      host === "::" ||
      host === "::1" ||
      /^0+:/.test(host) ||
      host.startsWith("::ffff:") ||
      /^f[cd][0-9a-f]{2}:/.test(host) ||
      /^fe[89ab][0-9a-f]:/.test(host)
    ) {
      return true;
    }
    return false;
  }

  // Block single-label internal hostnames (e.g., https://metadata or https://redis)
  if (!host.includes(".")) {
    return true;
  }

  // IPv4 private, loopback, link-local, CGNAT, and unspecified ranges
  if (
    /^0\./.test(host) ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host)
  ) {
    return true;
  }
  const match172 = /^172\.(\d+)\./.exec(host);
  if (match172) {
    const secondOctet = Number(match172[1]);
    if (secondOctet >= 16 && secondOctet <= 31) return true;
  }
  const match100 = /^100\.(\d+)\./.exec(host);
  if (match100) {
    const secondOctet = Number(match100[1]);
    if (secondOctet >= 64 && secondOctet <= 127) return true;
  }

  return false;
}

/**
 * Strictly validates that a supplied URL is a clean public https:// origin with
 * no embedded credentials, no query parameters, and no local/private hostname.
 */
export function validatePublicHttpsUrl(rawUrl, label) {
  const trimmed = (rawUrl || "").trim();
  if (!trimmed) {
    throw new Error(`${label} URL is empty.`);
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} must be a valid https:// URL.`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https:// (plain http:// is not allowed).`);
  }

  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not contain embedded credentials.`);
  }

  if (parsed.search || parsed.hash) {
    throw new Error(`${label} must be a base origin URL without query strings or fragments.`);
  }

  if (isPrivateOrLocalHost(parsed.hostname)) {
    throw new Error(
      `${label} must be a public deployed HTTPS hostname (localhost and private IPs are blocked).`
    );
  }

  return `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;
}

export function parseCliArgs(argv) {
  const options = {
    api: null,
    mcp: null,
    frontend: null,
    timeoutMs: 15000
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const flagName = arg.split("=")[0].toLowerCase();
    if (FORBIDDEN_FLAGS.has(flagName)) {
      throw new Error(
        `Refusing to accept authentication flag "${flagName}". This script only checks public health endpoints and never accepts tokens or secrets.`
      );
    }

    if (arg === "--api" && argv[i + 1]) {
      options.api = validatePublicHttpsUrl(argv[i + 1], "--api");
      i += 1;
    } else if (arg === "--mcp" && argv[i + 1]) {
      options.mcp = validatePublicHttpsUrl(argv[i + 1], "--mcp");
      i += 1;
    } else if (arg === "--frontend" && argv[i + 1]) {
      options.frontend = validatePublicHttpsUrl(argv[i + 1], "--frontend");
      i += 1;
    } else if (arg === "--timeout" && argv[i + 1]) {
      const ms = Number(argv[i + 1]);
      if (!Number.isInteger(ms) || ms < 1000 || ms > 60000) {
        throw new Error("--timeout must be an integer between 1000 and 60000 ms.");
      }
      options.timeoutMs = ms;
      i += 1;
    } else {
      throw new Error(
        `Unknown or incomplete argument "${arg}". Usage: npm run deploy:check -- --api https://... --mcp https://... --frontend https://...`
      );
    }
  }

  if (!options.api && !options.mcp && !options.frontend) {
    throw new Error(
      "Supply at least one public HTTPS URL: --api https://..., --mcp https://..., or --frontend https://..."
    );
  }

  return options;
}

async function probeGet(url, { timeoutMs, fetchImpl }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetchImpl(url, {
      method: "GET",
      redirect: "manual",
      credentials: "omit",
      signal: controller.signal
    });
    const elapsedMs = Date.now() - startedAt;

    // Never follow HTTP redirects so a public endpoint cannot redirect to an internal/private URL.
    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        status: response.status,
        contentType: "",
        text: "",
        json: null,
        elapsedMs,
        error: `Blocked HTTP ${response.status} redirect. Redirects are disabled to prevent SSRF; supply the final public HTTPS URL directly.`
      };
    }

    const contentType = response.headers.get("content-type") || "";
    const text = await response.text();
    let json = null;
    if (contentType.includes("application/json")) {
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
    }
    return { ok: true, status: response.status, contentType, text, json, elapsedMs };
  } catch (err) {
    const elapsedMs = Date.now() - startedAt;
    const timedOut = err instanceof Error && err.name === "AbortError";
    return {
      ok: false,
      status: null,
      contentType: "",
      text: "",
      json: null,
      elapsedMs,
      error: timedOut
        ? `Timed out after ${timeoutMs}ms (Render Free services can take 30-50s to wake from sleep).`
        : "Network request failed (host unreachable or TLS error)."
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs read-only public GET checks against explicitly supplied HTTPS URLs.
 * Never sends credentials, never modifies database state, and never prints secrets.
 */
export async function runPublicHealthChecks(
  { api, mcp, frontend, timeoutMs = 15000 },
  fetchImpl = fetch
) {
  const results = [];

  if (api) {
    const base = validatePublicHttpsUrl(api, "API");
    const health = await probeGet(`${base}/health`, { timeoutMs, fetchImpl });
    results.push({
      service: "gearloop-api",
      endpoint: `${base}/health`,
      status: health.status,
      elapsedMs: health.elapsedMs,
      passed: health.ok && health.status === 200 && health.json?.ok === true,
      detail: health.ok
        ? health.status === 200 && health.json?.ok === true
          ? "API liveness OK"
          : `Unexpected response (HTTP ${health.status}). Verify Render service started cleanly.`
        : health.error
    });

    const ready = await probeGet(`${base}/ready`, { timeoutMs, fetchImpl });
    results.push({
      service: "gearloop-api",
      endpoint: `${base}/ready`,
      status: ready.status,
      elapsedMs: ready.elapsedMs,
      passed:
        ready.ok &&
        ready.status === 200 &&
        ready.json?.ok === true &&
        ready.json?.database === "reachable",
      detail: ready.ok
        ? ready.status === 200 && ready.json?.database === "reachable"
          ? "Supabase database reachable"
          : `Database readiness failed (HTTP ${ready.status}). Check DATABASE_URL (port 6543, pgbouncer=true, sslmode=require) and Supabase project status.`
        : ready.error
    });
  }

  if (mcp) {
    const base = validatePublicHttpsUrl(mcp, "MCP");
    const health = await probeGet(`${base}/health`, { timeoutMs, fetchImpl });
    results.push({
      service: "gearloop-mcp",
      endpoint: `${base}/health`,
      status: health.status,
      elapsedMs: health.elapsedMs,
      passed: health.ok && health.status === 200 && health.json?.ok === true,
      detail: health.ok
        ? health.status === 200 && health.json?.ok === true
          ? "MCP liveness OK"
          : `Unexpected response (HTTP ${health.status}). Verify Render MCP service started cleanly.`
        : health.error
    });

    const ready = await probeGet(`${base}/ready`, { timeoutMs, fetchImpl });
    results.push({
      service: "gearloop-mcp",
      endpoint: `${base}/ready`,
      status: ready.status,
      elapsedMs: ready.elapsedMs,
      passed:
        ready.ok &&
        ready.status === 200 &&
        ready.json?.ok === true &&
        ready.json?.backend === "reachable",
      detail: ready.ok
        ? ready.status === 200 && ready.json?.backend === "reachable"
          ? "MCP can reach GearLoop API"
          : `Backend readiness failed (HTTP ${ready.status}). Check BACKEND_URL on gearloop-mcp and confirm gearloop-api is awake.`
        : ready.error
    });
  }

  if (frontend) {
    const base = validatePublicHttpsUrl(frontend, "Frontend");
    for (const route of ["/", "/login", "/register"]) {
      const page = await probeGet(`${base}${route}`, { timeoutMs, fetchImpl });
      const looksHtml =
        page.contentType.includes("text/html") ||
        page.text.toLowerCase().includes("<!doctype html");
      results.push({
        service: "gearloop-frontend",
        endpoint: `${base}${route}`,
        status: page.status,
        elapsedMs: page.elapsedMs,
        passed: page.ok && page.status === 200 && looksHtml,
        detail: page.ok
          ? page.status === 200 && looksHtml
            ? "SPA HTML loaded cleanly"
            : `Expected 200 HTML for ${route} (got HTTP ${page.status}). Check frontend/vercel.json SPA rewrites.`
          : page.error
      });
    }
  }

  return results;
}

async function runCli() {
  let options;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error(`Error: ${err instanceof Error ? err.message : String(err)}`);
    process.exitCode = 1;
    return;
  }

  console.log("GearLoop Public Deployment Health Check (read-only GET, no auth tokens)\n");
  const results = await runPublicHealthChecks(options);

  let failed = 0;
  for (const r of results) {
    const tag = r.passed ? "PASS" : "FAIL";
    const statusText = r.status !== null ? `HTTP ${r.status}` : "NO RESPONSE";
    console.log(`[${tag}] ${r.service} | ${r.endpoint} (${statusText}, ${r.elapsedMs}ms)`);
    console.log(`       ${r.detail}`);
    if (!r.passed) failed += 1;
  }

  console.log(`\nSummary: ${results.length - failed}/${results.length} check(s) passed.`);
  if (failed > 0) {
    process.exitCode = 1;
  }
}

const isDirectRun =
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  void runCli();
}
