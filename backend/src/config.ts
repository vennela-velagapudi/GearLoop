export interface AppConfig {
  port: number;
  nodeEnv: string;
  trustProxy: number | false;
  jwtSecret: string;
  jwtExpiresIn: string;
  cookieName: string;
  cookieSecure: boolean;
  cookieSameSite: "lax" | "strict" | "none";
  frontendOrigins: string[];
  mcpApiToken: string | null;
  mcpBusinessId: string | null;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseTrustProxy(raw: string | undefined, nodeEnv: string): number | false {
  if (raw === undefined || raw.trim() === "") {
    // Trust exactly 1 proxy hop (e.g., Render) in production; disabled locally.
    return nodeEnv === "production" ? 1 : false;
  }

  const normalized = raw.trim().toLowerCase();
  if (normalized === "false" || normalized === "0") {
    return false;
  }

  if (/^\d+$/.test(normalized)) {
    const hops = Number(normalized);
    if (hops >= 1 && hops <= 5) {
      return hops;
    }
  }

  throw new Error(
    "TRUST_PROXY must be 'false', '0', or an integer hop count between 1 and 5."
  );
}

function parsePort(raw: string | undefined, fallback: number): number {
  if (raw === undefined || raw.trim() === "") return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }
  return port;
}

function validateProductionDatabaseUrl(env: NodeJS.ProcessEnv): void {
  const dbUrl = env.DATABASE_URL?.trim() || "";
  if (
    !dbUrl ||
    (!dbUrl.startsWith("postgres://") && !dbUrl.startsWith("postgresql://")) ||
    dbUrl.includes("PROJECT_REF") ||
    dbUrl.includes("YOUR_PASSWORD")
  ) {
    throw new Error(
      "DATABASE_URL must be configured with a real PostgreSQL connection string in production."
    );
  }
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const isProduction = nodeEnv === "production";
  const jwtSecret = env.JWT_SECRET?.trim() || "";
  const minJwtLength = isProduction ? 32 : 16;

  if (
    !jwtSecret ||
    jwtSecret.length < minJwtLength ||
    jwtSecret.startsWith("replace-with-")
  ) {
    throw new Error(
      `JWT_SECRET must be set to a random string of at least ${minJwtLength} characters.`
    );
  }

  if (isProduction) {
    validateProductionDatabaseUrl(env);
  }

  const rawSameSite = (env.COOKIE_SAME_SITE || "lax").toLowerCase();
  const cookieSameSite: "lax" | "strict" | "none" =
    rawSameSite === "strict" || rawSameSite === "none" ? rawSameSite : "lax";

  const cookieSecure =
    env.COOKIE_SECURE === "true" ||
    isProduction ||
    cookieSameSite === "none";

  const rawOrigins =
    env.FRONTEND_ORIGIN !== undefined
      ? env.FRONTEND_ORIGIN
      : isProduction
        ? ""
        : "http://localhost:5173";

  const frontendOrigins = rawOrigins
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  if (isProduction) {
    if (frontendOrigins.length === 0) {
      throw new Error(
        "FRONTEND_ORIGIN must be explicitly set to your deployed HTTPS frontend URL in production."
      );
    }
    for (const origin of frontendOrigins) {
      if (origin === "*" || !origin.startsWith("https://")) {
        throw new Error(
          `Invalid FRONTEND_ORIGIN "${origin}". Production origins must be explicit https:// URLs (wildcards are not allowed).`
        );
      }
    }
  }

  const rawMcpToken = env.MCP_API_TOKEN?.trim() || "";
  const mcpApiToken =
    rawMcpToken && !rawMcpToken.startsWith("replace-with-") ? rawMcpToken : null;

  if (isProduction && mcpApiToken && mcpApiToken.length < 32) {
    throw new Error(
      "MCP_API_TOKEN must be at least 32 characters in production."
    );
  }

  const rawMcpBusinessId = env.MCP_BUSINESS_ID?.trim() || "";
  const mcpBusinessId =
    rawMcpBusinessId && UUID_REGEX.test(rawMcpBusinessId) ? rawMcpBusinessId : null;

  return {
    port: parsePort(env.PORT, 8000),
    nodeEnv,
    trustProxy: parseTrustProxy(env.TRUST_PROXY, nodeEnv),
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || "7d",
    cookieName: env.COOKIE_NAME || "gearloop_session",
    cookieSecure,
    cookieSameSite,
    frontendOrigins,
    mcpApiToken,
    mcpBusinessId
  };
}
