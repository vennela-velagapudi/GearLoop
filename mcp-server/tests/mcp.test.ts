import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { loadMcpConfig, type McpConfig } from "../src/config.js";
import { GearLoopApiClient } from "../src/apiClient.js";
import { createMcpHttpServer, type McpHttpServerHandle } from "../src/httpServer.js";

const BUSINESS_A = "00000000-0000-4000-8000-000000000001";
const BUSINESS_B = "00000000-0000-4000-8000-000000000002";
const MCP_API_TOKEN = "test-backend-mcp-token-secret-123456";
const MCP_CLIENT_TOKEN = "test-client-bearer-token-secret-654321";

interface MockEquipment {
  id: string;
  businessId: string;
  name: string;
  category: string;
  serialNumber: string | null;
  dailyPrice: number;
  deposit: number;
  status: string;
  condition: string;
  createdAt: string;
}

interface MockCustomer {
  id: string;
  businessId: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
}

interface MockReservation {
  id: string;
  businessId: string;
  customerId: string;
  startDate: string;
  endDate: string;
  status: string;
  totalAmount: number;
  items: Array<{ id: string; equipmentId: string }>;
  handover: { id: string; condition: string; notes: string | null } | null;
  returned: { id: string; condition: string; notes: string | null } | null;
  createdAt: string;
}

/**
 * Isolated in-process mock of the GearLoop backend REST API.
 * Enforces x-mcp-token, x-mcp-business-id, tenant isolation, overlap checks,
 * and handover/return rules so MCP tests exercise real HTTP + MCP SDK transport.
 */
