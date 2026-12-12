import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse
} from "node:http";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { McpConfig } from "./config.js";
import { verifyInboundClientAuth } from "./auth.js";
import { GearLoopApiClient } from "./apiClient.js";
import { createGearLoopMcpServer } from "./tools.js";

export interface McpHttpServerHandle {
  server: Server;
  getActiveTransportCount: () => number;
}

function setSecurityHeaders(res: ServerResponse) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Cache-Control", "no-store");
}

function applyCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: string[]
) {
  const origin = req.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    const normalized = origin.trim().replace(/\/$/, "");
    if (allowedOrigins.includes(normalized)) {
      res.setHeader("Access-Control-Allow-Origin", normalized);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
      res.setHeader(
        "Access-Control-Allow-Headers",
        "Content-Type, Authorization, Accept, Mcp-Session-Id, MCP-Protocol-Version"
      );
    }
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return;
  res.writeHead(status, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

function sendJsonRpcError(
  res: ServerResponse,
  httpStatus: number,
  code: number,
  message: string
) {
  sendJson(res, httpStatus, {
    jsonrpc: "2.0",
    error: { code, message },
    id: null
  });
}

export function createMcpHttpServer({
  config,
  apiClient
}: {
  config: McpConfig;
  apiClient: GearLoopApiClient;
}): McpHttpServerHandle {
  const activeTransports = new Set<StreamableHTTPServerTransport>();

  const server = createServer(async (req, res) => {
    setSecurityHeaders(res);

    let pathname = "/";
    try {
      const parsedUrl = new URL(req.url || "/", "http://localhost");
      pathname = parsedUrl.pathname;
    } catch {
      sendJson(res, 400, { error: "Malformed request URL." });
      return;
    }

    // Health check (liveness)
    if (pathname === "/health" && req.method === "GET") {
      sendJson(res, 200, {
        ok: true,
        service: "GearLoop MCP",
        version: "0.2.0"
      });
      return;
    }

    // Readiness check (verifies backend API reachability)
    if (pathname === "/ready" && req.method === "GET") {
      const backendOk = await apiClient.checkBackendHealth();
      sendJson(res, backendOk ? 200 : 503, {
        ok: backendOk,
        service: "GearLoop MCP",
        backend: backendOk ? "reachable" : "unreachable"
      });
      return;
    }

    if (pathname !== "/mcp") {
      sendJson(res, 404, { error: "Not found." });
      return;
    }

    applyCorsHeaders(req, res, config.allowedOrigins);

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Authenticate all inbound MCP client requests before creating any MCP session/transport.
    const authResult = verifyInboundClientAuth(req, config);
    if (!authResult.ok) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="gearloop-mcp"');
      sendJson(res, 401, { error: authResult.message });
      return;
    }

    // Stateless Streamable HTTP handles JSON-RPC via POST /mcp; GET and DELETE return 405.
    if (req.method !== "POST") {
      res.setHeader("Allow", "POST, OPTIONS");
      sendJsonRpcError(
        res,
        405,
        -32000,
        "Method not allowed. Use POST /mcp for stateless Streamable HTTP requests."
      );
      return;
    }

    // Create a fresh McpServer and StreamableHTTPServerTransport for each independent request.
    const mcpServer = createGearLoopMcpServer(apiClient);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined
    });
    activeTransports.add(transport);

    let cleanedUp = false;
    const cleanup = async () => {
      if (cleanedUp) return;
      cleanedUp = true;
      activeTransports.delete(transport);
      try {
        await transport.close();
      } catch {
        // Ignore close errors during cleanup
      }
      try {
        await mcpServer.close();
      } catch {
        // Ignore close errors during cleanup
      }
    };

    res.on("close", () => {
      void cleanup();
    });

    try {
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res);
    } catch {
      if (!res.headersSent) {
        sendJsonRpcError(res, 500, -32603, "Internal MCP server error.");
      }
      await cleanup();
    }
  });

  return {
    server,
    getActiveTransportCount: () => activeTransports.size
  };
}
