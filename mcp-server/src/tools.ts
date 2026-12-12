import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { GearLoopApiClient, GearLoopApiError } from "./apiClient.js";

const EQUIPMENT_STATUSES = ["AVAILABLE", "RENTED", "MAINTENANCE", "RETIRED"] as const;
const EQUIPMENT_CONDITIONS = ["EXCELLENT", "GOOD", "FAIR", "DAMAGED"] as const;
const RESERVATION_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "ACTIVE",
  "COMPLETED",
  "CANCELLED"
] as const;

interface EquipmentRecord {
  id: string;
  businessId: string;
  name: string;
  category: string;
  serialNumber: string | null;
  dailyPrice: number;
  deposit: number;
  status: string;
  condition: string;
  createdAt: string;
}

interface CustomerRecord {
  id: string;
  businessId: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: string;
}

interface ReservationRecord {
  id: string;
  businessId: string;
  customerId: string;
  startDate: string;
  endDate: string;
  status: string;
  totalAmount: number;
  customer?: CustomerRecord;
  items?: Array<{ id: string; equipmentId: string; equipment?: EquipmentRecord }>;
  handover?: Record<string, unknown> | null;
  returned?: Record<string, unknown> | null;
  createdAt: string;
}

interface AvailabilityResponse {
  startDate: string;
  endDate: string;
  available: EquipmentRecord[];
}

function okResult(payload: unknown): CallToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }]
  };
}

function errorResult(message: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }]
  };
}

async function runTool(action: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    const result = await action();
    return okResult(result);
  } catch (err) {
    if (err instanceof GearLoopApiError) {
      return errorResult(`GearLoop API error (${err.status}): ${err.message}`);
    }
    return errorResult("An unexpected error occurred while executing the GearLoop tool.");
  }
}

/**
 * Creates a fresh, independent McpServer instance wired to the configured
 * GearLoopApiClient. One fresh instance should be created per MCP request/session.
 */
