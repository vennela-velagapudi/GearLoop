import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { DbClient } from "../db";
import { asyncHandler, HttpError } from "../middleware/errorHandler";

const uuidParamSchema = z.uuid();

const optionalEmail = z.preprocess(
  (val) => {
    if (val === undefined || val === null) return undefined;
    if (typeof val === "string") {
      const trimmed = val.trim().toLowerCase();
      return trimmed === "" ? undefined : trimmed;
    }
    return val;
  },
  z.email().optional()
);

const optionalPhone = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
  z.string().trim().max(40).optional()
);

const createCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: optionalEmail,
  phone: optionalPhone
});

const updateCustomerSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  email: z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === "string") {
        const trimmed = val.trim().toLowerCase();
        return trimmed === "" ? null : trimmed;
      }
      return val;
    },
    z.union([z.email(), z.null()]).optional()
  ),
  phone: z.preprocess(
    (val) => {
      if (val === undefined) return undefined;
      if (val === null) return null;
      if (typeof val === "string") {
        const trimmed = val.trim();
        return trimmed === "" ? null : trimmed;
      }
      return val;
    },
    z.string().max(40).nullable().optional()
  )
});

export function createCustomersRouter(db: DbClient, requireBusinessAuth: RequestHandler) {
  const router = Router();
  router.use(requireBusinessAuth);

  router.get(
    "/",
    asyncHandler(async (req, res) => {
      const rows = await db.customer.findMany({
        where: { businessId: req.auth!.businessId },
        orderBy: { createdAt: "desc" }
      });
      return res.json(rows);
    })
  );

  router.get(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Customer not found.");
      }

      const customer = await db.customer.findFirst({
        where: { id: req.params.id, businessId: req.auth!.businessId }
      });

      if (!customer) {
        throw new HttpError(404, "Customer not found.");
      }

      return res.json(customer);
    })
  );

  router.post(
    "/",
    asyncHandler(async (req, res) => {
      const parsed = createCustomerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const created = await db.customer.create({
        data: {
          ...parsed.data,
          businessId: req.auth!.businessId
        }
      });

      return res.status(201).json(created);
    })
  );

  router.patch(
    "/:id",
    asyncHandler(async (req, res) => {
      if (!uuidParamSchema.safeParse(req.params.id).success) {
        throw new HttpError(404, "Customer not found.");
      }

      const parsed = updateCustomerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const existing = await db.customer.findFirst({
        where: { id: req.params.id, businessId: req.auth!.businessId }
      });

      if (!existing) {
        throw new HttpError(404, "Customer not found.");
      }

      const updated = await db.customer.update({
        where: { id: existing.id },
        data: parsed.data
      });

      return res.json(updated);
    })
  );

  return router;
}
