import { Router, type RequestHandler } from "express";
import type { DbClient } from "../db";
import { asyncHandler } from "../middleware/errorHandler";

export function createSummaryRouter(db: DbClient, requireBusinessAuth: RequestHandler) {
  const router = Router();
  router.use(requireBusinessAuth);

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const businessId = req.auth!.businessId;
      const [equipmentRows, reservationRows, customers] = await Promise.all([
        db.equipment.findMany({
          where: { businessId },
          select: { status: true }
        }),
        db.reservation.findMany({
          where: { businessId },
          select: { status: true, totalAmount: true }
        }),
        db.customer.count({ where: { businessId } })
      ]);

      let availableEquipment = 0;
      let rentedEquipment = 0;
      let maintenanceEquipment = 0;
      let retiredEquipment = 0;
      for (const item of equipmentRows) {
        if (item.status === "AVAILABLE") availableEquipment += 1;
        else if (item.status === "RENTED") rentedEquipment += 1;
        else if (item.status === "MAINTENANCE") maintenanceEquipment += 1;
        else if (item.status === "RETIRED") retiredEquipment += 1;
      }

      let pending = 0;
      let confirmed = 0;
      let active = 0;
      let completed = 0;
      let cancelled = 0;
      let completedRevenue = 0;
      let bookedPipelineRevenue = 0;
      for (const r of reservationRows) {
        if (r.status === "PENDING") pending += 1;
        else if (r.status === "CONFIRMED") {
          confirmed += 1;
          bookedPipelineRevenue += r.totalAmount;
        } else if (r.status === "ACTIVE") {
          active += 1;
          bookedPipelineRevenue += r.totalAmount;
        } else if (r.status === "COMPLETED") {
          completed += 1;
          completedRevenue += r.totalAmount;
        } else if (r.status === "CANCELLED") {
          cancelled += 1;
        }
      }

      return res.json({
        equipment: equipmentRows.length,
        availableEquipment,
        rentedEquipment,
        maintenanceEquipment,
        retiredEquipment,
        reservations: reservationRows.length,
        customers,
        pending,
        confirmed,
        active,
        completed,
        cancelled,
        completedRevenue,
        bookedPipelineRevenue
      });
    })
  );

  return router;
}
