import crypto from "node:crypto";
import type { DbClient } from "../src/db";

interface BusinessRow {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  createdAt: Date;
  updatedAt: Date;
}

interface UserRow {
  id: string;
  businessId: string;
  name: string;
  email: string;
  passwordHash: string;
  role: string;
  createdAt: Date;
  updatedAt: Date;
}

interface EquipmentRow {
  id: string;
  businessId: string;
  name: string;
  category: string;
  serialNumber: string | null;
  dailyPrice: number;
  deposit: number;
  status: string;
  condition: string;
  createdAt: Date;
}

interface CustomerRow {
  id: string;
  businessId: string;
  name: string;
  email: string | null;
  phone: string | null;
  createdAt: Date;
}

interface ReservationRow {
  id: string;
  businessId: string;
  customerId: string;
  startDate: Date;
  endDate: Date;
  status: string;
  totalAmount: number;
  createdAt: Date;
}

interface ReservationItemRow {
  id: string;
  reservationId: string;
  equipmentId: string;
}

interface HandoverRow {
  id: string;
  reservationId: string;
  handedOverAt: Date;
  condition: string;
  notes: string | null;
}

interface ReturnRow {
  id: string;
  reservationId: string;
  returnedAt: Date;
  condition: string;
  notes: string | null;
}

interface Store {
  businesses: BusinessRow[];
  users: UserRow[];
  equipment: EquipmentRow[];
  customers: CustomerRow[];
  reservations: ReservationRow[];
  reservationItems: ReservationItemRow[];
  handovers: HandoverRow[];
  returnRecords: ReturnRow[];
}

function cloneStore(store: Store): Store {
  return structuredClone(store);
}

function matchesDateFilter(value: Date, filter: unknown): boolean {
  if (filter instanceof Date) return value.getTime() === filter.getTime();
  if (typeof filter === "object" && filter !== null) {
    const f = filter as { lte?: Date; gte?: Date };
    if (f.lte && value.getTime() > f.lte.getTime()) return false;
    if (f.gte && value.getTime() < f.gte.getTime()) return false;
    return true;
  }
  return true;
}

function makePrismaUniqueError() {
  const err = new Error("Unique constraint failed") as Error & { code: string };
  err.code = "P2002";
  return err;
}

/**
 * Isolated in-memory Prisma-compatible database adapter for safe offline tests.
 * Never connects to or modifies any production or Supabase database.
 */
