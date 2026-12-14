export type OrderStatus =
  | "waiting_for_payment"
  | "paid"
  | "processing"
  | "shipped"
  | "completed"
  | "cancelled";

export type ProductCategory = "apparel" | "footwear" | "accessories";

export interface Product {
  id: string;
  created_at: string;
  name: string | null;
  price: number | null;
  description: string | null;
  image_url: string[] | null;
  model_3d_url: string | null;
  sizes: (string | number)[] | null;
  size_stock: Record<string, number> | null;
  is_new: boolean | null;
  stock_status: "in_stock" | "out_of_stock" | "pre_order" | null;
  category: ProductCategory | null;
  slug: string | null;
  quantity: number | null;
  materials: string | null;
  weight: string | null;
  sku?: string | null;
  box?: string | null;
  /** DS | VNDS | USED (DB check). */
  condition?: string | null;
  /** 1–10, for VNDS / USED. */
  condition_grade?: number | null;
  /** DECLASSIFIED drop: classified on the site until this time (ISO). */
  drop_at?: string | null;
}

export interface OrderItem {
  product_id?: string;
  name: string;
  selectedSize: number | string;
  price: number;
  cart_quantity: number;
}

export interface Order {
  id: string;
  created_at: string;
  order_number: string;
  total_price: number;
  status: OrderStatus;
  customer_name: string;
  contact: string;
  shipping_zone: string;
  items: OrderItem[];
  current_status_index: number;
  is_international: boolean;
  tracking_number: string | null;
  city: string | null;
  np_branch: string | null;
  country: string | null;
  customer_email: string | null;
  delivery_cost: number;
  /** Promo code used, and what it took off the items (UAH). total_price is net. */
  promo_code: string | null;
  discount: number;
  city_ref: string | null;
  warehouse_ref: string | null;
  recipient_phone: string | null;
}

export interface BotUser {
  tg_username: string;
  chat_id: number;
  created_at: string | null;
}

export type ObjectRequestStatus = "new" | "searching" | "found" | "closed";

/** REQUEST_OBJECT from the site (request-object edge function). */
export interface ObjectRequest {
  id: string;
  created_at: string;
  model: string;
  size: string | null;
  budget: number | null;
  contact: string;
  notes: string | null;
  source_product_id: string | null;
  status: ObjectRequestStatus;
  admin_note: string | null;
  /** Paths in the private request-images bucket (up to 3). */
  image_paths: string[];
  updated_at: string;
}

export type PromoKind = "percent" | "fixed";

/** promo_codes row. Codes are stored upper case. */
export interface PromoCode {
  code: string;
  kind: PromoKind;
  /** percent: 1–90; fixed: UAH */
  value: number;
  max_uses: number | null;
  uses: number;
  /** minimum items subtotal, UAH */
  min_order: number | null;
  active: boolean;
  note: string | null;
  created_at: string;
}
