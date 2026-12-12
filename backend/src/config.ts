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

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const jwtSecret = env.JWT_SECRET?.trim() || "";

  if (!jwtSecret || jwtSecret.length < 16 || jwtSecret.startsWith("replace-with-")) {
    throw new Error(
      "JWT_SECRET must be set to a random string of at least 16 characters in backend/.env."
    );
  }

  const rawSameSite = (env.COOKIE_SAME_SITE || "lax").toLowerCase();
  const cookieSameSite: "lax" | "strict" | "none" =
    rawSameSite === "strict" || rawSameSite === "none" ? rawSameSite : "lax";

  const cookieSecure =
    env.COOKIE_SECURE === "true" ||
    nodeEnv === "production" ||
    cookieSameSite === "none";

  const rawOrigins = env.FRONTEND_ORIGIN || "http://localhost:5173";
  const frontendOrigins = rawOrigins
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  const rawMcpToken = env.MCP_API_TOKEN?.trim() || "";
  const mcpApiToken =
    rawMcpToken && !rawMcpToken.startsWith("replace-with-") ? rawMcpToken : null;

  const rawMcpBusinessId = env.MCP_BUSINESS_ID?.trim() || "";
  const mcpBusinessId =
    rawMcpBusinessId && UUID_REGEX.test(rawMcpBusinessId) ? rawMcpBusinessId : null;

  return {
    port: Number(env.PORT || 8000),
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
