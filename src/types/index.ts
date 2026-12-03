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
  condition?: string | null;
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
  city_ref: string | null;
  warehouse_ref: string | null;
  recipient_phone: string | null;
}

export interface BotUser {
  tg_username: string;
  chat_id: number;
  created_at: string | null;
}
