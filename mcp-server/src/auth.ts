import crypto from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { McpConfig } from "./config.js";

/**
 * Compares two tokens in constant time using SHA-256 digests so neither
 * token characters nor token length leak through timing differences.
 */
export function constantTimeTokenEqual(provided: string, expected: string): boolean {
  const digestA = crypto.createHash("sha256").update(provided, "utf8").digest();
  const digestB = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(digestA, digestB);
}

export function extractBearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (typeof header !== "string") return null;

  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;

  const token = match[1].trim();
  return token.length > 0 ? token : null;
}

export function verifyInboundClientAuth(
  req: IncomingMessage,
  config: Pick<McpConfig, "mcpClientToken">
): { ok: true } | { ok: false; message: string } {
  if (!config.mcpClientToken || config.mcpClientToken.startsWith("replace-with-")) {
    return { ok: false, message: "MCP client authentication is not configured." };
  }

  const provided = extractBearerToken(req);
  if (!provided) {
    return { ok: false, message: "Missing or malformed Authorization Bearer token." };
  }

  if (!constantTimeTokenEqual(provided, config.mcpClientToken)) {
    return { ok: false, message: "Invalid MCP client token." };
  }

  return { ok: true };
}
