export type EquipmentStatus = "AVAILABLE" | "RENTED" | "MAINTENANCE" | "RETIRED";
export type EquipmentCondition = "EXCELLENT" | "GOOD" | "FAIR" | "DAMAGED";
export type ReservationStatus =
  | "PENDING"
  | "CONFIRMED"
  | "ACTIVE"
  | "COMPLETED"
  | "CANCELLED";

export type NavTab =
  | "Overview"
  | "Equipment"
  | "Customers"
  | "Reservations"
  | "Handovers & Returns"
  | "Business Profile";

export interface User {
  id: string;
  businessId: string;
  name: string;
  email: string;
  role: string;
  createdAt: string;
}

export interface Business {
  id: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  createdAt: string;
  updatedAt?: string;
}

export interface AuthSession {
  user: User;
  business: Business;
}

export interface Equipment {
  id: string;
  businessId: string;
  name: string;
  category: string;
  serialNumber?: string | null;
  dailyPrice: number;
  deposit: number;
  status: EquipmentStatus;
  condition: EquipmentCondition;
  createdAt: string;
}

export interface Customer {
  id: string;
  businessId: string;
  name: string;
  email?: string | null;
  phone?: string | null;
  createdAt: string;
}

export interface HandoverRecord {
  id: string;
  reservationId: string;
  handedOverAt: string;
  condition: EquipmentCondition;
  notes?: string | null;
}

export interface ReturnRecord {
  id: string;
  reservationId: string;
  returnedAt: string;
  condition: EquipmentCondition;
  notes?: string | null;
}

export interface ReservationItem {
  id: string;
  reservationId: string;
  equipmentId: string;
  equipment: Equipment;
}

export interface Reservation {
  id: string;
  businessId: string;
  customerId: string;
  customer: Customer;
  startDate: string;
  endDate: string;
  status: ReservationStatus;
  totalAmount: number;
  items: ReservationItem[];
  handover?: HandoverRecord | null;
  returned?: ReturnRecord | null;
  createdAt: string;
}

export interface AvailabilityResponse {
  startDate: string;
  endDate: string;
  available: Equipment[];
}

export interface Summary {
  equipment: number;
  availableEquipment?: number;
  rentedEquipment?: number;
  maintenanceEquipment?: number;
  retiredEquipment?: number;
  reservations: number;
  customers: number;
  active: number;
  pending: number;
  confirmed?: number;
  completed?: number;
  cancelled?: number;
  completedRevenue?: number;
  bookedPipelineRevenue?: number;
}

export interface ReservationDraft {
  customerId?: string;
  equipmentId?: string;
  startDate?: string;
  endDate?: string;
}
