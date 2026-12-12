import type { NextFunction, Request, Response } from "express";
import type { AppConfig } from "../config";

const STATE_CHANGING_METHODS = new Set(["POST", "PATCH", "PUT", "DELETE"]);
const PUBLIC_AUTH_PATHS = new Set(["/api/auth/login", "/api/auth/register"]);

/**
 * Validates the Origin header on cookie-authenticated state-changing requests
 * when SameSite=None cookies are used for cross-site deployments.
 */
export function createCsrfOriginMiddleware(config: AppConfig) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (config.cookieSameSite !== "none") {
      return next();
    }

    if (!STATE_CHANGING_METHODS.has(req.method.toUpperCase())) {
      return next();
    }

    if (PUBLIC_AUTH_PATHS.has(req.path)) {
      return next();
    }

    const sessionCookie = req.cookies?.[config.cookieName];
    const hasSessionCookie =
      typeof sessionCookie === "string" && sessionCookie.trim().length > 0;

    // Only enforce Origin checks when a browser session cookie is being used.
    // Server-to-server MCP token calls and Bearer API calls do not send session cookies.
    if (!hasSessionCookie) {
      return next();
    }

    const rawOrigin = req.headers.origin;
    if (typeof rawOrigin !== "string" || !rawOrigin.trim()) {
      return res.status(403).json({
        error: "Origin header is required for cross-site cookie requests."
      });
    }

    const normalizedOrigin = rawOrigin.trim().replace(/\/$/, "");
    if (!config.frontendOrigins.includes(normalizedOrigin)) {
      return res.status(403).json({
        error: "Origin is not allowed for this request."
      });
    }

    return next();
  };
}
