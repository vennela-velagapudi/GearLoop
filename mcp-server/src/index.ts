import "dotenv/config";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { createServer } from "node:http";
import { z } from "zod";

const server = new McpServer({ name: "gearloop", version: "0.1.0" });
const api = process.env.BACKEND_URL || "http://localhost:8000";

async function callApi(path: string, method = "GET", body?: unknown) {
  const response = await fetch(`${api}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "GearLoop API request failed");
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
  customerId: z.string().uuid(), equipmentId: z.string().uuid(),
  startDate: z.string(), endDate: z.string()
}, async (args) => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/reservations", "POST", args), null, 2) }]
}));
server.tool("get_rental_summary", "Get live counts for the GearLoop workspace.", {}, async () => ({
  content: [{ type: "text", text: JSON.stringify(await callApi("/api/summary"), null, 2) }]
}));

const port = Number(process.env.PORT || 8001);
const http = createServer(async (req, res) => {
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
