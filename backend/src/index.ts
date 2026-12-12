import "dotenv/config";
import express from "express";
import cors from "cors";
import { PrismaClient } from "@prisma/client";
import { z } from "zod";

const app = express();
const db = new PrismaClient();
const businessId = "00000000-0000-4000-8000-000000000001";
app.use(cors({ origin: process.env.FRONTEND_ORIGIN || "http://localhost:5173" }));
app.use(express.json());

app.get("/health", (_req, res) => res.json({ ok: true, service: "GearLoop API" }));
app.get("/api/equipment", async (_req, res) => {
  const rows = await db.equipment.findMany({ where: { businessId }, orderBy: { createdAt: "desc" } });
  res.json(rows);
});
app.post("/api/equipment", async (req, res) => {
  const schema = z.object({
    name: z.string().min(2), category: z.string().default("General"),
    serialNumber: z.string().optional(), dailyPrice: z.number().positive(),
    deposit: z.number().nonnegative().default(0)
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const item = await db.equipment.create({ data: { ...parsed.data, businessId } });
  res.status(201).json(item);
});
app.get("/api/customers", async (_req, res) => {
  res.json(await db.customer.findMany({ where: { businessId }, orderBy: { createdAt: "desc" } }));
});
app.post("/api/customers", async (req, res) => {
  const schema = z.object({ name: z.string().min(2), email: z.string().email().optional(), phone: z.string().optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  res.status(201).json(await db.customer.create({ data: { ...parsed.data, businessId } }));
});
app.get("/api/reservations", async (_req, res) => {
  res.json(await db.reservation.findMany({ where: { businessId }, include: { customer: true, items: { include: { equipment: true } } }, orderBy: { createdAt: "desc" } }));
});
app.post("/api/reservations", async (req, res) => {
  const schema = z.object({
    customerId: z.string().uuid(), equipmentId: z.string().uuid(),
    startDate: z.string(), endDate: z.string()
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const start = new Date(parsed.data.startDate);
  const end = new Date(parsed.data.endDate);
  if (Number.isNaN(+start) || Number.isNaN(+end) || end < start) return res.status(400).json({ error: "Choose valid rental dates." });
  const equipment = await db.equipment.findFirst({ where: { id: parsed.data.equipmentId, businessId } });
  const customer = await db.customer.findFirst({ where: { id: parsed.data.customerId, businessId } });
  if (!equipment || !customer) return res.status(404).json({ error: "Equipment or customer not found." });
  const conflict = await db.reservation.findFirst({
    where: { status: { in: ["PENDING", "CONFIRMED", "ACTIVE"] }, startDate: { lte: end }, endDate: { gte: start },
      items: { some: { equipmentId: equipment.id } } }
  });
  if (conflict) return res.status(409).json({ error: "This equipment is already reserved for those dates." });
  const days = Math.floor((end.getTime() - start.getTime()) / 86400000) + 1;
  const created = await db.reservation.create({ data: {
    businessId, customerId: customer.id, startDate: start, endDate: end,
    totalAmount: days * equipment.dailyPrice,
    items: { create: { equipmentId: equipment.id } }
  }, include: { customer: true, items: { include: { equipment: true } } } });
  res.status(201).json(created);
});
app.post("/api/reservations/:id/handover", async (req, res) => {
  const reservation = await db.reservation.findFirst({ where: { id: req.params.id, businessId } });
  if (!reservation) return res.status(404).json({ error: "Reservation not found." });
  const handover = await db.handover.upsert({
    where: { reservationId: reservation.id }, update: { condition: String(req.body.condition || "GOOD"), notes: req.body.notes },
    create: { reservationId: reservation.id, condition: String(req.body.condition || "GOOD"), notes: req.body.notes }
  });
  await db.reservation.update({ where: { id: reservation.id }, data: { status: "ACTIVE" } });
  res.json(handover);
});
app.post("/api/reservations/:id/return", async (req, res) => {
  const reservation = await db.reservation.findFirst({ where: { id: req.params.id, businessId } });
  if (!reservation) return res.status(404).json({ error: "Reservation not found." });
  const record = await db.returnRecord.upsert({
    where: { reservationId: reservation.id }, update: { condition: String(req.body.condition || "GOOD"), notes: req.body.notes },
    create: { reservationId: reservation.id, condition: String(req.body.condition || "GOOD"), notes: req.body.notes }
  });
  await db.reservation.update({ where: { id: reservation.id }, data: { status: "COMPLETED" } });
  res.json(record);
});
app.get("/api/summary", async (_req, res) => {
  const [equipment, reservations, customers, active, pending] = await Promise.all([
    db.equipment.count({ where: { businessId } }),
    db.reservation.count({ where: { businessId } }),
    db.customer.count({ where: { businessId } }),
    db.reservation.count({ where: { businessId, status: "ACTIVE" } }),
    db.reservation.count({ where: { businessId, status: "PENDING" } })
  ]);
  res.json({ equipment, reservations, customers, active, pending });
});
const port = Number(process.env.PORT || 8000);
app.listen(port, () => console.log(`GearLoop API running at http://localhost:${port}`));
