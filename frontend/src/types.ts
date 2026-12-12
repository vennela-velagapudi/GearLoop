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
  status: string;
  condition: string;
}

export interface Summary {
  equipment: number;
  reservations: number;
  customers: number;
  active: number;
  pending: number;
}
