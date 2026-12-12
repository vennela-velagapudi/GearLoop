import { Router, type RequestHandler } from "express";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import type { DbClient } from "../db";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import { calculateRentalDays, parseRentalDate } from "../utils/dates";
import { EQUIPMENT_CONDITIONS } from "./equipment";

const uuidParamSchema = z.uuid();

const createReservationSchema = z.object({
  customerId: z.uuid(),
  equipmentId: z.uuid(),
  startDate: z.string().min(1),
  endDate: z.string().min(1)
});

const updateStatusSchema = z.object({
  status: z.enum(["CONFIRMED", "CANCELLED"])
});

const conditionNotesSchema = z.object({
  condition: z.enum(EQUIPMENT_CONDITIONS).default("GOOD"),
  notes: z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().trim().max(1000).optional()
  )
});

const ACTIVE_BOOKING_STATUSES = ["PENDING", "CONFIRMED", "ACTIVE"];
const HANDOVER_ELIGIBLE_STATUSES = ["PENDING", "CONFIRMED"];

const reservationInclude = {
  customer: true,
  items: { include: { equipment: true } },
  handover: true,
  returned: true
} as const;

export function createReservationsRouter(db: DbClient, requireBusinessAuth: RequestHandler) {
  const router = Router();
  router.use(requireBusinessAuth);

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const rows = await db.reservation.findMany({
        where: { businessId: req.auth!.businessId },
        include: reservationInclude,
        orderBy: { createdAt: "desc" }
      });
      return res.json(rows);
    })
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Reservation not found.");
      }

      const reservation = await db.reservation.findFirst({
        where: { id: req.params.id, businessId: req.auth!.businessId },
        include: reservationInclude
      });

      if (!reservation) {
        throw new HttpError(404, "Reservation not found.");
      }

      return res.json(reservation);
    })
  );

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const parsed = createReservationSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const start = parseRentalDate(parsed.data.startDate);
      const end = parseRentalDate(parsed.data.endDate);
      if (!start || !end || end < start) {
        return res.status(400).json({ error: "Choose valid rental dates." });
      }

      const businessId = req.auth!.businessId;

      const created = await db.$transaction(
        async (tx) => {
          const [equipment, customer] = await Promise.all([
            tx.equipment.findFirst({
              where: { id: parsed.data.equipmentId, businessId }
            }),
            tx.customer.findFirst({
              where: { id: parsed.data.customerId, businessId }
            })
          ]);

          if (!equipment || !customer) {
            throw new HttpError(404, "Equipment or customer not found.");
          }

          if (equipment.status === "MAINTENANCE" || equipment.status === "RETIRED") {
            throw new HttpError(
              409,
              "This equipment is currently unavailable for reservation."
            );
          }

          const conflict = await tx.reservation.findFirst({
            where: {
              businessId,
              status: { in: ACTIVE_BOOKING_STATUSES },
              startDate: { lte: end },
              endDate: { gte: start },
              items: { some: { equipmentId: equipment.id } }
            }
          });

          if (conflict) {
            throw new HttpError(
              409,
              "This equipment is already reserved for those dates."
            );
          }

          const days = calculateRentalDays(start, end);

          return tx.reservation.create({
            data: {
              businessId,
              customerId: customer.id,
              startDate: start,
              endDate: end,
              status: "PENDING",
              totalAmount: days * equipment.dailyPrice,
              items: { create: { equipmentId: equipment.id } }
            },
            include: reservationInclude
          });
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      return res.status(201).json(created);
    })
  );

  router.patch(
    "/:id/status",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Reservation not found.");
      }

      const parsed = updateStatusSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const businessId = req.auth!.businessId;
      const reservation = await db.reservation.findFirst({
        where: { id: req.params.id, businessId }
      });

      if (!reservation) {
        throw new HttpError(404, "Reservation not found.");
      }

      const nextStatus = parsed.data.status;
      if (nextStatus === "CONFIRMED" && reservation.status !== "PENDING") {
        throw new HttpError(409, "Only pending reservations can be confirmed.");
      }
      if (
        nextStatus === "CANCELLED" &&
        !HANDOVER_ELIGIBLE_STATUSES.includes(reservation.status)
      ) {
        throw new HttpError(
          409,
          "Only pending or confirmed reservations can be cancelled."
        );
      }

      const updated = await db.reservation.update({
        where: { id: reservation.id },
        data: { status: nextStatus },
        include: reservationInclude
      });

      return res.json(updated);
    })
  );

  router.post(
    "/:id/handover",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Reservation not found.");
      }

      const parsed = conditionNotesSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const businessId = req.auth!.businessId;

      const handover = await db.$transaction(
        async (tx) => {
          const reservation = await tx.reservation.findFirst({
            where: { id: req.params.id, businessId },
            include: { handover: true, items: { include: { equipment: true } } }
          });

          if (!reservation) {
            throw new HttpError(404, "Reservation not found.");
          }

          if (reservation.handover) {
            throw new HttpError(409, "Handover has already been recorded for this reservation.");
          }

          if (!HANDOVER_ELIGIBLE_STATUSES.includes(reservation.status)) {
            throw new HttpError(
              409,
              "Handover is only allowed for pending or confirmed reservations."
            );
          }

          if (reservation.items.length === 0) {
            throw new HttpError(409, "Reservation has no equipment items to hand over.");
          }

          // Validate ownership and AVAILABLE status for every item before mutating anything.
          const sortedItems = [...reservation.items].sort((a, b) =>
            a.equipmentId.localeCompare(b.equipmentId)
          );

          for (const item of sortedItems) {
            if (!item.equipment || item.equipment.businessId !== businessId) {
              throw new HttpError(404, "Equipment not found.");
            }
            if (item.equipment.status !== "AVAILABLE") {
              throw new HttpError(
                409,
                `Cannot hand over "${item.equipment.name}" while its status is ${item.equipment.status}. Equipment must be AVAILABLE.`
              );
            }
          }

          // Conditionally transition every item from AVAILABLE -> RENTED atomically.
          for (const item of sortedItems) {
            const updated = await tx.equipment.updateMany({
              where: {
                id: item.equipmentId,
                businessId,
                status: "AVAILABLE"
              },
              data: {
                status: "RENTED",
                condition: parsed.data.condition
              }
            });

            if (updated.count !== 1) {
              throw new HttpError(
                409,
                `Cannot hand over "${item.equipment.name}" because it is no longer AVAILABLE.`
              );
            }
          }

          const createdHandover = await tx.handover.create({
            data: {
              reservationId: reservation.id,
              condition: parsed.data.condition,
              notes: parsed.data.notes
            }
          });

          await tx.reservation.update({
            where: { id: reservation.id },
            data: { status: "ACTIVE" }
          });

          return createdHandover;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      return res.json(handover);
    })
  );

  router.post(
    "/:id/return",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Reservation not found.");
      }

      const parsed = conditionNotesSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const businessId = req.auth!.businessId;

      const record = await db.$transaction(
        async (tx) => {
          const reservation = await tx.reservation.findFirst({
            where: { id: req.params.id, businessId },
            include: { handover: true, returned: true, items: true }
          });

          if (!reservation) {
            throw new HttpError(404, "Reservation not found.");
          }

          if (reservation.returned) {
            throw new HttpError(409, "Return has already been recorded for this reservation.");
          }

          if (!reservation.handover || reservation.status !== "ACTIVE") {
            throw new HttpError(
              409,
              "Return can only be recorded after a handover on an active reservation."
            );
          }

          const createdReturn = await tx.returnRecord.create({
            data: {
              reservationId: reservation.id,
              condition: parsed.data.condition,
              notes: parsed.data.notes
            }
          });

          await tx.reservation.update({
            where: { id: reservation.id },
            data: { status: "COMPLETED" }
          });

          const nextEquipmentStatus =
            parsed.data.condition === "DAMAGED" ? "MAINTENANCE" : "AVAILABLE";

          const sortedItems = [...reservation.items].sort((a, b) =>
            a.equipmentId.localeCompare(b.equipmentId)
          );

          for (const item of sortedItems) {
            const updated = await tx.equipment.updateMany({
              where: {
                id: item.equipmentId,
                businessId
              },
              data: {
                status: nextEquipmentStatus,
                condition: parsed.data.condition
              }
            });

            if (updated.count !== 1) {
              throw new HttpError(404, "Associated equipment not found.");
            }
          }

          return createdReturn;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable }
      );

      return res.json(record);
    })
  );

  return router;
}
