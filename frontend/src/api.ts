import type { AuthSession, Business, Equipment, Summary } from "./types";

const API = (import.meta.env.VITE_API_URL || "http://localhost:8000").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function formatApiError(payload: unknown, fallback: string): string {
  if (!payload || typeof payload !== "object") return fallback;
  const err = (payload as { error?: unknown }).error;
  if (typeof err === "string" && err.trim()) return err;
  if (err && typeof err === "object") {
    const flat = err as {
      formErrors?: string[];
      fieldErrors?: Record<string, string[] | undefined>;
    };
    const messages: string[] = [];
    if (Array.isArray(flat.formErrors)) {
      messages.push(...flat.formErrors.filter(Boolean));
    }
    if (flat.fieldErrors && typeof flat.fieldErrors === "object") {
      for (const [field, errs] of Object.entries(flat.fieldErrors)) {
        if (Array.isArray(errs) && errs.length > 0) {
          messages.push(`${field}: ${errs[0]}`);
        }
      }
    }
    if (messages.length > 0) return messages.join(" · ");
  }
  return fallback;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`${API}${path}`, {
      credentials: "include",
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers || {})
      },
      ...init
    });
  } catch {
    throw new ApiError(
      0,
      "Unable to reach the GearLoop API. Check that the backend server is running."
    );
  }

  let data: unknown = null;
  const text = await response.text();
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      formatApiError(data, `Request failed with status ${response.status}.`)
    );
  }

  return data as T;
}

export const api = {
  getMe: () => request<AuthSession>("/api/auth/me"),

  login: (body: { email: string; password: string }) =>
    request<AuthSession>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  register: (body: {
    name: string;
    businessName: string;
    email: string;
    password: string;
    businessPhone?: string;
    businessAddress?: string;
  }) =>
    request<AuthSession>("/api/auth/register", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  logout: () =>
    request<{ ok: boolean }>("/api/auth/logout", {
      method: "POST"
    }),

  getBusiness: () => request<Business>("/api/business"),

  updateBusiness: (body: {
    name?: string;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
  }) =>
    request<Business>("/api/business", {
      method: "PATCH",
      body: JSON.stringify(body)
    }),

  listEquipment: () => request<Equipment[]>("/api/equipment"),

  createEquipment: (body: {
    name: string;
    category: string;
    dailyPrice: number;
    deposit: number;
  }) =>
    request<Equipment>("/api/equipment", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  getSummary: () => request<Summary>("/api/summary")
};
