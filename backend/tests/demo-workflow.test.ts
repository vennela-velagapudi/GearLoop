import { describe, it } from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { createIsolatedTestDb } from "./testDb";

const TEST_CONFIG = loadConfig({
  NODE_ENV: "test",
  JWT_SECRET: "demo-workflow-test-jwt-secret-123456",
  FRONTEND_ORIGIN: "http://localhost:5173"
});

describe("GearLoop Phase 6 — End-to-End Photography Rental Demo Workflows", () => {
  it("runs the full 5-minute photography rental lifecycle: register, inventory, availability, multi-item booking, confirm, handover, damaged return, maintenance recovery, summary & logout", async () => {
    const db = createIsolatedTestDb();
    const app = createApp({ db, config: TEST_CONFIG, enableRateLimit: false });
    const agent = request.agent(app);

    // 1. Register a fresh photography rental business and restore session
    const reg = await agent.post("/api/auth/register").send({
      name: "Ananya Rao",
      businessName: "LensCraft Studio Rentals",
      email: "ananya@lenscraft.studio",
      password: "StrongPassword!2026",
      businessPhone: "+91 98450 55501",
      businessAddress: "Indiranagar, Bengaluru"
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.body.business.name, "LensCraft Studio Rentals");

    const me = await agent.get("/api/auth/me");
    assert.equal(me.status, 200);
    assert.equal(me.body.user.email, "ananya@lenscraft.studio");
    assert.equal(me.body.user.role, "OWNER");

    // Empty business summary returns clean zero values across all metrics
    const emptySummary = await agent.get("/api/summary");
    assert.equal(emptySummary.status, 200);
    assert.deepEqual(emptySummary.body, {
      equipment: 0,
      availableEquipment: 0,
      rentedEquipment: 0,
      maintenanceEquipment: 0,
      retiredEquipment: 0,
      reservations: 0,
      customers: 0,
      pending: 0,
      confirmed: 0,
      active: 0,
      completed: 0,
      cancelled: 0,
      completedRevenue: 0,
      bookedPipelineRevenue: 0
    });

    // 2. Add realistic photography equipment inventory
    const camRes = await agent.post("/api/equipment").send({
      name: "Sony A7 IV Camera",
      category: "Photography",
      serialNumber: "CAM-102",
      dailyPrice: 1500,
      deposit: 5000
    });
    const lensRes = await agent.post("/api/equipment").send({
      name: "Canon RF 70-200mm Lens",
      category: "Photography",
      serialNumber: "LEN-204",
      dailyPrice: 900,
      deposit: 3000
    });
    const lightRes = await agent.post("/api/equipment").send({
      name: "Godox SL60W Light",
      category: "Lighting",
      serialNumber: "LGT-018",
      dailyPrice: 350,
      deposit: 1000
    });
    const gimbalRes = await agent.post("/api/equipment").send({
      name: "DJI RS 4 Pro Gimbal",
      category: "Stabilizers",
      serialNumber: "GMB-310",
      dailyPrice: 700,
      deposit: 2500
    });
    assert.equal(camRes.status, 201);
    assert.equal(lensRes.status, 201);
    assert.equal(lightRes.status, 201);
    assert.equal(gimbalRes.status, 201);

    // 3. Create customer
    const custRes = await agent.post("/api/customers").send({
      name: "Aarav Mehta",
      email: "aarav@mehtafilms.in",
      phone: "+91 98201 77889"
    });
    assert.equal(custRes.status, 201);

    // 4. Check availability for 3 inclusive days -> all 4 available
    const availBefore = await agent
      .get("/api/equipment/availability")
      .query({ startDate: "2026-09-10", endDate: "2026-09-12" });
    assert.equal(availBefore.status, 200);
    assert.equal(availBefore.body.available.length, 4);

    // 5. Create multi-item reservation (Camera + Lens + Light = 2750/day * 3 days = 8250)
    const booking = await agent.post("/api/reservations").send({
      customerId: custRes.body.id,
      equipmentIds: [camRes.body.id, lensRes.body.id, lightRes.body.id],
      startDate: "2026-09-10",
      endDate: "2026-09-12"
    });
    assert.equal(booking.status, 201);
    assert.equal(booking.body.status, "PENDING");
    assert.equal(booking.body.items.length, 3);
    assert.equal(booking.body.totalAmount, 8250);

    // Overlapping date availability should now show only the unbooked Gimbal
    const availOverlap = await agent
      .get("/api/equipment/availability")
      .query({ startDate: "2026-09-11", endDate: "2026-09-13" });
    assert.equal(availOverlap.status, 200);
    assert.equal(availOverlap.body.available.length, 1);
    assert.equal(availOverlap.body.available[0].id, gimbalRes.body.id);

    // Direct overlapping multi-item reservation attempt is rejected with 409
    const overlapReject = await agent.post("/api/reservations").send({
      customerId: custRes.body.id,
      equipmentIds: [camRes.body.id, gimbalRes.body.id],
      startDate: "2026-09-11",
      endDate: "2026-09-13"
    });
    assert.equal(overlapReject.status, 409);

    // PENDING reservation does NOT count toward completedRevenue or bookedPipelineRevenue
    const summaryPending = await agent.get("/api/summary");
    assert.equal(summaryPending.status, 200);
    assert.equal(summaryPending.body.pending, 1);
    assert.equal(summaryPending.body.bookedPipelineRevenue, 0);
    assert.equal(summaryPending.body.completedRevenue, 0);

    // 6. Confirm reservation -> bookedPipelineRevenue becomes 8250
    const confirmed = await agent
      .patch(`/api/reservations/${booking.body.id}/status`)
      .send({ status: "CONFIRMED" });
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.body.status, "CONFIRMED");

    const summaryConfirmed = await agent.get("/api/summary");
    assert.equal(summaryConfirmed.status, 200);
    assert.equal(summaryConfirmed.body.confirmed, 1);
    assert.equal(summaryConfirmed.body.pending, 0);
    assert.equal(summaryConfirmed.body.bookedPipelineRevenue, 8250);
    assert.equal(summaryConfirmed.body.completedRevenue, 0);

    // 7. Record handover -> reservation ACTIVE, all 3 items RENTED
    const handover = await agent
      .post(`/api/reservations/${booking.body.id}/handover`)
      .send({
        condition: "EXCELLENT",
        notes: "Includes 2 Sony batteries, lens hood, and softbox."
      });
    assert.equal(handover.status, 200);

    const summaryActive = await agent.get("/api/summary");
    assert.equal(summaryActive.body.active, 1);
    assert.equal(summaryActive.body.rentedEquipment, 3);
    assert.equal(summaryActive.body.availableEquipment, 1);
    assert.equal(summaryActive.body.bookedPipelineRevenue, 8250);

    // 8. Record return with DAMAGED condition -> COMPLETED, all 3 items move to MAINTENANCE
    const returned = await agent
      .post(`/api/reservations/${booking.body.id}/return`)
      .send({
        condition: "DAMAGED",
        notes: "Light stand bracket cracked during outdoor shoot; inspect camera and lens mount."
      });
    assert.equal(returned.status, 200);

    const summaryCompleted = await agent.get("/api/summary");
    assert.equal(summaryCompleted.status, 200);
    assert.equal(summaryCompleted.body.active, 0);
    assert.equal(summaryCompleted.body.completed, 1);
    assert.equal(summaryCompleted.body.maintenanceEquipment, 3);
    assert.equal(summaryCompleted.body.availableEquipment, 1);
    assert.equal(summaryCompleted.body.completedRevenue, 8250);
    assert.equal(summaryCompleted.body.bookedPipelineRevenue, 0);

    // 9. Maintenance item cannot be booked until repaired and returned to AVAILABLE
    const blockedBooking = await agent.post("/api/reservations").send({
      customerId: custRes.body.id,
      equipmentIds: [camRes.body.id],
      startDate: "2026-09-20",
      endDate: "2026-09-21"
    });
    assert.equal(blockedBooking.status, 409);

    const repaired = await agent.patch(`/api/equipment/${camRes.body.id}`).send({
      status: "AVAILABLE",
      condition: "GOOD"
    });
    assert.equal(repaired.status, 200);
    assert.equal(repaired.body.status, "AVAILABLE");

    const rebooked = await agent.post("/api/reservations").send({
      customerId: custRes.body.id,
      equipmentIds: [camRes.body.id],
      startDate: "2026-09-20",
      endDate: "2026-09-21"
    });
    assert.equal(rebooked.status, 201);
    assert.equal(rebooked.body.totalAmount, 3000);

    // 10. Logout clears session and blocks protected routes
    const logout = await agent.post("/api/auth/logout");
    assert.equal(logout.status, 200);

    const afterLogout = await agent.get("/api/auth/me");
    assert.equal(afterLogout.status, 401);
  });

  it("excludes cancelled reservations from revenue metrics and immediately frees equipment dates", async () => {
    const db = createIsolatedTestDb();
    const app = createApp({ db, config: TEST_CONFIG, enableRateLimit: false });
    const agent = request.agent(app);

    await agent.post("/api/auth/register").send({
      name: "Dev Owner",
      businessName: "Aperture Gear",
      email: "dev@aperture.test",
      password: "StrongPassword!2026"
    });

    const eq = await agent.post("/api/equipment").send({
      name: "Sony FX3 Cinema Camera",
      category: "Cinema",
      dailyPrice: 2000,
      deposit: 8000
    });
    const cust = await agent.post("/api/customers").send({
      name: "Kabir Sen",
      email: "kabir@senmedia.in"
    });

    const resv = await agent.post("/api/reservations").send({
      customerId: cust.body.id,
      equipmentIds: [eq.body.id],
      startDate: "2026-11-01",
      endDate: "2026-11-03"
    });
    assert.equal(resv.status, 201);

    const cancelled = await agent
      .patch(`/api/reservations/${resv.body.id}/status`)
      .send({ status: "CANCELLED" });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.status, "CANCELLED");

    const summary = await agent.get("/api/summary");
    assert.equal(summary.status, 200);
    assert.equal(summary.body.cancelled, 1);
    assert.equal(summary.body.completedRevenue, 0);
    assert.equal(summary.body.bookedPipelineRevenue, 0);

    const avail = await agent
      .get("/api/equipment/availability")
      .query({ startDate: "2026-11-01", endDate: "2026-11-03" });
    assert.equal(avail.status, 200);
    assert.equal(avail.body.available.length, 1);
    assert.equal(avail.body.available[0].id, eq.body.id);
  });
});
