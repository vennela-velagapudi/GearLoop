import { Router, type RequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { DbClient } from "../db";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { parseRentalDate } from "../utils/dates";

export const EQUIPMENT_STATUSES = [
  "AVAILABLE",
  "RENTED",
  "MAINTENANCE",
  "RETIRED"
] as const;

export const EQUIPMENT_CONDITIONS = [
  "EXCELLENT",
  "GOOD",
  "FAIR",
  "DAMAGED"
] as const;

const uuidParamSchema = z.uuid();

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().trim().max(max).optional()
  );

const createEquipmentSchema = z.object({
  name: z.string().trim().min(2).max(120),
  category: z.string().trim().min(1).max(80).default("General"),
  serialNumber: optionalTrimmedString(80),
  dailyPrice: z.number().positive(),
  deposit: z.number().nonnegative().default(0),
  status: z.enum(EQUIPMENT_STATUSES).default("AVAILABLE"),
  condition: z.enum(EQUIPMENT_CONDITIONS).default("GOOD")
});

const updateEquipmentSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  category: z.string().trim().min(1).max(80).optional(),
  serialNumber: z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        return trimmed === "" ? null : trimmed;
      }
      return val;
    },
    z.string().max(80).nullable().optional()
  ),
  dailyPrice: z.number().positive().optional(),
  deposit: z.number().nonnegative().optional(),
  status: z.enum(EQUIPMENT_STATUSES).optional(),
  condition: z.enum(EQUIPMENT_CONDITIONS).optional()
});

export function createEquipmentRouter(db: DbClient, requireBusinessAuth: RequestHandler) {
  const router = Router();
  router.use(requireBusinessAuth);

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const rows = await db.equipment.findMany({
        where: { businessId: req.auth!.businessId },
        orderBy: { createdAt: "desc" }
      });
      return res.json(rows);
    })
  );

  router.get(
    "/availability",
    asyncHandler(async (req, res) => {
      const startParam = typeof req.query.startDate === "string" ? req.query.startDate : "";
      const endParam = typeof req.query.endDate === "string" ? req.query.endDate : "";
      const start = parseRentalDate(startParam);
      const end = parseRentalDate(endParam);

      if (!start || !end || end < start) {
        return res.status(400).json({ error: "Choose valid startDate and endDate values." });
      }

      const businessId = req.auth!.businessId;
      const allEquipment = await db.equipment.findMany({
        where: { businessId },
        orderBy: { createdAt: "desc" }
      });

      const overlappingReservations = await db.reservation.findMany({
        where: {
          businessId,
          status: { in: ["PENDING", "CONFIRMED", "ACTIVE"] },
          startDate: { lte: end },
          endDate: { gte: start }
        },
        include: { items: true }
      });

      const blockedEquipmentIds = new Set<string>();
      for (const reservation of overlappingReservations) {
        for (const item of reservation.items) {
          blockedEquipmentIds.add(item.equipmentId);
        }
      }

      const available = allEquipment.filter(
        (item) =>
          item.status !== "MAINTENANCE" &&
          item.status !== "RETIRED" &&
          !blockedEquipmentIds.has(item.id)
      );

      return res.json({
        startDate: start.toISOString(),
        endDate: end.toISOString(),
        available
      });
    })
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Equipment not found.");
      }

      const item = await db.equipment.findFirst({
        where: { id: req.params.id, businessId: req.auth!.businessId }
      });

      if (!item) {
        throw new HttpError(404, "Equipment not found.");
      }

      return res.json(item);
    })
  );

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const parsed = createEquipmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const item = await db.equipment.create({
        data: {
          ...parsed.data,
          businessId: req.auth!.businessId
        }
      });

      return res.status(201).json(item);
    })
  );

  router.patch(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Equipment not found.");
      }

      const parsed = updateEquipmentSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const businessId = req.auth!.businessId;

      const updated = await db.$transaction(
        async (tx) => {
          const existing = await tx.equipment.findFirst({
            where: { id: req.params.id, businessId }
          });

          if (!existing) {
            throw new HttpError(404, "Equipment not found.");
          }

          if (
            parsed.data.status === "AVAILABLE" ||
            parsed.data.status === "RETIRED"
          ) {
            const activeReservation = await tx.reservation.findFirst({
              where: {
                businessId,
                status: "ACTIVE",
                items: { some: { equipmentId: existing.id } }
              }
            });

            if (activeReservation) {
              throw new HttpError(
                409,
                "Cannot change equipment status to AVAILABLE or RETIRED while an active reservation holds it."
              );
            }
          }

          return tx.equipment.update({
            where: { id: existing.id },
            data: parsed.data
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      return res.json(updated);
    })
  );

  return router;
}