export function createIsolatedTestDb(): DbClient {
  let store: Store = {
    businesses: [],
    users: [],
    equipment: [],
    customers: [],
    reservations: [],
    reservationItems: [],
    handovers: [],
    returnRecords: []
  };

  function hydrateReservation(row: ReservationRow, include?: Record<string, unknown>) {
    const result: Record<string, unknown> = { ...row };
    if (!include) return result;
    if (include.customer) {
      result.customer = store.customers.find((c) => c.id === row.customerId) || null;
    }
    if (include.items) {
      const items = store.reservationItems.filter((i) => i.reservationId === row.id);
      const includeEquipment =
        typeof include.items === "object" &&
        include.items !== null &&
        (include.items as { include?: { equipment?: boolean } }).include?.equipment;
      result.items = items.map((item) =>
        includeEquipment
          ? {
              ...item,
              equipment: store.equipment.find((e) => e.id === item.equipmentId) || null
            }
          : { ...item }
      );
    }
    if (include.handover) {
      result.handover = store.handovers.find((h) => h.reservationId === row.id) || null;
    }
    if (include.returned) {
      result.returned = store.returnRecords.find((r) => r.reservationId === row.id) || null;
    }
    return result;
  }

  function filterReservations(where?: Record<string, unknown>): ReservationRow[] {
    if (!where) return [...store.reservations];
    return store.reservations.filter((r) => {
      if (where.id && r.id !== where.id) return false;
      if (where.businessId && r.businessId !== where.businessId) return false;
      if (where.customerId && r.customerId !== where.customerId) return false;
      if (where.status) {
        if (typeof where.status === "string" && r.status !== where.status) return false;
        if (
          typeof where.status === "object" &&
          where.status !== null &&
          "in" in where.status
        ) {
          const allowed = (where.status as { in: string[] }).in;
          if (!allowed.includes(r.status)) return false;
        }
      }
      if (where.startDate && !matchesDateFilter(r.startDate, where.startDate)) return false;
      if (where.endDate && !matchesDateFilter(r.endDate, where.endDate)) return false;
      if (where.items && typeof where.items === "object" && "some" in where.items) {
        const some = (where.items as { some: { equipmentId?: string | { in: string[] } } }).some;
        const items = store.reservationItems.filter((i) => i.reservationId === r.id);
        if (typeof some.equipmentId === "string") {
          if (!items.some((i) => i.equipmentId === some.equipmentId)) {
            return false;
          }
        } else if (
          some.equipmentId &&
          typeof some.equipmentId === "object" &&
          "in" in some.equipmentId
        ) {
          const idSet = new Set(some.equipmentId.in);
          if (!items.some((i) => idSet.has(i.equipmentId))) {
            return false;
          }
        }
      }
      return true;
    });
  }

  const client = {
    business: {
      async create({ data }: { data: Partial<BusinessRow> & { name: string } }) {
        const now = new Date();
        const row: BusinessRow = {
          id: data.id || crypto.randomUUID(),
          name: data.name,
          email: data.email ?? null,
          phone: data.phone ?? null,
          address: data.address ?? null,
          createdAt: now,
          updatedAt: now
        };
        store.businesses.push(row);
        return { ...row };
      },
      async findUnique({ where }: { where: { id: string } }) {
        const row = store.businesses.find((b) => b.id === where.id);
        return row ? { ...row } : null;
      },
      async update({
        where,
        data
      }: {
        where: { id: string };
        data: Partial<BusinessRow>;
      }) {
        const row = store.businesses.find((b) => b.id === where.id);
        if (!row) throw Object.assign(new Error("Not found"), { code: "P2025" });
        Object.assign(row, data, { updatedAt: new Date() });
        return { ...row };
      }
    },

    user: {
      async create({
        data
      }: {
        data: Omit<UserRow, "id" | "createdAt" | "updatedAt"> & { id?: string };
      }) {
        if (store.users.some((u) => u.email === data.email)) {
          throw makePrismaUniqueError();
        }
        const now = new Date();
        const row: UserRow = {
          id: data.id || crypto.randomUUID(),
          businessId: data.businessId,
          name: data.name,
          email: data.email,
          passwordHash: data.passwordHash,
          role: data.role || "OWNER",
          createdAt: now,
          updatedAt: now
        };
        store.users.push(row);
        return { ...row };
      },
      async findUnique({
        where,
        include
      }: {
        where: { id?: string; email?: string };
        include?: { business?: boolean };
      }) {
        const row = store.users.find(
          (u) =>
            (where.id !== undefined && u.id === where.id) ||
            (where.email !== undefined && u.email === where.email)
        );
        if (!row) return null;
        if (include?.business) {
          const business = store.businesses.find((b) => b.id === row.businessId) || null;
          return { ...row, business: business ? { ...business } : null };
        }
        return { ...row };
      }
    },

    equipment: {
      async findMany({
        where
      }: {
        where?: { businessId?: string; id?: string | { in: string[] } };
        orderBy?: unknown;
      }) {
        return store.equipment
          .filter((e) => {
            if (where?.businessId && e.businessId !== where.businessId) return false;
            if (typeof where?.id === "string" && e.id !== where.id) return false;
            if (where?.id && typeof where.id === "object" && "in" in where.id) {
              if (!where.id.in.includes(e.id)) return false;
            }
            return true;
          })
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((e) => ({ ...e }));
      },
      async findFirst({ where }: { where: { id?: string; businessId?: string } }) {
        const row = store.equipment.find(
          (e) =>
            (!where.id || e.id === where.id) &&
            (!where.businessId || e.businessId === where.businessId)
        );
        return row ? { ...row } : null;
      },
      async create({
        data
      }: {
        data: Partial<EquipmentRow> & {
          businessId: string;
          name: string;
          dailyPrice: number;
        };
      }) {
        const row: EquipmentRow = {
          id: data.id || crypto.randomUUID(),
          businessId: data.businessId,
          name: data.name,
          category: data.category || "General",
          serialNumber: data.serialNumber ?? null,
          dailyPrice: data.dailyPrice,
          deposit: data.deposit ?? 0,
          status: data.status || "AVAILABLE",
          condition: data.condition || "GOOD",
          createdAt: new Date()
        };
        store.equipment.push(row);
        return { ...row };
      },
      async update({
        where,
        data
      }: {
        where: { id: string };
        data: Partial<EquipmentRow>;
      }) {
        const row = store.equipment.find((e) => e.id === where.id);
        if (!row) throw Object.assign(new Error("Not found"), { code: "P2025" });
        Object.assign(row, data);
        return { ...row };
      },
      async updateMany({
        where,
        data
      }: {
        where: { id?: string; businessId?: string; status?: string };
        data: Partial<EquipmentRow>;
      }) {
        let count = 0;
        for (const row of store.equipment) {
          if (where.id !== undefined && row.id !== where.id) continue;
          if (where.businessId !== undefined && row.businessId !== where.businessId) continue;
          if (where.status !== undefined && row.status !== where.status) continue;
          Object.assign(row, data);
          count += 1;
        }
        return { count };
      },
      async count({ where }: { where?: { businessId?: string } }) {
        return store.equipment.filter(
          (e) => !where?.businessId || e.businessId === where.businessId
        ).length;
      }
    },

    customer: {
      async findMany({ where }: { where?: { businessId?: string } }) {
        return store.customers
          .filter((c) => !where?.businessId || c.businessId === where.businessId)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((c) => ({ ...c }));
      },
      async findFirst({ where }: { where: { id?: string; businessId?: string } }) {
        const row = store.customers.find(
          (c) =>
            (!where.id || c.id === where.id) &&
            (!where.businessId || c.businessId === where.businessId)
        );
        return row ? { ...row } : null;
      },
      async create({
        data
      }: {
        data: Partial<CustomerRow> & { businessId: string; name: string };
      }) {
        const row: CustomerRow = {
          id: data.id || crypto.randomUUID(),
          businessId: data.businessId,
          name: data.name,
          email: data.email ?? null,
          phone: data.phone ?? null,
          createdAt: new Date()
        };
        store.customers.push(row);
        return { ...row };
      },
      async update({
        where,
        data
      }: {
        where: { id: string };
        data: Partial<CustomerRow>;
      }) {
        const row = store.customers.find((c) => c.id === where.id);
        if (!row) throw Object.assign(new Error("Not found"), { code: "P2025" });
        Object.assign(row, data);
        return { ...row };
      },
      async count({ where }: { where?: { businessId?: string } }) {
        return store.customers.filter(
          (c) => !where?.businessId || c.businessId === where.businessId
        ).length;
      }
    },

    reservation: {
      async findMany({
        where,
        include
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) {
        return filterReservations(where)
          .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
          .map((r) => hydrateReservation(r, include));
      },
      async findFirst({
        where,
        include
      }: {
        where?: Record<string, unknown>;
        include?: Record<string, unknown>;
      }) {
        const row = filterReservations(where)[0];
        return row ? hydrateReservation(row, include) : null;
      },
      async create({
        data,
        include
      }: {
        data: {
          businessId: string;
          customerId: string;
          startDate: Date;
          endDate: Date;
          status?: string;
          totalAmount: number;
          items?: { create: { equipmentId: string } | { equipmentId: string }[] };
        };
        include?: Record<string, unknown>;
      }) {
        const row: ReservationRow = {
          id: crypto.randomUUID(),
          businessId: data.businessId,
          customerId: data.customerId,
          startDate: data.startDate,
          endDate: data.endDate,
          status: data.status || "PENDING",
          totalAmount: data.totalAmount,
          createdAt: new Date()
        };
        store.reservations.push(row);
        if (data.items?.create) {
          const toCreate = Array.isArray(data.items.create)
            ? data.items.create
            : [data.items.create];
          for (const item of toCreate) {
            store.reservationItems.push({
              id: crypto.randomUUID(),
              reservationId: row.id,
              equipmentId: item.equipmentId
            });
          }
        }
        return hydrateReservation(row, include);
      },
      async update({
        where,
        data,
        include
      }: {
        where: { id: string };
        data: Partial<ReservationRow>;
        include?: Record<string, unknown>;
      }) {
        const row = store.reservations.find((r) => r.id === where.id);
        if (!row) throw Object.assign(new Error("Not found"), { code: "P2025" });
        Object.assign(row, data);
        return hydrateReservation(row, include);
      },
      async count({ where }: { where?: Record<string, unknown> }) {
        return filterReservations(where).length;
      }
    },

    handover: {
      async create({
        data
      }: {
        data: { reservationId: string; condition: string; notes?: string };
      }) {
        if (store.handovers.some((h) => h.reservationId === data.reservationId)) {
          throw makePrismaUniqueError();
        }
        const row: HandoverRow = {
          id: crypto.randomUUID(),
          reservationId: data.reservationId,
          handedOverAt: new Date(),
          condition: data.condition,
          notes: data.notes ?? null
        };
        store.handovers.push(row);
        return { ...row };
      }
    },

    returnRecord: {
      async create({
        data
      }: {
        data: { reservationId: string; condition: string; notes?: string };
      }) {
        if (store.returnRecords.some((r) => r.reservationId === data.reservationId)) {
          throw makePrismaUniqueError();
        }
        const row: ReturnRow = {
          id: crypto.randomUUID(),
          reservationId: data.reservationId,
          returnedAt: new Date(),
          condition: data.condition,
          notes: data.notes ?? null
        };
        store.returnRecords.push(row);
        return { ...row };
      }
    },

    async $transaction<T>(
      fn: (tx: DbClient) => Promise<T>,
      _options?: Record<string, unknown>
    ): Promise<T> {
      const snapshot = cloneStore(store);
      try {
        return await fn(client as unknown as DbClient);
      } catch (err) {
        store = snapshot;
        throw err;
      }
    }
  };

  return client as unknown as DbClient;
}
