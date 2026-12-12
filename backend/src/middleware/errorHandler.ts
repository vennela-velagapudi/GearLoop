import type { NextFunction, Request, Response } from "express";

export class HttpError extends Error {
  status: number;
  details?: unknown;

  constructor(status: number, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.details = details;
  }
}

export function asyncHandler(
  fn: (req: Request, res: Response, next: NextFunction) => Promise<unknown>
) {
  return (req: Request, res: Response, next: NextFunction) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction
) {
  if (err instanceof HttpError) {
    return res
      .status(err.status)
      .json(err.details ? { error: err.message, details: err.details } : { error: err.message });
  }

  if (
    typeof err === "object" &&
    err !== null &&
    "type" in err &&
    (err as { type?: string }).type === "entity.parse.failed"
  ) {
    return res.status(400).json({ error: "Invalid JSON request body." });
  }

  if (typeof err === "object" && err !== null && "code" in err) {
    const code = (err as { code?: string }).code;
    if (code === "P2002") {
      return res.status(409).json({ error: "A record with that unique value already exists." });
    }
    if (code === "P2025") {
      return res.status(404).json({ error: "Requested record was not found." });
    }
    if (code === "P2028") {
      if (process.env.NODE_ENV !== "test") {
        console.error("Prisma interactive transaction timed out (P2028):", err);
      }
      return res.status(503).json({
        error: "The database transaction timed out before completing. Please retry."
      });
    }
    if (code === "P2034") {
      return res.status(409).json({
        error: "A concurrent update conflicted with this request. Please retry."
      });
    }
  }

  if (process.env.NODE_ENV !== "test") {
    console.error("Unhandled API error:", err);
  }

  return res.status(500).json({ error: "An internal server error occurred." });
}
