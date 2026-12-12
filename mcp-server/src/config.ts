export interface McpConfig {
  port: number;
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
  minLength = 16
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
  const mcpApiToken = requireSecret(env, "MCP_API_TOKEN");
  const mcpClientToken = requireSecret(env, "MCP_CLIENT_TOKEN");

  const mcpBusinessId = env.MCP_BUSINESS_ID?.trim() || "";
  if (!UUID_REGEX.test(mcpBusinessId)) {
    throw new Error(
      "MCP_BUSINESS_ID must be set to a valid business UUID in mcp-server/.env."
    );
  }

  const backendUrl = (env.BACKEND_URL || "http://localhost:8000")
    .trim()
    .replace(/\/$/, "");

  const allowedOrigins = (env.MCP_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim().replace(/\/$/, ""))
    .filter(Boolean);

  const timeoutRaw = Number(env.BACKEND_TIMEOUT_MS || 15000);
  const requestTimeoutMs =
    Number.isFinite(timeoutRaw) && timeoutRaw >= 1000 ? timeoutRaw : 15000;

  return {
    port: Number(env.PORT || 8001),
    backendUrl,
    mcpApiToken,
    mcpBusinessId,
    mcpClientToken,
    allowedOrigins,
    requestTimeoutMs
  };
}
