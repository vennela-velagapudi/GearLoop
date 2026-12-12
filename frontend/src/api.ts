import type {
  AuthSession,
  AvailabilityResponse,
  Business,
  Customer,
  Equipment,
  EquipmentCondition,
  EquipmentStatus,
  HandoverRecord,
  Reservation,
  ReturnRecord,
  Summary
} from "./types";

export function resolveApiBaseUrl(rawUrl: string | undefined): string {
  if (rawUrl === undefined) {
    return "http://localhost:8000";
  }
  const trimmed = rawUrl.trim();
  if (trimmed === "" || trimmed === "/") {
    return "";
  }
  return trimmed.replace(/\/+$/, "");
}

const API = resolveApiBaseUrl(import.meta.env?.VITE_API_URL);

export class ApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function formatApiError(payload: unknown, fallback: string): string {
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
  // Auth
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

  // Business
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

  // Equipment
  listEquipment: () => request<Equipment[]>("/api/equipment"),

  getEquipment: (id: string) => request<Equipment>(`/api/equipment/${id}`),

  createEquipment: (body: {
    name: string;
    category: string;
    serialNumber?: string;
    dailyPrice: number;
    deposit: number;
    status?: EquipmentStatus;
    condition?: EquipmentCondition;
  }) =>
    request<Equipment>("/api/equipment", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  updateEquipment: (
    id: string,
    body: {
      name?: string;
      category?: string;
      serialNumber?: string | null;
      dailyPrice?: number;
      deposit?: number;
      status?: EquipmentStatus;
      condition?: EquipmentCondition;
    }
  ) =>
    request<Equipment>(`/api/equipment/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    }),

  checkAvailability: (startDate: string, endDate: string) => {
    const params = new URLSearchParams({ startDate, endDate });
    return request<AvailabilityResponse>(`/api/equipment/availability?${params.toString()}`);
  },

  // Customers
  listCustomers: () => request<Customer[]>("/api/customers"),

  getCustomer: (id: string) => request<Customer>(`/api/customers/${id}`),

  createCustomer: (body: { name: string; email?: string; phone?: string }) =>
    request<Customer>("/api/customers", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  updateCustomer: (
    id: string,
    body: { name?: string; email?: string | null; phone?: string | null }
  ) =>
    request<Customer>(`/api/customers/${id}`, {
      method: "PATCH",
      body: JSON.stringify(body)
    }),

  // Reservations & Lifecycle
  listReservations: () => request<Reservation[]>("/api/reservations"),

  getReservation: (id: string) => request<Reservation>(`/api/reservations/${id}`),

  createReservation: (body: {
    customerId: string;
    equipmentIds: string[];
    startDate: string;
    endDate: string;
  }) =>
    request<Reservation>("/api/reservations", {
      method: "POST",
      body: JSON.stringify(body)
    }),

  updateReservationStatus: (id: string, status: "CONFIRMED" | "CANCELLED") =>
    request<Reservation>(`/api/reservations/${id}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status })
    }),

  recordHandover: (
    id: string,
    body: { condition: EquipmentCondition; notes?: string }
  ) =>
    request<HandoverRecord>(`/api/reservations/${id}/handover`, {
      method: "POST",
      body: JSON.stringify(body)
    }),

  recordReturn: (
    id: string,
    body: { condition: EquipmentCondition; notes?: string }
  ) =>
    request<ReturnRecord>(`/api/reservations/${id}/return`, {
      method: "POST",
      body: JSON.stringify(body)
    }),

  // Summary
  getSummary: () => request<Summary>("/api/summary")
};
