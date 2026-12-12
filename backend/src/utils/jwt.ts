import jwt, { type SignOptions } from "jsonwebtoken";
import type { Response } from "express";
import { z } from "zod";
import type { AppConfig } from "../config";

const jwtPayloadSchema = z.object({
  sub: z.uuid(),
  businessId: z.uuid(),
  role: z.string()
});

export interface AuthTokenPayload {
  userId: string;
  businessId: string;
  role: string;
}

export function signAuthToken(
  payload: AuthTokenPayload,
  config: Pick<AppConfig, "jwtSecret" | "jwtExpiresIn">
): string {
  const options: SignOptions = {
    algorithm: "HS256",
    expiresIn: config.jwtExpiresIn as SignOptions["expiresIn"]
  };

  return jwt.sign(
    {
      sub: payload.userId,
      businessId: payload.businessId,
      role: payload.role
    },
    config.jwtSecret,
    options
  );
}

export function verifyAuthToken(
  token: string,
  config: Pick<AppConfig, "jwtSecret">
): AuthTokenPayload | null {
  try {
    const decoded = jwt.verify(token, config.jwtSecret, {
      algorithms: ["HS256"]
    });
    const parsed = jwtPayloadSchema.safeParse(decoded);
    if (!parsed.success) return null;

    return {
      userId: parsed.data.sub,
      businessId: parsed.data.businessId,
      role: parsed.data.role
    };
  } catch {
    return null;
  }
}

export function parseDurationToMs(duration: string): number {
  const trimmed = duration.trim();
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed) * 1000;
  }
  const match = /^(\d+)([smhd])$/i.exec(trimmed);
  if (!match) {
    return 7 * 24 * 60 * 60 * 1000;
  }
  const amount = Number(match[1]);
  const unit = match[2].toLowerCase();
  const multipliers: Record<string, number> = {
    s: 1000,
    m: 60 * 1000,
    h: 60 * 60 * 1000,
    d: 24 * 60 * 60 * 1000
  };
  return amount * multipliers[unit];
}

export function setSessionCookie(
  res: Response,
  token: string,
  config: Pick<AppConfig, "cookieName" | "cookieSecure" | "cookieSameSite" | "jwtExpiresIn">
): void {
  res.cookie(config.cookieName, token, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: "/",
    maxAge: parseDurationToMs(config.jwtExpiresIn)
  });
}

export function clearSessionCookie(
  res: Response,
  config: Pick<AppConfig, "cookieName" | "cookieSecure" | "cookieSameSite">
): void {
  res.clearCookie(config.cookieName, {
    httpOnly: true,
    secure: config.cookieSecure,
    sameSite: config.cookieSameSite,
    path: "/"
  });
}