export function createGearLoopMcpServer(api: GearLoopApiClient): McpServer {
  const server = new McpServer({
    name: "gearloop",
    version: "0.2.0"
  });

  // --- EQUIPMENT TOOLS ---

  server.registerTool(
    "list_equipment",
    {
      title: "List Equipment",
      description:
        "List equipment in the GearLoop rental inventory. Optionally filter by status (AVAILABLE, RENTED, MAINTENANCE, RETIRED), category, or search text.",
      inputSchema: {
        status: z.enum(EQUIPMENT_STATUSES).optional(),
        category: z.string().trim().min(1).max(80).optional(),
        search: z.string().trim().min(1).max(120).optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ status, category, search }) =>
      runTool(async () => {
        const rows = await api.request<EquipmentRecord[]>("/api/equipment");
        const filtered = rows.filter((item) => {
          if (status && item.status !== status) return false;
          if (
            category &&
            item.category.toLowerCase() !== category.toLowerCase()
          ) {
            return false;
          }
          if (search) {
            const needle = search.toLowerCase();
            const matchesName = item.name.toLowerCase().includes(needle);
            const matchesSerial = (item.serialNumber || "")
              .toLowerCase()
              .includes(needle);
            const matchesCategory = item.category.toLowerCase().includes(needle);
            if (!matchesName && !matchesSerial && !matchesCategory) return false;
          }
          return true;
        });
        return { count: filtered.length, equipment: filtered };
      })
  );

  server.registerTool(
    "get_equipment",
    {
      title: "Get Equipment Details",
      description: "Retrieve a single equipment record by its UUID.",
      inputSchema: {
        equipmentId: z.uuid()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ equipmentId }) =>
      runTool(() => api.request(`/api/equipment/${equipmentId}`))
  );

  server.registerTool(
    "create_equipment",
    {
      title: "Create Equipment",
      description:
        "Add a new rentable equipment item to GearLoop inventory with name, daily rental price, optional category, serial number, deposit, status, and condition.",
      inputSchema: {
        name: z.string().trim().min(2).max(120),
        category: z.string().trim().min(1).max(80).optional(),
        serialNumber: z.string().trim().max(80).optional(),
        dailyPrice: z.number().positive(),
        deposit: z.number().nonnegative().optional(),
        status: z.enum(EQUIPMENT_STATUSES).optional(),
        condition: z.enum(EQUIPMENT_CONDITIONS).optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (args) =>
      runTool(() =>
        api.request("/api/equipment", "POST", {
          name: args.name,
          category: args.category,
          serialNumber: args.serialNumber,
          dailyPrice: args.dailyPrice,
          deposit: args.deposit,
          status: args.status,
          condition: args.condition
        })
      )
  );

  server.registerTool(
    "update_equipment",
    {
      title: "Update Equipment",
      description:
        "Update fields on an existing equipment item (name, category, serial number, daily price, deposit, status, or condition). Status changes to AVAILABLE or RETIRED are rejected while held by an active reservation.",
      inputSchema: {
        equipmentId: z.uuid(),
        name: z.string().trim().min(2).max(120).optional(),
        category: z.string().trim().min(1).max(80).optional(),
        serialNumber: z.string().trim().max(80).nullable().optional(),
        dailyPrice: z.number().positive().optional(),
        deposit: z.number().nonnegative().optional(),
        status: z.enum(EQUIPMENT_STATUSES).optional(),
        condition: z.enum(EQUIPMENT_CONDITIONS).optional()
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false
      }
    },
    async ({ equipmentId, ...updates }) =>
      runTool(async () => {
        const body = Object.fromEntries(
          Object.entries(updates).filter(([, value]) => value !== undefined)
        );
        if (Object.keys(body).length === 0) {
          throw new GearLoopApiError(400, "Provide at least one field to update.");
        }
        return api.request(`/api/equipment/${equipmentId}`, "PATCH", body);
      })
  );

  server.registerTool(
    "check_equipment_availability",
    {
      title: "Check Equipment Availability",
      description:
        "Check which equipment is available for a given inclusive rental date range (YYYY-MM-DD). Optionally filter by category or check a specific equipmentId.",
      inputSchema: {
        startDate: z.string().trim().min(1),
        endDate: z.string().trim().min(1),
        category: z.string().trim().min(1).max(80).optional(),
        equipmentId: z.uuid().optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ startDate, endDate, category, equipmentId }) =>
      runTool(async () => {
        const params = new URLSearchParams({ startDate, endDate });
        const result = await api.request<AvailabilityResponse>(
          `/api/equipment/availability?${params.toString()}`
        );

        let available = result.available;
        if (category) {
          available = available.filter(
            (item) => item.category.toLowerCase() === category.toLowerCase()
          );
        }

        if (equipmentId) {
          const matched = available.find((item) => item.id === equipmentId);
          return {
            startDate: result.startDate,
            endDate: result.endDate,
            equipmentId,
            availableForDates: Boolean(matched),
            equipment: matched || null
          };
        }

        return {
          startDate: result.startDate,
          endDate: result.endDate,
          count: available.length,
          available
        };
      })
  );

  // --- CUSTOMER TOOLS ---

  server.registerTool(
    "list_customers",
    {
      title: "List Customers",
      description:
        "List customers belonging to the GearLoop business. Optionally filter by search text (name, email, phone) or restrict to customers who currently have ACTIVE reservations.",
      inputSchema: {
        search: z.string().trim().min(1).max(120).optional(),
        withActiveReservationsOnly: z.boolean().optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ search, withActiveReservationsOnly }) =>
      runTool(async () => {
        const customers = await api.request<CustomerRecord[]>("/api/customers");

        let activeCustomerIds: Set<string> | null = null;
        if (withActiveReservationsOnly) {
          const reservations = await api.request<ReservationRecord[]>(
            "/api/reservations"
          );
          activeCustomerIds = new Set(
            reservations
              .filter((r) => r.status === "ACTIVE")
              .map((r) => r.customerId)
          );
        }

        const filtered = customers.filter((customer) => {
          if (activeCustomerIds && !activeCustomerIds.has(customer.id)) {
            return false;
          }
          if (search) {
            const needle = search.toLowerCase();
            const matchesName = customer.name.toLowerCase().includes(needle);
            const matchesEmail = (customer.email || "").toLowerCase().includes(needle);
            const matchesPhone = (customer.phone || "").toLowerCase().includes(needle);
            if (!matchesName && !matchesEmail && !matchesPhone) return false;
          }
          return true;
        });

        return { count: filtered.length, customers: filtered };
      })
  );

  server.registerTool(
    "get_customer",
    {
      title: "Get Customer Details",
      description: "Retrieve a single customer record by its UUID.",
      inputSchema: {
        customerId: z.uuid()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ customerId }) =>
      runTool(() => api.request(`/api/customers/${customerId}`))
  );

  server.registerTool(
    "create_customer",
    {
      title: "Create Customer",
      description: "Create a new customer profile with name and optional email and phone.",
      inputSchema: {
        name: z.string().trim().min(2).max(120),
        email: z.email().optional(),
        phone: z.string().trim().max(40).optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (args) =>
      runTool(() =>
        api.request("/api/customers", "POST", {
          name: args.name,
          email: args.email,
          phone: args.phone
        })
      )
  );

  server.registerTool(
    "update_customer",
    {
      title: "Update Customer",
      description: "Update an existing customer's name, email, or phone number.",
      inputSchema: {
        customerId: z.uuid(),
        name: z.string().trim().min(2).max(120).optional(),
        email: z.union([z.email(), z.null()]).optional(),
        phone: z.string().trim().max(40).nullable().optional()
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: true,
        destructiveHint: false,
        openWorldHint: false
      }
    },
    async ({ customerId, ...updates }) =>
      runTool(async () => {
        const body = Object.fromEntries(
          Object.entries(updates).filter(([, value]) => value !== undefined)
        );
        if (Object.keys(body).length === 0) {
          throw new GearLoopApiError(400, "Provide at least one field to update.");
        }
        return api.request(`/api/customers/${customerId}`, "PATCH", body);
      })
  );

  // --- RESERVATION TOOLS ---

  server.registerTool(
    "list_reservations",
    {
      title: "List Reservations",
      description:
        "List reservations in the GearLoop workspace, including customer, equipment items, handover, and return details. Optionally filter by status, customerId, or equipmentId.",
      inputSchema: {
        status: z.enum(RESERVATION_STATUSES).optional(),
        customerId: z.uuid().optional(),
        equipmentId: z.uuid().optional()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ status, customerId, equipmentId }) =>
      runTool(async () => {
        const rows = await api.request<ReservationRecord[]>("/api/reservations");
        const filtered = rows.filter((reservation) => {
          if (status && reservation.status !== status) return false;
          if (customerId && reservation.customerId !== customerId) return false;
          if (
            equipmentId &&
            !(reservation.items || []).some((item) => item.equipmentId === equipmentId)
          ) {
            return false;
          }
          return true;
        });
        return { count: filtered.length, reservations: filtered };
      })
  );

  server.registerTool(
    "get_reservation",
    {
      title: "Get Reservation Details",
      description:
        "Retrieve a single reservation by UUID, including customer, reserved equipment, handover, and return records.",
      inputSchema: {
        reservationId: z.uuid()
      },
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async ({ reservationId }) =>
      runTool(() => api.request(`/api/reservations/${reservationId}`))
  );

  server.registerTool(
    "create_reservation",
    {
      title: "Create Reservation",
      description:
        "Create a new reservation for one customer and one or more equipment items over an inclusive date range (YYYY-MM-DD). Supply either equipmentIds (array of UUIDs) or a single equipmentId. Rejects overlapping bookings and unavailable equipment.",
      inputSchema: {
        customerId: z.uuid(),
        equipmentId: z.uuid().optional(),
        equipmentIds: z.array(z.uuid()).min(1).max(50).optional(),
        startDate: z.string().trim().min(1),
        endDate: z.string().trim().min(1)
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async (args) =>
      runTool(() => {
        const mergedIds = [
          ...(args.equipmentIds ?? []),
          ...(args.equipmentId ? [args.equipmentId] : [])
        ];
        const uniqueIds = Array.from(new Set(mergedIds));
        if (uniqueIds.length === 0) {
          throw new GearLoopApiError(
            400,
            "Provide equipmentIds (or a single equipmentId) to create a reservation."
          );
        }

        return api.request("/api/reservations", "POST", {
          customerId: args.customerId,
          equipmentIds: uniqueIds,
          startDate: args.startDate,
          endDate: args.endDate
        });
      })
  );

  server.registerTool(
    "update_reservation_status",
    {
      title: "Update Reservation Status",
      description:
        "Confirm a PENDING reservation (status: CONFIRMED) or cancel a PENDING/CONFIRMED reservation (status: CANCELLED).",
      inputSchema: {
        reservationId: z.uuid(),
        status: z.enum(["CONFIRMED", "CANCELLED"])
      },
      annotations: {
        readOnlyHint: false,
        idempotentHint: false,
        destructiveHint: false,
        openWorldHint: false
      }
    },
    async ({ reservationId, status }) =>
      runTool(() =>
        api.request(`/api/reservations/${reservationId}/status`, "PATCH", { status })
      )
  );

  // --- RENTAL LIFECYCLE TOOLS ---

  server.registerTool(
    "record_handover",
    {
      title: "Record Equipment Handover",
      description:
        "Record the physical handover of equipment for a PENDING or CONFIRMED reservation. Marks the reservation ACTIVE and updates equipment status to RENTED.",
      inputSchema: {
        reservationId: z.uuid(),
        condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
        notes: z.string().trim().max(1000).optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async ({ reservationId, condition, notes }) =>
      runTool(() =>
        api.request(`/api/reservations/${reservationId}/handover`, "POST", {
          condition: condition ?? "GOOD",
          notes
        })
      )
  );

  server.registerTool(
    "record_return",
    {
      title: "Record Equipment Return",
      description:
        "Record the return of equipment for an ACTIVE reservation after handover. Marks the reservation COMPLETED and moves equipment back to AVAILABLE (or MAINTENANCE if returned DAMAGED).",
      inputSchema: {
        reservationId: z.uuid(),
        condition: z.enum(EQUIPMENT_CONDITIONS).optional(),
        notes: z.string().trim().max(1000).optional()
      },
      annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false }
    },
    async ({ reservationId, condition, notes }) =>
      runTool(() =>
        api.request(`/api/reservations/${reservationId}/return`, "POST", {
          condition: condition ?? "GOOD",
          notes
        })
      )
  );

  // --- BUSINESS REPORTING TOOLS ---

  server.registerTool(
    "get_rental_summary",
    {
      title: "Get Rental Summary",
      description:
        "Get live workspace counts for equipment (total, available, rented, maintenance), customers, reservations by status, completed revenue, and active/confirmed pipeline revenue.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false }
    },
    async () => runTool(() => api.request("/api/summary"))
  );

  return server;
}
