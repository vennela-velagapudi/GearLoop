import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "node:http";
import { z } from "zod";

const server = new McpServer({ name: "gearloop", version: "0.1.0" });
const api = (process.env.BACKEND_URL || "http://localhost:8000").replace(/\/$/, "");
const mcpApiToken = process.env.MCP_API_TOKEN?.trim() || "";
const mcpBusinessId = process.env.MCP_BUSINESS_ID?.trim() || "";

if (!mcpApiToken || mcpApiToken.startsWith("replace-with-")) {
  console.warn(
    "Warning: MCP_API_TOKEN is not configured. Requests to the GearLoop backend will be rejected."
  );
}

async function callApi(path: string, method = "GET", body?: unknown) {
  if (!mcpApiToken || !mcpBusinessId) {
    throw new Error(
      "MCP_API_TOKEN and MCP_BUSINESS_ID must be configured in mcp-server/.env."
    );
  }

  const response = await fetch(`${api}${path}`, {
    method,
    headers: {
      "Content-Type": "application/json",
      "x-mcp-token": mcpApiToken,
      "x-mcp-business-id": mcpBusinessId
    },
    body: body ? JSON.stringify(body) : undefined
  });

  const text = await response.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      if (!response.ok) {
        throw new Error(`GearLoop API request failed (${response.status})`);
      }
    }
  }

  if (!response.ok) {
    const rawError = data.error;
    const message =
      typeof rawError === "string"
        ? rawError
        : rawError
          ? JSON.stringify(rawError)
          : `GearLoop API request failed (${response.status})`;
    throw new Error(message);
  }

  return data;
}

server.tool("list_equipment", "List equipment in the GearLoop demo workspace.", {}, async () => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/equipment"), null, 2) }]
}));

server.tool("create_equipment", "Add equipment to GearLoop inventory.", {
  name: z.string(), category: z.string().optional(), dailyPrice: z.number().positive(), deposit: z.number().nonnegative().optional()
}, async (args) => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/equipment", "POST", args), null, 2) }]
}));

server.tool("list_reservations", "List GearLoop reservations.", {}, async () => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/reservations"), null, 2) }]
}));

server.tool("create_reservation", "Create a reservation for one customer and one equipment item.", {
  customerId: z.uuid(), equipmentId: z.uuid(),
  startDate: z.string(), endDate: z.string()
}, async (args) => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/reservations", "POST", args), null, 2) }]
}));

server.tool("get_rental_summary", "Get live counts for the GearLoop workspace.", {}, async () => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/summary"), null, 2) }]
}));

const port = Number(process.env.PORT || 8001);
const http = createServer(async (req, res) => {
  if (req.url === "/health") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, service: "GearLoop MCP" }));
    return;
  }
  if (req.url !== "/mcp") { res.writeHead(404).end("Not found"); return; }
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "content-type, mcp-session-id, authorization");
  if (req.method === "OPTIONS") { res.writeHead(204).end(); return; }
  await server.connect(transport);
  await transport.handleRequest(req, res);
});
http.listen(port, () => console.log(`GearLoop MCP server running at http://localhost:${port}/mcp`));
