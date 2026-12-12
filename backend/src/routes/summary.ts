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
      const [equipment, reservations, customers, active, pending] = await Promise.all([
        db.equipment.count({ where: { businessId } }),
        db.reservation.count({ where: { businessId } }),
        db.customer.count({ where: { businessId } }),
        db.reservation.count({ where: { businessId, status: "ACTIVE" } }),
        db.reservation.count({ where: { businessId, status: "PENDING" } })
      ]);

      return res.json({ equipment, reservations, customers, active, pending });
    })
  );

  return router;
}
