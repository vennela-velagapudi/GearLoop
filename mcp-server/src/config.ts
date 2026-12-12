export interface McpConfig {
  port: number;
  nodeEnv: string;
  backendUrl: string;
  mcpApiToken: string;
  mcpBusinessId: string;
  mcpClientToken: string;
  allowedOrigins: string[];
  requestTimeoutMs: number;
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function requireSecret(
  env: NodeJS.ProcessEnv,
  name: string,
  minLength: number
): string {
  const value = env[name]?.trim() || "";
  if (!value || value.length < minLength || value.startsWith("replace-with-")) {
    throw new Error(
      `${name} must be set to a random secret of at least ${minLength} characters in mcp-server/.env.`
    );
  }
  return value;
}

export function loadMcpConfig(env: NodeJS.ProcessEnv = process.env): McpConfig {
  const nodeEnv = env.NODE_ENV || "development";
  const isProduction = nodeEnv === "production";
  const minSecretLength = isProduction ? 32 : 16;

  const mcpApiToken = requireSecret(env, "MCP_API_TOKEN", minSecretLength);
  const mcpClientToken = requireSecret(env, "MCP_CLIENT_TOKEN", minSecretLength);

  if (isProduction && mcpApiToken === mcpClientToken) {
    throw new Error(
      "MCP_CLIENT_TOKEN must be distinct from MCP_API_TOKEN in production."
    );
  }

  const mcpBusinessId = env.MCP_BUSINESS_ID?.trim() || "";
  if (!UUID_REGEX.test(mcpBusinessId)) {
    throw new Error(
      "MCP_BUSINESS_ID must be set to a valid business UUID in mcp-server/.env."
    );
  }

  const rawBackendUrl =
    env.BACKEND_URL !== undefined
      ? env.BACKEND_URL.trim()
      : isProduction
        ? ""
        : "http://localhost:8000";
  const backendUrl = rawBackendUrl.replace(/\/$/, "");

  if (isProduction) {
    if (!backendUrl || !backendUrl.startsWith("https://")) {
      throw new Error(
        "BACKEND_URL must be set to your deployed https:// GearLoop backend URL in production."
      );
    }
    if (
      backendUrl.includes("localhost") ||
      backendUrl.includes("127.0.0.1")
    ) {
      throw new Error(
        "BACKEND_URL cannot point to localhost in production."
      );
    }
  } else if (!backendUrl) {
    throw new Error("BACKEND_URL must be set.");
  }

  const allowedOrigins = (env.MCP_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  const timeoutRaw = Number(env.BACKEND_TIMEOUT_MS || 15000);
  const requestTimeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 ? timeoutRaw : 15000;

  const rawPort = env.PORT?.trim();
  const port = rawPort ? Number(rawPort) : 8001;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535.");
  }

  return {
    port,
    nodeEnv,
    backendUrl,
    mcpApiToken,
    mcpBusinessId,
    mcpClientToken,
    allowedOrigins,
    requestTimeoutMs
  };
}
