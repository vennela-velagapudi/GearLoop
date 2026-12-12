import { Router, type RequestHandler } from "express";
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { AppConfig } from "../config";
import { INTERACTIVE_TX_OPTIONS, type DbClient } from "../db";
import { asyncHandler, HttpError } from "../middleware/errorHandler";
import {
  clearSessionCookie,
  setSessionCookie,
  signAuthToken
} from "../utils/jwt";

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? undefined : val),
    z.string().trim().max(max).optional()
  );

const registerSchema = z.object({
  name: z.string().trim().min(2, "Full name must be at least 2 characters.").max(100),
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters.")
    .max(128, "Password must be at most 128 characters."),
  businessName: z
    .string()
    .trim()
    .min(2, "Business name must be at least 2 characters.")
    .max(120),
  businessPhone: optionalTrimmedString(40),
  businessAddress: optionalTrimmedString(250)
});

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  password: z.string().min(1, "Password is required.").max(128)
});

export function toSafeUser(user: {
  id: string;
  businessId: string;
  name: string;
  email: string;
  role: string;
  createdAt: Date;
}) {
  return {
    id: user.id,
    businessId: user.businessId,
    name: user.name,
    email: user.email,
    role: user.role,
    createdAt: user.createdAt
  };
}

export function createAuthRouter(
  db: DbClient,
  config: AppConfig,
  requireUserAuth: RequestHandler,
  authRateLimiter: RequestHandler
) {
  const router = Router();

  router.post(
    "/register",
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const parsed = registerSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const { name, email, password, businessName, businessPhone, businessAddress } =
        parsed.data;

      const existing = await db.user.findUnique({ where: { email } });
      if (existing) {
        throw new HttpError(409, "An account with this email already exists.");
      }

      const passwordHash = await bcrypt.hash(password, 12);

      // Always create a dedicated business and assign OWNER role on public registration.
      const { business, user } = await db.$transaction(
        async (tx) => {
          const createdBusiness = await tx.business.create({
            data: {
              name: businessName,
              email,
              phone: businessPhone,
              address: businessAddress
            }
          });

          const createdUser = await tx.user.create({
            data: {
              businessId: createdBusiness.id,
              name,
              email,
              passwordHash,
              role: "OWNER"
            }
          });

          return { business: createdBusiness, user: createdUser };
        },
        INTERACTIVE_TX_OPTIONS
      );

      const token = signAuthToken(
        { userId: user.id, businessId: business.id, role: user.role },
        config
      );
      setSessionCookie(res, token, config);

      return res.status(201).json({
        user: toSafeUser(user),
        business
      });
    })
  );

  router.post(
    "/login",
    authRateLimiter,
    asyncHandler(async (req, res) => {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        return res.status(400).json({ error: z.flattenError(parsed.error) });
      }

      const { email, password } = parsed.data;
      const user = await db.user.findUnique({
        where: { email },
        include: { business: true }
      });

      if (!user) {
        throw new HttpError(401, "Invalid email or password.");
      }

      const validPassword = await bcrypt.compare(password, user.passwordHash);
      if (!validPassword) {
        throw new HttpError(401, "Invalid email or password.");
      }

      const token = signAuthToken(
        { userId: user.id, businessId: user.businessId, role: user.role },
        config
      );
      setSessionCookie(res, token, config);

      return res.json({
        user: toSafeUser(user),
        business: user.business
      });
    })
  );

  router.post(
    "/logout",
    asyncHandler(async (_req, res) => {
      clearSessionCookie(res, config);
      return res.json({ ok: true });
    })
  );

  router.get(
    "/me",
    requireUserAuth,
    asyncHandler(async (req, res) => {
      const userId = req.auth!.userId!;
      const user = await db.user.findUnique({
        where: { id: userId },
        include: { business: true }
      });

      if (!user) {
        throw new HttpError(401, "Session is no longer valid.");
      }

      return res.json({
        user: toSafeUser(user),
        business: user.business
      });
    })
  );

  return router;
}
