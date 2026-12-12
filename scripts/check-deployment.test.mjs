import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  parseCliArgs,
  runPublicHealthChecks,
  validatePublicHttpsUrl
} from "./check-deployment.mjs";

describe("GearLoop Phase 8 — Public Deployment Health Check Script (Offline)", () => {
  it("enforces strict public HTTPS URLs and blocks http, localhost, private/IPv6/internal IPs, malformed URLs, credentials, and auth flags", () => {
    assert.equal(
      validatePublicHttpsUrl("https://gearloop-api.onrender.com/", "--api"),
      "https://gearloop-api.onrender.com"
    );

    // Malformed & empty URLs
    assert.throws(() => validatePublicHttpsUrl("", "--api"), /empty/);
    assert.throws(() => validatePublicHttpsUrl("not-a-url", "--api"), /valid https:\/\//);

    // Plain HTTP blocked
    assert.throws(
      () => validatePublicHttpsUrl("http://gearloop-api.onrender.com", "--api"),
      /https:\/\//
    );

    // Localhost, loopback, link-local, private IPv4/CGNAT, internal, and private IPv6 blocked
    const blockedHosts = [
      "https://localhost:8000",
      "https://sub.localhost",
      "https://127.0.0.1:8000",
      "https://0.0.0.0",
      "https://10.0.0.1",
      "https://172.16.0.1",
      "https://192.168.1.50",
      "https://169.254.169.254",
      "https://100.64.0.1",
      "https://metadata",
      "https://service.internal",
      "https://printer.local",
      "https://[::1]",
      "https://[fe80::1]",
      "https://[fd00::1]",
      "https://[::ffff:127.0.0.1]"
    ];
    for (const url of blockedHosts) {
      assert.throws(
        () => validatePublicHttpsUrl(url, "--api"),
        /public deployed HTTPS/,
        `Expected ${url} to be blocked`
      );
    }

    assert.throws(
      () => validatePublicHttpsUrl("https://user:pass@gearloop-api.onrender.com", "--api"),
      /credentials/
    );
    assert.throws(
      () => validatePublicHttpsUrl("https://gearloop-api.onrender.com?token=abc", "--api"),
      /query strings/
    );

    // Reject all authentication-related flags (space and '=' syntax)
    for (const flag of [
      "--token",
      "--secret",
      "--auth",
      "--authorization",
      "--header",
      "--bearer",
      "--password",
      "--key"
    ]) {
      assert.throws(
        () =>
          parseCliArgs(["--api", "https://gearloop-api.onrender.com", flag, "super-secret"]),
        /never accepts tokens/
      );
      assert.throws(
        () =>
          parseCliArgs(["--api", "https://gearloop-api.onrender.com", `${flag}=super-secret`]),
        /never accepts tokens/
      );
    }

    assert.throws(() => parseCliArgs([]), /Supply at least one/);
  });

  it("checks API, MCP, and Vercel SPA public GET endpoints cleanly using injected fetch (no network calls)", async () => {
    const requested = [];
    const mockFetch = async (url, init) => {
      requested.push({
        url,
        method: init?.method,
        headers: init?.headers,
        redirect: init?.redirect,
        credentials: init?.credentials
      });
      if (url === "https://gearloop-api.onrender.com/health") {
        return new Response(JSON.stringify({ ok: true, service: "GearLoop API" }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      if (url === "https://gearloop-api.onrender.com/ready") {
        return new Response(
          JSON.stringify({ ok: true, service: "GearLoop API", database: "reachable" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url === "https://gearloop-mcp.onrender.com/health") {
        return new Response(JSON.stringify({ ok: true, service: "GearLoop MCP" }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      if (url === "https://gearloop-mcp.onrender.com/ready") {
        return new Response(
          JSON.stringify({ ok: true, service: "GearLoop MCP", backend: "reachable" }),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.startsWith("https://gearloop.vercel.app")) {
        return new Response("<!doctype html><html><body>GearLoop</body></html>", {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" }
        });
      }
      return new Response("Not found", { status: 404 });
    };

    const results = await runPublicHealthChecks(
      {
        api: "https://gearloop-api.onrender.com",
        mcp: "https://gearloop-mcp.onrender.com",
        frontend: "https://gearloop.vercel.app"
      },
      mockFetch
    );

    assert.equal(results.length, 7);
    assert.ok(results.every((r) => r.passed));
    // Confirm strictly GET requests with redirect: "manual", credentials: "omit", and zero auth headers
    assert.ok(
      requested.every(
        (req) =>
          req.method === "GET" &&
          !req.headers &&
          req.redirect === "manual" &&
          req.credentials === "omit"
      )
    );
  });

  it("reports helpful status codes and diagnostics when /ready fails or SPA rewrite returns 404", async () => {
    const mockFetch = async (url) => {
      if (url.endsWith("/health")) {
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" }
        });
      }
      if (url.endsWith("/ready")) {
        return new Response(
          JSON.stringify({ ok: false, database: "unreachable", backend: "unreachable" }),
          { status: 503, headers: { "content-type": "application/json" } }
        );
      }
      if (url.endsWith("/login")) {
        return new Response("Not Found", {
          status: 404,
          headers: { "content-type": "text/plain" }
        });
      }
      return new Response("<!doctype html><html></html>", {
        status: 200,
        headers: { "content-type": "text/html" }
      });
    };

    const results = await runPublicHealthChecks(
      {
        api: "https://gearloop-api.onrender.com",
        frontend: "https://gearloop.vercel.app"
      },
      mockFetch
    );

    const apiReady = results.find((r) => r.endpoint.endsWith("/ready"));
    assert.equal(apiReady?.passed, false);
    assert.equal(apiReady?.status, 503);
    assert.match(apiReady?.detail || "", /DATABASE_URL/);

    const loginRoute = results.find((r) => r.endpoint.endsWith("/login"));
    assert.equal(loginRoute?.passed, false);
    assert.equal(loginRoute?.status, 404);
    assert.match(loginRoute?.detail || "", /vercel\.json/);
  });

  it("blocks redirect-to-private-address SSRF attempts without following redirects or leaking targets", async () => {
    const seenUrls = [];
    const mockFetch = async (url, init) => {
      seenUrls.push(url);
      assert.equal(init?.redirect, "manual");
      assert.equal(init?.credentials, "omit");
      if (url.endsWith("/health")) {
        return new Response(null, {
          status: 302,
          headers: { location: "http://169.254.169.254/latest/meta-data/" }
        });
      }
      return new Response(null, {
        status: 301,
        headers: { location: "http://127.0.0.1:8000/internal" }
      });
    };

    const results = await runPublicHealthChecks(
      { api: "https://gearloop-api.onrender.com" },
      mockFetch
    );

    // Only the two supplied public URLs were ever requested (no redirect followed)
    assert.deepEqual(seenUrls, [
      "https://gearloop-api.onrender.com/health",
      "https://gearloop-api.onrender.com/ready"
    ]);
    assert.equal(results.length, 2);
    for (const r of results) {
      assert.equal(r.passed, false);
      assert.match(r.detail, /Blocked HTTP 30[12] redirect/);
      assert.equal(r.detail.includes("169.254.169.254"), false);
      assert.equal(r.detail.includes("127.0.0.1"), false);
    }
  });

  it("enforces request timeout and reports clear timeout guidance on AbortError", async () => {
    const slowFetch = async (_url, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const abortErr = new Error("Aborted");
          abortErr.name = "AbortError";
          reject(abortErr);
        });
      });

    const results = await runPublicHealthChecks(
      { api: "https://gearloop-api.onrender.com", timeoutMs: 25 },
      slowFetch
    );

    assert.equal(results.length, 2);
    for (const r of results) {
      assert.equal(r.passed, false);
      assert.equal(r.status, null);
      assert.match(r.detail, /Timed out after 25ms/);
    }
  });
});
