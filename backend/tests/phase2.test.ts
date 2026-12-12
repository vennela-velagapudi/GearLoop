import { describe, it, beforeEach } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import jwt from "jsonwebtoken";
import { createApp } from "../src/app";
import type { AppConfig } from "../src/config";
import type { DbClient } from "../src/db";
import { createIsolatedTestDb } from "./testDb";

const TEST_JWT_SECRET = "test-jwt-secret-key-for-gearloop-phase-2";
const TEST_MCP_TOKEN = "test-mcp-token-secret-value-for-phase-2";
const DEMO_BUSINESS_ID = "00000000-0000-4000-8000-000000000001";

function createTestConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    port: 0,
    nodeEnv: "test",
    trustProxy: false,
    jwtSecret: TEST_JWT_SECRET,
    jwtExpiresIn: "1h",
    cookieName: "gearloop_session",
    cookieSecure: false,
    cookieSameSite: "lax",
    frontendOrigins: ["http://localhost:5173"],
    mcpApiToken: TEST_MCP_TOKEN,
    mcpBusinessId: DEMO_BUSINESS_ID,
    ...overrides
  };
}

function extractCookieHeader(res: request.Response): string {
  const cookies = res.headers["set-cookie"];
  assert.ok(cookies && cookies.length > 0, "Expected Set-Cookie header");
  return Array.isArray(cookies) ? cookies[0].split(";")[0] : String(cookies).split(";")[0];
}