function createMockGearLoopBackend() {
  const equipment: MockEquipment[] = [];
  const customers: MockCustomer[] = [];
  const reservations: MockReservation[] = [];
  let forceErrorStatus: number | null = null;
  let healthOk = true;
  const seenBusinessHeaders: string[] = [];

  // Seed one private record in BUSINESS_B to verify cross-business isolation
  const privateEquipmentId = crypto.randomUUID();
  const privateCustomerId = crypto.randomUUID();
  const privateReservationId = crypto.randomUUID();
  equipment.push({
    id: privateEquipmentId,
    businessId: BUSINESS_B,
    name: "Business B Private Cinema Rig",
    category: "Cinema",
    serialNumber: "PRIV-001",
    dailyPrice: 5000,
    deposit: 15000,
    status: "AVAILABLE",
    condition: "GOOD",
    createdAt: new Date().toISOString()
  });
  customers.push({
    id: privateCustomerId,
    businessId: BUSINESS_B,
    name: "Business B Private Client",
    email: "private@bizb.test",
    phone: "555-9999",
    createdAt: new Date().toISOString()
  });
  reservations.push({
    id: privateReservationId,
    businessId: BUSINESS_B,
    customerId: privateCustomerId,
    startDate: "2026-07-01T00:00:00.000Z",
    endDate: "2026-07-02T00:00:00.000Z",
    status: "CONFIRMED",
    totalAmount: 10000,
    items: [{ id: crypto.randomUUID(), equipmentId: privateEquipmentId }],
    handover: null,
    returned: null,
    createdAt: new Date().toISOString()
  });

  function hydrateReservation(r: MockReservation) {
    return {
      ...r,
      customer: customers.find((c) => c.id === r.customerId) || null,
      items: r.items.map((item) => ({
        ...item,
        equipment: equipment.find((e) => e.id === item.equipmentId) || null
      }))
    };
  }

  function parseBody(req: import("node:http").IncomingMessage): Promise<Record<string, unknown>> {
    return new Promise((resolve) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const raw = Buffer.concat(chunks).toString("utf8");
        resolve(raw ? (JSON.parse(raw) as Record<string, unknown>) : {});
      });
    });
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url || "/", "http://localhost");
    const pathname = url.pathname;
    const method = req.method || "GET";

    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(body));
    };

    if (pathname === "/health" && method === "GET") {
      return send(healthOk ? 200 : 503, { ok: healthOk, service: "GearLoop API" });
    }

    if (forceErrorStatus !== null) {
      return send(forceErrorStatus, {
        error: forceErrorStatus === 500 ? "An internal server error occurred." : "Forced error."
      });
    }

    // Verify backend MCP auth headers
    if (req.headers["x-mcp-token"] !== MCP_API_TOKEN) {
      return send(401, { error: "Invalid MCP API token." });
    }
    const bizHeader = String(req.headers["x-mcp-business-id"] || "");
    seenBusinessHeaders.push(bizHeader);
    if (bizHeader !== BUSINESS_A) {
      return send(403, { error: "MCP credential is restricted to its assigned business." });
    }
    const businessId = BUSINESS_A;

    // --- EQUIPMENT ---
    if (pathname === "/api/equipment" && method === "GET") {
      return send(200, equipment.filter((e) => e.businessId === businessId));
    }
    if (pathname === "/api/equipment/availability" && method === "GET") {
      const startDate = url.searchParams.get("startDate") || "";
      const endDate = url.searchParams.get("endDate") || "";
      const start = new Date(`${startDate}T00:00:00.000Z`);
      const end = new Date(`${endDate}T00:00:00.000Z`);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        return send(400, { error: "Choose valid startDate and endDate values." });
      }
      const blocked = new Set<string>();
      for (const r of reservations) {
        if (
          r.businessId === businessId &&
          ["PENDING", "CONFIRMED", "ACTIVE"].includes(r.status) &&
          new Date(r.startDate) <= end &&
          new Date(r.endDate) >= start
        ) {
          for (const item of r.items) blocked.add(item.equipmentId);
        }
      }
      const available = equipment.filter(
        (e) =>
          e.businessId === businessId &&
          e.status !== "MAINTENANCE" &&
          e.status !== "RETIRED" &&
          !blocked.has(e.id)
      );
      return send(200, {
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        available
      });
    }
    if (pathname === "/api/equipment" && method === "POST") {
      const body = await parseBody(req);
      const created: MockEquipment = {
        id: crypto.randomUUID(),
        businessId,
        name: String(body.name),
        category: String(body.category || "General"),
        serialNumber: body.serialNumber ? String(body.serialNumber) : null,
        dailyPrice: Number(body.dailyPrice),
        deposit: Number(body.deposit ?? 0),
        status: String(body.status || "AVAILABLE"),
        condition: String(body.condition || "GOOD"),
        createdAt: new Date().toISOString()
      };
      equipment.push(created);
      return send(201, created);
    }
    const eqMatch = /^\/api\/equipment\/([^/]+)$/.exec(pathname);
    if (eqMatch && method === "GET") {
      const item = equipment.find((e) => e.id === eqMatch[1] && e.businessId === businessId);
      return item ? send(200, item) : send(404, { error: "Equipment not found." });
    }
    if (eqMatch && method === "PATCH") {
      const item = equipment.find((e) => e.id === eqMatch[1] && e.businessId === businessId);
      if (!item) return send(404, { error: "Equipment not found." });
      const body = await parseBody(req);
      if (body.status === "AVAILABLE" || body.status === "RETIRED") {
        const held = reservations.some(
          (r) =>
            r.businessId === businessId &&
            r.status === "ACTIVE" &&
            r.items.some((i) => i.equipmentId === item.id)
        );
        if (held) {
          return send(409, {
            error: "Cannot change equipment status to AVAILABLE or RETIRED while an active reservation holds it."
          });
        }
      }
      Object.assign(item, body, { businessId });
      return send(200, item);
    }

    // --- CUSTOMERS ---
    if (pathname === "/api/customers" && method === "GET") {
      return send(200, customers.filter((c) => c.businessId === businessId));
    }
    if (pathname === "/api/customers" && method === "POST") {
      const body = await parseBody(req);
      const created: MockCustomer = {
        id: crypto.randomUUID(),
        businessId,
        name: String(body.name),
        email: body.email ? String(body.email) : null,
        phone: body.phone ? String(body.phone) : null,
        createdAt: new Date().toISOString()
      };
      customers.push(created);
      return send(201, created);
    }
    const custMatch = /^\/api\/customers\/([^/]+)$/.exec(pathname);
    if (custMatch && method === "GET") {
      const customer = customers.find((c) => c.id === custMatch[1] && c.businessId === businessId);
      return customer ? send(200, customer) : send(404, { error: "Customer not found." });
    }
    if (custMatch && method === "PATCH") {
      const customer = customers.find((c) => c.id === custMatch[1] && c.businessId === businessId);
      if (!customer) return send(404, { error: "Customer not found." });
      const body = await parseBody(req);
      Object.assign(customer, body, { businessId });
      return send(200, customer);
    }

    // --- RESERVATIONS ---
    if (pathname === "/api/reservations" && method === "GET") {
      return send(
        200,
        reservations.filter((r) => r.businessId === businessId).map(hydrateReservation)
      );
    }
    if (pathname === "/api/reservations" && method === "POST") {
      const body = await parseBody(req);
      const rawIds: string[] = Array.isArray(body.equipmentIds)
        ? body.equipmentIds.map(String)
        : body.equipmentId
          ? [String(body.equipmentId)]
          : [];
      const uniqueIds = Array.from(new Set(rawIds));
      const cust = customers.find((c) => c.id === body.customerId && c.businessId === businessId);
      if (!cust || uniqueIds.length === 0) {
        return send(404, { error: "Equipment or customer not found." });
      }
      const matchedEquipment: MockEquipment[] = [];
      for (const eqId of uniqueIds) {
        const eq = equipment.find((e) => e.id === eqId && e.businessId === businessId);
        if (!eq) return send(404, { error: "Equipment or customer not found." });
        if (eq.status === "MAINTENANCE" || eq.status === "RETIRED") {
          return send(409, { error: "This equipment is currently unavailable for reservation." });
        }
        matchedEquipment.push(eq);
      }
      const start = new Date(`${String(body.startDate)}T00:00:00.000Z`);
      const end = new Date(`${String(body.endDate)}T00:00:00.000Z`);
      if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end < start) {
        return send(400, { error: "Choose valid rental dates." });
      }
      const conflict = reservations.find(
        (r) =>
          r.businessId === businessId &&
          ["PENDING", "CONFIRMED", "ACTIVE"].includes(r.status) &&
          new Date(r.startDate) <= end &&
          new Date(r.endDate) >= start &&
          r.items.some((i) => uniqueIds.includes(i.equipmentId))
      );
      if (conflict) {
        return send(409, { error: "This equipment is already reserved for those dates." });
      }
      const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
      const dailySubtotal = matchedEquipment.reduce((sum, eq) => sum + eq.dailyPrice, 0);
      const created: MockReservation = {
        id: crypto.randomUUID(),
        businessId,
        customerId: cust.id,
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        status: "PENDING",
        totalAmount: days * dailySubtotal,
        items: matchedEquipment.map((eq) => ({ id: crypto.randomUUID(), equipmentId: eq.id })),
        handover: null,
        returned: null,
        createdAt: new Date().toISOString()
      };
      reservations.push(created);
      return send(201, hydrateReservation(created));
    }

    const resMatch = /^\/api\/reservations\/([^/]+)$/.exec(pathname);
    if (resMatch && method === "GET") {
      const r = reservations.find((x) => x.id === resMatch[1] && x.businessId === businessId);
      return r ? send(200, hydrateReservation(r)) : send(404, { error: "Reservation not found." });
    }

    const resStatusMatch = /^\/api\/reservations\/([^/]+)\/status$/.exec(pathname);
    if (resStatusMatch && method === "PATCH") {
      const r = reservations.find(
        (x) => x.id === resStatusMatch[1] && x.businessId === businessId
      );
      if (!r) return send(404, { error: "Reservation not found." });
      const body = await parseBody(req);
      const next = String(body.status);
      if (next === "CONFIRMED" && r.status !== "PENDING") {
        return send(409, { error: "Only pending reservations can be confirmed." });
      }
      if (next === "CANCELLED" && !["PENDING", "CONFIRMED"].includes(r.status)) {
        return send(409, { error: "Only pending or confirmed reservations can be cancelled." });
      }
      r.status = next;
      return send(200, hydrateReservation(r));
    }

    const handoverMatch = /^\/api\/reservations\/([^/]+)\/handover$/.exec(pathname);
    if (handoverMatch && method === "POST") {
      const r = reservations.find(
        (x) => x.id === handoverMatch[1] && x.businessId === businessId
      );
      if (!r) return send(404, { error: "Reservation not found." });
      if (r.handover) return send(409, { error: "Handover has already been recorded." });
      if (!["PENDING", "CONFIRMED"].includes(r.status)) {
        return send(409, { error: "Handover is only allowed for pending or confirmed reservations." });
      }
      const body = await parseBody(req);
      for (const item of r.items) {
        const eq = equipment.find((e) => e.id === item.equipmentId && e.businessId === businessId);
        if (!eq || eq.status !== "AVAILABLE") {
          return send(409, { error: "Equipment must be AVAILABLE before handover." });
        }
      }
      const condition = String(body.condition || "GOOD");
      for (const item of r.items) {
        const eq = equipment.find((e) => e.id === item.equipmentId)!;
        eq.status = "RENTED";
        eq.condition = condition;
      }
      r.status = "ACTIVE";
      r.handover = {
        id: crypto.randomUUID(),
        condition,
        notes: body.notes ? String(body.notes) : null
      };
      return send(200, r.handover);
    }

    const returnMatch = /^\/api\/reservations\/([^/]+)\/return$/.exec(pathname);
    if (returnMatch && method === "POST") {
      const r = reservations.find(
        (x) => x.id === returnMatch[1] && x.businessId === businessId
      );
      if (!r) return send(404, { error: "Reservation not found." });
      if (r.returned) return send(409, { error: "Return has already been recorded." });
      if (!r.handover || r.status !== "ACTIVE") {
        return send(409, {
          error: "Return can only be recorded after a handover on an active reservation."
        });
      }
      const body = await parseBody(req);
      const condition = String(body.condition || "GOOD");
      for (const item of r.items) {
        const eq = equipment.find((e) => e.id === item.equipmentId)!;
        eq.status = condition === "DAMAGED" ? "MAINTENANCE" : "AVAILABLE";
        eq.condition = condition;
      }
      r.status = "COMPLETED";
      r.returned = {
        id: crypto.randomUUID(),
        condition,
        notes: body.notes ? String(body.notes) : null
      };
      return send(200, r.returned);
    }

    // --- SUMMARY ---
    if (pathname === "/api/summary" && method === "GET") {
      const bizEq = equipment.filter((e) => e.businessId === businessId);
      const bizRes = reservations.filter((r) => r.businessId === businessId);
      return send(200, {
        equipment: bizEq.length,
        availableEquipment: bizEq.filter((e) => e.status === "AVAILABLE").length,
        rentedEquipment: bizEq.filter((e) => e.status === "RENTED").length,
        maintenanceEquipment: bizEq.filter((e) => e.status === "MAINTENANCE").length,
        retiredEquipment: bizEq.filter((e) => e.status === "RETIRED").length,
        reservations: bizRes.length,
        customers: customers.filter((c) => c.businessId === businessId).length,
        pending: bizRes.filter((r) => r.status === "PENDING").length,
        confirmed: bizRes.filter((r) => r.status === "CONFIRMED").length,
        active: bizRes.filter((r) => r.status === "ACTIVE").length,
        completed: bizRes.filter((r) => r.status === "COMPLETED").length,
        cancelled: bizRes.filter((r) => r.status === "CANCELLED").length,
        completedRevenue: bizRes
          .filter((r) => r.status === "COMPLETED")
          .reduce((sum, r) => sum + r.totalAmount, 0),
        bookedPipelineRevenue: bizRes
          .filter((r) => r.status === "CONFIRMED" || r.status === "ACTIVE")
          .reduce((sum, r) => sum + r.totalAmount, 0)
      });
    }

    return send(404, { error: "API route not found." });
  });

  return {
    server,
    privateEquipmentId,
    privateCustomerId,
    privateReservationId,
    seenBusinessHeaders,
    setForceErrorStatus(status: number | null) {
      forceErrorStatus = status;
    },
    setHealthOk(ok: boolean) {
      healthOk = ok;
    }
  };
}

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address() as AddressInfo;
  return `http://127.0.0.1:${addr.port}`;
}

