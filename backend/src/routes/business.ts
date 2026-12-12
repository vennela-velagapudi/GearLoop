import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { DbClient } from "../db";
import { asyncHandler, HttpError } from "../middleware/errorHandler";

const optionalNullableString = (max: number) =>
  z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        return trimmed === "" ? null : trimmed;
      }
      return val;
    },
    z.string().max(max).nullable().optional()
  );

const optionalNullableEmail = z.preprocess(
  (val) => {
    if (val === undefined) return undefined;
    if (val === null) return null;
    if (typeof val === "string") {
      const trimmed = val.trim().toLowerCase();
      return trimmed === "" ? null : trimmed;
    }
    return val;
  },
  z.union([z.email("Enter a valid business email address."), z.null()]).optional()
);

const updateBusinessSchema = z.object({
  name: z.string().trim().min(2, "Business name must be at least 2 characters.").max(120).optional(),
  email: optionalNullableEmail,
  phone: optionalNullableString(40),
  address: optionalNullableString(250)
});

export function createBusinessRouter(db: DbClient, requireUserAuth: RequestHandler) {
  const router = Router();

  router.get(
    "/",
    requireUserAuth,
    asyncHandler(async (req, res) => {
      const business = await db.business.findUnique({
        where: { id: req.auth!.businessId }
      });

      if (!business) {
        throw new HttpError(404, "Business account not found.");
      }

      return res.json(business);
    })
  );

  router.patch(
    "/",
    requireUserAuth,
    asyncHandler(async (req, res) => {
      const parsed = updateBusinessSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const business = await db.business.findUnique({
        where: { id: req.auth!.businessId }
      });

      if (!business) {
        throw new HttpError(404, "Business account not found.");
      }

      const updated = await db.business.update({
        where: { id: req.auth!.businessId },
        data: parsed.data
      });

      return res.json(updated);
    })
  );

  return router;
}