describe("GearLoop Phase 2 — Auth, Multi-Business Isolation, Rental Logic & MCP", () => {
  let db: DbClient;
  let app: ReturnType<typeof createApp>;

  beforeEach(() => {
    db = createIsolatedTestDb();
    app = createApp({ db, config: createTestConfig(), enableRateLimit: false });
  });

  async function registerOwner(params: {
    name: string;
    email: string;
    password: string;
    businessName: string;
    role?: string;
    businessId?: string;
  }) {
    const res = await request(app).post("/api/auth/register").send(params);
    return res;
  }

  it("1. registers a new business owner, creates their business, sets HttpOnly cookie, hides passwordHash, and ignores privileged roles", async () => {
    const res = await registerOwner({
      name: "Priya Sharma",
      email: "Priya@AlphaRentals.com",
      password: "StrongPassword!123",
      businessName: "Alpha Rentals",
      role: "SUPERADMIN",
      businessId: DEMO_BUSINESS_ID
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.user.email, "priya@alpharentals.com");
    assert.equal(res.body.user.role, "OWNER");
    assert.equal(res.body.business.name, "Alpha Rentals");
    assert.notEqual(res.body.business.id, DEMO_BUSINESS_ID);
    assert.equal(res.body.user.businessId, res.body.business.id);
    assert.equal("passwordHash" in res.body.user, false);

    const setCookie = String(res.headers["set-cookie"]?.[0] || "");
    assert.match(setCookie, /gearloop_session=/);
    assert.match(setCookie, /HttpOnly/i);
    assert.match(setCookie, /SameSite=Lax/i);
  });

  it("2. rejects duplicate email registration with 409", async () => {
    const first = await registerOwner({
      name: "Owner One",
      email: "dup@rentals.test",
      password: "StrongPassword!123",
      businessName: "First Rentals"
    });
    assert.equal(first.status, 201);

    const second = await registerOwner({
      name: "Owner Two",
      email: "DUP@rentals.test",
      password: "AnotherPassword!123",
      businessName: "Second Rentals"
    });
    assert.equal(second.status, 409);
    assert.match(second.body.error, /already exists/i);
  });

  it("3. logs in an existing user with valid email and password", async () => {
    await registerOwner({
      name: "Alex Chen",
      email: "alex@studio.test",
      password: "ValidPassword!99",
      businessName: "Studio Gear Co"
    });

    const loginRes = await request(app)
      .post("/api/auth/login")
      .send({ email: "alex@studio.test", password: "ValidPassword!99" });

    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.user.email, "alex@studio.test");
    assert.equal(loginRes.body.business.name, "Studio Gear Co");
    assert.equal("passwordHash" in loginRes.body.user, false);

    const cookie = extractCookieHeader(loginRes);
    const meRes = await request(app).get("/api/auth/me").set("Cookie", cookie);
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.email, "alex@studio.test");
  });

  it("4. rejects login with incorrect password (401)", async () => {
    await registerOwner({
      name: "Alex Chen",
      email: "alex@studio.test",
      password: "ValidPassword!99",
      businessName: "Studio Gear Co"
    });

    const badLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "alex@studio.test", password: "WrongPassword!" });

    assert.equal(badLogin.status, 401);
    assert.equal(badLogin.headers["set-cookie"], undefined);
  });

  it("5. rejects unauthenticated requests when token is missing (401)", async () => {
    const endpoints = [
      "/api/auth/me",
      "/api/business",
      "/api/equipment",
      "/api/customers",
      "/api/reservations",
      "/api/summary"
    ];

    for (const endpoint of endpoints) {
      const res = await request(app).get(endpoint);
      assert.equal(res.status, 401, `Expected 401 on ${endpoint}`);
    }
  });

  it("6. rejects invalid and expired JWT tokens (401)", async () => {
    const reg = await registerOwner({
      name: "Token Tester",
      email: "token@studio.test",
      password: "ValidPassword!99",
      businessName: "Token Rentals"
    });

    const invalidRes = await request(app)
      .get("/api/equipment")
      .set("Authorization", "Bearer not-a-real-jwt");
    assert.equal(invalidRes.status, 401);

    const wrongSecretToken = jwt.sign(
      { sub: reg.body.user.id, businessId: reg.body.business.id, role: "OWNER" },
      "completely-different-secret",
      { algorithm: "HS256", expiresIn: "1h" }
    );
    const wrongSigRes = await request(app)
      .get("/api/equipment")
      .set("Authorization", `Bearer ${wrongSecretToken}`);
    assert.equal(wrongSigRes.status, 401);

    const expiredToken = jwt.sign(
      { sub: reg.body.user.id, businessId: reg.body.business.id, role: "OWNER" },
      TEST_JWT_SECRET,
      { algorithm: "HS256", expiresIn: -10 }
    );
    const expiredRes = await request(app)
      .get("/api/equipment")
      .set("Cookie", `gearloop_session=${expiredToken}`);
    assert.equal(expiredRes.status, 401);
  });

  it("7. lets an authenticated user access and update their own business data and clears session on logout", async () => {
    const reg = await registerOwner({
      name: "Maya Patel",
      email: "maya@lenshouse.test",
      password: "ValidPassword!99",
      businessName: "Lens House"
    });
    const cookie = extractCookieHeader(reg);

    const patchBiz = await request(app)
      .patch("/api/business")
      .set("Cookie", cookie)
      .send({ name: "Lens House Pro", phone: "+1-555-0199", address: "42 Cinema Way" });
    assert.equal(patchBiz.status, 200);
    assert.equal(patchBiz.body.name, "Lens House Pro");
    assert.equal(patchBiz.body.phone, "+1-555-0199");

    const createdEq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({
        name: "RED Komodo 6K",
        category: "Cinema",
        dailyPrice: 4000,
        deposit: 10000,
        businessId: DEMO_BUSINESS_ID // Must be ignored in favor of authenticated business
      });
    assert.equal(createdEq.status, 201);
    assert.equal(createdEq.body.businessId, reg.body.business.id);

    const summaryRes = await request(app).get("/api/summary").set("Cookie", cookie);
    assert.equal(summaryRes.status, 200);
    assert.equal(summaryRes.body.equipment, 1);

    const logoutRes = await request(app).post("/api/auth/logout").set("Cookie", cookie);
    assert.equal(logoutRes.status, 200);
    assert.match(String(logoutRes.headers["set-cookie"]?.[0] || ""), /gearloop_session=;/);
  });

  it("8-11. strictly isolates equipment, customers, and reservations across businesses", async () => {
    const bizAReg = await registerOwner({
      name: "Owner A",
      email: "owner-a@biz.test",
      password: "PasswordA!123",
      businessName: "Business A"
    });
    const cookieA = extractCookieHeader(bizAReg);

    const bizBReg = await registerOwner({
      name: "Owner B",
      email: "owner-b@biz.test",
      password: "PasswordB!123",
      businessName: "Business B"
    });
    const cookieB = extractCookieHeader(bizBReg);

    // Business A creates equipment, customer, and reservation
    const eqA = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieA)
      .send({ name: "Sony FX3", category: "Camera", dailyPrice: 2000, deposit: 5000 });
    assert.equal(eqA.status, 201);

    const custA = await request(app)
      .post("/api/customers")
      .set("Cookie", cookieA)
      .send({ name: "Customer A", email: "custa@example.com" });
    assert.equal(custA.status, 201);

    const resA = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieA)
      .send({
        customerId: custA.body.id,
        equipmentId: eqA.body.id,
        startDate: "2026-06-10",
        endDate: "2026-06-12"
      });
    assert.equal(resA.status, 201);

    // Business B creates its own equipment & customer
    const eqB = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieB)
      .send({ name: "Canon C70", category: "Camera", dailyPrice: 1800, deposit: 4000 });
    assert.equal(eqB.status, 201);

    const custB = await request(app)
      .post("/api/customers")
      .set("Cookie", cookieB)
      .send({ name: "Customer B", email: "custb@example.com" });
    assert.equal(custB.status, 201);

    // 8. Business B cannot view or modify Business A's equipment
    const listEqB = await request(app).get("/api/equipment").set("Cookie", cookieB);
    assert.equal(listEqB.status, 200);
    assert.equal(listEqB.body.length, 1);
    assert.equal(listEqB.body[0].id, eqB.body.id);

    const getEqAAsB = await request(app)
      .get(`/api/equipment/${eqA.body.id}`)
      .set("Cookie", cookieB);
    assert.equal(getEqAAsB.status, 404);

    const patchEqAAsB = await request(app)
      .patch(`/api/equipment/${eqA.body.id}`)
      .set("Cookie", cookieB)
      .send({ dailyPrice: 1 });
    assert.equal(patchEqAAsB.status, 404);

    // 9. Business B cannot view or modify Business A's customers
    const listCustB = await request(app).get("/api/customers").set("Cookie", cookieB);
    assert.equal(listCustB.status, 200);
    assert.equal(listCustB.body.length, 1);
    assert.equal(listCustB.body[0].id, custB.body.id);

    const getCustAAsB = await request(app)
      .get(`/api/customers/${custA.body.id}`)
      .set("Cookie", cookieB);
    assert.equal(getCustAAsB.status, 404);

    // 10. Business B cannot view, handover, or return Business A's reservations
    const listResB = await request(app).get("/api/reservations").set("Cookie", cookieB);
    assert.equal(listResB.status, 200);
    assert.equal(listResB.body.length, 0);

    const getResAAsB = await request(app)
      .get(`/api/reservations/${resA.body.id}`)
      .set("Cookie", cookieB);
    assert.equal(getResAAsB.status, 404);

    const handoverAAsB = await request(app)
      .post(`/api/reservations/${resA.body.id}/handover`)
      .set("Cookie", cookieB)
      .send({ condition: "GOOD" });
    assert.equal(handoverAAsB.status, 404);

    // 11. Business B cannot create reservations using Business A's equipment or customer
    const crossEqRes = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieB)
      .send({
        customerId: custB.body.id,
        equipmentId: eqA.body.id,
        startDate: "2026-07-01",
        endDate: "2026-07-03"
      });
    assert.equal(crossEqRes.status, 404);

    const crossCustRes = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieB)
      .send({
        customerId: custA.body.id,
        equipmentId: eqB.body.id,
        startDate: "2026-07-01",
        endDate: "2026-07-03"
      });
    assert.equal(crossCustRes.status, 404);
  });

  it("12. validates reservation dates, blocks overlapping bookings, checks availability, and blocks maintenance items", async () => {
    const reg = await registerOwner({
      name: "Rental Ops",
      email: "ops@gear.test",
      password: "Password!123",
      businessName: "Ops Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Aputure 600d", category: "Lighting", dailyPrice: 1200, deposit: 3000 });
    const maintEq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({
        name: "Broken Tripod",
        category: "Support",
        dailyPrice: 200,
        status: "MAINTENANCE"
      });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Rohan", email: "rohan@example.com" });

    // Invalid date range (end < start)
    const invalidDates = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-08-10",
        endDate: "2026-08-05"
      });
    assert.equal(invalidDates.status, 400);

    // Equipment in maintenance cannot be booked
    const maintBooking = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: maintEq.body.id,
        startDate: "2026-08-10",
        endDate: "2026-08-12"
      });
    assert.equal(maintBooking.status, 409);

    // Valid 3-day booking (Aug 10-12 inclusive = 3 * 1200 = 3600)
    const booking1 = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-08-10",
        endDate: "2026-08-12"
      });
    assert.equal(booking1.status, 201);
    assert.equal(booking1.body.totalAmount, 3600);

    // Overlapping dates rejected (Aug 12 overlaps Aug 10-12)
    const overlap = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-08-12",
        endDate: "2026-08-15"
      });
    assert.equal(overlap.status, 409);

    // Availability query excludes booked & maintenance equipment
    const availDuring = await request(app)
      .get("/api/equipment/availability?startDate=2026-08-11&endDate=2026-08-12")
      .set("Cookie", cookie);
    assert.equal(availDuring.status, 200);
    assert.equal(availDuring.body.available.length, 0);

    // Non-overlapping dates succeed (Aug 13-14)
    const booking2 = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-08-13",
        endDate: "2026-08-14"
      });
    assert.equal(booking2.status, 201);
    assert.equal(booking2.body.totalAmount, 2400);
  });

  it("13-14. enforces valid handover and return lifecycles, prevents duplicates, and updates equipment status", async () => {
    const reg = await registerOwner({
      name: "Lifecycle Ops",
      email: "life@gear.test",
      password: "Password!123",
      businessName: "Lifecycle Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Sennheiser MKH 416", category: "Audio", dailyPrice: 700 });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Nadia" });

    const booking = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-09-01",
        endDate: "2026-09-03"
      });
    assert.equal(booking.status, 201);

    // Return before handover must fail (409)
    const prematureReturn = await request(app)
      .post(`/api/reservations/${booking.body.id}/return`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(prematureReturn.status, 409);

    // Confirm then hand over
    const confirmRes = await request(app)
      .patch(`/api/reservations/${booking.body.id}/status`)
      .set("Cookie", cookie)
      .send({ status: "CONFIRMED" });
    assert.equal(confirmRes.status, 200);
    assert.equal(confirmRes.body.status, "CONFIRMED");

    const handover = await request(app)
      .post(`/api/reservations/${booking.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "EXCELLENT", notes: "Includes windjammer" });
    assert.equal(handover.status, 200);

    // Equipment should now be RENTED and condition EXCELLENT
    const eqAfterHandover = await request(app)
      .get(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eqAfterHandover.body.status, "RENTED");
    assert.equal(eqAfterHandover.body.condition, "EXCELLENT");

    // Duplicate handover rejected (409)
    const dupHandover = await request(app)
      .post(`/api/reservations/${booking.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(dupHandover.status, 409);

    // Return damaged -> reservation COMPLETED, equipment moved to MAINTENANCE
    const ret = await request(app)
      .post(`/api/reservations/${booking.body.id}/return`)
      .set("Cookie", cookie)
      .send({ condition: "DAMAGED", notes: "Bent XLR pin" });
    assert.equal(ret.status, 200);

    const eqAfterReturn = await request(app)
      .get(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eqAfterReturn.body.status, "MAINTENANCE");
    assert.equal(eqAfterReturn.body.condition, "DAMAGED");

    // Duplicate return rejected (409)
    const dupReturn = await request(app)
      .post(`/api/reservations/${booking.body.id}/return`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(dupReturn.status, 409);

    // Cancelled reservation cannot be handed over
    const eq2 = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Zoom F6", category: "Audio", dailyPrice: 500 });
    const booking2 = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq2.body.id,
        startDate: "2026-09-10",
        endDate: "2026-09-11"
      });
    await request(app)
      .patch(`/api/reservations/${booking2.body.id}/status`)
      .set("Cookie", cookie)
      .send({ status: "CANCELLED" });
    const handoverCancelled = await request(app)
      .post(`/api/reservations/${booking2.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handoverCancelled.status, 409);
  });

  it("15. authenticates MCP server token and strictly restricts access to its assigned business", async () => {
    // Seed the configured MCP demo business
    await db.business.create({
      data: { id: DEMO_BUSINESS_ID, name: "GearLoop Demo Rentals" }
    });

    // Register a separate second business with private equipment
    const otherReg = await registerOwner({
      name: "Other Owner",
      email: "other@private.test",
      password: "Password!123",
      businessName: "Private Rentals"
    });
    const otherCookie = extractCookieHeader(otherReg);
    const privateEq = await request(app)
      .post("/api/equipment")
      .set("Cookie", otherCookie)
      .send({ name: "Private Drone", category: "Aerial", dailyPrice: 3000 });
    assert.equal(privateEq.status, 201);

    // Invalid MCP token -> 401
    const badToken = await request(app)
      .get("/api/equipment")
      .set("x-mcp-token", "wrong-token")
      .set("x-mcp-business-id", DEMO_BUSINESS_ID);
    assert.equal(badToken.status, 401);

    // Valid MCP token attempting to access another business -> 403
    const wrongBiz = await request(app)
      .get("/api/equipment")
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", otherReg.body.business.id);
    assert.equal(wrongBiz.status, 403);

    // Valid MCP token creates and reads equipment ONLY in DEMO_BUSINESS_ID
    const mcpCreate = await request(app)
      .post("/api/equipment")
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", DEMO_BUSINESS_ID)
      .send({ name: "MCP Sony Lens", category: "Photography", dailyPrice: 800, deposit: 2000 });
    assert.equal(mcpCreate.status, 201);
    assert.equal(mcpCreate.body.businessId, DEMO_BUSINESS_ID);

    const mcpList = await request(app)
      .get("/api/equipment")
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", DEMO_BUSINESS_ID);
    assert.equal(mcpList.status, 200);
    assert.equal(mcpList.body.length, 1);
    assert.equal(mcpList.body[0].name, "MCP Sony Lens");

    // MCP cannot read the other business's equipment by ID
    const mcpCrossRead = await request(app)
      .get(`/api/equipment/${privateEq.body.id}`)
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", DEMO_BUSINESS_ID);
    assert.equal(mcpCrossRead.status, 404);

    // MCP token cannot access user-only account routes
    const mcpMe = await request(app)
      .get("/api/auth/me")
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", DEMO_BUSINESS_ID);
    assert.equal(mcpMe.status, 401);
  });

  it("16. blocks handover when equipment is already RENTED without mutating unrelated records", async () => {
    const reg = await registerOwner({
      name: "Handover Guard",
      email: "guard@rentals.test",
      password: "Password!123",
      businessName: "Guard Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Canon R5", category: "Camera", dailyPrice: 1800 });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Liam" });

    const res1 = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-10-01",
        endDate: "2026-10-02"
      });
    assert.equal(res1.status, 201);

    // Non-overlapping later reservation for the same equipment
    const res2 = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-10-03",
        endDate: "2026-10-04"
      });
    assert.equal(res2.status, 201);

    // Hand over reservation 1 -> equipment becomes RENTED
    const handover1 = await request(app)
      .post(`/api/reservations/${res1.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handover1.status, 200);

    // Attempting to hand over reservation 2 while equipment is still RENTED must fail (409)
    const handover2 = await request(app)
      .post(`/api/reservations/${res2.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handover2.status, 409);

    // Verify reservation 2 remained PENDING with no handover created and equipment remained RENTED
    const res2After = await request(app)
      .get(`/api/reservations/${res2.body.id}`)
      .set("Cookie", cookie);
    assert.equal(res2After.status, 200);
    assert.equal(res2After.body.status, "PENDING");
    assert.equal(res2After.body.handover, null);

    const eqAfter = await request(app)
      .get(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eqAfter.body.status, "RENTED");
  });

  it("17. blocks changing equipment status to AVAILABLE or RETIRED during an ACTIVE reservation while allowing harmless edits", async () => {
    const reg = await registerOwner({
      name: "Status Guard",
      email: "status-guard@rentals.test",
      password: "Password!123",
      businessName: "Status Guard Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "DJI RS 4 Pro", category: "Stabilizer", dailyPrice: 600 });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Elena" });

    const booking = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-10-10",
        endDate: "2026-10-12"
      });
    assert.equal(booking.status, 201);

    const handover = await request(app)
      .post(`/api/reservations/${booking.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handover.status, 200);

    const toAvailable = await request(app)
      .patch(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie)
      .send({ status: "AVAILABLE" });
    assert.equal(toAvailable.status, 409);

    const toRetired = await request(app)
      .patch(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie)
      .send({ status: "RETIRED" });
    assert.equal(toRetired.status, 409);

    // Unrelated field edits must still succeed
    const harmlessUpdate = await request(app)
      .patch(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie)
      .send({ name: "DJI RS 4 Pro Gimbal", dailyPrice: 650, serialNumber: "GMB-404" });
    assert.equal(harmlessUpdate.status, 200);
    assert.equal(harmlessUpdate.body.name, "DJI RS 4 Pro Gimbal");
    assert.equal(harmlessUpdate.body.dailyPrice, 650);
    assert.equal(harmlessUpdate.body.status, "RENTED");
  });

  it("18. frees availability after cancelled/completed reservations and restores AVAILABLE on GOOD return", async () => {
    const reg = await registerOwner({
      name: "Availability Tester",
      email: "avail@rentals.test",
      password: "Password!123",
      businessName: "Avail Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Amaran 200x", category: "Lighting", dailyPrice: 450 });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Kabir" });

    // Create and cancel a reservation for Nov 1-3
    const cancelledBooking = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-11-01",
        endDate: "2026-11-03"
      });
    assert.equal(cancelledBooking.status, 201);

    const cancelRes = await request(app)
      .patch(`/api/reservations/${cancelledBooking.body.id}/status`)
      .set("Cookie", cookie)
      .send({ status: "CANCELLED" });
    assert.equal(cancelRes.status, 200);

    // Cancelled reservation must not block availability or rebooking
    const availAfterCancel = await request(app)
      .get("/api/equipment/availability?startDate=2026-11-01&endDate=2026-11-03")
      .set("Cookie", cookie);
    assert.equal(availAfterCancel.status, 200);
    assert.equal(availAfterCancel.body.available.length, 1);
    assert.equal(availAfterCancel.body.available[0].id, eq.body.id);

    const rebooked = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-11-01",
        endDate: "2026-11-03"
      });
    assert.equal(rebooked.status, 201);

    // Hand over and return in GOOD condition -> equipment returns to AVAILABLE
    const handover = await request(app)
      .post(`/api/reservations/${rebooked.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handover.status, 200);

    const goodReturn = await request(app)
      .post(`/api/reservations/${rebooked.body.id}/return`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD", notes: "Clean return" });
    assert.equal(goodReturn.status, 200);

    const eqAfterGoodReturn = await request(app)
      .get(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eqAfterGoodReturn.body.status, "AVAILABLE");
    assert.equal(eqAfterGoodReturn.body.condition, "GOOD");

    // Completed reservation must no longer block availability or new booking for those dates
    const availAfterComplete = await request(app)
      .get("/api/equipment/availability?startDate=2026-11-01&endDate=2026-11-03")
      .set("Cookie", cookie);
    assert.equal(availAfterComplete.status, 200);
    assert.equal(availAfterComplete.body.available.length, 1);

    const bookedAgain = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eq.body.id,
        startDate: "2026-11-01",
        endDate: "2026-11-03"
      });
    assert.equal(bookedAgain.status, 201);
  });

  it("19. blocks cross-business PATCH customer, PATCH reservation status, POST return, and availability leakage", async () => {
    const bizA = await registerOwner({
      name: "Tenant A",
      email: "tenant-a@iso.test",
      password: "PasswordA!123",
      businessName: "Tenant A Rentals"
    });
    const cookieA = extractCookieHeader(bizA);

    const bizB = await registerOwner({
      name: "Tenant B",
      email: "tenant-b@iso.test",
      password: "PasswordB!123",
      businessName: "Tenant B Rentals"
    });
    const cookieB = extractCookieHeader(bizB);

    const eqA = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieA)
      .send({ name: "Tenant A Camera", category: "Camera", dailyPrice: 1500 });
    const custA = await request(app)
      .post("/api/customers")
      .set("Cookie", cookieA)
      .send({ name: "Tenant A Customer", email: "ta@example.com" });
    const resA = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieA)
      .send({
        customerId: custA.body.id,
        equipmentId: eqA.body.id,
        startDate: "2026-12-01",
        endDate: "2026-12-02"
      });

    // Cross-business PATCH customer -> 404
    const patchCustAAsB = await request(app)
      .patch(`/api/customers/${custA.body.id}`)
      .set("Cookie", cookieB)
      .send({ name: "Tampered" });
    assert.equal(patchCustAAsB.status, 404);

    // Cross-business PATCH reservation status -> 404
    const patchStatusAAsB = await request(app)
      .patch(`/api/reservations/${resA.body.id}/status`)
      .set("Cookie", cookieB)
      .send({ status: "CANCELLED" });
    assert.equal(patchStatusAAsB.status, 404);

    // Hand over as Business A, then attempt return as Business B -> 404
    const handoverA = await request(app)
      .post(`/api/reservations/${resA.body.id}/handover`)
      .set("Cookie", cookieA)
      .send({ condition: "GOOD" });
    assert.equal(handoverA.status, 200);

    const returnAAsB = await request(app)
      .post(`/api/reservations/${resA.body.id}/return`)
      .set("Cookie", cookieB)
      .send({ condition: "GOOD" });
    assert.equal(returnAAsB.status, 404);

    // Cross-business availability check must not leak Business A's equipment
    const availB = await request(app)
      .get("/api/equipment/availability?startDate=2026-12-10&endDate=2026-12-12")
      .set("Cookie", cookieB);
    assert.equal(availB.status, 200);
    assert.equal(availB.body.available.length, 0);
  });

  it("20. enforces auth rate limiting (429) per client IP when trust proxy is enabled", async () => {
    const rateLimitedApp = createApp({
      db,
      config: createTestConfig({ trustProxy: 1 }),
      enableRateLimit: true,
      authRateLimitMax: 3
    });

    for (let i = 0; i < 3; i++) {
      const res = await request(rateLimitedApp)
        .post("/api/auth/login")
        .set("X-Forwarded-For", "203.0.113.10")
        .send({ email: "nobody@example.com", password: "wrong" });
      assert.equal(res.status, 401);
    }

    // 4th attempt from the same client IP must be rate-limited (429)
    const blocked = await request(rateLimitedApp)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.10")
      .send({ email: "nobody@example.com", password: "wrong" });
    assert.equal(blocked.status, 429);

    // A different client IP behind the proxy must not be blocked by the first IP's bucket
    const otherClient = await request(rateLimitedApp)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.11")
      .send({ email: "nobody@example.com", password: "wrong" });
    assert.equal(otherClient.status, 401);
  });

  it("21. enforces CSRF Origin checks when COOKIE_SAME_SITE=none while allowing valid origins, MCP calls, and local SameSite=Lax", async () => {
    // Seed MCP business for MCP token check
    await db.business.create({
      data: { id: DEMO_BUSINESS_ID, name: "GearLoop Demo Rentals" }
    });

    const crossSiteApp = createApp({
      db,
      config: createTestConfig({
        cookieSameSite: "none",
        cookieSecure: true,
        frontendOrigins: ["https://gearloop.vercel.app"]
      }),
      enableRateLimit: false
    });

    // Public registration works without Origin header
    const reg = await request(crossSiteApp).post("/api/auth/register").send({
      name: "Cross Site Owner",
      email: "cross@rentals.test",
      password: "Password!123",
      businessName: "Cross Site Rentals"
    });
    assert.equal(reg.status, 201);
    const cookie = extractCookieHeader(reg);

    // Valid frontend Origin -> allowed (201)
    const validOrigin = await request(crossSiteApp)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .set("Origin", "https://gearloop.vercel.app")
      .send({ name: "Valid Origin Camera", category: "Camera", dailyPrice: 1000 });
    assert.equal(validOrigin.status, 201);

    // Invalid Origin -> rejected (403)
    const invalidOrigin = await request(crossSiteApp)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .set("Origin", "https://attacker.example")
      .send({ name: "Evil Camera", category: "Camera", dailyPrice: 1000 });
    assert.equal(invalidOrigin.status, 403);

    // Missing Origin on cookie-authenticated mutation -> rejected (403)
    const missingOrigin = await request(crossSiteApp)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "No Origin Camera", category: "Camera", dailyPrice: 1000 });
    assert.equal(missingOrigin.status, 403);

    // GET request with cookie and no Origin -> still allowed (200)
    const getWithoutOrigin = await request(crossSiteApp)
      .get("/api/equipment")
      .set("Cookie", cookie);
    assert.equal(getWithoutOrigin.status, 200);

    // MCP server-to-server token request without Origin -> still allowed (201)
    const mcpPost = await request(crossSiteApp)
      .post("/api/equipment")
      .set("x-mcp-token", TEST_MCP_TOKEN)
      .set("x-mcp-business-id", DEMO_BUSINESS_ID)
      .send({ name: "MCP Camera", category: "Camera", dailyPrice: 900 });
    assert.equal(mcpPost.status, 201);

    // Normal local development (SameSite=Lax) without Origin -> allowed (201)
    const localReg = await request(app).post("/api/auth/register").send({
      name: "Local Owner",
      email: "local@rentals.test",
      password: "Password!123",
      businessName: "Local Rentals"
    });
    const localCookie = extractCookieHeader(localReg);
    const localPost = await request(app)
      .post("/api/equipment")
      .set("Cookie", localCookie)
      .send({ name: "Local Dev Camera", category: "Camera", dailyPrice: 750 });
    assert.equal(localPost.status, 201);
  });

  it("22. blocks handover when equipment status is MAINTENANCE or RETIRED", async () => {
    const reg = await registerOwner({
      name: "Status Check Owner",
      email: "status-check@rentals.test",
      password: "Password!123",
      businessName: "Status Check Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eqMaint = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Light A", category: "Lighting", dailyPrice: 400 });
    const eqRetired = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Light B", category: "Lighting", dailyPrice: 400 });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Sam" });

    const resMaint = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eqMaint.body.id,
        startDate: "2026-11-10",
        endDate: "2026-11-11"
      });
    const resRetired = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookie)
      .send({
        customerId: cust.body.id,
        equipmentId: eqRetired.body.id,
        startDate: "2026-11-10",
        endDate: "2026-11-11"
      });
    assert.equal(resMaint.status, 201);
    assert.equal(resRetired.status, 201);

    // Move equipment to MAINTENANCE and RETIRED before handover
    await request(app)
      .patch(`/api/equipment/${eqMaint.body.id}`)
      .set("Cookie", cookie)
      .send({ status: "MAINTENANCE" });
    await request(app)
      .patch(`/api/equipment/${eqRetired.body.id}`)
      .set("Cookie", cookie)
      .send({ status: "RETIRED" });

    const handoverMaint = await request(app)
      .post(`/api/reservations/${resMaint.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handoverMaint.status, 409);

    const handoverRetired = await request(app)
      .post(`/api/reservations/${resRetired.body.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handoverRetired.status, 409);

    const checkMaint = await request(app)
      .get(`/api/reservations/${resMaint.body.id}`)
      .set("Cookie", cookie);
    assert.equal(checkMaint.body.status, "PENDING");
    assert.equal(checkMaint.body.handover, null);
  });

  it("23. rolls back multi-item handover completely if any item fails availability or conditional update", async () => {
    const reg = await registerOwner({
      name: "Multi Item Owner",
      email: "multi@rentals.test",
      password: "Password!123",
      businessName: "Multi Item Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq1 = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Camera Body", category: "Camera", dailyPrice: 1500 });
    const eq2 = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Prime Lens", category: "Lens", dailyPrice: 700, status: "RENTED" });
    const cust = await request(app)
      .post("/api/customers")
      .set("Cookie", cookie)
      .send({ name: "Tariq" });

    // Create a multi-item reservation in the isolated store with one AVAILABLE and one RENTED item
    const multiRes = await db.reservation.create({
      data: {
        businessId: reg.body.business.id,
        customerId: cust.body.id,
        startDate: new Date("2026-11-20T00:00:00.000Z"),
        endDate: new Date("2026-11-21T00:00:00.000Z"),
        status: "CONFIRMED",
        totalAmount: 4400,
        items: {
          create: [{ equipmentId: eq1.body.id }, { equipmentId: eq2.body.id }]
        }
      }
    });

    const handoverAttempt = await request(app)
      .post(`/api/reservations/${multiRes.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "GOOD" });
    assert.equal(handoverAttempt.status, 409);

    // Item 1 must remain AVAILABLE (no partial handover committed)
    const eq1After = await request(app)
      .get(`/api/equipment/${eq1.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eq1After.body.status, "AVAILABLE");

    // Reservation must remain CONFIRMED with no handover record
    const resAfter = await request(app)
      .get(`/api/reservations/${multiRes.id}`)
      .set("Cookie", cookie);
    assert.equal(resAfter.body.status, "CONFIRMED");
    assert.equal(resAfter.body.handover, null);

    // Also verify conditional updateMany rollback if status flips mid-transaction
    await request(app)
      .patch(`/api/equipment/${eq2.body.id}`)
      .set("Cookie", cookie)
      .send({ status: "AVAILABLE" });

    const originalUpdateMany = db.equipment.updateMany.bind(db.equipment);
    let callCount = 0;
    db.equipment.updateMany = (async (args: Parameters<typeof originalUpdateMany>[0]) => {
      callCount += 1;
      if (callCount === 2) {
        return { count: 0 };
      }
      return originalUpdateMany(args);
    }) as typeof db.equipment.updateMany;

    const midRaceAttempt = await request(app)
      .post(`/api/reservations/${multiRes.id}/handover`)
      .set("Cookie", cookie)
      .send({ condition: "EXCELLENT" });
    db.equipment.updateMany = originalUpdateMany;

    assert.equal(midRaceAttempt.status, 409);

    // Both items must still be AVAILABLE after rollback
    const eq1RolledBack = await request(app)
      .get(`/api/equipment/${eq1.body.id}`)
      .set("Cookie", cookie);
    const eq2RolledBack = await request(app)
      .get(`/api/equipment/${eq2.body.id}`)
      .set("Cookie", cookie);
    assert.equal(eq1RolledBack.body.status, "AVAILABLE");
    assert.equal(eq2RolledBack.body.status, "AVAILABLE");

    const resRolledBack = await request(app)
      .get(`/api/reservations/${multiRes.id}`)
      .set("Cookie", cookie);
    assert.equal(resRolledBack.body.status, "CONFIRMED");
    assert.equal(resRolledBack.body.handover, null);
  });

  it("24. maps Prisma serialization conflicts (P2034) to HTTP 409", async () => {
    const reg = await registerOwner({
      name: "Conflict Owner",
      email: "conflict@rentals.test",
      password: "Password!123",
      businessName: "Conflict Rentals"
    });
    const cookie = extractCookieHeader(reg);

    const eq = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookie)
      .send({ name: "Tripod", category: "Support", dailyPrice: 200 });

    const originalTx = db.$transaction.bind(db);
    db.$transaction = (async () => {
      const err = new Error("Transaction failed due to a write conflict or a deadlock") as Error & {
        code: string;
      };
      err.code = "P2034";
      throw err;
    }) as typeof db.$transaction;

    const conflictRes = await request(app)
      .patch(`/api/equipment/${eq.body.id}`)
      .set("Cookie", cookie)
      .send({ name: "Tripod Pro" });
    db.$transaction = originalTx;

    assert.equal(conflictRes.status, 409);
    assert.match(conflictRes.body.error, /concurrent update/i);
  });

  it("25. creates multi-item reservations via equipmentIds, sums daily pricing, and rejects cross-business or overlapping items", async () => {
    const regA = await registerOwner({
      name: "Multi Booking Owner",
      email: "multibook@rentals.test",
      password: "Password!123",
      businessName: "Multi Booking Rentals"
    });
    const cookieA = extractCookieHeader(regA);

    const regB = await registerOwner({
      name: "Other Biz Owner",
      email: "otherbiz@rentals.test",
      password: "Password!123",
      businessName: "Other Biz Rentals"
    });
    const cookieB = extractCookieHeader(regB);

    const eq1 = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieA)
      .send({ name: "Camera A", category: "Camera", dailyPrice: 1000 });
    const eq2 = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieA)
      .send({ name: "Lens A", category: "Lens", dailyPrice: 500 });
    const eqOtherBiz = await request(app)
      .post("/api/equipment")
      .set("Cookie", cookieB)
      .send({ name: "Other Biz Camera", category: "Camera", dailyPrice: 1200 });
    const custA = await request(app)
      .post("/api/customers")
      .set("Cookie", cookieA)
      .send({ name: "Arjun" });

    // Cross-business equipment inside equipmentIds must fail (404)
    const crossMulti = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieA)
      .send({
        customerId: custA.body.id,
        equipmentIds: [eq1.body.id, eqOtherBiz.body.id],
        startDate: "2026-12-01",
        endDate: "2026-12-02"
      });
    assert.equal(crossMulti.status, 404);

    // Valid 2-day booking for both items: 2 * (1000 + 500) = 3000
    const created = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieA)
      .send({
        customerId: custA.body.id,
        equipmentIds: [eq1.body.id, eq2.body.id],
        startDate: "2026-12-01",
        endDate: "2026-12-02"
      });
    assert.equal(created.status, 201);
    assert.equal(created.body.items.length, 2);
    assert.equal(created.body.totalAmount, 3000);

    // Overlapping booking on just one of the items must fail (409)
    const overlap = await request(app)
      .post("/api/reservations")
      .set("Cookie", cookieA)
      .send({
        customerId: custA.body.id,
        equipmentIds: [eq2.body.id],
        startDate: "2026-12-02",
        endDate: "2026-12-04"
      });
    assert.equal(overlap.status, 409);
  });
});
