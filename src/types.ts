export type FarmType = '散户' | '规模场' | '龙头场';

export interface County {
  id: number;
  code: string;
  name: string;
  created_at: string;
}

export interface Farm {
  id: number;
  county_id: number;
  name: string;
  type: FarmType;
  registered_scale: number;
  contact?: string;
  phone?: string;
  address?: string;
  created_at: string;
}

export interface Breed {
  id: number;
  name: string;
  description?: string;
  laying_age_days: number;
  created_at: string;
}

export interface House {
  id: number;
  farm_id: number;
  name: string;
  capacity: number;
  created_at: string;
}

export interface Inventory {
  id: number;
  farm_id: number;
  house_id?: number;
  breed_id: number;
  quantity: number;
  age_days?: number;
  recorded_at: string;
}

export interface RestockBatch {
  id: number;
  farm_id: number;
  breed_id: number;
  quantity: number;
  house_id?: number;
  arrival_date: string;
  laying_date?: string;
  unit_price?: number;
  supplier?: string;
  remark?: string;
  created_at: string;
}

export interface CullRecord {
  id: number;
  farm_id: number;
  breed_id: number;
  house_id?: number;
  quantity: number;
  cull_date: string;
  reason?: string;
  remark?: string;
  created_at: string;
}

export interface MonthlyBalance {
  id: number;
  farm_id: number;
  breed_id: number;
  year_month: string;
  opening_quantity: number;
  restock_quantity: number;
  cull_quantity: number;
  closing_quantity: number;
  laying_quantity: number;
  created_at: string;
}

export interface ApiResponse<T> {
  code: number;
  message: string;
  data?: T;
}
