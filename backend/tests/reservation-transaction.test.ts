import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { Prisma } from "@prisma/client";
import request from "supertest";
import { createApp } from "../src/app";
import { loadConfig } from "../src/config";
import { INTERACTIVE_TX_OPTIONS, SERIALIZABLE_TX_OPTIONS, type DbClient } from "../src/db";
import { createIsolatedTestDb } from "./testDb";

const TEST_CONFIG = loadConfig({
  NODE_ENV: "test",
  JWT_SECRET: "tx-regression-test-jwt-secret-123456",
  FRONTEND_ORIGIN: "http://localhost:5173"
});

describe("GearLoop — Reservation Interactive Transaction & Timeout Regressions", () => {
  it("passes explicit Serializable isolation and Supabase-safe timeouts/maxWait on interactive transactions and creates multi-item reservations cleanly", async () => {
    const db = createIsolatedTestDb();
    const recordedTxOptions: Array<Record<string, unknown> | undefined> = [];
    const originalTx = db.$transaction.bind(db);
    (db as unknown as Record<string, unknown>).$transaction = async (
      fn: (tx: DbClient) => Promise<unknown>,
      options?: Record<string, unknown>
    ) => {
      recordedTxOptions.push(options);
      return originalTx(fn as never);
    };

    const app = createApp({ db, config: TEST_CONFIG, enableRateLimit: false });
    const agent = request.agent(app);

    // Register uses INTERACTIVE_TX_OPTIONS
    const reg = await agent.post("/api/auth/register").send({
      name: "Vennela Owner",
      businessName: "Studio GearLoop",
      email: "owner@studiogearloop.test",
      password: "StrongPassword!2026"
    });
    assert.equal(reg.status, 201);
    assert.deepEqual(recordedTxOptions.at(-1), INTERACTIVE_TX_OPTIONS);

    const cam = await agent.post("/api/equipment").send({
      name: "Sony A7 IV Camera",
      category: "Photography",
      dailyPrice: 1500,
      deposit: 5000
    });
    const lens = await agent.post("/api/equipment").send({
      name: "Canon RF 70-200mm Lens",
      category: "Photography",
      dailyPrice: 900,
      deposit: 3000
    });
    const cust = await agent.post("/api/customers").send({
      name: "Riya Sharma",
      email: "riya@frames.in"
    });

    // Multi-equipment reservation creation -> Serializable + explicit maxWait & timeout
    const created = await agent.post("/api/reservations").send({
      customerId: cust.body.id,
      equipmentIds: [cam.body.id, lens.body.id],
      startDate: "2026-10-10",
      endDate: "2026-10-12"
    });
    assert.equal(created.status, 201);
    assert.equal(created.body.items.length, 2);
    // 3 inclusive days * (1500 + 900) = 7200
    assert.equal(created.body.totalAmount, 7200);
    const totalDeposits = created.body.items.reduce(
      (sum: number, item: { equipment: { deposit: number } }) => sum + item.equipment.deposit,
      0
    );
    assert.equal(totalDeposits, 8000);
    assert.deepEqual(recordedTxOptions.at(-1), {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 10_000,
      timeout: 20_000
    });
    assert.deepEqual(recordedTxOptions.at(-1), SERIALIZABLE_TX_OPTIONS);

    // Overlapping multi-item reservation (only second item overlaps) rejected with 409 and specific name
    const light = await agent.post("/api/equipment").send({
      name: "Godox SL60W Light",
      category: "Lighting",
      dailyPrice: 350,
      deposit: 1000
    });
    const overlap = await agent.post("/api/reservations").send({
      customerId: cust.body.id,
      equipmentIds: [light.body.id, lens.body.id],
      startDate: "2026-10-11",
      endDate: "2026-10-13"
    });
    assert.equal(overlap.status, 409);
    assert.match(overlap.body.error, /Canon RF 70-200mm Lens/);

    // Verify only the first valid reservation exists (no partial booking created)
    const listRes = await agent.get("/api/reservations");
    assert.equal(listRes.status, 200);
    assert.equal(listRes.body.length, 1);

    // Equipment PATCH, Handover, and Return all use SERIALIZABLE_TX_OPTIONS too
    const eqPatch = await agent.patch(`/api/equipment/${light.body.id}`).send({ dailyPrice: 400 });
    assert.equal(eqPatch.status, 200);
    assert.deepEqual(recordedTxOptions.at(-1), SERIALIZABLE_TX_OPTIONS);

    const handover = await agent
      .post(`/api/reservations/${created.body.id}/handover`)
      .send({ condition: "GOOD" });
    assert.equal(handover.status, 200);
    assert.deepEqual(recordedTxOptions.at(-1), SERIALIZABLE_TX_OPTIONS);

    const returned = await agent
      .post(`/api/reservations/${created.body.id}/return`)
      .send({ condition: "GOOD" });
    assert.equal(returned.status, 200);
    assert.deepEqual(recordedTxOptions.at(-1), SERIALIZABLE_TX_OPTIONS);
  });

  it("maps Prisma P2028 interactive transaction timeout to HTTP 503 and rolls back without leaving partial records", async () => {
    const db = createIsolatedTestDb();
    const app = createApp({ db, config: TEST_CONFIG, enableRateLimit: false });
    const agent = request.agent(app);

    await agent.post("/api/auth/register").send({
      name: "Timeout Test Owner",
      businessName: "Atomic Rentals",
      email: "atomic@rentals.test",
      password: "StrongPassword!2026"
    });

    const cam = await agent.post("/api/equipment").send({
      name: "Sony FX3",
      category: "Cinema",
      dailyPrice: 2000,
      deposit: 7000
    });
    const cust = await agent.post("/api/customers").send({
      name: "Vikram Rao",
      email: "vikram@rao.in"
    });

    // Simulate a P2028 error occurring inside the reservation transaction after an insert attempt
    const originalCreate = db.reservation.create.bind(db.reservation);
    let failOnce = true;
    (db.reservation as unknown as Record<string, unknown>).create = async (args: unknown) => {
      const created = await originalCreate(args as never);
      if (failOnce) {
        failOnce = false;
        throw Object.assign(new Error("Transaction API error: Transaction not found."), {
          code: "P2028"
        });
      }
      return created;
    };

    const timedOut = await agent.post("/api/reservations").send({
      customerId: cust.body.id,
      equipmentIds: [cam.body.id],
      startDate: "2026-11-10",
      endDate: "2026-11-12"
    });
    assert.equal(timedOut.status, 503);
    assert.match(timedOut.body.error, /timed out/i);

    // Full rollback: zero reservations and equipment remains completely available for those exact dates
    const listAfterTimeout = await agent.get("/api/reservations");
    assert.equal(listAfterTimeout.status, 200);
    assert.equal(listAfterTimeout.body.length, 0);

    const availAfterTimeout = await agent
      .get("/api/equipment/availability")
      .query({ startDate: "2026-11-10", endDate: "2026-11-12" });
    assert.equal(availAfterTimeout.status, 200);
    assert.equal(availAfterTimeout.body.available.length, 1);
    assert.equal(availAfterTimeout.body.available[0].id, cam.body.id);

    // Retrying now succeeds cleanly
    const retried = await agent.post("/api/reservations").send({
      customerId: cust.body.id,
      equipmentIds: [cam.body.id],
      startDate: "2026-11-10",
      endDate: "2026-11-12"
    });
    assert.equal(retried.status, 201);
    assert.equal(retried.body.totalAmount, 6000);
  });
});
