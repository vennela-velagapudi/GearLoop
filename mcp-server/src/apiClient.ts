import type { McpConfig } from "./config.js";

export class GearLoopApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = "GearLoopApiError";
    this.status = status;
  }
}

const SENSITIVE_KEYS = new Set([
  "passwordHash",
  "password",
  "jwt",
  "token",
  "accessToken",
  "refreshToken",
  "mcpApiToken"
]);

function stripSensitiveFields(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripSensitiveFields);
  }
  if (value !== null && typeof value === "object") {
    const clean: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(key)) continue;
      clean[key] = stripSensitiveFields(val);
    }
    return clean;
  }
  return value;
}

function formatBackendError(payload: unknown, status: number): string {
  if (payload && typeof payload === "object" && "error" in payload) {
    const raw = (payload as { error?: unknown }).error;
    if (typeof raw === "string" && raw.trim()) {
      return raw.trim();
    }
    if (raw && typeof raw === "object") {
      const flat = raw as {
        formErrors?: string[];
        fieldErrors?: Record<string, string[] | undefined>;
      };
      const parts: string[] = [];
      if (Array.isArray(flat.formErrors)) {
        parts.push(...flat.formErrors.filter(Boolean));
      }
      if (flat.fieldErrors && typeof flat.fieldErrors === "object") {
        for (const [field, messages] of Object.entries(flat.fieldErrors)) {
          if (Array.isArray(messages) && messages.length > 0) {
            parts.push(`${field}: ${messages[0]}`);
          }
        }
      }
      if (parts.length > 0) {
        return parts.join("; ");
      }
    }
  }
  return `GearLoop API request failed with status ${status}.`;
}

export class GearLoopApiClient {
  private readonly config: Pick<
    McpConfig,
    "backendUrl" | "mcpApiToken" | "mcpBusinessId" | "requestTimeoutMs"
  >;
  private readonly fetchImpl: typeof fetch;

  constructor(
    config: Pick<
      McpConfig,
      "backendUrl" | "mcpApiToken" | "mcpBusinessId" | "requestTimeoutMs"
    >,
    fetchImpl: typeof fetch = fetch
  ) {
    this.config = config;
    this.fetchImpl = fetchImpl;
  }

  async request<T>(
    path: string,
    method: "GET" | "POST" | "PATCH" = "GET",
    body?: unknown
  ): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.requestTimeoutMs);

    try {
      const response = await this.fetchImpl(`${this.config.backendUrl}${path}`, {
        method,
        headers: {
          "Content-Type": "application/json",
          "x-mcp-token": this.config.mcpApiToken,
          "x-mcp-business-id": this.config.mcpBusinessId
        },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal
      });

      const text = await response.text();
      let data: unknown = null;
      if (text) {
        try {
          data = JSON.parse(text);
        } catch {
          data = null;
        }
      }

      if (!response.ok) {
        throw new GearLoopApiError(
          response.status,
          formatBackendError(data, response.status)
        );
      }

      return stripSensitiveFields(data) as T;
    } catch (err) {
      if (err instanceof GearLoopApiError) {
        throw err;
      }
      if (err instanceof Error && err.name === "AbortError") {
        throw new GearLoopApiError(504, "GearLoop backend API timed out.");
      }
      throw new GearLoopApiError(502, "Unable to reach the GearLoop backend API.");
    } finally {
      clearTimeout(timer);
    }
  }

  async checkBackendHealth(): Promise<boolean> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    try {
      const response = await this.fetchImpl(`${this.config.backendUrl}/health`, {
        method: "GET",
        signal: controller.signal
      });
      return response.ok;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }
}