async function closeServer(server: Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

function parseToolJson<T>(result: Awaited<ReturnType<Client["callTool"]>>): T {
  const content = result.content as Array<{ type: string; text?: string }>;
  assert.ok(content.length > 0 && content[0].type === "text" && content[0].text);
  return JSON.parse(content[0].text) as T;
}

describe("GearLoop Phase 3 — MCP Server Hardening, Auth & Full Toolset", () => {
  let backend: ReturnType<typeof createMockGearLoopBackend>;
  let backendUrl: string;
  let mcpHandle: McpHttpServerHandle;
  let mcpUrl: string;
  let config: McpConfig;

  beforeEach(async () => {
    backend = createMockGearLoopBackend();
    backendUrl = await listen(backend.server);
    config = {
      port: 0,
      nodeEnv: "test",
      backendUrl,
      mcpApiToken: MCP_API_TOKEN,
      mcpBusinessId: BUSINESS_A,
      mcpClientToken: MCP_CLIENT_TOKEN,
      allowedOrigins: [],
      requestTimeoutMs: 5000
    };
    const apiClient = new GearLoopApiClient(config);
    mcpHandle = createMcpHttpServer({ config, apiClient });
    mcpUrl = await listen(mcpHandle.server);
  });

  afterEach(async () => {
    await closeServer(mcpHandle.server);
    await closeServer(backend.server);
  });

  async function createConnectedClient(token: string = MCP_CLIENT_TOKEN) {
    const client = new Client({ name: "gearloop-test-client", version: "1.0.0" });
    const transport = new StreamableHTTPClientTransport(new URL(`${mcpUrl}/mcp`), {
      requestInit: {
        headers: {
          Authorization: `Bearer ${token}`
        }
      }
    });
    await client.connect(transport);
    return { client, transport };
  }

  it("1. validates MCP configuration and exposes /health and /ready endpoints", async () => {
    assert.throws(() => loadMcpConfig({}), /MCP_API_TOKEN/);
    assert.throws(
      () =>
        loadMcpConfig({
          MCP_API_TOKEN,
          MCP_BUSINESS_ID: BUSINESS_A,
          MCP_CLIENT_TOKEN: "replace-with-token"
        }),
      /MCP_CLIENT_TOKEN/
    );

    const health = await fetch(`${mcpUrl}/health`);
    assert.equal(health.status, 200);
    const healthBody = (await health.json()) as { ok: boolean; service: string };
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, "GearLoop MCP");

    const readyOk = await fetch(`${mcpUrl}/ready`);
    assert.equal(readyOk.status, 200);
    assert.equal(((await readyOk.json()) as { ok: boolean }).ok, true);

    backend.setHealthOk(false);
    const readyDown = await fetch(`${mcpUrl}/ready`);
    assert.equal(readyDown.status, 503);
    assert.equal(((await readyDown.json()) as { ok: boolean }).ok, false);
  });

  it("2. rejects missing, malformed, and invalid inbound MCP client tokens without leaking secrets", async () => {
    const noAuth = await fetch(`${mcpUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}"
    });
    assert.equal(noAuth.status, 401);
    assert.match(noAuth.headers.get("www-authenticate") || "", /Bearer/);

    const badScheme = await fetch(`${mcpUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Basic ${MCP_CLIENT_TOKEN}`
      },
      body: "{}"
    });
    assert.equal(badScheme.status, 401);

    const wrongToken = await fetch(`${mcpUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-client-token-value"
      },
      body: "{}"
    });
    assert.equal(wrongToken.status, 401);
    const text = await wrongToken.text();
    assert.equal(text.includes(MCP_CLIENT_TOKEN), false);
    assert.equal(text.includes(MCP_API_TOKEN), false);
  });

  it("3. initializes cleanly and discovers all 16 GearLoop MCP tools (without exposing user-auth endpoints)", async () => {
    const { client } = await createConnectedClient();
    try {
      const { tools } = await client.listTools();
      const names = tools.map((t) => t.name).sort();

      const expected = [
        "check_equipment_availability",
        "create_customer",
        "create_equipment",
        "create_reservation",
        "get_customer",
        "get_equipment",
        "get_rental_summary",
        "get_reservation",
        "list_customers",
        "list_equipment",
        "list_reservations",
        "record_handover",
        "record_return",
        "update_customer",
        "update_equipment",
        "update_reservation_status"
      ].sort();

      assert.deepEqual(names, expected);

      for (const tool of tools) {
        assert.ok(tool.description && tool.description.length > 10);
      }

      // Ensure no user auth or business profile tools are exposed
      assert.equal(names.some((n) => n.includes("login") || n.includes("register") || n.includes("business")), false);
    } finally {
      await client.close();
    }
  });

  it("4. validates tool inputs strictly and returns clean errors on invalid arguments", async () => {
    const { client } = await createConnectedClient();
    try {
      const badUuid = await client.callTool({
        name: "get_equipment",
        arguments: { equipmentId: "not-a-uuid" }
      });
      assert.equal(badUuid.isError, true);

      const badPrice = await client.callTool({
        name: "create_equipment",
        arguments: { name: "Bad Camera", dailyPrice: -50 }
      });
      assert.equal(badPrice.isError, true);

      const emptyUpdate = await client.callTool({
        name: "update_equipment",
        arguments: { equipmentId: crypto.randomUUID() }
      });
      assert.equal(emptyUpdate.isError, true);
    } finally {
      await client.close();
    }
  });

  it("5. executes full rental workflow across equipment, customer, reservation, availability, handover, return, and summary tools", async () => {
    const { client } = await createConnectedClient();
    try {
      // Create & update equipment
      const createdEq = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "create_equipment",
          arguments: {
            name: "Sony A7 IV",
            category: "Camera",
            serialNumber: "CAM-701",
            dailyPrice: 800,
            deposit: 3000
          }
        })
      );
      assert.equal(createdEq.name, "Sony A7 IV");
      assert.equal(createdEq.businessId, BUSINESS_A);

      const updatedEq = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "update_equipment",
          arguments: { equipmentId: createdEq.id, dailyPrice: 900 }
        })
      );
      assert.equal(updatedEq.dailyPrice, 900);

      const fetchedEq = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "get_equipment",
          arguments: { equipmentId: createdEq.id }
        })
      );
      assert.equal(fetchedEq.id, createdEq.id);

      const availList = parseToolJson<{ count: number; equipment: MockEquipment[] }>(
        await client.callTool({
          name: "list_equipment",
          arguments: { status: "AVAILABLE", search: "Sony" }
        })
      );
      assert.equal(availList.count, 1);

      // Create & update customer
      const createdCust = parseToolJson<MockCustomer>(
        await client.callTool({
          name: "create_customer",
          arguments: { name: "Neha Kapoor", email: "neha@studio.test", phone: "555-0142" }
        })
      );
      const updatedCust = parseToolJson<MockCustomer>(
        await client.callTool({
          name: "update_customer",
          arguments: { customerId: createdCust.id, phone: "555-0199" }
        })
      );
      assert.equal(updatedCust.phone, "555-0199");

      const fetchedCust = parseToolJson<MockCustomer>(
        await client.callTool({
          name: "get_customer",
          arguments: { customerId: createdCust.id }
        })
      );
      assert.equal(fetchedCust.name, "Neha Kapoor");

      // Check availability for requested dates
      const availBefore = parseToolJson<{ availableForDates: boolean }>(
        await client.callTool({
          name: "check_equipment_availability",
          arguments: {
            startDate: "2026-08-10",
            endDate: "2026-08-12",
            equipmentId: createdEq.id
          }
        })
      );
      assert.equal(availBefore.availableForDates, true);

      // Create reservation -> 3 days * 900 = 2700
      const createdRes = parseToolJson<MockReservation>(
        await client.callTool({
          name: "create_reservation",
          arguments: {
            customerId: createdCust.id,
            equipmentId: createdEq.id,
            startDate: "2026-08-10",
            endDate: "2026-08-12"
          }
        })
      );
      assert.equal(createdRes.status, "PENDING");
      assert.equal(createdRes.totalAmount, 2700);

      // Overlapping reservation rejected cleanly
      const overlapRes = await client.callTool({
        name: "create_reservation",
        arguments: {
          customerId: createdCust.id,
          equipmentId: createdEq.id,
          startDate: "2026-08-12",
          endDate: "2026-08-14"
        }
      });
      assert.equal(overlapRes.isError, true);
      assert.match((overlapRes.content as Array<{ text: string }>)[0].text, /409/);

      // Availability now false for those dates
      const availDuring = parseToolJson<{ availableForDates: boolean }>(
        await client.callTool({
          name: "check_equipment_availability",
          arguments: {
            startDate: "2026-08-11",
            endDate: "2026-08-12",
            equipmentId: createdEq.id
          }
        })
      );
      assert.equal(availDuring.availableForDates, false);

      // Confirm reservation
      const confirmed = parseToolJson<MockReservation>(
        await client.callTool({
          name: "update_reservation_status",
          arguments: { reservationId: createdRes.id, status: "CONFIRMED" }
        })
      );
      assert.equal(confirmed.status, "CONFIRMED");

      // Premature return rejected before handover
      const prematureReturn = await client.callTool({
        name: "record_return",
        arguments: { reservationId: createdRes.id, condition: "GOOD" }
      });
      assert.equal(prematureReturn.isError, true);

      // Record handover
      const handoverRes = await client.callTool({
        name: "record_handover",
        arguments: {
          reservationId: createdRes.id,
          condition: "EXCELLENT",
          notes: "Battery + 2 SD cards included"
        }
      });
      assert.notEqual(handoverRes.isError, true);

      // Find customers with active reservations
      const activeCustomers = parseToolJson<{ count: number; customers: MockCustomer[] }>(
        await client.callTool({
          name: "list_customers",
          arguments: { withActiveReservationsOnly: true }
        })
      );
      assert.equal(activeCustomers.count, 1);
      assert.equal(activeCustomers.customers[0].id, createdCust.id);

      // Duplicate handover rejected
      const dupHandover = await client.callTool({
        name: "record_handover",
        arguments: { reservationId: createdRes.id, condition: "GOOD" }
      });
      assert.equal(dupHandover.isError, true);

      // Record return as DAMAGED -> equipment moves to MAINTENANCE
      const returnRes = await client.callTool({
        name: "record_return",
        arguments: {
          reservationId: createdRes.id,
          condition: "DAMAGED",
          notes: "Scratched front element"
        }
      });
      assert.notEqual(returnRes.isError, true);

      const eqAfterReturn = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "get_equipment",
          arguments: { equipmentId: createdEq.id }
        })
      );
      assert.equal(eqAfterReturn.status, "MAINTENANCE");
      assert.equal(eqAfterReturn.condition, "DAMAGED");

      // Duplicate return rejected
      const dupReturn = await client.callTool({
        name: "record_return",
        arguments: { reservationId: createdRes.id, condition: "GOOD" }
      });
      assert.equal(dupReturn.isError, true);

      // Check list_reservations, get_reservation, and get_rental_summary
      const resList = parseToolJson<{ count: number }>(
        await client.callTool({
          name: "list_reservations",
          arguments: { status: "COMPLETED", customerId: createdCust.id }
        })
      );
      assert.equal(resList.count, 1);

      const resDetail = parseToolJson<MockReservation>(
        await client.callTool({
          name: "get_reservation",
          arguments: { reservationId: createdRes.id }
        })
      );
      assert.equal(resDetail.status, "COMPLETED");

      const summary = parseToolJson<{
        equipment: number;
        customers: number;
        reservations: number;
        active: number;
        pending: number;
      }>(
        await client.callTool({
          name: "get_rental_summary",
          arguments: {}
        })
      );
      assert.equal(summary.equipment, 1);
      assert.equal(summary.customers, 1);
      assert.equal(summary.reservations, 1);
      assert.equal(summary.active, 0);
      assert.equal(summary.pending, 0);
    } finally {
      await client.close();
    }
  });

  it("6. strictly enforces configured business scope and blocks cross-business access", async () => {
    const { client } = await createConnectedClient();
    try {
      // Business B records must never appear in list results
      const eqList = parseToolJson<{ count: number }>(
        await client.callTool({ name: "list_equipment", arguments: {} })
      );
      assert.equal(eqList.count, 0);

      const custList = parseToolJson<{ count: number }>(
        await client.callTool({ name: "list_customers", arguments: {} })
      );
      assert.equal(custList.count, 0);

      const resList = parseToolJson<{ count: number }>(
        await client.callTool({ name: "list_reservations", arguments: {} })
      );
      assert.equal(resList.count, 0);

      // Direct ID lookups and mutations against Business B must return errors (404)
      const crossEq = await client.callTool({
        name: "get_equipment",
        arguments: { equipmentId: backend.privateEquipmentId }
      });
      assert.equal(crossEq.isError, true);
      assert.match((crossEq.content as Array<{ text: string }>)[0].text, /404/);

      const crossCust = await client.callTool({
        name: "get_customer",
        arguments: { customerId: backend.privateCustomerId }
      });
      assert.equal(crossCust.isError, true);

      const crossRes = await client.callTool({
        name: "get_reservation",
        arguments: { reservationId: backend.privateReservationId }
      });
      assert.equal(crossRes.isError, true);

      const crossHandover = await client.callTool({
        name: "record_handover",
        arguments: { reservationId: backend.privateReservationId, condition: "GOOD" }
      });
      assert.equal(crossHandover.isError, true);

      // Every backend call must strictly send BUSINESS_A
      assert.ok(backend.seenBusinessHeaders.length > 0);
      assert.ok(backend.seenBusinessHeaders.every((b) => b === BUSINESS_A));
    } finally {
      await client.close();
    }
  });

  it("7. handles backend errors safely without exposing stack traces or tokens", async () => {
    const { client } = await createConnectedClient();
    try {
      backend.setForceErrorStatus(500);
      const errRes = await client.callTool({
        name: "get_rental_summary",
        arguments: {}
      });
      assert.equal(errRes.isError, true);
      const msg = (errRes.content as Array<{ text: string }>)[0].text;
      assert.match(msg, /500/);
      assert.equal(msg.includes(MCP_API_TOKEN), false);
      assert.equal(msg.includes("at "), false);
    } finally {
      backend.setForceErrorStatus(null);
      await client.close();
    }
  });

  it("8. supports multiple independent concurrent MCP sessions and cleans up transports cleanly", async () => {
    const [session1, session2, session3] = await Promise.all([
      createConnectedClient(),
      createConnectedClient(),
      createConnectedClient()
    ]);

    try {
      const results = await Promise.all([
        session1.client.callTool({
          name: "create_equipment",
          arguments: { name: "Session 1 Light", dailyPrice: 300 }
        }),
        session2.client.callTool({
          name: "create_equipment",
          arguments: { name: "Session 2 Mic", dailyPrice: 250 }
        }),
        session3.client.callTool({
          name: "list_equipment",
          arguments: {}
        })
      ]);

      for (const r of results) {
        assert.notEqual(r.isError, true);
      }

      // Malformed JSON and unsupported HTTP methods must not crash or leak transports
      const badMethod = await fetch(`${mcpUrl}/mcp`, {
        method: "GET",
        headers: { Authorization: `Bearer ${MCP_CLIENT_TOKEN}` }
      });
      assert.equal(badMethod.status, 405);

      const malformed = await fetch(`${mcpUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          Authorization: `Bearer ${MCP_CLIENT_TOKEN}`
        },
        body: "{not valid json"
      });
      assert.ok(malformed.status >= 400 && malformed.status < 500);
    } finally {
      await Promise.all([
        session1.client.close(),
        session2.client.close(),
        session3.client.close()
      ]);
    }

    // Allow close events to flush and confirm zero leaked transports
    await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(mcpHandle.getActiveTransportCount(), 0);
  });

  it("9. enforces strict production MCP config checks (HTTPS BACKEND_URL, distinct 32+ char tokens)", () => {
    const strongBackend = "backend-secret-token-0123456789abcdef";
    const strongClient = "client-secret-token-fedcba9876543210";

    // Rejects localhost BACKEND_URL in production
    assert.throws(
      () =>
        loadMcpConfig({
          NODE_ENV: "production",
          BACKEND_URL: "http://localhost:8000",
          MCP_API_TOKEN: strongBackend,
          MCP_CLIENT_TOKEN: strongClient,
          MCP_BUSINESS_ID: BUSINESS_A
        }),
      /https:\/\//
    );

    // Rejects reusing the same token for inbound client auth and outbound backend auth
    assert.throws(
      () =>
        loadMcpConfig({
          NODE_ENV: "production",
          BACKEND_URL: "https://gearloop-api.onrender.com",
          MCP_API_TOKEN: strongBackend,
          MCP_CLIENT_TOKEN: strongBackend,
          MCP_BUSINESS_ID: BUSINESS_A
        }),
      /distinct/
    );

    // Rejects short tokens in production (<32 chars)
    assert.throws(
      () =>
        loadMcpConfig({
          NODE_ENV: "production",
          BACKEND_URL: "https://gearloop-api.onrender.com",
          MCP_API_TOKEN: "short-token-123456",
          MCP_CLIENT_TOKEN: strongClient,
          MCP_BUSINESS_ID: BUSINESS_A
        }),
      /32 characters/
    );

    // Valid production config passes cleanly
    const prod = loadMcpConfig({
      NODE_ENV: "production",
      BACKEND_URL: "https://gearloop-api.onrender.com/",
      MCP_API_TOKEN: strongBackend,
      MCP_CLIENT_TOKEN: strongClient,
      MCP_BUSINESS_ID: BUSINESS_A
    });
    assert.equal(prod.backendUrl, "https://gearloop-api.onrender.com");
    assert.equal(prod.nodeEnv, "production");
  });

  it("10. runs the 7-step Claude multi-item MCP demo sequence (availability, customer, multi-item booking, get, handover, damaged return, updated revenue summary)", async () => {
    const { client } = await createConnectedClient();
    try {
      // Seed 3 photography kit items
      const camera = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "create_equipment",
          arguments: { name: "Sony A7 IV Camera", category: "Photography", dailyPrice: 1500, deposit: 5000 }
        })
      );
      const lens = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "create_equipment",
          arguments: { name: "Canon RF 70-200mm Lens", category: "Photography", dailyPrice: 900, deposit: 3000 }
        })
      );
      const light = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "create_equipment",
          arguments: { name: "Godox SL60W Light", category: "Lighting", dailyPrice: 350, deposit: 1000 }
        })
      );

      // Step 1: Check availability
      const avail = parseToolJson<{ count: number; available: MockEquipment[] }>(
        await client.callTool({
          name: "check_equipment_availability",
          arguments: { startDate: "2026-10-05", endDate: "2026-10-07" }
        })
      );
      assert.equal(avail.count, 3);

      // Step 2: Create customer
      const customer = parseToolJson<MockCustomer>(
        await client.callTool({
          name: "create_customer",
          arguments: { name: "Priya Menon", email: "priya@menonphoto.in", phone: "+91 98450 22334" }
        })
      );

      // Missing both equipmentId and equipmentIds returns a clean MCP error
      const invalidResv = await client.callTool({
        name: "create_reservation",
        arguments: {
          customerId: customer.id,
          startDate: "2026-10-05",
          endDate: "2026-10-07"
        }
      });
      assert.equal(invalidResv.isError, true);

      // Empty array and non-UUID entries in equipmentIds are rejected cleanly
      const emptyArrayResv = await client.callTool({
        name: "create_reservation",
        arguments: {
          customerId: customer.id,
          equipmentIds: [],
          startDate: "2026-10-05",
          endDate: "2026-10-07"
        }
      });
      assert.equal(emptyArrayResv.isError, true);

      const badArrayResv = await client.callTool({
        name: "create_reservation",
        arguments: {
          customerId: customer.id,
          equipmentIds: ["not-a-valid-uuid"],
          startDate: "2026-10-05",
          endDate: "2026-10-07"
        }
      });
      assert.equal(badArrayResv.isError, true);

      // Step 3: Create multi-item reservation (with duplicate camera.id deduplicated safely:
      // Camera + Lens = 2400/day * 3 days = 7200, NOT double-counted)
      const created = parseToolJson<MockReservation>(
        await client.callTool({
          name: "create_reservation",
          arguments: {
            customerId: customer.id,
            equipmentIds: [camera.id, lens.id, camera.id],
            startDate: "2026-10-05",
            endDate: "2026-10-07"
          }
        })
      );
      assert.equal(created.items.length, 2);
      assert.equal(created.totalAmount, 7200);
      assert.equal(created.status, "PENDING");

      // Step 4: Retrieve the reservation
      const fetched = parseToolJson<MockReservation>(
        await client.callTool({
          name: "get_reservation",
          arguments: { reservationId: created.id }
        })
      );
      assert.equal(fetched.id, created.id);
      assert.equal(fetched.items.length, 2);

      // Confirm and Step 5: Record handover
      await client.callTool({
        name: "update_reservation_status",
        arguments: { reservationId: created.id, status: "CONFIRMED" }
      });
      const handover = await client.callTool({
        name: "record_handover",
        arguments: {
          reservationId: created.id,
          condition: "EXCELLENT",
          notes: "Delivered camera body + 70-200mm lens in hard case."
        }
      });
      assert.notEqual(handover.isError, true);

      // Step 6: Record damaged return -> both reserved items move to MAINTENANCE
      const returned = await client.callTool({
        name: "record_return",
        arguments: {
          reservationId: created.id,
          condition: "DAMAGED",
          notes: "Lens filter ring dented; send kit to maintenance bench."
        }
      });
      assert.notEqual(returned.isError, true);

      // Step 7: Retrieve updated rental summary
      const summary = parseToolJson<{
        equipment: number;
        availableEquipment: number;
        maintenanceEquipment: number;
        customers: number;
        reservations: number;
        completed: number;
        completedRevenue: number;
        bookedPipelineRevenue: number;
      }>(
        await client.callTool({
          name: "get_rental_summary",
          arguments: {}
        })
      );
      assert.equal(summary.equipment, 3);
      assert.equal(summary.availableEquipment, 1);
      assert.equal(summary.maintenanceEquipment, 2);
      assert.equal(summary.customers, 1);
      assert.equal(summary.reservations, 1);
      assert.equal(summary.completed, 1);
      assert.equal(summary.completedRevenue, 7200);
      assert.equal(summary.bookedPipelineRevenue, 0);

      // Light remained unaffected and AVAILABLE
      const fetchedLight = parseToolJson<MockEquipment>(
        await client.callTool({
          name: "get_equipment",
          arguments: { equipmentId: light.id }
        })
      );
      assert.equal(fetchedLight.status, "AVAILABLE");
    } finally {
      await client.close();
    }
  });
});
