import express, { type RequestHandler } from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import type { AppConfig } from "./config";
import { checkDatabaseConnection, type DbClient } from "./db";
import { createAuthMiddleware } from "./middleware/auth";
import { createCsrfOriginMiddleware } from "./middleware/csrf";
import { errorHandler } from "./middleware/errorHandler";
import { createAuthRouter } from "./routes/auth";
import { createBusinessRouter } from "./routes/business";
import { createEquipmentRouter } from "./routes/equipment";
import { createCustomersRouter } from "./routes/customers";
import { createReservationsRouter } from "./routes/reservations";
import { createSummaryRouter } from "./routes/summary";

export interface CreateAppOptions {
  db: DbClient;
  config: AppConfig;
  enableRateLimit?: boolean;
  authRateLimitMax?: number;
  checkDbReady?: () => Promise<boolean>;
}

export function createApp({
  db,
  config,
  enableRateLimit = true,
  authRateLimitMax = 20,
  checkDbReady
}: CreateAppOptions) {
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(helmet());

  // Lightweight secret-free request logging outside automated tests.
  if (config.nodeEnv !== "test") {
    app.use((req, res, next) => {
      const startedAt = Date.now();
      res.on("finish", () => {
        const durationMs = Date.now() - startedAt;
        console.log(`${req.method} ${req.path} ${res.statusCode} ${durationMs}ms`);
      });
      next();
    });
  }

  app.use(
    cors({
      origin(origin, callback) {
        // Allow server-to-server requests (such as MCP or health checks) with no Origin header.
        if (!origin) return callback(null, true);
        const normalized = origin.replace(/\/$/, "");
        if (config.frontendOrigins.includes(normalized)) {
          return callback(null, true);
        }
        return callback(null, false);
      },
      credentials: true
    })
  );
  app.use(cookieParser());
  app.use(express.json({ limit: "100kb" }));
  app.use(createCsrfOriginMiddleware(config));

  const authRateLimiter: RequestHandler = enableRateLimit
    ? rateLimit({
        windowMs: 15 * 60 * 1000,
        limit: authRateLimitMax,
        standardHeaders: true,
        legacyHeaders: false,
        message: { error: "Too many authentication attempts. Please try again later." }
      })
    : (_req, _res, next) => next();

  const { requireUserAuth, requireBusinessAuth } = createAuthMiddleware(db, config);

  app.get("/health", (_req, res) => {
    res.json({ ok: true, service: "GearLoop API" });
  });

  app.get("/ready", async (_req, res) => {
    const readyFn = checkDbReady || (() => checkDatabaseConnection(db));
    const dbOk = await readyFn();
    res.status(dbOk ? 200 : 503).json({
      ok: dbOk,
      service: "GearLoop API",
      database: dbOk ? "reachable" : "unreachable"
    });
  });

  app.use("/api/auth", createAuthRouter(db, config, requireUserAuth, authRateLimiter));
  app.use("/api/business", createBusinessRouter(db, requireUserAuth));
  app.use("/api/equipment", createEquipmentRouter(db, requireBusinessAuth));
  app.use("/api/customers", createCustomersRouter(db, requireBusinessAuth));
  app.use("/api/reservations", createReservationsRouter(db, requireBusinessAuth));
  app.use("/api/summary", createSummaryRouter(db, requireBusinessAuth));

  app.use((_req, res) => {
    res.status(404).json({ error: "API route not found." });
  });

  app.use(errorHandler);

  return app;
}
