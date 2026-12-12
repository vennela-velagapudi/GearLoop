import crypto from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config";
import type { DbClient } from "../db";
import { verifyAuthToken } from "../utils/jwt";

export interface AuthContext {
  authType: "user" | "mcp";
  businessId: string;
  userId?: string;
  email?: string;
  role: string;
}

declare global {
  namespace Express {
    interface Request {
      auth?: AuthContext;
    }
  }
}

function timingSafeEqualString(a: string, b: string): boolean {
  const bufA = Buffer.from(a, "utf8");
  const bufB = Buffer.from(b, "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractUserToken(req: Request, cookieName: string): string | null {
  const cookieToken = req.cookies?.[cookieName];
  if (typeof cookieToken === "string" && cookieToken.trim()) {
    return cookieToken.trim();
  }

  const authHeader = req.headers.authorization;
  if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    if (bearerToken) return bearerToken;
  }

  return null;
}

export function createAuthMiddleware(db: DbClient, config: AppConfig) {
  /**
   * Authenticates a real logged-in GearLoop user via HttpOnly cookie or Bearer JWT.
   * Always resolves businessId from the database record rather than client input.
   */
  async function requireUserAuth(req: Request, res: Response, next: NextFunction) {
    try {
      const token = extractUserToken(req, config.cookieName);
      if (!token) {
        return res.status(401).json({ error: "Authentication required." });
      }

      const payload = verifyAuthToken(token, config);
      if (!payload) {
        return res.status(401).json({ error: "Invalid or expired authentication token." });
      }

      const user = await db.user.findUnique({
        where: { id: payload.userId }
      });

      if (!user || user.businessId !== payload.businessId) {
        return res.status(401).json({ error: "Session is no longer valid. Please sign in again." });
      }

      req.auth = {
        authType: "user",
        userId: user.id,
        businessId: user.businessId,
        email: user.email,
        role: user.role
      };

      return next();
    } catch (err) {
      return next(err);
    }
  }

  /**
   * Authenticates rental-operations routes for either:
   * 1. Verified server-to-server MCP requests (locked to MCP_BUSINESS_ID), or
   * 2. Verified GearLoop user sessions.
   */
  async function requireBusinessAuth(req: Request, res: Response, next: NextFunction) {
    try {
      const mcpTokenHeader = req.headers["x-mcp-token"];
      if (typeof mcpTokenHeader === "string") {
        if (!config.mcpApiToken || !config.mcpBusinessId) {
          return res.status(401).json({ error: "MCP authentication is not configured." });
        }

        if (!timingSafeEqualString(mcpTokenHeader.trim(), config.mcpApiToken)) {
          return res.status(401).json({ error: "Invalid MCP API token." });
        }

        const requestedBusinessHeader = req.headers["x-mcp-business-id"];
        if (
          typeof requestedBusinessHeader === "string" &&
          requestedBusinessHeader.trim() &&
          requestedBusinessHeader.trim() !== config.mcpBusinessId
        ) {
          return res.status(403).json({
            error: "MCP credential is restricted to its assigned business."
          });
        }

        const business = await db.business.findUnique({
          where: { id: config.mcpBusinessId }
        });

        if (!business) {
          return res.status(404).json({ error: "Configured MCP business was not found." });
        }

        req.auth = {
          authType: "mcp",
          businessId: business.id,
          role: "MCP_SERVICE"
        };

        return next();
      }

      return requireUserAuth(req, res, next);
    } catch (err) {
      return next(err);
    }
  }

  return { requireUserAuth, requireBusinessAuth };
}
